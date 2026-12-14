import { CATEGORIES, LIFECYCLES } from "./rules.js";

/**
 * Moving in from another system or a spreadsheet: read a CSV, match its columns to ours,
 * and say row by row what will happen before anything is saved.
 */

/** Split CSV text into rows. Handles quotes, doubled quotes, line breaks inside quotes, a BOM, and , ; or tab. */
export function parseCsv(text) {
  const src = String(text || "").replace(/^﻿/, "");
  const first = src.split(/\r?\n/, 1)[0] || "";
  const delim = [",", ";", "\t"].map((d) => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [],
    cell = "",
    quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) (row.push(cell), (cell = ""));
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((x) => x.trim() !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== "")) rows.push(row);
  const [headers = [], ...body] = rows;
  return { headers: headers.map((h) => h.trim()), rows: body };
}

export const FIELDS = [
  { key: "number", label: "Part number", required: true, names: ["item number", "part number", "number", "item", "part no", "part #", "item #", "pn"] },
  { key: "description", label: "Description", required: true, names: ["description", "item name", "name", "title", "part description"] },
  { key: "category", label: "Category", names: ["category", "item category", "type", "commodity", "class"] },
  { key: "rev", label: "Revision", names: ["revision", "rev", "revision number", "effective revision"] },
  { key: "lifecycle", label: "Lifecycle", names: ["lifecycle", "lifecycle phase", "lifecycle state", "phase", "status"] },
  { key: "cost", label: "Unit cost", names: ["unit cost", "cost", "price", "standard cost", "unit price"] },
  { key: "uom", label: "Unit of measure", names: ["uom", "unit of measure", "units", "unit"] },
  { key: "leadTimeWeeks", label: "Lead time (weeks)", names: ["lead time", "lead time (weeks)", "lead time weeks", "leadtime"] },
];
const norm = (x) => String(x).toLowerCase().replace(/[^a-z0-9#]+/g, " ").trim();

/** Guess which column feeds which field. Returns { fieldKey: columnIndex | -1 }. */
export function suggestMapping(headers) {
  const used = new Set();
  const out = {};
  for (const f of FIELDS) {
    const names = f.names.map(norm);
    let at = headers.findIndex((h, i) => !used.has(i) && names.includes(norm(h)));
    if (at < 0) at = headers.findIndex((h, i) => !used.has(i) && names.some((n) => norm(h).includes(n) && n.length > 3));
    out[f.key] = at;
    if (at >= 0) used.add(at);
  }
  return out;
}

const LIFE_ALIASES = { "in design": "In Design", design: "In Design", development: "In Design", draft: "In Design", prototype: "Prototype", proto: "Prototype", pilot: "Prototype", production: "Production", released: "Production", active: "Production", "in production": "Production", "not for new design": "Not for New Design", nrnd: "Not for New Design", "last time buy": "Not for New Design", obsolete: "Obsolete", eol: "Obsolete", inactive: "Obsolete" };
const NUMBER_OK = /^[A-Za-z0-9][A-Za-z0-9._\-/]{0,39}$/;

/**
 * Check every row. Each row gets status "new", "exists" (already in the library, left alone)
 * or "error" with plain reasons. `options.defaultCategory` fills a blank or unknown category.
 */
export function previewItems(s, table, mapping, options = {}) {
  const at = (row, key) => (mapping[key] >= 0 ? String(row[mapping[key]] ?? "").trim() : "");
  const known = new Set(s.items.map((i) => i.id));
  const seen = new Set();
  const cats = new Map(CATEGORIES.map((c) => [c.name.toLowerCase(), c.name]));
  const rows = table.rows.map((raw, n) => {
    const problems = [];
    const number = at(raw, "number");
    const description = at(raw, "description");
    const catRaw = at(raw, "category");
    let category = cats.get(catRaw.toLowerCase());
    if (!category) {
      if (options.defaultCategory && (!catRaw || options.fillUnknown)) category = options.defaultCategory;
      else problems.push(catRaw ? 'Unknown category "' + catRaw + '"' : "No category");
    }
    const lifeRaw = at(raw, "lifecycle");
    const lifecycle = !lifeRaw ? "In Design" : LIFECYCLES.find((l) => l === lifeRaw) || LIFE_ALIASES[lifeRaw.toLowerCase()];
    if (!lifecycle) problems.push('Unknown lifecycle "' + lifeRaw + '"');
    const costRaw = at(raw, "cost").replace(/[$,\s]/g, "");
    const cost = costRaw === "" ? 0 : Number(costRaw);
    if (!Number.isFinite(cost) || cost < 0) problems.push('Cost "' + at(raw, "cost") + '" is not a number');
    const leadRaw = at(raw, "leadTimeWeeks");
    const lead = leadRaw === "" ? 0 : Number(leadRaw);
    if (!Number.isFinite(lead) || lead < 0) problems.push("Lead time is not a number");
    if (!number) problems.push("No part number");
    else if (!NUMBER_OK.test(number)) problems.push("Part number has spaces or odd characters");
    if (!description) problems.push("No description");
    let status = "new";
    if (number && known.has(number)) status = "exists";
    else if (number && seen.has(number)) problems.push("Part number appears twice in the file");
    if (number) seen.add(number);
    if (problems.length) status = "error";
    return {
      line: n + 2,
      status,
      problems,
      item: { number, description, category, rev: at(raw, "rev") || "A", lifecycle, cost: Number.isFinite(cost) ? cost : 0, uom: at(raw, "uom") || "ea", leadTimeWeeks: Number.isFinite(lead) ? lead : 0 },
    };
  });
  const count = (k) => rows.filter((r) => r.status === k).length;
  return { rows, summary: { total: rows.length, new: count("new"), exists: count("exists"), error: count("error") } };
}
