// Automated user provisioning (SCIM 2.0, RFC 7643 and 7644).
//
// A company's sign-in system (Okta, Microsoft Entra ID and others) is its list
// of who works there. It calls these addresses to add, change and switch off
// people in Boxy, so nobody has to keep a second list by hand.
//
// Everything here works on a workspace state and returns an answer. The server
// decides which company's state that is, so nothing here can reach another one.
import { ROLES, roleOf } from "./access.js";

const SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:";
const MESSAGE = "urn:ietf:params:scim:api:messages:2.0:";
export const MAX_PEOPLE = 2000;
const MAX_GROUPS = 500;
const PAGE = 200;

export class ScimError extends Error {
  constructor(status, detail, scimType) {
    super(detail);
    this.status = status;
    this.scimType = scimType;
  }
}
const fail = (status, detail, type) => {
  throw new ScimError(status, detail, type);
};
export const scimError = (e) => ({
  status: e.status,
  body: {
    schemas: [MESSAGE + "Error"],
    status: String(e.status),
    ...(e.scimType ? { scimType: e.scimType } : {}),
    detail: e.message,
  },
});

const low = (x) => String(x ?? "").trim().toLowerCase();
const text = (x, name, max = 256) => {
  if (x === undefined || x === null) return "";
  // eslint-disable-next-line no-control-regex
  if (typeof x !== "string" || x.length > max || /[\u0000-\u001f\u007f]/.test(x)) fail(400, name + " must be plain text of up to " + max + " characters.", "invalidValue");
  return x.trim();
};
/** Some directories send true, others send "True". */
const flag = (x) => {
  if (typeof x === "boolean") return x;
  if (low(x) === "true") return true;
  if (low(x) === "false") return false;
  fail(400, "active must be true or false.", "invalidValue");
};
const isObject = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
/** Attribute names are not case sensitive in SCIM. */
const pick = (o, name) => {
  const key = Object.keys(o || {}).find((k) => low(k) === low(name));
  return key === undefined ? undefined : o[key];
};

// ---------- roles ----------
/** Group name to Boxy role. Without settings, a group called "Boxy Quality" gives the Quality role. */
export function roleMap(custom = {}) {
  const map = new Map();
  const rows = Object.entries(custom);
  for (const [group, role] of rows.length ? rows : ROLES.map((r) => ["Boxy " + r, r])) {
    if (!ROLES.includes(role)) throw Error("Unknown role for the group " + group + ": " + role);
    map.set(low(group), role);
  }
  return map;
}
const directory = (s) => s.directory || { groups: [] };

/** Which role do this person's groups give, and is there a problem to fix? */
export function directoryRole(s, user, map) {
  const roles = new Set(
    directory(s)
      .groups.filter((g) => g.members.includes(user.id))
      .map((g) => map.get(low(g.displayName)))
      .filter(Boolean),
  );
  if (!roles.size) for (const r of user.scim?.roles || []) roles.add(r);
  if (roles.size === 1) return { role: [...roles][0] };
  if (roles.size > 1)
    // Never guess between two roles: a guess could hand out more than intended.
    return { role: "Viewer", problem: "In more than one role group (" + [...roles].sort().join(", ") + "). Read-only until one is removed." };
  return { role: "Viewer", none: true, problem: "In no role group yet. Read-only until added to one." };
}
function applyRole(s, user, map) {
  const { role, none } = directoryRole(s, user, map);
  // Someone who already had a role before the directory took over keeps it until
  // the directory says something about their role. Otherwise the first Admin
  // would lose access between the "add people" and "add groups" steps.
  if (user.scim.keepRole) {
    if (none) return;
    delete user.scim.keepRole;
  }
  const approver = ["Engineering", "Supply Chain", "Quality"].includes(role);
  user.role = approver ? "Approver" : role;
  user.approvalRole = approver ? role : undefined;
  if (!user.scim.title) user.title = role;
}

/** What the Admin screen shows about the company directory. */
export function directoryStatus(s, custom) {
  const map = roleMap(custom),
    people = managed(s);
  return {
    active: people.filter((u) => !u.disabled).length,
    off: people.filter((u) => u.disabled).length,
    lastChange: directory(s).lastChange || null,
    groups: directory(s).groups.map((g) => ({ name: g.displayName, role: map.get(low(g.displayName)) || null, people: g.members.length })),
    expected: [...map].map(([name, role]) => ({ name: (Object.keys(custom || {}).find((k) => low(k) === name)) || "Boxy " + role, role })),
    problems: people
      .filter((u) => !u.disabled)
      .map((u) => ({
        name: u.name,
        problem: !u.scim.externalId
          ? "Has no directory id, so cannot sign in. Map externalId in the sign-in system."
          : u.scim.keepRole
            ? "Still has the role " + roleOf(u) + " set in Boxy. Add them to a role group."
            : directoryRole(s, u, map).problem,
      }))
      .filter((x) => x.problem),
  };
}

// ---------- people ----------
const managed = (s) => s.users.filter((u) => u.scim && !u.scim.deleted);
const userOut = (s, u, base) => ({
  schemas: [SCHEMA + "User"],
  id: u.id,
  ...(u.scim.externalId ? { externalId: u.scim.externalId } : {}),
  userName: u.scim.userName,
  displayName: u.scim.displayName,
  name: { formatted: u.scim.displayName, ...(u.scim.givenName ? { givenName: u.scim.givenName } : {}), ...(u.scim.familyName ? { familyName: u.scim.familyName } : {}) },
  ...(u.scim.title ? { title: u.scim.title } : {}),
  active: !u.disabled,
  emails: u.email ? [{ value: u.email, type: "work", primary: true }] : [],
  roles: (u.scim.roles || []).map((value) => ({ value })),
  groups: directory(s).groups.filter((g) => g.members.includes(u.id)).map((g) => ({ value: g.id, display: g.displayName, $ref: base + "/Groups/" + g.id })),
  meta: { resourceType: "User", created: u.scim.created, lastModified: u.scim.modified, location: base + "/Users/" + u.id },
});
const groupOut = (s, g, base) => ({
  schemas: [SCHEMA + "Group"],
  id: g.id,
  ...(g.externalId ? { externalId: g.externalId } : {}),
  displayName: g.displayName,
  members: g.members.map((id) => ({ value: id, display: s.users.find((u) => u.id === id)?.name, $ref: base + "/Users/" + id, type: "User" })),
  meta: { resourceType: "Group", created: g.created, lastModified: g.modified, location: base + "/Groups/" + g.id },
});

function readEmail(value) {
  const list = Array.isArray(value) ? value.filter(isObject) : typeof value === "string" ? [{ value }] : [];
  const row = list.find((e) => pick(e, "primary") === true) || list.find((e) => low(pick(e, "type")) === "work") || list[0];
  const email = low(text(row && pick(row, "value"), "Email"));
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(400, "The email address is not valid.", "invalidValue");
  return email;
}
function readRoles(value) {
  const list = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
  return [...new Set(list.map((r) => (isObject(r) ? pick(r, "value") : r)).map((r) => ROLES.find((x) => low(x) === low(r))).filter(Boolean))];
}
/** Turn a full SCIM user into plain fields. */
function readUser(body) {
  if (!isObject(body)) fail(400, "Send a user object.", "invalidSyntax");
  const name = pick(body, "name"),
    part = (k) => (isObject(name) ? text(pick(name, k), "name." + k) : "");
  const userName = text(pick(body, "userName"), "userName");
  if (!userName) fail(400, "userName is required.", "invalidValue");
  const active = pick(body, "active");
  return {
    userName,
    externalId: text(pick(body, "externalId"), "externalId"),
    givenName: part("givenName"),
    familyName: part("familyName"),
    displayName: text(pick(body, "displayName"), "displayName") || part("formatted") || [part("givenName"), part("familyName")].filter(Boolean).join(" ") || userName,
    title: text(pick(body, "title"), "title"),
    email: readEmail(pick(body, "emails")) || (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(userName) ? low(userName) : ""),
    roles: readRoles(pick(body, "roles")),
    active: active === undefined ? true : flag(active),
  };
}
const fieldsOf = (u) => ({
  userName: u.scim.userName,
  externalId: u.scim.externalId || "",
  givenName: u.scim.givenName || "",
  familyName: u.scim.familyName || "",
  displayName: u.scim.displayName,
  title: u.scim.title || "",
  email: u.email || "",
  roles: u.scim.roles || [],
  active: !u.disabled,
});
function checkUnique(s, f, self) {
  for (const u of managed(s)) {
    if (u === self) continue;
    if (low(u.scim.userName) === low(f.userName)) fail(409, "Another person already has the user name " + f.userName + ".", "uniqueness");
    if (f.externalId && u.scim.externalId === f.externalId) fail(409, "Another person already has this directory id.", "uniqueness");
  }
  if (f.email && s.users.some((u) => u !== self && !u.scim?.deleted && low(u.email) === f.email)) fail(409, "Another person already uses this email address.", "uniqueness");
}
/** History refers to people by name, so two people must never show the same one. */
function shownName(s, f, self) {
  const taken = (n) => s.users.some((u) => u !== self && low(u.name) === low(n));
  if (!taken(f.displayName)) return f.displayName;
  const named = f.displayName + " (" + f.userName + ")";
  let n = named;
  for (let i = 2; taken(n); i++) n = named + " " + i;
  return n;
}
function writeUser(s, u, f, ctx) {
  const was = u.disabled;
  u.scim = {
    ...u.scim,
    userName: f.userName,
    externalId: f.externalId,
    givenName: f.givenName,
    familyName: f.familyName,
    displayName: f.displayName,
    title: f.title,
    roles: f.roles,
    modified: ctx.now,
  };
  u.name = shownName(s, f, u);
  u.email = f.email;
  if (f.title) u.title = f.title;
  u.disabled = !f.active;
  if (!f.active && !was) switchOff(s, u);
  applyRole(s, u, ctx.map);
}
/** Someone who leaves loses their programs' access too, for good: switching the
 *  person on again must not bring an old token back to life. */
function switchOff(s, u) {
  if (s.apiTokens) s.apiTokens = s.apiTokens.filter((t) => t.userId !== u.id);
}
const findUser = (s, id) => managed(s).find((u) => u.id === id) || fail(404, "No person with the id " + id + ".");
const findGroup = (s, id) => directory(s).groups.find((g) => g.id === id) || fail(404, "No group with the id " + id + ".");

function createUser(s, body, ctx) {
  const f = readUser(body);
  // A person added by hand earlier is taken over, not duplicated.
  const existing = s.users.find((u) => !u.scim && ((f.externalId && u.externalId === f.externalId) || (f.email && low(u.email) === f.email)));
  checkUnique(s, f, existing);
  let u = existing;
  if (!u) {
    if (managed(s).length >= MAX_PEOPLE) fail(400, "This workspace holds up to " + MAX_PEOPLE + " people.", "tooMany");
    s.seq.misc += 1;
    u = { id: "p" + s.seq.misc, role: "Viewer", title: "Viewer" };
    s.users.push(u);
  }
  u.scim = { created: ctx.now, ...(existing ? { keepRole: true } : {}) };
  delete u.externalId;
  writeUser(s, u, f, ctx);
  return u;
}

// ---------- groups ----------
function readMembers(s, value) {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  if (list.length > MAX_PEOPLE) fail(400, "Too many members.", "tooMany");
  const known = new Set(managed(s).map((u) => u.id));
  return [
    ...new Set(
      list.map((m) => {
        const id = isObject(m) ? pick(m, "value") : m;
        if (!known.has(id)) fail(400, "A group member is not a person in this workspace.", "invalidValue");
        return id;
      }),
    ),
  ];
}
function groupName(s, value, self) {
  const name = text(value, "displayName");
  if (!name) fail(400, "displayName is required.", "invalidValue");
  if (directory(s).groups.some((g) => g !== self && low(g.displayName) === low(name))) fail(409, "Another group is already called " + name + ".", "uniqueness");
  return name;
}
const refreshRoles = (s, map) => managed(s).forEach((u) => applyRole(s, u, map));

// ---------- partial changes ----------
function operations(body) {
  const ops = pick(body, "Operations");
  if (!Array.isArray(ops) || !ops.length || ops.length > 1000) fail(400, "Send a list of Operations.", "invalidSyntax");
  return ops.map((o) => {
    const op = low(pick(o, "op"));
    if (!["add", "replace", "remove"].includes(op)) fail(400, "Unknown operation.", "invalidSyntax");
    const path = text(pick(o, "path"), "path", 512).replace(/^urn:ietf:params:scim:schemas:core:2\.0:(User|Group):/i, "");
    if (op === "remove" && !path) fail(400, "Say what to remove with a path.", "noTarget");
    return { op, path, value: pick(o, "value") };
  });
}
/** Attributes Boxy does not keep are accepted and ignored, as directories send many. */
function setField(f, path, value, op) {
  const p = low(path),
    gone = op === "remove";
  if (p === "active") f.active = gone ? false : flag(value);
  else if (p === "username") {
    if (gone || !text(value, "userName")) fail(400, "userName is required.", "invalidValue");
    f.userName = text(value, "userName");
  } else if (p === "externalid") f.externalId = gone ? "" : text(value, "externalId");
  else if (p === "displayname" || p === "name.formatted") f.displayName = (gone ? "" : text(value, path)) || f.userName;
  else if (p === "title") f.title = gone ? "" : text(value, "title");
  else if (p === "name.givenname") f.givenName = gone ? "" : text(value, path);
  else if (p === "name.familyname") f.familyName = gone ? "" : text(value, path);
  else if (p === "name" && isObject(value)) for (const [k, v] of Object.entries(value)) setField(f, "name." + k, v, op);
  else if (/^emails(\[.*\])?(\.value)?$/.test(p)) f.email = gone ? "" : readEmail(value);
  else if (/^roles(\[.*\])?(\.value)?$/.test(p)) f.roles = gone ? [] : op === "add" ? [...new Set([...f.roles, ...readRoles(value)])] : readRoles(value);
}
function patchUser(s, u, body, ctx) {
  const f = fieldsOf(u);
  for (const { op, path, value } of operations(body)) {
    if (path) setField(f, path, value, op);
    else if (isObject(value)) for (const [k, v] of Object.entries(value)) setField(f, k, v, op);
    else fail(400, "Send the fields to change.", "invalidValue");
  }
  checkUnique(s, f, u);
  writeUser(s, u, f, ctx);
}
function patchGroup(s, g, body) {
  const one = (op, path, value) => {
    const p = low(path);
    if (p === "displayname") {
      if (op === "remove") fail(400, "displayName is required.", "invalidValue");
      g.displayName = groupName(s, value, g);
    } else if (p === "externalid") g.externalId = op === "remove" ? "" : text(value, "externalId");
    else if (p === "members") {
      if (op === "add") g.members = [...new Set([...g.members, ...readMembers(s, value)])];
      else if (op === "replace") g.members = readMembers(s, value);
      else if (value === undefined) g.members = [];
      else {
        // Removing someone who is not a member is not a mistake worth stopping for.
        const out = new Set((Array.isArray(value) ? value : [value]).map((m) => (isObject(m) ? pick(m, "value") : m)));
        g.members = g.members.filter((id) => !out.has(id));
      }
    } else {
      const who = path.match(/^members\[\s*value\s+eq\s+"([^"]{1,100})"\s*\]$/i);
      if (who && op === "remove") g.members = g.members.filter((id) => id !== who[1]);
      else if (p.startsWith("members")) fail(400, "That members path is not supported.", "invalidPath");
    }
  };
  for (const { op, path, value } of operations(body)) {
    if (path) one(op, path, value);
    else if (isObject(value)) for (const [k, v] of Object.entries(value)) one(op, k, v);
    else fail(400, "Send the fields to change.", "invalidValue");
  }
}

// ---------- lists ----------
/** Directories look people up with filters such as: userName eq "ana@example.com" */
function filterOf(value, fields) {
  if (!value) return () => true;
  if (value.length > 1000) fail(400, "The filter is too long.", "invalidFilter");
  const tests = value.split(/\s+and\s+(?=(?:[^"]*"[^"]*")*[^"]*$)/i).map((part) => {
    const m = part.trim().replace(/^emails\[\s*type\s+eq\s+"work"\s*\](\.value)?/i, "emails.value").match(/^([A-Za-z.]+)\s+eq\s+(?:"((?:[^"\\]|\\.)*)"|([^\s"()]+))$/i);
    const read = m && fields[low(m[1])];
    if (!read) fail(400, "Boxy can filter with eq on " + Object.keys(fields).join(", ") + ".", "invalidFilter");
    const want = m[3] ? m[3] : m[2].replace(/\\(.)/g, "$1");
    return (row) => [read(row)].flat().some((x) => (low(m[1]) === "externalid" || low(m[1]) === "id" ? String(x ?? "") === want : low(x) === low(want)));
  });
  return (row) => tests.every((t) => t(row));
}
const USER_FILTERS = {
  id: (u) => u.id,
  username: (u) => u.scim.userName,
  externalid: (u) => u.scim.externalId,
  displayname: (u) => u.scim.displayName,
  active: (u) => String(!u.disabled),
  emails: (u) => u.email,
  "emails.value": (u) => u.email,
};
const GROUP_FILTERS = {
  id: (g) => g.id,
  displayname: (g) => g.displayName,
  externalid: (g) => g.externalId,
  members: (g) => g.members,
  "members.value": (g) => g.members,
};
function listOf(rows, query, out) {
  const number = (k, fallback) => {
    const v = query.get(k);
    if (v === null) return fallback;
    if (!/^-?\d{1,9}$/.test(v)) fail(400, k + " must be a whole number.", "invalidValue");
    return Number(v);
  };
  const start = Math.max(1, number("startIndex", 1)),
    count = Math.min(PAGE, Math.max(0, number("count", PAGE))),
    page = rows.slice(start - 1, start - 1 + count);
  const skip = (query.get("excludedAttributes") || "").split(",").map(low);
  return {
    schemas: [MESSAGE + "ListResponse"],
    totalResults: rows.length,
    startIndex: start,
    itemsPerPage: page.length,
    Resources: page.map(out).map((r) => (skip.includes("members") ? { ...r, members: undefined } : r)),
  };
}

// ---------- discovery ----------
const config = (base) => ({
  schemas: [SCHEMA + "ServiceProviderConfig"],
  patch: { supported: true },
  bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
  filter: { supported: true, maxResults: PAGE },
  changePassword: { supported: false },
  sort: { supported: false },
  etag: { supported: false },
  authenticationSchemes: [{ type: "oauthbearertoken", name: "Access token", description: "The token created for this company", primary: true }],
  meta: { resourceType: "ServiceProviderConfig", location: base + "/ServiceProviderConfig" },
});
const types = (base) =>
  ["User", "Group"].map((name) => ({ schemas: [SCHEMA + "ResourceType"], id: name, name, endpoint: "/" + name + "s", schema: SCHEMA + name, meta: { resourceType: "ResourceType", location: base + "/ResourceTypes/" + name } }));
const attribute = (name, type = "string", more = {}) => ({ name, type, multiValued: false, required: false, caseExact: false, mutability: "readWrite", returned: "default", uniqueness: "none", ...more });
const value = (type = "string") => [attribute("value", type)];
const schemas = (base) =>
  [
    {
      id: SCHEMA + "User",
      name: "User",
      attributes: [
        attribute("userName", "string", { required: true, uniqueness: "server" }),
        attribute("displayName"),
        attribute("name", "complex", { subAttributes: [attribute("formatted"), attribute("givenName"), attribute("familyName")] }),
        attribute("title"),
        attribute("active", "boolean"),
        attribute("emails", "complex", { multiValued: true, subAttributes: [...value(), attribute("type"), attribute("primary", "boolean")] }),
        attribute("roles", "complex", { multiValued: true, subAttributes: value() }),
      ],
    },
    {
      id: SCHEMA + "Group",
      name: "Group",
      attributes: [attribute("displayName", "string", { required: true, uniqueness: "server" }), attribute("members", "complex", { multiValued: true, subAttributes: value() })],
    },
  ].map((x) => ({ schemas: [SCHEMA + "Schema"], ...x, meta: { resourceType: "Schema", location: base + "/Schemas/" + x.id } }));
const staticList = (rows) => ({ schemas: [MESSAGE + "ListResponse"], totalResults: rows.length, startIndex: 1, itemsPerPage: rows.length, Resources: rows });

/**
 * Answer one SCIM request.
 * Returns { status, body } for a read. For a change it also returns { state, off, action }:
 * the new workspace state to save, and the ids of people whose sign-ins must end now.
 */
export function scim(state, request, custom = {}, now = new Date().toISOString()) {
  const { method, body, base } = request;
  try {
    const url = new URL(request.path, "https://scim.invalid"),
      [kind, rawId, extra] = url.pathname.replace(/^\/scim\/v2\/?/, "").split("/"),
      id = rawId && decodeURIComponent(rawId),
      ctx = { map: roleMap(custom), now };
    if (extra) fail(404, "Unknown address.");
    const fixed = { ServiceProviderConfig: () => config(base), ResourceTypes: () => types(base), Schemas: () => schemas(base) }[kind];
    if (fixed) {
      if (method !== "GET") fail(405, "Read only.");
      const all = fixed();
      if (!Array.isArray(all)) return { status: 200, body: all };
      if (!id) return { status: 200, body: staticList(all) };
      const one = all.find((x) => x.id === id);
      return one ? { status: 200, body: one } : fail(404, "Unknown address.");
    }
    if (kind !== "Users" && kind !== "Groups") fail(404, "Unknown address.");
    const people = kind === "Users";
    if (method === "GET") {
      if (id) return { status: 200, body: people ? userOut(state, findUser(state, id), base) : groupOut(state, findGroup(state, id), base) };
      const rows = people ? managed(state) : directory(state).groups;
      return {
        status: 200,
        body: listOf(rows.filter(filterOf(url.searchParams.get("filter"), people ? USER_FILTERS : GROUP_FILTERS)), url.searchParams, (x) => (people ? userOut : groupOut)(state, x, base)),
      };
    }
    if (method === "POST" ? id : !["PUT", "PATCH", "DELETE"].includes(method) || !id) fail(405, "That method is not available here.");
    // Work on a copy, so a request that fails half way changes nothing.
    const s = structuredClone(state);
    s.directory ??= { groups: [] };
    const before = new Map(state.users.map((u) => [u.id, u]));
    let row,
      action,
      target,
      status = 200;
    if (people) {
      if (method === "POST") {
        row = createUser(s, body, ctx);
        status = 201;
        action = before.has(row.id) ? "Person linked to directory" : "Person added by directory";
      } else {
        row = findUser(s, id);
        if (method === "PUT") {
          const f = readUser(body);
          checkUnique(s, f, row);
          writeUser(s, row, f, ctx);
        } else if (method === "PATCH") patchUser(s, row, body, ctx);
        else {
          // The account stays for the history, switched off for good. A returning
          // person gets a new account, so nothing old comes back by accident.
          row.disabled = true;
          switchOff(s, row);
          row.scim.deleted = now;
          row.email = "";
          for (const g of s.directory.groups) g.members = g.members.filter((x) => x !== row.id);
          status = 204;
        }
        action = method === "DELETE" ? "Person removed by directory" : row.disabled && !before.get(id).disabled ? "Person switched off by directory" : "Person updated by directory";
      }
      target = row.name;
    } else {
      if (method === "POST") {
        if (s.directory.groups.length >= MAX_GROUPS) fail(400, "This workspace holds up to " + MAX_GROUPS + " groups.", "tooMany");
        s.seq.misc += 1;
        row = { id: "g" + s.seq.misc, displayName: groupName(s, pick(body, "displayName")), externalId: text(pick(body, "externalId"), "externalId"), members: readMembers(s, pick(body, "members")), created: now, modified: now };
        s.directory.groups.push(row);
        status = 201;
        action = "Group added by directory";
      } else {
        row = findGroup(s, id);
        if (method === "PUT") {
          row.displayName = groupName(s, pick(body, "displayName"), row);
          row.externalId = text(pick(body, "externalId"), "externalId");
          row.members = readMembers(s, pick(body, "members"));
        } else if (method === "PATCH") {
          patchGroup(s, row, body);
          status = 204; // a group can be long, and directories do not need it sent back
        }
        else {
          s.directory.groups = s.directory.groups.filter((g) => g !== row);
          status = 204;
        }
        row.modified = now;
        action = method === "DELETE" ? "Group removed by directory" : "Group updated by directory";
      }
      target = row.displayName;
      refreshRoles(s, ctx.map);
    }
    // Same shape as every other entry in the activity log.
    const delta = [];
    for (const u of s.users) {
      const old = before.get(u.id) || {};
      for (const field of ["name", "email", "role", "approvalRole", "title", "disabled"])
        if ((old[field] ?? "") !== (u[field] ?? "")) delta.push({ table: "users", id: u.id, field, before: old[field], after: u[field] });
    }
    s.seq.misc += 1;
    s.directory.lastChange = now;
    s.audit.unshift({ id: "a" + s.seq.misc, at: now, user: "Company directory", action, target, detail: delta.filter((d) => d.field === "role" || d.field === "disabled").map((d) => d.id + " " + d.field + " → " + d.after).slice(0, 20).join(", "), delta });
    s.serial = (state.serial || 0) + 1;
    return {
      status,
      body: status === 204 ? null : (people ? userOut : groupOut)(s, row, base),
      state: s,
      action,
      off: s.users.filter((u) => u.disabled && before.get(u.id) && !before.get(u.id).disabled).map((u) => u.id),
    };
  } catch (e) {
    if (e instanceof ScimError) return scimError(e);
    if (e instanceof URIError || e?.code === "ERR_INVALID_URL") return scimError(new ScimError(400, "The address could not be read.", "invalidSyntax"));
    throw e;
  }
}

/** Who is this signed-in person? Matched only on the directory id, never on an email address. */
export function signInUser(state, claims, claim = "sub") {
  const id = claims?.[claim];
  if (typeof id !== "string" || !id) return null;
  const found = state.users.filter((u) => !u.scim?.deleted && (u.scim ? u.scim.externalId : u.externalId) === id);
  return found.length === 1 && !found[0].disabled ? found[0].id : null;
}
