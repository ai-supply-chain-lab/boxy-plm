import { hideTrace } from "./traceability.js";
// Role permissions. One matrix decides what each role may see and do.
// redact() is the single enforcement point for reading: the team server and the
// API run every response through it, and the standalone demo renders from it.
import { hideNoticeMoney } from "./partsData.js";

import { redactDrafts } from "./changeAgent.js";

import { redactPlants } from "./plantAccess.js";

export const ROLES = [
  "Engineer",
  "Engineering",
  "Supply Chain",
  "Quality",
  "Admin",
  "Viewer",
];

/** Capabilities an Admin can change. [key, label, allowed levels, help] */
export const CAPS = [
  [
    "supplierDocs",
    "Review supplier declarations",
    ["yes", "no"],
    "Read supplier uploads and link them to compliance records.",
  ],
  [
    "erpSend",
    "Transfer releases to ERP",
    ["yes", "no"],
    "Limit ERP handoff and read-back within the engineering and purchasing roles.",
  ],
  [
    "gateways",
    "Use the AI and market gateways",
    ["yes", "no"],
    "Send displayed planning context to the AI gateway and part numbers to the market data gateway, under the server's own credentials.",
  ],
  [
    "cad",
    "Import CAD rows",
    ["yes", "no"],
    "Allow CAD imports for design editors.",
  ],
  [
    "costs",
    "View component costs",
    ["full", "limited", "none"],
    "Full shows supplier prices and quotes. Limited shows the standard unit cost only. None hides every cost.",
  ],
  [
    "prices",
    "Manage quotations and price history",
    ["yes", "no"],
    "Add a quote to the price history of a part.",
  ],
  [
    "finance",
    "Sign the financial impact of a change",
    ["yes", "no"],
    "The procurement sign-off an ECO needs before release.",
  ],
  [
    "bulk",
    "Use bulk edit",
    ["yes", "no"],
    "Edit many parts or stock rows in one step.",
  ],
  [
    "audit",
    "Export the audit trail",
    ["yes", "no"],
    "Download before and after values and approval history.",
  ],
  [
    "api",
    "Manage API tokens and webhooks",
    ["yes", "no"],
    "Create access for other systems and AI assistants.",
  ],
];

/** Rules built into the workflow. Shown in the matrix so the picture is complete. */
export const FIXED = [
  ["Modify designs", ["Engineer", "Admin"]],
  ["Modify supply plans and stock", ["Supply Chain", "Admin"]],
  ["Approve quality records", ["Quality", "Admin"]],
  [
    "Sign an ECO approval step",
    ["Engineering", "Supply Chain", "Quality", "Admin"],
  ],
];

const DEFAULTS = {
  supplierDocs: { Quality: "yes", "Supply Chain": "yes", Admin: "yes" },
  erpSend: { Engineer: "yes", "Supply Chain": "yes", Admin: "yes" },
  gateways: { Engineer: "yes", "Supply Chain": "yes", Admin: "yes" },
  cad: { Engineer: "yes", Admin: "yes" },
  costs: {
    Engineer: "full",
    Engineering: "limited",
    "Supply Chain": "full",
    Quality: "limited",
    Admin: "full",
    Viewer: "limited",
  },
  prices: { "Supply Chain": "yes", Admin: "yes" },
  finance: { "Supply Chain": "yes", Admin: "yes" },
  bulk: { Engineer: "yes", "Supply Chain": "yes", Admin: "yes" },
  audit: {
    Engineer: "yes",
    Engineering: "yes",
    "Supply Chain": "yes",
    Quality: "yes",
    Admin: "yes",
  },
  api: { Admin: "yes" },
};

export const roleOf = (user) =>
  !user ? "Viewer" : user.role === "Approver" ? user.approvalRole : user.role;

export function level(s, user, cap) {
  const role = roleOf(user);
  const spec = CAPS.find((c) => c[0] === cap);
  if (!spec) return "no";
  // An Admin can never lock themselves out.
  if (role === "Admin") return spec[2][0];
  const set = s.access?.levels?.[role]?.[cap];
  const inherited = spec[2].includes(set)
    ? set
    : DEFAULTS[cap][role] || spec[2][spec[2].length - 1];
  const limit = s.access?.limits?.[user?.id]?.[cap];
  return spec[2][Math.max(spec[2].indexOf(inherited), spec[2].indexOf(limit))];
}

/** True when the role holds the capability. A read-only Viewer never gets a write capability. */
export const can = (s, user, cap) =>
  !(user?.role === "Viewer" && cap !== "audit" && cap !== "costs") &&
  ["yes", "full"].includes(level(s, user, cap));

/** May this person open a restricted product? Unrestricted items are open to all staff. */
export function visible(s, user, itemId) {
  const list = s.access?.restricted?.[itemId];
  return !list || user?.role === "Admin" || list.includes(user?.id);
}

/** The state as this person is allowed to see it. Returns the same object when nothing is hidden. */
export function redact(s, user) {
  const costs = level(s, user, "costs");
  const hiddenItems = Object.keys(s.access?.restricted || {}).filter(
    (id) => !visible(s, user, id),
  );
  const admin = user?.role === "Admin";
  const hideDocs =
    !can(s, user, "supplierDocs") &&
    s.files.some((f) => f.ownerType === "supplier");
  if (
    !hideDocs &&
    costs === "full" &&
    !hiddenItems.length &&
    (admin || !s.apiTokens?.length)
  )
    return s;
  const out = { ...s };
  if (!admin && s.apiTokens)
    out.apiTokens = s.apiTokens.map(({ hash, ...t }) => t);
  if (costs !== "full") {
    out.avl = s.avl.map((v) => ({ ...v, unitPrice: null }));
    out.quotes = (s.quotes || []).map((q) => ({ ...q, price: null }));
    out.priceHistory = [];
    out.records = (s.records || []).map((x) =>
      x.quote ? { ...x, quote: { ...x.quote, price: null } } : x,
    );
    out.requisitions = (s.requisitions || []).map((x) => ({
      ...x,
      price: null,
      amount: null,
    }));
    if(s.demo)out.demo={...s.demo,ledger:s.demo.ledger.map(({unit,...x})=>x)}
    out.erpCosts = {};
    // a released revision keeps a copy of its sources, prices included
    out.revisions = s.revisions.map((r) =>
      r.sources
        ? {
            ...r,
            sources: r.sources.map((x) => ({
              ...x,
              vendors: (x.vendors || []).map((v) => ({
                ...v,
                unitPrice: null,
              })),
            })),
          }
        : r,
    );
  }
  if (costs === "none") {
    out.revisions = out.revisions.map(({ costSnapshot, ...r }) => ({
      ...r,
      cost: null,
    }));
    out.changes = s.changes.map((c) =>
      c.finance || c.financeInputs || c.routing
        ? {
            ...c,
            finance: c.finance && { ...c.finance, totals: null },
            financeInputs: undefined,
            routing: c.routing && { ...c.routing, cost: null },
          }
        : c,
    );
    out.ltb = Object.fromEntries(
      Object.entries(s.ltb || {}).map(([k, v]) => [k, { ...v, cash: null }]),
    );
    out.snapshots = (s.snapshots || []).map((x) => ({ ...x, spend: null }));
  }
  if (costs !== "full" && s.partsData) out.changes = hideNoticeMoney(out.changes || s.changes);
  if (hiddenItems.length) {
    const revs = new Set(
      s.revisions
        .filter((r) => hiddenItems.includes(r.itemId))
        .map((r) => r.id),
    );
    out.revisions = (out.revisions || s.revisions).map((r) =>
      revs.has(r.id)
        ? {
            ...r,
            attrs: {},
            cost: null,
            sources: undefined,
            costSnapshot: undefined,
            restricted: true,
          }
        : r,
    );
    out.bomLines = s.bomLines.filter((l) => !revs.has(l.parentRevId));
    out.files = s.files.filter(
      (f) =>
        !(f.ownerType === "revision" && revs.has(f.ownerId)) &&
        !hiddenItems.includes(f.item),
    );
    out.changes = (out.changes || s.changes).map((c) =>
      c.affected?.some((a) => hiddenItems.includes(a.itemId))
        ? {
            ...c,
            exportPacket: undefined,
            readback: undefined,
            receipt: c.receipt && { ...c.receipt, steps: undefined },
            transferHistory: c.transferHistory?.map((r) => ({ ...r, steps: undefined })),
          }
        : c,
    );
    out.hiddenRevs = revs;
    hideTrace(out, hiddenItems);
  }
  if (hiddenItems.length || costs === "none") redactPlants(out, s, hiddenItems, costs);
  // The activity log repeats old and new values, so it gets the same filter.
  const secret = new Set([
    "erpCosts",
    "avl",
    "quotes",
    "priceHistory",
    "apiTokens",
  ]);
  const money = new Set([
    "cost",
    "costSnapshot",
    "finance",
    "financeInputs",
    "routing",
    "sources",
  ]);
  const quiet =
    /^(Quote recorded|Financial sign-off|Financial inputs|Last-time buy decided|Supplier added|terms|estimate|Imported market)/;
  const lineRev = new Map(s.bomLines.map((l) => [l.id, l.parentRevId]));
  const revs = out.hiddenRevs;
  delete out.hiddenRevs;
  if (costs !== "full" || revs)
    out.audit = s.audit.map((e) => {
      const delta = (e.delta || []).filter(
        (d) =>
          !(costs !== "full" && secret.has(d.table)) &&
          !(costs !== "full" && ["sources", "notice"].includes(d.field)) &&
          !(costs === "none" && money.has(d.field)) &&
          !(costs === "none" && ["ltb", "snapshots"].includes(d.table)) &&
          !(revs && ["mboms", "deviations"].includes(d.table)) &&
          !(revs && d.table === "revisions" && revs.has(d.id)) &&
          !(
            revs &&
            d.table === "bomLines" &&
            revs.has(lineRev.get(d.id) || d.before || d.after)
          ) &&
          !(
            revs &&
            d.table === "bomLines" &&
            d.field === "parentRevId" &&
            (revs.has(d.before) || revs.has(d.after))
          ),
      );
      const hush = costs !== "full" && quiet.test(e.action || "");
      return delta.length === (e.delta || []).length && !hush
        ? e
        : { ...e, delta, detail: hush ? "" : e.detail };
    });
  if (hideDocs)
    out.files = (out.files || s.files).filter(
      (f) => f.ownerType !== "supplier",
    );
  if (s.agentDrafts) out.agentDrafts = redactDrafts(s.agentDrafts, costs, hiddenItems);
  out.hidden = { costs, items: hiddenItems };
  return out;
}

/** Action guard: block edits to a restricted product by people outside its list. */
export function guardAccess(s, user, name, p, fail) {
  if (!s.access?.restricted) return;
  const rev = p?.revId && s.revisions.find((r) => r.id === p.revId);
  const line = p?.lineId && s.bomLines.find((l) => l.id === p.lineId);
  const lineRev = line && s.revisions.find((r) => r.id === line.parentRevId);
  const file = s.files.find((x) => x.id === (p?.fileId || p?.replaceId));
  const owner = s.revisions.find((x) => x.id === (file?.ownerId || p?.ownerId));
  const change = s.changes.find((x) => x.id === (p?.changeId || p?.id));
  const id = [
    p?.itemId,
    rev?.itemId,
    lineRev?.itemId,
    p?.childItemId,
    p?.fields?.item,
    owner?.itemId,
    ...(change?.affected || []).map((a) => a.itemId),
  ].find((x) => x && !visible(s, user, x));
  if (id && !visible(s, user, id))
    fail(id + " is a restricted product. Ask an Admin for access.");
}

/** Admin edits to the matrix and to the restricted list. */
export function accessOps(s, u, { kind, fields: f = {} }, fail, log) {
  if (u?.role !== "Admin") fail("Only an Admin can change permissions.");
  s.access ??= { levels: {}, restricted: {} };
  s.access.levels ??= {};
  s.access.restricted ??= {};
  if (kind === "access") {
    const spec = CAPS.find((c) => c[0] === f.cap);
    if (f.userId) {
      const person = s.users.find((x) => x.id === f.userId);
      if (
        !person ||
        person.role === "Admin" ||
        !spec ||
        !(f.level === "inherit" || spec[2].includes(f.level))
      )
        fail("Select a non-admin account and a valid limit.");
      s.access.limits ??= {};
      const limits = (s.access.limits[person.id] ??= {});
      if (f.level === "inherit") delete limits[f.cap];
      else limits[f.cap] = f.level;
      log(s, u, "Personal limit changed", person.id, f.cap + " → " + f.level);
      return;
    }
    if (!spec || !ROLES.includes(f.role) || !spec[2].includes(f.level))
      fail("Choose a role, a capability and a level.");
    if (f.role === "Admin") fail("Admin always keeps full access.");
    (s.access.levels[f.role] ??= {})[f.cap] = f.level;
    log(s, u, "Permission changed", f.role, f.cap + " → " + f.level);
    return;
  }
  if (kind === "restrict") {
    if (!s.items.some((i) => i.id === f.item)) fail("Choose a product.");
    if (f.open) {
      delete s.access.restricted[f.item];
      log(s, u, "Restriction removed", f.item);
      return;
    }
    const people = (f.users || []).filter((id) =>
      s.users.some((x) => x.id === id),
    );
    s.access.restricted[f.item] = people;
    for (const [id, g] of Object.entries(s.fileGrants || {}))
      if (g.item === f.item) delete s.fileGrants[id];
    log(
      s,
      u,
      "Product restricted",
      f.item,
      people.length ? people.join(", ") : "Admin only",
    );
    return;
  }
  if (kind === "person") {
    const email = String(f.email || "")
      .trim()
      .toLowerCase();
    const extra = (s.departments || []).map((d) => d.name);
    const role = [...ROLES, ...extra].includes(f.role) ? f.role : null;
    if (!f.name?.trim() || !role) fail("Enter a name and choose a role.");
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
      fail("Enter a full email address, or leave it empty.");
    const old = f.id && s.users.find((x) => x.id === f.id);
    if (f.id && !old) fail("Person not found.");
    if (old?.scim)
      fail(old.name + " is managed by your company directory. Make the change there.");
    // Shared hosting signs people in by the id their company directory gives them.
    const externalId =
      f.externalId === undefined ? old?.externalId : String(f.externalId).trim().slice(0, 256);
    if (
      externalId &&
      s.users.some((x) => x.id !== f.id && !x.scim?.deleted && (x.scim?.externalId || x.externalId) === externalId)
    )
      fail("Another person already has this directory id.");
    if (
      email &&
      s.users.some((x) => x.id !== f.id && x.email?.toLowerCase() === email)
    )
      fail("Another person already uses " + email + ".");
    const approver = ["Engineering", "Supply Chain", "Quality", ...extra].includes(role);
    const row = {
      ...(externalId === undefined ? {} : { externalId }),
      name: f.name.trim(),
      email,
      role: approver ? "Approver" : role,
      approvalRole: approver ? role : undefined,
      title: (f.title || "").trim() || role,
      disabled: !!f.disabled,
    };
    const admins = s.users.filter(
      (x) => x.role === "Admin" && !x.disabled && x.id !== f.id,
    );
    if (
      old?.role === "Admin" &&
      (row.role !== "Admin" || row.disabled) &&
      !admins.length
    )
      fail("Keep at least one active Admin.");
    if (old && old.id === u.id && row.disabled)
      fail("You cannot disable your own account.");
    if (old) Object.assign(old, row);
    else {
      s.seq.misc += 1;
      s.users.push({ id: "p" + s.seq.misc, ...row });
    }
    log(
      s,
      u,
      old ? "Person updated" : "Person added",
      row.name,
      role + (row.disabled ? " · disabled" : ""),
    );
    return;
  }
  fail("Unknown permission change.");
}

/** Which workspace person is this signed-in Google account? Returns a user id or null. */
export function iapUser(state, claims, adminEmail = "") {
  const email = String(claims?.email || "")
    .trim()
    .toLowerCase();
  if (!email || !claims.sub) return null;
  const person = state.users.find(
    (u) => u.email && u.email.toLowerCase() === email,
  );
  if (person) return person.disabled ? null : person.id;
  // First sign-in: the named owner gets the Admin seat until they add themselves.
  if (
    adminEmail &&
    email === adminEmail.trim().toLowerCase() &&
    !state.users.some((u) => u.email && u.role === "Admin" && !u.disabled)
  )
    return (
      state.users.find((u) => u.role === "Admin" && !u.disabled)?.id || null
    );
  return null;
}

// Combined signers must be able to review the entire financial calculation.
export function canSignImpact(s, user) {
  return (
    can(s, user, "finance") &&
    can(s, user, "costs") &&
    Object.keys(s.access?.restricted || {}).every((id) => visible(s, user, id))
  );
}
