import { columns, keepOn, schedule, openReceipts, validDate } from "./exchange.js";
import { explode, scrapLeft, shiftDate } from "./mrp.js";
import { during, forget } from "./steady.js";
import { packetExtras } from "./erpPacket.js";
import { packetSites } from "./plants.js";
import { faultyAt } from "./faulty.js";
import { companyBuilds, companyGaps, companyPosition, plannedByPlant, orderQty } from "./plantview.js";
// Pure PLM rules: no React, no storage. Every function takes the state and returns data.

export const LIFECYCLES = [
  "In Design",
  "Prototype",
  "Production",
  "Not for New Design",
  "Obsolete",
];
export const REASONS = [
  "Cost",
  "Quality",
  "Supply",
  "Compliance",
  "Performance",
];
export const PRIORITIES = ["Low", "Medium", "High"];
export const DISPOSITIONS = [
  "Use up existing stock",
  "Scrap existing stock",
  "Rework existing stock",
  "Field update",
  "Not applicable",
];
export const APPROVAL_ROUTE = ["Engineering", "Supply Chain", "Quality"];

export const CATEGORIES = [
  { name: "Top assembly", prefix: "100", make: true, fields: ["cards", "use"] },
  {
    name: "Card assembly",
    prefix: "200",
    make: true,
    fields: ["memory", "cooling", "network", "formFactor"],
  },
  { name: "ASIC", prefix: "300", fields: ["process", "package", "tdp"] },
  { name: "Memory", prefix: "310", fields: ["density", "interface", "speed"] },
  { name: "Power IC", prefix: "320", fields: ["function", "package"] },
  { name: "Connector", prefix: "330", fields: ["type", "speed", "positions"] },
  { name: "Passive", prefix: "340", fields: ["value", "package", "tolerance"] },
  { name: "Timing", prefix: "360", fields: ["frequency", "output"] },
  { name: "Flash", prefix: "370", fields: ["density", "interface"] },
  { name: "Microcontroller", prefix: "380", fields: ["core", "flash"] },
  { name: "PCB", prefix: "410", fields: ["layers", "finish"] },
  { name: "Mechanical", prefix: "510", fields: ["material"] },
  { name: "Software", prefix: "600", make: true, fields: ["format"] },
  { name: "Chassis", prefix: "700", fields: ["form"] },
  { name: "Document", prefix: "800", make: true, fields: ["format"] },
];

export const categoryOf = (name) =>
  CATEGORIES.find((c) => c.name === name) || CATEGORIES[0];

export function nextNumber(items, category) {
  const { prefix } = categoryOf(category);
  const max = items
    .filter((i) => i.number.startsWith(prefix + "-"))
    .reduce((m, i) => Math.max(m, Number(i.number.split("-")[1]) || 0), 0);
  return `${prefix}-${String(max + 1).padStart(5, "0")}`;
}

export const REV_SCHEMES = {
  all: { label: "All 26 letters", skip: "" },
  skip: { label: "Skip I, O, Q, S, X and Z", skip: "IOQSXZ" },
};
/** The next revision letter. The "skip" scheme leaves out letters that are easy to misread. */
export function nextRev(rev, scheme = "all") {
  const skip = REV_SCHEMES[scheme]?.skip || "";
  if (!rev) return "A";
  const chars = rev.split("");
  let i = chars.length - 1;
  while (i >= 0) {
    let code = chars[i].charCodeAt(0) + 1;
    while (code <= 90 && skip.includes(String.fromCharCode(code))) code++;
    if (chars[i] !== "Z" && code <= 90) {
      chars[i] = String.fromCharCode(code);
      return chars.join("");
    }
    chars[i] = "A";
    i--;
  }
  return "A" + chars.join("");
}

// ---------- revisions ----------
// Lookups by id used to scan whole arrays, so listing N parts took N x N steps (8,000 parts: over a second).
// One index per state turns each lookup into a map read. It is rebuilt when a list changes length or
// apply() calls touch(); statuses are read from the live revision objects, so an edit made in place
// is still seen.
const lookupCache = new WeakMap();
function lookups(s) {
  const sign =
    epoch + "|" + s.items.length + "|" + s.revisions.length + "|" + s.bomLines.length + "|" +
    (s.aml?.length || 0) + "|" + (s.mfrParts?.length || 0) + "|" + (s.avl?.length || 0);
  const hit = lookupCache.get(s);
  if (hit && hit.sign === sign) return hit;
  const items = new Map(),
    revs = new Map(),
    byItem = new Map(),
    lines = new Map(),
    aml = new Map(),
    used = new Map(),
    parts = new Map(),
    mfrs = new Map(),
    sups = new Map(),
    offers = new Map();
  for (const i of s.items) if (!items.has(i.id)) items.set(i.id, i);
  for (const r of s.revisions) {
    if (!revs.has(r.id)) revs.set(r.id, r);
    if (!byItem.has(r.itemId)) byItem.set(r.itemId, []);
    byItem.get(r.itemId).push(r);
  }
  for (const l of s.bomLines) {
    if (!lines.has(l.parentRevId)) lines.set(l.parentRevId, []);
    lines.get(l.parentRevId).push(l);
  }
  for (const l of s.bomLines) {
    if (!used.has(l.childItemId)) used.set(l.childItemId, []);
    used.get(l.childItemId).push(l);
  }
  for (const a of s.aml || []) {
    if (!aml.has(a.itemId)) aml.set(a.itemId, []);
    aml.get(a.itemId).push(a);
  }
  for (const m of s.mfrParts || []) if (!parts.has(m.id)) parts.set(m.id, m);
  for (const m of s.manufacturers || []) if (!mfrs.has(m.id)) mfrs.set(m.id, m);
  for (const m of s.suppliers || []) if (!sups.has(m.id)) sups.set(m.id, m);
  for (const v of s.avl || []) {
    if (!offers.has(v.mfrPartId)) offers.set(v.mfrPartId, []);
    offers.get(v.mfrPartId).push(v);
  }
  const made = { sign, items, revs, byItem, lines, aml, used, parts, mfrs, sups, offers };
  lookupCache.set(s, made);
  return made;
}
export const itemById = (s, id) => lookups(s).items.get(id);
export const revById = (s, id) => lookups(s).revs.get(id);
export const revsOf = (s, itemId) => (lookups(s).byItem.get(itemId) || []).slice();
const ofItem = (s, itemId, status) =>
  (lookups(s).byItem.get(itemId) || []).find((r) => r.status === status);
export const releasedRev = (s, itemId) => ofItem(s, itemId, "Released");
export const pendingRev = (s, itemId) => ofItem(s, itemId, "Pending");
export const workingRev = (s, itemId) => ofItem(s, itemId, "Working");

// ---------- effective dates ----------
// A release can carry a later effective date. Until then the previous revision is still the one
// people build and buy. The stored statuses do not change on that day, so ask these functions
// which revision applies, never the status alone.
let clock = { at: 0, day: "" };
/** Today as YYYY-MM-DD, remembered for a second because it is asked for thousands of times. */
export const todayIso = () => {
  const now = Date.now();
  if (Math.abs(now - clock.at) > 1000)
    clock = { at: now, day: new Date(now).toLocaleDateString("sv-SE") };
  return clock.day;
};
const wasReleased = (r) => r.status === "Released" || r.status === "Superseded";
/** First day a released revision applies. */
export const startsOn = (r) => r.effective || r.releasedAt?.slice(0, 10) || "";

/** The released revision that applies on a date, or undefined if none does yet. */
export function effectiveRev(s, itemId, date = todayIso()) {
  let best;
  for (const r of lookups(s).byItem.get(itemId) || []) {
    if (!wasReleased(r) || startsOn(r) > date) continue;
    if (!best || startsOn(r) >= startsOn(best)) best = r;
  }
  return best;
}
/** A released revision that has not taken effect yet. */
export function scheduledRev(s, itemId, date = todayIso()) {
  const r = releasedRev(s, itemId);
  return r && startsOn(r) > date ? r : undefined;
}
/** Released revisions that apply on the date or on any later day. */
export function revsFrom(s, itemId, date) {
  const now = effectiveRev(s, itemId, date);
  return (lookups(s).byItem.get(itemId) || []).filter(
    (r) => r === now || (wasReleased(r) && startsOn(r) > date),
  );
}
/** The status a person should read: a dated release says when it starts or stops applying. */
export function revStatus(s, r, date = todayIso()) {
  if (!r) return { text: "", tone: "" };
  if (r.status === "Released" && startsOn(r) > date)
    return { text: "Released, effective " + startsOn(r), tone: "scheduled", starts: startsOn(r) };
  if (r.status === "Superseded" && effectiveRev(s, r.itemId, date)?.id === r.id) {
    const next = (lookups(s).byItem.get(r.itemId) || [])
      .filter((x) => wasReleased(x) && startsOn(x) > date)
      .map(startsOn)
      .sort()[0];
    return { text: "Released, in use until " + next, tone: "released", ends: next };
  }
  return { text: r.status, tone: r.status.toLowerCase() };
}
/**
 * The revision everyone builds from today: the released one in effect, otherwise a release
 * waiting for its date, otherwise the working or pending draft.
 */
export const currentRev = (s, itemId) =>
  effectiveRev(s, itemId) ||
  releasedRev(s, itemId) ||
  workingRev(s, itemId) ||
  pendingRev(s, itemId);
export const isEditableRev = (r) =>
  !!r && (r.status === "Working" || r.status === "Pending");

// ---------- BOM ----------
export const bomOf = (s, revId) =>
  (lookups(s).lines.get(revId) || []).slice().sort((a, b) => a.find - b.find);

/** Multi-level tree from an item's current revision (or a given revision at the top). */
export function bomTree(s, itemId, opts = {}) {
  const { topRevId, maxDepth = 12 } = opts;
  const walk = (id, qty, extQty, depth, line, seen, revId) => {
    const rev = revId ? revById(s, revId) : currentRev(s, id);
    const node = {
      item: itemById(s, id),
      rev,
      qty,
      extQty,
      depth,
      line,
      children: [],
      cycle: seen.has(id),
    };
    if (
      !rev ||
      node.cycle ||
      depth >= maxDepth ||
      (!opts.engineering && isPurchased(s, id))
    )
      return node;
    const next = new Set(seen).add(id);
    node.children = bomOf(s, rev.id).map((l) =>
      walk(l.childItemId, l.qty, extQty * l.qty, depth + 1, l, next),
    );
    return node;
  };
  return walk(itemId, 1, 1, 0, null, new Set(), topRevId);
}

export function flattenTree(node, out = []) {
  out.push(node);
  node.children.forEach((c) => flattenTree(c, out));
  return out;
}

/** Rolled-up unit cost: own cost (assembly labour) plus children x qty. */
export function rolledCost(
  s,
  itemId,
  revId,
  memo = new Map(),
  seen = new Set(),
) {
  const key = revId || itemId;
  if (memo.has(key)) return memo.get(key);
  const rev = revId ? revById(s, revId) : currentRev(s, itemId);
  if (!rev || seen.has(itemId)) return 0;
  const next = new Set(seen).add(itemId);
  const kids = isPurchased(s, itemId) ? [] : bomOf(s, rev.id);
  const total =
    (Number(rev.cost) || 0) +
    kids.reduce(
      (sum, l) => sum + l.qty * rolledCost(s, l.childItemId, null, memo, next),
      0,
    );
  memo.set(key, total);
  return total;
}

/** Lowest-level parts and their total quantity for one top assembly. */
export function flatBom(s, itemId) {
  const totals = new Map();
  const walk = (node) => {
    if (!node.children.length && node.depth > 0)
      totals.set(node.item.id, (totals.get(node.item.id) || 0) + node.extQty);
    node.children.forEach(walk);
  };
  walk(bomTree(s, itemId));
  return [...totals.entries()]
    .map(([id, qty]) => ({
      item: itemById(s, id),
      rev: currentRev(s, id),
      qty,
    }))
    .sort((a, b) => a.item.number.localeCompare(b.item.number));
}

// ---------- where-used ----------
/** Parents whose current revision lists this item. Computed, never stored. */
export function whereUsed(s, itemId) {
  const out = [];
  for (const l of lookups(s).used.get(itemId) || []) {
    const parentRev = revById(s, l.parentRevId);
    if (!parentRev) continue;
    if (currentRev(s, parentRev.itemId)?.id !== parentRev.id) continue;
    out.push({
      item: itemById(s, parentRev.itemId),
      rev: parentRev,
      qty: l.qty,
      refDes: l.refDes,
    });
  }
  return out.sort((a, b) => a.item.number.localeCompare(b.item.number));
}

/** Released parents that use this item on the date or on any later day. */
export function usedFrom(s, itemId, date) {
  const out = [];
  for (const l of lookups(s).used.get(itemId) || []) {
    const rev = revById(s, l.parentRevId);
    if (!rev || !revsFrom(s, rev.itemId, date).includes(rev)) continue;
    const until = revsOf(s, rev.itemId)
      .filter((r) => wasReleased(r) && r !== rev && startsOn(r) > startsOn(rev) && startsOn(r) > date)
      .map(startsOn)
      .sort()[0];
    out.push({ item: itemById(s, rev.itemId), rev, qty: l.qty, until: until || "" });
  }
  return out.sort((a, b) => a.item.number.localeCompare(b.item.number));
}

export function whereUsedTree(s, itemId, depth = 0, seen = new Set()) {
  if (seen.has(itemId) || depth > 12) return [];
  const next = new Set(seen).add(itemId);
  return whereUsed(s, itemId).map((p) => ({
    ...p,
    depth,
    parents: whereUsedTree(s, p.item.id, depth + 1, next),
  }));
}

export function topAssembliesUsing(s, itemId) {
  const tops = new Set();
  const walk = (nodes) =>
    nodes.forEach((n) =>
      n.parents.length ? walk(n.parents) : tops.add(n.item.id),
    );
  walk(whereUsedTree(s, itemId));
  return [...tops];
}

// ---------- lifecycle rules ----------
const BLOCKED_IN_PRODUCTION = ["In Design", "Obsolete"];

export function lineWarning(parentRev, childRev) {
  if (!parentRev || !childRev) return null;
  if (
    parentRev.lifecycle === "Production" &&
    BLOCKED_IN_PRODUCTION.includes(childRev.lifecycle)
  )
    return {
      level: "error",
      text: `${childRev.lifecycle} part inside a Production assembly`,
    };
  if (
    parentRev.lifecycle === "Production" &&
    childRev.lifecycle === "Not for New Design"
  )
    return {
      level: "warn",
      text: "Not for New Design part in a Production assembly",
    };
  return null;
}

// ---------- sourcing ----------
export const amlOf = (s, itemId) => {
  const ix = lookups(s);
  return (ix.aml.get(itemId) || []).map((a) => {
    const part = ix.parts.get(a.mfrPartId);
    return { ...a, part, mfr: ix.mfrs.get(part?.mfrId) };
  });
};
export const avlOf = (s, mfrPartId) => {
  const ix = lookups(s);
  return (ix.offers.get(mfrPartId) || []).map((v) => ({ ...v, supplier: ix.sups.get(v.supplierId) }));
};

const PREFERENCE = { Primary: 0, Alternate: 1 };
/** Why a source cannot take a new order today, or "" when it can. */
export function sourceBlock(part, day = todayIso()) {
  if (!part) return "";
  if (part.lifecycle === "Obsolete" && !part.ltbDate) return part.mpn + " is obsolete";
  if (["EOL", "Obsolete"].includes(part.lifecycle) && part.ltbDate && part.ltbDate < day)
    return "The last-time-buy date for " + part.mpn + " passed on " + part.ltbDate;
  return "";
}
/**
 * The supplier offer the plan buys from. A planner's own choice wins. Otherwise take the primary
 * manufacturer part, then the lowest price, then the shortest lead time. Sources that no longer
 * accept orders are used only to show a price, and "blocked" says why.
 */
export function chooseOffer(s, itemId, picked, day = todayIso()) {
  const all = amlOf(s, itemId).flatMap((a) =>
    a.part
      ? avlOf(s, a.part.id).map((o) => ({ o, a, blocked: sourceBlock(a.part, day) }))
      : [],
  );
  const open = all.filter((x) => !x.blocked);
  const rank = (x, y) =>
    (PREFERENCE[x.a.preference] ?? 2) - (PREFERENCE[y.a.preference] ?? 2) ||
    x.o.unitPrice - y.o.unitPrice ||
    (x.o.leadTimeWeeks || 0) - (y.o.leadTimeWeeks || 0);
  const choice =
    open.find((x) => x.o.id === picked) ||
    open.slice().sort(rank)[0] ||
    all.find((x) => x.o.id === picked) ||
    all.slice().sort(rank)[0];
  return { offer: choice?.o, blocked: choice?.blocked || "" };
}

const SOLE_BY_DESIGN = ["ASIC", "PCB", "Mechanical", "Chassis"];

export function sourcingFlags(s, itemId) {
  const item = itemById(s, itemId);
  if (!item || categoryOf(item.category).make) return [];
  const list = amlOf(s, itemId);
  const flags = [];
  if (list.length === 0)
    flags.push({ level: "error", text: "No approved source" });
  if (list.length === 1)
    flags.push(
      SOLE_BY_DESIGN.includes(item.category)
        ? { level: "info", text: "Sole source by design" }
        : { level: "warn", text: "Single source" },
    );
  if (list.some((a) => ["EOL", "Obsolete"].includes(a.part?.lifecycle)))
    flags.push({ level: "error", text: "Manufacturer EOL" });
  else if (list.some((a) => a.part?.lifecycle === "NRND"))
    flags.push({ level: "warn", text: "Manufacturer NRND" });
  return flags;
}

// ---------- changes ----------
export const changeById = (s, id) => s.changes.find((c) => c.id === id);
export const changesForItem = (s, itemId) =>
  s.changes.filter((c) => c.affected.some((a) => a.itemId === itemId));

/** For an ECO: the revision each item will have on the day the ECO takes effect. */
export function afterReleaseRev(s, change, itemId) {
  const a = change.affected.find((x) => x.itemId === itemId);
  if (a) {
    const r = s.revisions.find(
      (x) =>
        x.itemId === itemId && x.ecoId === change.id && x.status === "Pending",
    );
    if (r) return r;
  }
  return (
    (change.type === "ECO" &&
      validDate(change.effectiveDate || "") &&
      effectiveRev(s, itemId, change.effectiveDate)) ||
    currentRev(s, itemId)
  );
}

// ---------- reference designators ----------
/** "U1-U3, C7" becomes ["U1","U2","U3","C7"]. Returns null when the text is not a designator list. */
export function designators(text) {
  const out = [];
  for (const bit of String(text || "").split(/[\s,;]+/).filter(Boolean)) {
    const m = /^([A-Za-z]+)(\d+)(?:-([A-Za-z]*)(\d+))?$/.exec(bit);
    if (!m) return null;
    const [, head, from, head2, to] = m;
    if (to === undefined) out.push(head.toUpperCase() + +from);
    else {
      if ((head2 && head2.toUpperCase() !== head.toUpperCase()) || +to < +from || to - from > 20000)
        return null;
      for (let n = +from; n <= +to; n++) out.push(head.toUpperCase() + n);
    }
  }
  return out;
}
const COUNTED = /^(ea|each|pc|pcs|piece|pieces|set|sets|unit|units|kit|kits)$/i;

/** Quantity and designator checks for one BOM. */
export function lineProblems(s, rev, change) {
  const errors = [],
    warnings = [],
    owner = new Map();
  for (const l of bomOf(s, rev.id)) {
    const child = change ? afterReleaseRev(s, change, l.childItemId) : currentRev(s, l.childItemId);
    const at = rev.itemId + " line " + l.childItemId;
    if (COUNTED.test(child?.uom || "") && !Number.isInteger(l.qty))
      errors.push(`${at}: ${l.qty} is not a whole number of ${child.uom}.`);
    const refs = designators(l.refDes);
    if (!refs?.length) continue;
    const twice = refs.filter((r, i) => refs.indexOf(r) !== i || owner.has(r));
    if (twice.length)
      errors.push(
        `${at}: ${[...new Set(twice)].slice(0, 5).join(", ")} is already used on this BOM${owner.has(twice[0]) ? " by " + owner.get(twice[0]) : ""}.`,
      );
    refs.forEach((r) => owner.has(r) || owner.set(r, l.childItemId));
    if (refs.length !== l.qty)
      warnings.push(`${at}: quantity ${l.qty} but ${refs.length} reference designator${refs.length === 1 ? "" : "s"}.`);
  }
  return { errors, warnings };
}

/** Rules checked before an ECO may release. Returns a list of plain-language problems. */
export function releaseProblems(s, change) {
  const problems = [];
  if (change.type !== "ECO") return ["Only an ECO can be released."];
  if (!change.affected.length) problems.push("The ECO has no affected items.");
  if (!change.effectiveDate)
    problems.push(
      "Set an effective date in the Summary. Planning needs to know when orders and builds switch.",
    );
  if (!change.disposition)
    problems.push(
      "Choose a disposition in the Summary: what happens to the old stock.",
    );
  if (change.effectiveDate && !validDate(change.effectiveDate))
    problems.push("The effective date is not a real date. Use YYYY-MM-DD.");
  const from = validDate(change.effectiveDate || "") ? change.effectiveDate : todayIso();
  const inEco = new Set(change.affected.map((a) => a.itemId));
  for (const a of change.affected) {
    const rev = afterReleaseRev(s, change, a.itemId);
    if (!rev || rev.status !== "Pending") {
      problems.push(`${a.itemId} has no pending revision in this ECO.`);
      continue;
    }
    if (!rev.description?.trim())
      problems.push(`${a.itemId} Rev ${rev.rev} has no description.`);
    // children of this item, as they will be on the effective date
    for (const l of bomOf(s, rev.id)) {
      const child = l.childItemId;
      if (!inEco.has(child) && !effectiveRev(s, child, from)) {
        const later = releasedRev(s, child);
        problems.push(
          later
            ? `${a.itemId} uses ${child}, whose first release takes effect on ${startsOn(later)}, after this ECO.`
            : `${a.itemId} uses ${child}, which has never been released. Add it to this ECO or release it first.`,
        );
        continue;
      }
      const childRev = afterReleaseRev(s, change, child);
      if (
        rev.lifecycle === "Production" &&
        childRev &&
        BLOCKED_IN_PRODUCTION.includes(childRev.lifecycle)
      )
        problems.push(
          `${a.itemId} will be Production but uses ${child}, which will be ${childRev.lifecycle}.`,
        );
    }
    problems.push(...lineProblems(s, rev, change).errors);
    // Assemblies outside the ECO that still use this item on or after the effective date,
    // including one that is only replaced later.
    if (BLOCKED_IN_PRODUCTION.includes(rev.lifecycle))
      for (const p of usedFrom(s, a.itemId, from)) {
        if (inEco.has(p.item.id) || p.rev.lifecycle !== "Production") continue;
        problems.push(
          `${a.itemId} will be ${rev.lifecycle} but Production assembly ${p.item.number} still uses it` +
            (p.until ? ` until ${p.until}.` : "."),
        );
      }
  }
  // a parent in the ECO that still lists a child which becomes Obsolete is caught above via its own BOM
  return problems;
}

/** Says so when a change starts before today, because releasing it changes the plan from that day. */
export function pastDates(s, change, day = todayIso()) {
  const past = (d) => validDate(d || "") && d < day;
  const own = (change.sites || []).filter((x) => !x.fromLot && past(x.date));
  // the ECO date still counts for every plant without a date of its own
  const shared = past(change.effectiveDate) && !(s.plants?.length && s.plants.every((p) => change.sites?.some((x) => x.plant === p.id)));
  const at = [
    ...(shared ? [`The effective date, ${change.effectiveDate},`] : []),
    ...own.map((x) => `The start date at ${s.plants?.find((p) => p.id === x.plant)?.name || x.plant}, ${x.date},`),
  ];
  return at.map((x) => `${x} has passed. Releasing now switches the plan from that day, not from today. ${change.status === "Draft" ? "Set a later date unless you mean to backdate it." : "To move it, recall the change and set a new date."}`);
}

/** Things a reviewer should know that do not stop a release. */
export function releaseWarnings(s, change) {
  if (change?.type !== "ECO") return [];
  const out = pastDates(s, change);
  for (const a of change.affected) {
    const rev = afterReleaseRev(s, change, a.itemId);
    if (!rev || rev.status !== "Pending") continue;
    out.push(...lineProblems(s, rev, change).warnings);
    const adds = (change.sourceEdits || []).some((e) => e.op === "add" && e.itemId === a.itemId);
    if (rev.lifecycle === "Production" && isPurchased(s, a.itemId) && !amlOf(s, a.itemId).length && !adds)
      out.push(`${a.itemId} will be Production with no approved source, so it cannot be bought.`);
  }
  return out;
}

export function diffBom(s, fromRevId, toRevId) {
  const from = fromRevId ? bomOf(s, fromRevId) : [];
  const to = toRevId ? bomOf(s, toRevId) : [];
  const keys = [
    ...new Set([
      ...from.map((l) => l.childItemId),
      ...to.map((l) => l.childItemId),
    ]),
  ];
  return keys
    .map((k) => {
      const f = from.find((l) => l.childItemId === k);
      const t = to.find((l) => l.childItemId === k);
      let type = "same";
      if (!f) type = "added";
      else if (!t) type = "removed";
      else if (f.qty !== t.qty || (f.refDes || "") !== (t.refDes || ""))
        type = "changed";
      return {
        childItemId: k,
        type,
        fromQty: f?.qty,
        toQty: t?.qty,
        fromRef: f?.refDes,
        toRef: t?.refDes,
        find: (t || f).find,
      };
    })
    .sort((a, b) => a.find - b.find);
}

const FIELD_LABELS = {
  description: "Description",
  lifecycle: "Lifecycle",
  cost: "Unit cost",
  uom: "Unit",
  leadTimeWeeks: "Lead time (weeks)",
};
export function diffAttrs(fromRev, toRev) {
  const out = [];
  for (const k of Object.keys(FIELD_LABELS)) {
    const a = fromRev?.[k];
    const b = toRev?.[k];
    if (String(a ?? "") !== String(b ?? ""))
      out.push({ field: FIELD_LABELS[k], from: a, to: b });
  }
  const keys = new Set([
    ...Object.keys(fromRev?.attrs || {}),
    ...Object.keys(toRev?.attrs || {}),
  ]);
  for (const k of keys) {
    const a = fromRev?.attrs?.[k];
    const b = toRev?.attrs?.[k];
    if (String(a ?? "") !== String(b ?? ""))
      out.push({ field: k, from: a, to: b });
  }
  return out;
}

export function approvalState(change) {
  if (!change.approvals.length) return "none";
  if (change.approvals.some((a) => a.decision === "Rejected"))
    return "rejected";
  if (change.approvals.every((a) => a.decision === "Approved"))
    return "approved";
  return "pending";
}

// ---------- permissions ----------
export const canEdit = (user) =>
  user && (user.role === "Engineer" || user.role === "Admin");
export const canApproveAs = (user, role) =>
  user &&
  (user.role === "Admin" ||
    (user.role === "Approver" && user.approvalRole === role));

/**
 * Separation of duties. Returns why this person should not sign this step, or "".
 * An Admin may continue in an emergency by giving a reason, which is kept with the signature.
 */
export function dutyConflict(change, user, role) {
  if (!change || !user) return "";
  const same = (id, name) => (id ? id === user.id : !!name && name === user.name);
  if (same(change.createdById, change.createdBy))
    return "You created this change, so someone else must approve it.";
  const other = change.approvals.find(
    (a) => a.role !== role && a.decision === "Approved" && same(a.signerId, a.by),
  );
  return other
    ? `You already signed for ${other.role}. Another person must sign for ${role}.`
    : "";
}

// ---------- CSV ----------
const esc = (v) => {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (rows) => rows.map((r) => r.map(esc).join(",")).join("\n");

/** "part number, qty, ref des" per line. Returns {lines, errors}. */
export function parseBomCsv(s, text, mapping = null) {
  const lines = [];
  const errors = [];
  const raw = text
    .trim()
    .split(/\r?\n/)
    .filter((x) => x.trim());
  const sep = raw[0]?.includes("\t") ? "\t" : ",";
  const key = (x) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
  let part = 0,
    quantity = 1,
    revision = -1,ref = 2,
    header = false;
  raw.forEach((line, i) => {
    try {
      const cells = columns(line, sep);
      if (!i) {
        const names = cells.map(key);
        const index = (...keys) => names.findIndex((n) => keys.includes(n));
        const q = index("quantity", "qty", "count");
        if (mapping) {
          part = +mapping.part;
          quantity = +mapping.quantity;
          ref = +mapping.ref;
          revision=Number(mapping.revision??-1)
          const active=[part,quantity,ref,revision].filter(v=>v!==-1)
          if(active.some(v=>!Number.isInteger(v)||v<0||v>=names.length)||new Set(active).size!==active.length)throw Error("Choose distinct CAD columns.")
          header = true;
          if (
            new Set([part, quantity, ref]).size !== 3 ||
            part < 0 ||
            quantity < 0
          )
            throw Error("Choose different columns.");
          return;
        }
        if (q >= 0) {
          header = true;
          quantity = q;
          revision=index("revision","rev","partrevision","componentrevision");
          part = index("part", "partnumber", "internalpartnumber", "boxyid");
          if (part < 0)
            part = index(
              "mpn",
              "manufacturerpartnumber",
              "manufacturerpartnumber1",
              "manufacturerpartno",
            );
          ref = index(
            "designator",
            "designators",
            "refdes",
            "referencedesignators",
            "reference",
            "ref",
            "componentreference",
          );
          return;
        }
      }
      const code = cells[part]?.toUpperCase();
      const ids = [
        ...new Set(
          s.items
            .filter(
              (x) =>
                x.id === code ||
                amlOf(s, x.id).some((a) => a.part?.mpn?.toUpperCase() === code),
            )
            .map((x) => x.id),
        ),
      ];
      if (!code || ids.length !== 1)
        throw Error("Unknown or ambiguous part " + (code || "(missing)"));
      if (lines.some((x) => x.childItemId === ids[0]))
        throw Error(
          "Duplicate part " +
            ids[0] +
            ". Consolidate quantities and references.",
        );
      const qty = Number(cells[quantity]);
      if (!Number.isFinite(qty) || qty <= 0) throw Error("Invalid quantity");
      lines.push({
        childItemId: ids[0],
        ...(cells[revision]?{cadRevision:cells[revision]}:{}),
        qty,
        refDes: header ? cells[ref] || "" : cells.slice(2).join(","),
      });
    } catch (e) {
      errors.push("Line " + (i + 1) + ": " + e.message);
    }
  });
  if (!lines.length && !errors.length) errors.push("No BOM rows found.");
  return { lines, errors };
}

// null means the value is hidden from this role (see access.js)
export const money = (n) =>
  n === null ? "Hidden" :
  (Number(n) || 0).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    // three decimals only for real sub-dollar prices, never for negative amounts
    minimumFractionDigits: n && Math.abs(n) < 1 ? 3 : 2,
    maximumFractionDigits: n && Math.abs(n) < 1 ? 3 : 2,
  });
export const shortDate = (iso) =>
  iso
    ? new Date(
        /^\d{4}-\d\d-\d\d$/.test(iso) ? iso + "T12:00:00" : iso,
      ).toLocaleDateString("en-CA", {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : "";
export const fileSize = (b) =>
  b > 1e6
    ? `${(b / 1e6).toFixed(1)} MB`
    : `${Math.max(1, Math.round(b / 1e3))} KB`;

// ---------- supply planning ----------
/** How many of itemId go into one unit of topId, through every level of the released BOMs. */
export function qtyPer(s, topId, itemId) {
  let total = 0;
  const walk = (n) => {
    if (n.depth > 0 && n.item.id === itemId) total += n.extQty;
    n.children.forEach(walk);
  };
  walk(bomTree(s, topId));
  return total;
}

// Per-unit quantities of every part in every planned build, worked out once per
// state and shared by all parts. Without it each part re-walked every BOM, which
// took minutes at a few thousand parts. apply() calls touch() around each change,
// and the signature below catches a state edited in place, so a stale index is
// never served.
let epoch = 0;
export const touch = () => {
  epoch += 1;
  forget();
};
const planCache = new WeakMap();
const NO_BOM_NEEDED = ["Software", "Document"];

/** Add what one change scraps to a map of cuts. The earliest date wins. */
export function addScrap(cuts, s, c) {
  const faulty = faultyAt(s, c);
  const scrapped = /^scrap/i.test(c.disposition || "")
    ? c.affected.filter((a) => a.fromRev !== null).map((a) => a.itemId)
    : [];
  for (const id of new Set([...scrapped, ...faulty])) {
    const had = cuts.get(id);
    cuts.set(id, {
      date: had && had.date < c.effectiveDate ? had.date : c.effectiveDate,
      faulty: had?.faulty || (faulty.includes(id) ? c.id : ""),
    });
  }
}

/**
 * Stock of an item that a released change will scrap, keyed by item: the cutover date from which
 * new builds may no longer use it. Changes already in effect are left out, because their scrap
 * has left the stock count. Each entry is { date, faulty }, where faulty is the ECO that calls the part
 * faulty, so its service reserve is scrapped too. See faulty.js.
 */
export function scrapCuts(s, day = todayIso()) {
  const cuts = new Map();
  for (const c of s.changes || []) {
    if (c.type !== "ECO" || c.status !== "Released") continue;
    if (!(c.effectiveDate > day) && !c.simulated) continue;
    addScrap(cuts, s, c);
  }
  return cuts;
}

/**
 * Orders placed from a purchase request that the ERP has not reported yet. They count as supply so
 * nobody buys twice. Any later on-order update for the part closes them (see followup.js).
 */
export const placedOrders = (s, itemId) =>
  (s.requisitions || [])
    .filter((r) => r.item === itemId && r.status === "Ordered" && r.arrival && !r.confirmedAt)
    .map((r) => ({ date: r.arrival, qty: r.qty, line: r.po || r.id, request: r.id }));

/**
 * Demand for one part, with the stock a change scraps taken out on the day it goes. `rows` are what
 * builds need: { date, buildDate, need }. `cut` comes from scrapCuts(). The supply plan and the
 * 18-month forecast both use this, so they treat scrap the same way.
 */
export function withScrap(st, cut, rows, extra = []) {
  const demands = [...rows, ...extra];
  if (!cut) return { lost: 0, scrapDate: "", scrapTerms: undefined, demands };
  const before = rows.filter((r) => r.buildDate < cut.date).reduce((n, r) => n + r.need, 0);
  const lost = scrapLeft(st.onHand || 0, before, cut.faulty ? 0 : st.service);
  const after = rows.filter((r) => r.buildDate >= cut.date && r.need > 0).map((r) => r.date).sort();
  const from = after[0] || cut.date;
  if (lost) demands.push({ need: lost, scrap: true, date: from });
  return {
    lost,
    scrapDate: lost ? from : "",
    scrapTerms: {
      from,
      later: after.length > 0 || extra.some((r) => r.need > 0 && r.date >= cut.date),
      faulty: !!cut.faulty,
      safety: st.safety || 0,
      service: st.service || 0,
    },
    demands,
  };
}

/** Stock figures for one item with every open receipt in one list. */
export function stockOf(s, itemId) {
  const st = (s.stock || {})[itemId] || { onHand: 0, onOrder: 0 };
  const placed = placedOrders(s, itemId);
  return placed.length ? { ...st, deliveries: [...openReceipts(st), ...placed] } : st;
}

const planIndex = (s) => during("plan", s, () => findPlan(s));
function findPlan(s) {
  const sign =
    epoch +
    "|" +
    todayIso() +
    "|" +
    s.revisions.length +
    "|" +
    s.bomLines.length +
    "|" +
    s.items.length +
    "|" +
    JSON.stringify(s.buildPlan || []);
  const hit = planCache.get(s);
  // Only stock the plan read while it was worked out can change it. Checking that short list instead of
  // every assembly in the library matters, because this runs once for each part asked for.
  if (hit && hit.sign === sign && [...hit.read].every(([id, was]) => JSON.stringify(stockOf(s, id)) === was)) return hit;
  const read = new Map();
  const day = todayIso();
  const items = new Map(s.items.map((i) => [i.id, i]));
  const make = (id) => {
    const i = items.get(id);
    return !!i && categoryOf(i.category).make;
  };
  const cuts = scrapCuts(s, day);
  // One set of revisions per build date. The finished build's date picks the revision at every
  // level, so a cutover date always means "finished builds from this day on".
  const views = new Map();
  const view = (date) => {
    if (!views.has(date)) {
      const known = new Map();
      const plan = dated(s, date);
      if (plan !== s) for (const r of plan.revisions) known.set(r.itemId, r);
      views.set(date, (id) => {
        if (plan === s && !known.has(id)) known.set(id, currentRev(s, id));
        return known.get(id);
      });
    }
    return views.get(date);
  };
  const builds = (s.buildPlan || []).map((b) => ({ ...b, date: b.date || "" }));
  const { demand, orders, gaps } = explode({
    builds,
    revisionOf: (b, id) => view(b.date)(id),
    linesOf: (rev) => lookups(s).lines.get(rev.id) || [],
    made: make,
    leadWeeks: (id, rev) => Number(rev?.leadTimeWeeks) || 0,
    stockOf: (id) => {
      const st = stockOf(s, id);
      read.set(id, JSON.stringify(st));
      return {
        onHand: st.onHand || 0,
        safety: st.safety || 0,
        service: st.service || 0,
        receipts: openReceipts(st).filter((r) => validDate(r.date) && r.date >= day),
        scrapFrom: cuts.get(id)?.date,
        scrapAll: !!cuts.get(id)?.faulty,
      };
    },
  });
  // an assembly with an empty BOM hides its demand just as an unreleased one does
  const empty = new Set();
  for (const [id, rows] of orders)
    for (const o of rows) {
      const rev = view(o.build.date)(id),
        key = id + "|" + o.build.itemId + "|" + o.build.date;
      if (!rev || empty.has(key) || NO_BOM_NEEDED.includes(items.get(id)?.category)) continue;
      if ((lookups(s).lines.get(rev.id) || []).length) continue;
      empty.add(key);
      gaps.push({ itemId: id, build: o.build, reason: "The released BOM has no lines" });
    }
  const made = {
    sign,
    read,
    demand,
    orders,
    gaps,
    cuts,
    item: (id) => items.get(id),
    rev: (b) => view(b.date)(b.itemId),
  };
  planCache.set(s, made);
  return made;
}

/** Assemblies the plan could not look inside, so demand for their parts is missing. */
export const planGaps = (s) =>
  plannedByPlant(s)
    ? companyGaps(s, epoch)
    : planIndex(s).gaps.map((g) => ({
        itemId: g.itemId,
        product: g.build.itemId,
        date: g.build.date,
        reason: g.reason,
      }));

/** Planned builds of one made item: what is needed, what stock covers, what to start and when. */
export const plannedBuilds = (s, itemId) =>
  plannedByPlant(s)
    ? companyBuilds(s, itemId, epoch)
    : (planIndex(s).orders.get(itemId) || []).map(({ build, ...o }) => ({ ...o, product: build.itemId, buildDate: build.date }));

/**
 * Demand, stock and the buy that covers the gap for one part.
 *
 * Each byProduct row is one build. "date" is when the part must be on hand, which is before the
 * finished build date by the build time of every level above it. "need" is what is left to make
 * after subassembly stock is used, so it can be lower than builds x per.
 *
 * With more than one plant the answer is the sum of the plants, with each plant's own position in
 * `plants`. See companyPosition() in plantview.js.
 */
export function supplyPosition(s, itemId, extraDemand = []) {
  if (plannedByPlant(s)) return companyPosition(s, itemId, extraDemand, epoch);
  const plan = planIndex(s);
  const byProduct = (plan.demand.get(itemId) || [])
    .map((r) => ({
      item: plan.item(r.build.itemId),
      rev: plan.rev(r.build),
      date: r.date,
      buildDate: r.build.date,
      builds: r.build.qty,
      per: r.per,
      need: r.need,
      covered: Math.max(0, r.per * r.build.qty - r.need),
    }))
    .filter((r) => r.per > 0);
  const gross = [...byProduct, ...extraDemand].reduce((a, r) => a + r.need, 0);
  const st = stockOf(s, itemId);
  const { offer, blocked } = chooseOffer(s, itemId, st.offer);
  const moq = offer?.moq || 1,
    lead = offer?.leadTimeWeeks || 0,
    pack = offer?.pack || 1;
  // a change that scraps this part removes whatever the earlier builds leave behind
  const cut = plan.cuts.get(itemId);
  const { lost, scrapDate, scrapTerms, demands } = withScrap(st, cut, byProduct, extraDemand);
  const projection = schedule(scrapTerms ? { ...st, scrapTerms } : st, demands, lead);
  const { net } = projection;
  const roundBuy = (n) => orderQty(n, moq, pack);
  // Orders already placed from a purchase request are a decision made. If they land late the part
  // stays short and shows as an expedite, but the plan does not ask for the same units again.
  const ordered = (s.requisitions || [])
    .filter((r) => r.item === itemId && r.status === "Ordered" && r.arrival)
    .map((r) => String(r.po || "").toUpperCase());
  const sameOrder = (line) =>
    ordered.some((po) => po && (line === po || line.startsWith(po + "-") || line.startsWith(po + "/")));
  const onTheWay = projection.firstGap
    ? projection.confirmed
        .filter((r) => r.date > projection.firstGap && (r.request || sameOrder(String(r.line || "").toUpperCase())))
        .reduce((n, r) => n + r.qty, 0)
    : 0;
  const wanted = roundBuy(Math.max(0, net - onTheWay));
  const buy = blocked ? 0 : wanted;
  // Compare a new buy with a receipt pulled forward to the first gap.
  const purchasesAfterRush = roundBuy(
    Math.max(0, projection.reserve - projection.balance),
  );
  const expedite = Math.max(0, net - purchasesAfterRush);
  let pending = expedite;
  const moves = [];
  for (const receipt of projection.confirmed
    .slice()
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))) {
    if (!pending || !(receipt.date > projection.firstGap)) continue;
    const qty = Math.min(pending, receipt.qty);
    moves.push({ ...receipt, qty });
    pending -= qty;
  }
  return {
    offer,
    pack,
    ...projection,
    expedite,
    purchasesAfterRush: blocked ? 0 : purchasesAfterRush,
    moves,
    byProduct,
    gross,
    onHand: st.onHand,
    net,
    moq,
    lead,
    buy,
    // The plan needs this many but no approved source will take the order.
    blocked: blocked && wanted ? blocked : "",
    uncovered: blocked ? wanted : 0,
    scrapped: lost,
    scrapDate,
    scrapTerms,
    faulty: cut?.faulty || "", // the ECO that scraps this part as faulty
    onTheWay,
    surplus: Math.max(0, projection.balance - projection.service),
    excess: Math.max(0, projection.balance - projection.reserve),
  };
}

/**
 * A position grouped by finished build date: what the builds of that day need, the first day the
 * part must be on hand, the balance once that need is met, and the last day to order for it.
 * With several plants, ask for one plant at a time: byBuild(p.plants[0]).
 */
export function byBuild(p) {
  const days = new Map();
  for (const r of p.byProduct) {
    if (!days.has(r.buildDate)) days.set(r.buildDate, { date: r.buildDate, need: 0, needBy: "", last: "" });
    const d = days.get(r.buildDate);
    d.need += r.need;
    if (r.need > 0 || !d.needBy) {
      if (!d.needBy || r.date < d.needBy) d.needBy = r.date;
      if (r.date > d.last) d.last = r.date;
    }
  }
  return [...days.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => {
      const upto = p.timeline.filter((t) => t.date <= d.last);
      const balance = upto.length ? upto.at(-1).balance : p.onHand;
      return {
        ...d,
        balance,
        short: d.need > 0 && balance < keepOn(p.scrapTerms, d.last, p.reserve),
        orderBy: d.needBy && p.lead > 0 ? shiftDate(d.needBy, -7 * p.lead) : "",
      };
    });
}

/** The last-time-buy deadline for a part whose manufacturer is stopping it, if one is recorded. */
export function lastTimeBuy(s, itemId, today = new Date()) {
  const part = amlOf(s, itemId)
    .map((a) => a.part)
    .find((p) => ["EOL", "Obsolete"].includes(p?.lifecycle) && p.ltbDate);
  if (!part) return null;
  const days = Math.ceil(
    (Date.parse(part.ltbDate + "T23:59:59") - today.getTime()) / 864e5,
  );
  return { date: part.ltbDate, days, passed: days < 0, mpn: part.mpn };
}

export const isPurchased = (s, itemId) => {
  const i = itemById(s, itemId);
  return !!i && !categoryOf(i.category).make;
};

export function dated(s, date) {
  if (!date) return s;
  const best = new Map();
  for (const r of s.revisions) {
    if (!["Released", "Superseded"].includes(r.status)) continue;
    const start = r.effective || r.releasedAt?.slice(0, 10) || "";
    if (start > date) continue;
    const prev = best.get(r.itemId);
    if (!prev || start >= prev.start) best.set(r.itemId, { start, r });
  }
  return {
    ...s,
    revisions: Array.from(best.values(), (x) => ({
      ...x.r,
      status: "Released",
    })),
  };
}
export function checkTree(s, r, stop, path = []) {
  if (path.includes(r.itemId))
    stop("BOM loop: " + [...path, r.itemId].join(" / "));
  const ids = new Set();
  for (const line of bomOf(s, r.id)) {
    const id = line.childItemId;
    if (
      !Number.isFinite(line.qty) ||
      (line.qty <= 0 &&
        !(
          line.qty === 0 &&
          line.refDes === "REF" &&
          itemById(s, id)?.category === "Document"
        ))
    )
      stop(id + " needs a positive quantity.");
    if (ids.has(id)) stop(id + " is already on this BOM.");
    ids.add(id);
    const p = pendingRev(s, id),
      child = p && p.ecoId === r.ecoId ? p : currentRev(s, id);
    if (!child) stop("Missing part " + id);
    checkTree(s, child, stop, [...path, r.itemId]);
    // a release waiting for its date must not close a loop when it takes effect
    const later = child !== p && scheduledRev(s, id);
    if (later && later !== child) checkTree(s, later, stop, [...path, r.itemId]);
  }
}
export function packet(s, c) {
  return {
    order: c.id,
    effective: c.effectiveDate,
    disposition: c.disposition,
    ...packetSites(s, c),
    items: c.affected.map((a) => {
      const r = s.revisions.find(
        (x) =>
          x.itemId === a.itemId && x.rev === a.toRev && x.status !== "Pending",
      );
      if (!r) return { id: a.itemId, missing: true };
      return {
        id: a.itemId,
        rev: r.rev,
        description: r.description,
        uom: r.uom,
        lifecycle: r.lifecycle,
        lines: bomOf(s, r.id).map((l) => ({
          part: l.childItemId,
          qty: l.qty,
          ref: l.refDes,
        })),
        ...packetExtras(s, a, r, { bomOf, amlOf, avlOf, itemById, isPurchased }),
      };
    }),
  };
}
