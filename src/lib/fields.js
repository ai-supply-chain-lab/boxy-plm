// Custom fields: extra questions an Admin adds to parts and to changes, without code.
//
// Part values live in revision.attrs under the field name, next to the built-in attributes. They
// therefore follow every existing control: locked once released, frozen during review, copied to the
// next revision, shown in redlines, hidden on restricted products, and part of what a reviewer signs.
// Change values live in change.custom and can only be edited while the change is a Draft.
import { CATEGORIES, itemById } from "./rules.js";
import { validDate } from "./exchange.js";

export const FIELD_TYPES = [
  ["text", "Short text"],
  ["number", "Number"],
  ["date", "Date"],
  ["choice", "Pick from a list"],
  ["yesno", "Yes or No"],
];
export const FIELD_PLACES = [
  ["item", "Parts"],
  ["change", "Changes"],
];
const TYPES = FIELD_TYPES.map((t) => t[0]);
const NAME_OK = /^[A-Za-z0-9][A-Za-z0-9 ()%/.&_-]{1,39}$/;
// Names the app already uses for something else. Two fields with one name would confuse everyone.
const BUILT_IN = {
  item: [
    "description", "lifecycle", "lifecycle state", "unit cost", "cost", "unit", "unit of measure", "uom",
    "lead time", "lead time (weeks)", "category", "part number", "revision", "rev",
    ...CATEGORIES.flatMap((c) => c.fields.map((f) => f.toLowerCase())),
  ],
  change: ["title", "reason", "priority", "description", "disposition", "effective date", "status", "type"],
};

export const fieldDefs = (s) => s.fieldDefs || [];
export const optionsOf = (f) => (f.type === "yesno" ? ["Yes", "No"] : f.options || []);

/** Active fields for a part category. */
export const itemFields = (s, category) =>
  fieldDefs(s).filter((f) => f.on === "item" && f.active && (!f.categories.length || f.categories.includes(category)));
/** Active fields for a change type. */
export const changeFields = (s, type) =>
  fieldDefs(s).filter((f) => f.on === "change" && f.active && (f.changeType === "All" || f.changeType === type));

const blank = (v) => v === undefined || v === null || String(v).trim() === "";

/** Check one value. Returns { value } cleaned up, or { error } in plain words. */
export function checkValue(f, raw) {
  if (blank(raw)) return { value: "" };
  const v = String(raw).trim();
  if (f.type === "number") {
    if (!/^-?\d+(\.\d+)?$/.test(v)) return { error: `"${f.name}" must be a number.` };
    if (f.min != null && Number(v) < f.min) return { error: `"${f.name}" must be ${f.min} or more.` };
    if (f.max != null && Number(v) > f.max) return { error: `"${f.name}" must be ${f.max} or less.` };
  } else if (f.type === "date") {
    if (!validDate(v)) return { error: `"${f.name}" must be a real date.` };
  } else if (["choice", "yesno"].includes(f.type)) {
    if (!optionsOf(f).includes(v)) return { error: `"${f.name}" must be one of: ${optionsOf(f).join(", ")}.` };
  } else if (v.length > 500) return { error: `"${f.name}" is longer than 500 characters.` };
  return { value: v };
}

/** Check an edited set of part attributes. Only values that changed are checked, so old records still open. */
export function checkAttrs(s, category, before, after, fail) {
  const defs = fieldDefs(s).filter((f) => f.on === "item");
  if (!defs.length || !after || typeof after !== "object") return after;
  const out = { ...after };
  const live = itemFields(s, category);
  for (const f of defs) {
    if (String(before?.[f.name] ?? "") === String(out[f.name] ?? "")) continue;
    if (!f.active && !blank(out[f.name])) fail(`"${f.name}" is retired. Its old values are kept, but it takes no new ones.`);
    if (!live.includes(f)) continue;
    const r = checkValue(f, out[f.name]);
    if (r.error) fail(r.error);
    out[f.name] = r.value;
  }
  return out;
}

/** Save custom values on a change. The caller has already checked that the change is an editable Draft. */
export function setChangeFields(s, c, patch, fail) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) fail("Enter the custom fields again.");
  const live = changeFields(s, c.type);
  const next = { ...(c.custom || {}) };
  for (const [name, raw] of Object.entries(patch)) {
    const f = live.find((x) => x.name === name);
    if (!f) fail(`"${name}" is not a custom field for this kind of change.`);
    const r = checkValue(f, raw);
    if (r.error) fail(r.error);
    if (r.value === "") delete next[name];
    else next[name] = r.value;
  }
  c.custom = next;
}

/** An ECO made from a request keeps the answers already given, where the same field applies. */
export function carryFields(s, from, to) {
  const names = changeFields(s, to.type).map((f) => f.name);
  const kept = Object.entries(from.custom || {}).filter(([k]) => names.includes(k));
  if (kept.length) to.custom = Object.fromEntries(kept);
}

/** What is still missing or wrong. Checked when a change is submitted, because content is locked after that. */
export function fieldProblems(s, c) {
  if (!fieldDefs(s).length) return [];
  const problems = [];
  const check = (where, f, v) => {
    if (blank(v)) {
      if (f.required) problems.push(`${where}: fill in "${f.name}".`);
      return;
    }
    const r = checkValue(f, v);
    if (r.error) problems.push(`${where}: ${r.error}`);
  };
  for (const f of changeFields(s, c.type)) check(c.id, f, c.custom?.[f.name]);
  if (c.type === "ECO")
    for (const a of c.affected) {
      const rev = s.revisions.find((r) => r.itemId === a.itemId && r.ecoId === c.id && r.status === "Pending");
      if (!rev) continue;
      for (const f of itemFields(s, itemById(s, a.itemId)?.category))
        check(`${a.itemId} Rev ${rev.rev}`, f, rev.attrs?.[f.name]);
    }
  return problems;
}

/** How many records hold a value for this field. */
export function fieldUse(s, f) {
  return f.on === "item"
    ? s.revisions.filter((r) => !blank(r.attrs?.[f.name])).length
    : s.changes.filter((c) => !blank(c.custom?.[f.name])).length;
}
const flowsUsing = (s, f) => (f.on === "change" ? (s.workflows || []).filter((w) => w.when.field === f.name) : []);

// ---------- Admin edits ----------

export const FIELD_KINDS = ["fieldSave", "fieldState", "fieldDelete", "fieldMove"];

export function fieldOps(s, u, { kind, id, fields: f = {} }, fail, log) {
  if (u?.role !== "Admin") fail("Only an Admin can set up custom fields.");
  const list = (s.fieldDefs ??= []);
  const old = id ? list.find((x) => x.id === id) || fail("Field not found.") : null;
  if (kind !== "fieldSave" && !old) fail("Choose a field.");

  if (kind === "fieldState") {
    if (!f.active && flowsUsing(s, old).length)
      fail(`The workflow "${flowsUsing(s, old)[0].name}" uses this field. Change that workflow first.`);
    old.active = !!f.active;
    log(s, u, old.active ? "Custom field restored" : "Custom field retired", old.id, old.name);
    return old.id;
  }
  if (kind === "fieldDelete") {
    const n = fieldUse(s, old);
    if (n) fail(`${n} record${n > 1 ? "s hold" : " holds"} a value for "${old.name}". Retire it instead, so history stays readable.`);
    if (flowsUsing(s, old).length)
      fail(`The workflow "${flowsUsing(s, old)[0].name}" uses this field. Change that workflow first.`);
    list.splice(list.indexOf(old), 1);
    log(s, u, "Custom field deleted", old.id, old.name);
    return old.id;
  }
  if (kind === "fieldMove") {
    const at = list.indexOf(old);
    const peers = list.filter((x) => x.on === old.on);
    const other = peers[peers.indexOf(old) + f.direction];
    if (![1, -1].includes(f.direction) || !other) fail("It cannot move further.");
    const to = list.indexOf(other);
    [list[at], list[to]] = [list[to], list[at]];
    log(s, u, "Custom field moved", old.id, old.name);
    return old.id;
  }

  const name = String(f.name || "").trim();
  if (!NAME_OK.test(name) || name in {}) fail("Give the field a name of 2 to 40 letters, numbers or spaces.");
  if (!["item", "change"].includes(f.on)) fail("Choose where the field appears: parts or changes.");
  if (!TYPES.includes(f.type)) fail("Choose what kind of answer the field takes.");
  const low = name.toLowerCase();
  if (BUILT_IN[f.on].includes(low)) fail(`Boxy already has a field called "${name}". Choose another name.`);
  if (list.some((x) => x !== old && x.on === f.on && x.name.toLowerCase() === low)) fail(`There is already a field called "${name}".`);
  if (f.on === "item") {
    const near = s.revisions.flatMap((r) => Object.keys(r.attrs || {})).find((k) => k !== name && k.toLowerCase() === low);
    if (near) fail(`Parts already use "${near}". Spell the field the same way to take over those values.`);
  }
  const categories = f.on === "item" ? [...new Set(Array.isArray(f.categories) ? f.categories : [])] : [];
  if (categories.some((c) => !CATEGORIES.some((x) => x.name === c))) fail("Choose part categories from the list.");
  const changeType = f.on === "change" ? f.changeType || "All" : "All";
  if (!["All", "ECO", "ECR"].includes(changeType)) fail("Choose which changes use the field.");
  let options = [];
  if (f.type === "choice") {
    options = (Array.isArray(f.options) ? f.options : []).map((x) => String(x).trim()).filter(Boolean);
    if (options.length < 2 || options.length > 50) fail("Give between 2 and 50 choices, one per line.");
    if (new Set(options.map((x) => x.toLowerCase())).size !== options.length) fail("Two choices are the same.");
    if (options.some((x) => x.length > 80)) fail("Keep each choice under 80 characters.");
  }
  const limit = (v) => {
    if (f.type !== "number" || blank(v)) return null;
    if (!Number.isFinite(Number(v))) fail("The lowest and highest values must be numbers.");
    return Number(v);
  };
  const min = limit(f.min), max = limit(f.max);
  if (min != null && max != null && min > max) fail("The lowest value is above the highest value.");
  const help = String(f.help || "").trim();
  if (help.length > 200) fail("Keep the help text under 200 characters.");

  if (old) {
    const used = fieldUse(s, old);
    if (used && (old.name !== name || old.type !== f.type || old.on !== f.on))
      fail(`${used} record${used > 1 ? "s" : ""} already use "${old.name}", so its name and kind are fixed. Retire it and add a new field instead.`);
    for (const w of flowsUsing(s, old))
      if (old.name !== name || f.on !== "change" || !["choice", "yesno"].includes(f.type) ||
          !(f.type === "yesno" ? ["Yes", "No"] : options).includes(w.when.value) || !["All", w.type].includes(changeType))
        fail(`The workflow "${w.name}" depends on "${old.name}" being "${w.when.value}". Change that workflow first.`);
  }
  const row = { name, on: f.on, type: f.type, required: !!f.required, help, categories, changeType, options, min, max };
  if (old) {
    Object.assign(old, row);
    log(s, u, "Custom field updated", old.id, name);
    return old.id;
  }
  if (list.length >= 100) fail("100 custom fields is the limit. Delete or reuse one.");
  const made = { id: "FLD-" + ++s.seq.misc, ...row, active: true };
  list.push(made);
  log(s, u, "Custom field added", made.id, name);
  return made.id;
}

/** Ready-made starting points for the form. Nothing is saved until the Admin saves it. */
export const FIELD_EXAMPLES = [
  { name: "Country of origin", on: "item", type: "text", required: false, help: "Where the part is made. Customs and tariff checks use it.", categories: [], changeType: "All", options: [] },
  { name: "Moisture sensitivity level", on: "item", type: "choice", required: true, help: "How long the chip may sit in open air before soldering. It is printed on the reel label.", categories: ["ASIC", "Memory", "Power IC"], changeType: "All", options: ["1", "2", "2a", "3", "4", "5", "5a", "6"] },
  { name: "Customer notice needed", on: "change", type: "yesno", required: true, help: "Yes if a customer must be told before the new version ships.", categories: [], changeType: "ECO", options: [] },
];
