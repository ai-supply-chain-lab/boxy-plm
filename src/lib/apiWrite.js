// Write API. Turns one REST request into the same actions the screens use, and runs them
// through apply(), so every rule, permission and audit entry is the one people get.
// This file adds what a program needs on top: field checks, safe retries, a dry run,
// and a short list of steps a program may never take.
import { apply } from "./actions.js";
import { visible } from "./access.js";
import { validDate } from "./exchange.js";
import { api } from "./api.js";
import {
  CATEGORIES,
  DISPOSITIONS,
  LIFECYCLES,
  PRIORITIES,
  REASONS,
  bomOf,
  changeById,
  isEditableRev,
  itemById,
  revsOf,
} from "./rules.js";

/** Steps that need a person. No token can take them, whatever its permissions. */
export const PEOPLE_ONLY = ["approve", "reject", "decide", "sign", "financial-sign-off", "release"];
const PEOPLE_TEXT =
  "A person must do this in Boxy. Programs and AI agents can prepare and submit a change. They cannot approve it, sign its cost or release it.";

export const WRITE_ROUTES = [
  ["POST /api/v1/changes", "Create an ECR or ECO as a draft. Fields: type, title, reason, priority, description, effectiveDate, disposition, items."],
  ["PATCH /api/v1/changes/{id}", "Edit a draft change."],
  ["POST /api/v1/changes/{id}/items", "Add an affected item to a draft. Field: item."],
  ["DELETE /api/v1/changes/{id}/items/{item}", "Take an affected item off a draft."],
  ["POST /api/v1/changes/{id}/submit", "Send a draft for review. The same checks run as on screen."],
  ["POST /api/v1/changes/{id}/comments", "Add a comment. Field: text."],
  ["POST /api/v1/changes/{id}/eco", "Turn a submitted ECR into a draft ECO."],
  ["POST /api/v1/items", "Create a part as a working draft. Fields: category, description, unit, cost, leadTimeWeeks."],
  ["PATCH /api/v1/items/{id}", "Edit the draft revision of an item. Released revisions are locked."],
  ["POST /api/v1/items/{id}/bom", "Add a line to the draft BOM. Fields: part, qty, refDes."],
  ["PATCH /api/v1/items/{id}/bom/{part}", "Change qty or refDes on the draft BOM."],
  ["DELETE /api/v1/items/{id}/bom/{part}", "Remove a line from the draft BOM."],
  ["PUT /api/v1/planning/inventory", "Set onHand or onOrder for up to 200 parts. All rows are saved, or none."],
  ["PUT /api/v1/planning/demand", "Set the build quantity or date of up to 200 products on the build plan. All rows, or none."],
  ["POST /api/v1/purchase-requests", "Ask for a buy. Fields: item, qty, reason, needBy, note."],
  ["POST /api/v1/agent/drafts", "Give the AI agent a supplier notice. It drafts an ECR that waits for a person. Field: notice."],
];

export const MAX_ROWS = 200;
const KEEP_RECEIPTS = 200;

class Refused extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}
const refuse = (status, message, extra) => {
  throw new Refused(status, message, extra);
};

// ---------- field checks ----------

const text = (max, required) => (v, name) => {
  if (typeof v !== "string" || (required && !v.trim())) refuse(400, name + " must be text" + (required ? " and cannot be empty." : "."));
  if (v.length > max) refuse(400, name + " can hold " + max + " characters.");
  return v;
};
const oneOf = (list) => (v, name) => (list.includes(v) ? v : refuse(400, name + " must be one of: " + list.join(", ") + "."));
const date = (v, name) => (v === "" || validDate(v) ? v : refuse(400, name + " must be a date such as 2027-03-31."));
const number = (whole, above) => (v, name) => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || (above && v === 0) || (whole && !Number.isSafeInteger(v)))
    refuse(400, name + " must be a " + (whole ? "whole " : "") + "number" + (above ? " above zero." : " of zero or more."));
  return v;
};
const list = (v, name) => {
  if (!Array.isArray(v) || v.length > 100 || v.some((x) => typeof x !== "string")) refuse(400, name + " must be a list of up to 100 item numbers.");
  if (new Set(v).size !== v.length) refuse(400, name + " holds the same item twice.");
  return v;
};

/** Read a body against a spec. An unknown field is an error, so a typing mistake never passes silently. */
function fields(body, spec, required = []) {
  if (!body || typeof body !== "object" || Array.isArray(body)) refuse(400, "Send a JSON object.");
  const unknown = Object.keys(body).filter((k) => !Object.hasOwn(spec, k));
  if (unknown.length) refuse(400, "Unknown field: " + unknown.join(", ") + ". Allowed: " + Object.keys(spec).join(", ") + ".");
  const missing = required.filter((k) => body[k] === undefined);
  if (missing.length) refuse(400, "Missing field: " + missing.join(", ") + ".");
  if (!Object.keys(body).length) refuse(400, "Send at least one field: " + Object.keys(spec).join(", ") + ".");
  return Object.fromEntries(Object.entries(body).map(([k, v]) => [k, spec[k](v, k)]));
}

const CHANGE = {
  title: text(200, true),
  reason: oneOf(REASONS),
  priority: oneOf(PRIORITIES),
  description: text(10000),
  effectiveDate: date,
  disposition: oneOf(DISPOSITIONS),
};

// ---------- requests ----------

/** Work out what one request means: { steps, at } where `at` is the address that shows the result. */
function plan(s, user, method, seg, body) {
  const item = (id) => {
    if (!itemById(s, id)) refuse(404, "Item " + id + " not found.");
    if (!visible(s, user, id)) refuse(403, id + " is a restricted product.");
    return id;
  };
  const change = (id) => {
    const c = changeById(s, id) || refuse(404, "Change " + id + " not found.");
    c.affected.forEach((a) => item(a.itemId));
    return c;
  };
  const draftRev = (id) =>
    revsOf(s, item(id)).find(isEditableRev) ||
    refuse(409, id + " has no draft revision. Released revisions are locked. Add the item to an ECO first.");
  const [area, id, sub, last] = seg;
  const key = [method, area, id && "id", sub, last && "last"].filter(Boolean).join(" ");

  if (area === "changes" && [sub, last].some((x) => PEOPLE_ONLY.includes(x))) refuse(403, PEOPLE_TEXT);
  if (seg.length > 4) refuse(404, "Resource not found.");

  switch (key) {
    case "POST changes": {
      const f = fields(body, { type: oneOf(["ECR", "ECO"]), ...CHANGE, items: list }, ["type", "title", "reason"]);
      const { items = [], ...rest } = f;
      items.forEach(item);
      return {
        steps: [["createChange", { priority: "Medium", description: "", ...rest, affectedItemIds: items }]],
        at: (r) => "changes/" + r,
        status: 201,
      };
    }
    case "PATCH changes id":
      change(id);
      return { steps: [["updateChange", { changeId: id, patch: fields(body, CHANGE) }]], at: "changes/" + id };
    case "POST changes id items": {
      change(id);
      const f = fields(body, { item: text(60, true) }, ["item"]);
      return { steps: [["addAffected", { changeId: id, itemId: item(f.item) }]], at: "changes/" + id };
    }
    case "DELETE changes id items last":
      change(id);
      return { steps: [["removeAffected", { changeId: id, itemId: item(last) }]], at: "changes/" + id };
    case "POST changes id submit":
      change(id);
      return { steps: [["submitChange", { changeId: id }]], at: "changes/" + id };
    case "POST changes id comments": {
      change(id);
      return { steps: [["addComment", { changeId: id, text: fields(body, { text: text(5000, true) }, ["text"]).text }]], at: "changes/" + id };
    }
    case "POST changes id eco":
      change(id);
      return { steps: [["createEcoFromEcr", { ecrId: id }]], at: (r) => "changes/" + r, status: 201 };

    case "POST items": {
      const f = fields(
        body,
        {
          category: oneOf(CATEGORIES.map((c) => c.name)),
          description: text(300, true),
          unit: text(12, true),
          cost: number(),
          leadTimeWeeks: number(true),
          allowDuplicate: (v, n) => (typeof v === "boolean" ? v : refuse(400, n + " must be true or false.")),
        },
        ["category", "description"],
      );
      const { unit = "ea", ...rest } = f;
      return { steps: [["createItem", { ...rest, uom: unit }]], at: (r) => "items/" + r, status: 201 };
    }
    case "PATCH items id": {
      const { unit, ...rest } = fields(body, {
        description: text(300, true),
        lifecycle: oneOf(LIFECYCLES),
        unit: text(12, true),
        cost: number(),
        leadTimeWeeks: number(true),
      });
      return { steps: [["updateRev", { revId: draftRev(id).id, patch: { ...rest, ...(unit ? { uom: unit } : {}) } }]], at: "items/" + id + "/draft" };
    }
    case "POST items id bom": {
      const f = fields(body, { part: text(60, true), qty: number(false, true), refDes: text(2000) }, ["part", "qty"]);
      return { steps: [["addBomLine", { revId: draftRev(id).id, childItemId: item(f.part), qty: f.qty, refDes: f.refDes || "" }]], at: "items/" + id + "/draft" };
    }
    case "PATCH items id bom last":
    case "DELETE items id bom last": {
      const line = bomOf(s, draftRev(id).id).find((l) => l.childItemId === item(last)) || refuse(404, last + " is not on the draft BOM of " + id + ".");
      return {
        steps: [
          method === "DELETE"
            ? ["removeBomLine", { lineId: line.id }]
            : ["updateBomLine", { lineId: line.id, patch: fields(body, { qty: number(false, true), refDes: text(2000) }) }],
        ],
        at: "items/" + id + "/draft",
      };
    }

    case "PUT planning id": {
      const spec = {
        inventory: { item: text(60, true), onHand: number(true), onOrder: number(true) },
        demand: { item: text(60, true), quantity: number(true), date },
      }[id];
      if (!spec) refuse(405, "Only planning/inventory and planning/demand can be written.");
      const rows = body?.rows;
      if (!Array.isArray(rows) || !rows.length || rows.length > MAX_ROWS) refuse(400, 'Send { "rows": [ ... ] } with 1 to ' + MAX_ROWS + " rows.");
      const clean = rows.map((r, i) => {
        try {
          const f = fields(r, spec, ["item"]);
          if (Object.keys(f).length < 2) refuse(400, "Nothing to set.");
          item(f.item);
          return f;
        } catch (e) {
          if (e instanceof Refused) refuse(e.status, "Row " + (i + 1) + ": " + e.message);
          throw e;
        }
      });
      if (new Set(clean.map((r) => r.item)).size !== clean.length) refuse(400, "The same item is listed twice.");
      return {
        steps: clean.flatMap(({ item, ...f }, i) =>
          (id === "inventory"
            ? [["setStock", { itemId: item, patch: f }]]
            : [
                f.quantity !== undefined && ["setBuildQty", { itemId: item, qty: f.quantity }],
                f.date && ["operation", { kind: "schedule", id: item, fields: { date: f.date } }],
              ].filter(Boolean)
          ).map((x) => [...x, "Row " + (i + 1) + ": "]),
        ),
        at: "planning/" + id,
        summary: { rows: clean.length },
      };
    }
    case "POST purchase-requests": {
      const f = fields(body, { item: text(60, true), qty: number(true, true), reason: text(60), needBy: date, note: text(1000), plant: text(60) }, ["item", "qty"]);
      item(f.item);
      return { steps: [["operation", { kind: "requisition", fields: f }]], at: "purchase-requests", summary: (r) => ({ id: r }), status: 201 };
    }
    default: {
      const known = ["changes", "items", "planning", "purchase-requests", "inventory", "suppliers", "deadlines", "audit"].includes(area);
      refuse(known ? 405 : 404, known ? "This address does not accept " + method + ". GET /api/v1 lists what can be written." : "Resource not found.");
    }
  }
}

// Short fingerprint of a request, used only to spot one retry key sent with two different requests.
function mark(t) {
  let a = 0xdeadbeef,
    b = 0x41c6ce57;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  return (a >>> 0).toString(16) + (b >>> 0).toString(16);
}

/**
 * Answer one write. Returns { status, body } and, when something is to be saved, { state }.
 * `token` is the access token's record. `opts.key` is the Idempotency-Key header and
 * `opts.ifMatch` the If-Match header (the serial the caller last read).
 */
export function apiWrite(full, user, token, method, url, body, opts = {}) {
  try {
    if (token?.access !== "write") refuse(403, "This token can only read. Ask an Admin for a token that can write.");
    if (!user || user.role === "Viewer") refuse(403, "A Viewer cannot make changes.");
    const [path, query = ""] = url.split("?");
    let seg;
    try {
      seg = path.replace(/^\/api\/v1\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
    } catch {
      refuse(400, "The address could not be read.");
    }
    const dry = ["1", "true"].includes(new URLSearchParams(query).get("dryRun"));
    const serial = full.serial || 0;
    const key = opts.key;
    if (key !== undefined && (typeof key !== "string" || !/^[\x21-\x7e]{8,100}$/.test(key)))
      refuse(400, "Idempotency-Key must be 8 to 100 characters without spaces.");
    const read = (at) => (at ? api(full, user, "GET", "/api/v1/" + at).body.data : null);

    const print = mark(method + " " + path + " " + JSON.stringify(body ?? null));
    const before = key && (full.apiReceipts || []).find((r) => r.token === token.id && r.key === key);
    if (before) {
      if (before.print !== print) refuse(422, "This Idempotency-Key was already used for a different request.");
      return {
        status: before.status,
        body: { data: before.summary ?? read(before.at), serial, replayed: true },
      };
    }
    if (opts.ifMatch !== undefined && String(opts.ifMatch).replace(/^W\/|"/g, "") !== String(serial))
      refuse(412, "The record changed since you read it. Read it again, then retry.", { serial });

    const todo = plan(full, user, method, seg, body);
    let state = { ...full, currentUserId: user.id },
      result;
    for (const [name, payload, where = ""] of todo.steps) {
      const r = apply(state, name, payload);
      if (r.error) refuse(422, where + r.error, { refusedBy: "Boxy rules" });
      state = r.state;
      result = r.result;
    }
    // Several rows are one save: one step of the serial, whatever the number of rows.
    state = { ...state, serial: serial + 1, currentUserId: full.currentUserId };
    const added = state.audit.length - full.audit.length;
    state.audit = state.audit.map((e, i) =>
      i < added ? { ...e, via: "API", detail: [e.detail, "by API token " + token.name].filter(Boolean).join(" · ") } : e,
    );
    const at = typeof todo.at === "function" ? todo.at(result) : todo.at;
    const summary = typeof todo.summary === "function" ? todo.summary(result) : todo.summary;
    const status = todo.status || 200;
    if (key)
      state.apiReceipts = [
        { token: token.id, key, print, status, at, ...(summary ? { summary } : {}) },
        ...(full.apiReceipts || []),
      ].slice(0, KEEP_RECEIPTS);
    const data = summary ?? api(state, user, "GET", "/api/v1/" + at).body.data;
    if (dry) return { status: 200, body: { data, serial, dryRun: true } };
    return { status, state, body: { data, serial: state.serial } };
  } catch (e) {
    if (e instanceof Refused) return { status: e.status, body: { error: e.message, ...e.extra } };
    throw e;
  }
}
