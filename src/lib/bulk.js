// Bulk edit: change many rows in one step, with a preview and one-step undo.
import {
  LIFECYCLES,
  currentRev,
  workingRev,
  pendingRev,
  changeById,
  isPurchased,
  amlOf,
} from "./rules.js";

/** What can be edited in bulk. field = [key, label, kind] */
export const DATASETS = {
  parts: {
    label: "Draft part details",
    help: "Parts that have an editable revision: a new part, or a part on a Draft ECO.",
    fields: [
      ["description", "Description", "text"],
      ["lifecycle", "Lifecycle", "lifecycle"],
      ["cost", "Unit cost (USD)", "money"],
      ["leadTimeWeeks", "Lead time (weeks)", "int"],
    ],
  },
  stock: {
    label: "Inventory",
    help: "On-hand, safety stock and service reserve for every part you buy.",
    fields: [
      ["onHand", "On hand", "int"],
      ["safety", "Safety stock", "int"],
      ["service", "Service reserve", "int"],
    ],
  },
};

const SYNONYMS = {
  id: ["part", "partnumber", "partno", "pn", "item", "itemnumber", "number", "sku", "mpn"],
  description: ["description", "desc", "name", "title"],
  lifecycle: ["lifecycle", "lifecyclestate", "status", "state", "phase"],
  cost: ["cost", "unitcost", "price", "unitprice", "stdcost", "standardcost"],
  leadTimeWeeks: ["leadtime", "leadtimeweeks", "leadweeks", "lead", "lt"],
  onHand: ["onhand", "qtyonhand", "quantityonhand", "stock", "inventory", "qoh", "quantity", "qty"],
  safety: ["safety", "safetystock", "reserve", "minimum", "minstock"],
  service: ["service", "servicereserve", "servicestock", "spares"],
};
const squash = (x) => String(x).toLowerCase().replace(/[^a-z0-9]/g, "");

// Edit distance where swapping two neighbouring characters counts as one slip,
// because that is the most common typing mistake in a part number.
function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}

/** Match pasted column headings to fields, tolerating different spellings. */
export function smartMap(headers, dataset) {
  const wanted = ["id", ...DATASETS[dataset].fields.map((f) => f[0])];
  const map = {},
    notes = [];
  headers.forEach((h, i) => {
    const key = squash(h);
    if (!key) return;
    let best = null;
    for (const field of wanted) {
      if (field in map) continue;
      for (const word of SYNONYMS[field]) {
        const d = key === word ? 0 : key.includes(word) || word.includes(key) ? 1 : distance(key, word);
        if (d <= 2 && (!best || d < best.d)) best = { field, d };
      }
    }
    if (best) {
      map[best.field] = i;
      if (best.d) notes.push(`"${h}" read as ${best.field === "id" ? "part number" : best.field}`);
    } else notes.push(`"${h}" ignored`);
  });
  return { map, notes };
}

/** The closest known part number or manufacturer part number, for typo correction. */
export function suggestPart(s, code) {
  const want = String(code || "").toUpperCase();
  if (!want) return null;
  let best = null;
  for (const i of s.items) {
    for (const cand of [i.id, ...amlOf(s, i.id).map((a) => a.part?.mpn || "")]) {
      const d = distance(want, cand.toUpperCase());
      if (d <= 2 && (!best || d < best.d)) best = { id: i.id, d };
    }
  }
  return best?.id || null;
}

const editableRevOf = (s, id) => {
  const w = workingRev(s, id);
  if (w) return w;
  const p = pendingRev(s, id);
  return p && changeById(s, p.ecoId)?.status === "Draft" ? p : null;
};

/** Rows shown in the grid: [{id, description, values}] */
export function bulkRows(s, dataset) {
  if (dataset === "parts")
    return s.items
      .map((i) => ({ i, r: editableRevOf(s, i.id) }))
      .filter((x) => x.r)
      .map(({ i, r }) => ({
        id: i.id,
        description: r.description,
        note: "Rev " + r.rev + (r.ecoId ? " · " + r.ecoId : " · new part"),
        values: {
          description: r.description,
          lifecycle: r.lifecycle,
          cost: r.cost,
          leadTimeWeeks: r.leadTimeWeeks,
        },
      }));
  return s.items
    .filter((i) => isPurchased(s, i.id))
    .map((i) => ({
      id: i.id,
      description: currentRev(s, i.id)?.description,
      note: "",
      values: {
        onHand: s.stock?.[i.id]?.onHand ?? 0,
        safety: s.stock?.[i.id]?.safety ?? 0,
        service: s.stock?.[i.id]?.service ?? 0,
      },
    }));
}

function clean(kind, raw) {
  const text = String(raw ?? "").trim();
  if (kind === "text") {
    if (!text) throw Error("cannot be empty");
    return text;
  }
  if (kind === "lifecycle") {
    const hit = LIFECYCLES.find((l) => squash(l) === squash(text));
    if (!hit) throw Error("must be one of " + LIFECYCLES.join(", "));
    return hit;
  }
  const n = Number(text.replace(/[$,\s]/g, ""));
  if (text === "" || !Number.isFinite(n) || n < 0) throw Error("must be a number of zero or more");
  if (kind === "int" && !Number.isInteger(n)) throw Error("must be a whole number");
  return n;
}

/**
 * Turn edits ({id: {field: value}}) into a checked list of changes.
 * Nothing is saved here. errors block the whole batch.
 */
export function previewBulk(s, dataset, edits) {
  const spec = DATASETS[dataset];
  const rows = new Map(bulkRows(s, dataset).map((r) => [r.id, r]));
  const changes = [],
    errors = [];
  for (const [id, patch] of Object.entries(edits || {})) {
    const row = rows.get(id);
    if (!row) {
      const hint = suggestPart(s, id);
      errors.push(
        id +
          (s.items.some((i) => i.id === id)
            ? dataset === "parts"
              ? " is released and locked. Add it to a Draft ECO first."
              : " is made in house, so it has no purchase stock."
            : " is not a known part." + (hint ? " Did you mean " + hint + "?" : "")),
      );
      continue;
    }
    for (const [field, label, kind] of spec.fields) {
      if (!(field in patch)) continue;
      try {
        const after = clean(kind, patch[field]);
        if (after !== row.values[field])
          changes.push({ id, field, label, before: row.values[field], after });
      } catch (e) {
        errors.push(id + " · " + label + " " + e.message);
      }
    }
  }
  return { changes, errors };
}

/** Read pasted spreadsheet rows. The first line holds the column headings. */
export function parsePaste(s, dataset, text) {
  const lines = String(text || "")
    .split(/\r?\n/)
    .filter((l) => l.trim());
  if (lines.length < 2)
    return { edits: {}, errors: ["Paste a heading line and at least one row."], notes: [] };
  const sep = lines[0].includes("\t") ? "\t" : ",";
  const cells = (l) => l.split(sep).map((c) => c.trim().replace(/^"|"$/g, ""));
  const { map, notes } = smartMap(cells(lines[0]), dataset);
  const errors = [],
    edits = {};
  if (!("id" in map)) errors.push("No part number column found. Name it Part number.");
  if (Object.keys(map).length < 2) errors.push("No editable column found.");
  if (errors.length) return { edits, errors, notes };
  lines.slice(1).forEach((line, n) => {
    const c = cells(line);
    let id = (c[map.id] || "").toUpperCase();
    if (!id) return errors.push("Line " + (n + 2) + " has no part number.");
    if (!s.items.some((i) => i.id === id)) {
      // exact manufacturer part numbers resolve silently; near misses are reported
      const viaMpn = s.items.filter((i) =>
        amlOf(s, i.id).some((a) => a.part?.mpn?.toUpperCase() === id),
      );
      if (viaMpn.length === 1) id = viaMpn[0].id;
    }
    if (edits[id]) return errors.push("Line " + (n + 2) + " repeats " + id + ". Keep one row per part.");
    edits[id] = {};
    for (const [field, i] of Object.entries(map))
      if (field !== "id" && c[i] !== undefined && c[i] !== "") edits[id][field] = c[i];
  });
  return { edits, errors, notes };
}

/** Save a checked batch, or undo the last one. Everything succeeds or nothing does. */
export function bulkOps(s, u, { kind, fields: f = {} }, fail, log, handlers) {
  if (kind === "bulkUndo") {
    const last = s.bulkUndo;
    if (!last) fail("There is no bulk edit to undo.");
    if (last.userId !== u.id && u.role !== "Admin")
      fail("Only " + last.by + " or an Admin can undo this bulk edit.");
    const rows = new Map(bulkRows(s, last.dataset).map((r) => [r.id, r]));
    const moved = last.changes.filter((c) => rows.get(c.id)?.values[c.field] !== c.after);
    if (moved.length)
      fail(
        "Cannot undo: " +
          moved.map((c) => c.id + " " + c.label).slice(0, 3).join(", ") +
          " changed again after the bulk edit.",
      );
    write(s, u, last.dataset, last.changes.map((c) => ({ ...c, after: c.before })), fail, handlers);
    s.bulkUndo = null;
    log(s, u, "Bulk edit undone", last.dataset, last.changes.length + " cells restored");
    return;
  }
  if (!DATASETS[f.dataset]) fail("Choose what to edit.");
  if (f.dataset === "stock" && u.role !== "Admin" && u.approvalRole !== "Supply Chain")
    fail("Supply Chain or Admin edits inventory.");
  const { changes, errors } = previewBulk(s, f.dataset, f.edits);
  if (errors.length) fail(errors[0]);
  if (!changes.length) fail("Nothing to change.");
  if (changes.length > 2000) fail("Limit a bulk edit to 2,000 cells.");
  write(s, u, f.dataset, changes, fail, handlers);
  s.bulkUndo = {
    at: new Date().toISOString(),
    by: u.name,
    userId: u.id,
    dataset: f.dataset,
    changes,
  };
  log(
    s,
    u,
    "Bulk edit",
    f.dataset,
    changes.length + " cells on " + new Set(changes.map((c) => c.id)).size + " parts",
  );
  return changes.length;
}

function write(s, u, dataset, changes, fail, handlers) {
  if (dataset === "parts") {
    const byPart = new Map();
    for (const c of changes) byPart.set(c.id, { ...(byPart.get(c.id) || {}), [c.field]: c.after });
    for (const [id, patch] of byPart) {
      const r = editableRevOf(s, id) || fail(id + " is no longer editable.");
      // reuse the single-part action so every rule and permission still applies
      handlers.updateRev(s, u, { revId: r.id, patch });
    }
    return;
  }
  for (const c of changes) {
    const st = (s.stock[c.id] ??= { onHand: 0, onOrder: 0 });
    st[c.field] = c.after;
  }
}
