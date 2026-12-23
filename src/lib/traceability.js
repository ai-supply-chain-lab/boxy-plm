// Serial, lot and as-built records: what went into each unit we built, where the unit is now, and
// which units a bad lot reached. Stock quantities stay in the ERP; nothing here changes them.
//
// New state, all optional: traceRules, traceLots, builtUnits, recalls, warrantyClaims, seq.trace.
import { visible } from "./access.js";
import { today } from "./controls.js";
import { validDate } from "./exchange.js";
import { parseCsv } from "./migrate.js";
import { bomOf, canEdit, categoryOf, dated, itemById } from "./rules.js";

// ---------- what gets tracked ----------
export const TRACKING = { serial: "One by one (serial)", lot: "By lot", none: "Not tracked" };
const BY_CATEGORY = { "Top assembly": "serial", "Card assembly": "serial", Passive: "none", Mechanical: "none", Software: "none", Document: "none" };
/** Boards and products carry a serial, chips and other bought parts a lot. Small parts are not tracked unless you say so. */
export const trackingOf = (s, itemId) => s.traceRules?.[itemId] || BY_CATEGORY[itemById(s, itemId)?.category] || "lot";

// ---------- lookups ----------
export const activeParts = (unit) => unit.parts.filter((p) => !p.off);
export const unitById = (s, id) => (s.builtUnits || []).find((u) => u.id === id);
export const lotById = (s, id) => (s.traceLots || []).find((l) => l.id === id);
const same = (a, b) => String(a).trim().toUpperCase() === String(b).trim().toUpperCase();
export const findUnit = (s, itemId, serial) => (s.builtUnits || []).find((u) => u.itemId === itemId && same(u.serial, serial));
export const findLot = (s, itemId, lotNo) => (s.traceLots || []).find((l) => l.itemId === itemId && same(l.lotNo, lotNo));

/** Units taken from each lot, counting parts later removed: they came out of the lot all the same. */
export function lotUse(s) {
  const used = new Map();
  for (const u of s.builtUnits || []) for (const p of u.parts) if (p.lotId) used.set(p.lotId, (used.get(p.lotId) || 0) + p.qty);
  return used;
}
/** child unit id -> the unit it is fitted in now */
export function parentsOf(s) {
  const map = new Map();
  for (const u of s.builtUnits || []) for (const p of activeParts(u)) if (p.unitId) map.set(p.unitId, u);
  return map;
}
/** The chain from this unit up to the product it is inside: [unit, card's workstation, ...]. */
export function chainUp(unit, parents) {
  const chain = [unit];
  for (let next = parents.get(unit.id); next && !chain.includes(next); next = parents.get(next.id)) chain.push(next);
  return chain;
}

/** Compare what was recorded with what the BOM of the built revision calls for. */
export function coverage(s, unit) {
  const out = [];
  if (!categoryOf(itemById(s, unit.itemId)?.category).make) return out;
  for (const l of bomOf(s, unit.revId)) {
    const track = trackingOf(s, l.childItemId);
    const rows = activeParts(unit).filter((p) => (p.insteadOf || p.itemId) === l.childItemId);
    const have = rows.reduce((n, p) => n + p.qty, 0);
    out.push({ itemId: l.childItemId, need: l.qty, have, track, refDes: l.refDes, missing: track === "none" ? 0 : Math.max(0, l.qty - have) });
  }
  return out;
}

// ---------- recall ----------
/**
 * Which units does a problem reach? Two levels, and the difference matters:
 *   confirmed - the as-built record says the part or lot is inside.
 *   possible  - the BOM calls for the part but nobody recorded which lot was used, so it cannot be ruled out.
 * Results are grouped by the product to find in the field: a bad chip on a card in a workstation points to the workstation.
 */
export function recallScope(s, { itemId, lotIds = [], from = "", to = "" }) {
  const units = s.builtUnits || [];
  const parents = parentsOf(s);
  const lots = lotIds.map((id) => lotById(s, id)).filter(Boolean);
  const earliest = lots.length ? lots.map((l) => l.received).sort()[0] : "";
  const found = new Map();
  const hit = (unit, level, why) => {
    const chain = chainUp(unit, parents);
    const root = chain[chain.length - 1];
    const row = found.get(root.id) || { unit: root, level: "possible", reasons: [] };
    if (level === "confirmed") row.level = "confirmed";
    row.reasons.push({ level, why, path: chain.slice(0, -1).reverse().map((u) => u.serial) });
    found.set(root.id, row);
  };
  for (const u of units) {
    if ((from && u.builtOn < from) || (to && u.builtOn > to)) continue;
    if (u.itemId === itemId && !lots.length) {
      hit(u, "confirmed", "This is " + itemId + " serial " + u.serial);
      continue;
    }
    const rows = activeParts(u).filter((p) => p.itemId === itemId);
    if (lots.length) {
      const bad = rows.filter((p) => lotIds.includes(p.lotId));
      if (bad.length) {
        hit(u, "confirmed", bad.map((p) => p.qty + " x " + itemId + " from lot " + lotById(s, p.lotId).lotNo).join(", "));
        continue;
      }
    } else if (rows.some((p) => !p.unitId)) {
      hit(u, "confirmed", "Contains " + itemId);
      continue;
    }
    const line = bomOf(s, u.revId).find((l) => l.childItemId === itemId);
    if (!line || !categoryOf(itemById(s, u.itemId)?.category).make) continue;
    const known = activeParts(u).filter((p) => (p.insteadOf || p.itemId) === itemId).reduce((n, p) => n + p.qty, 0);
    if (known >= line.qty) continue;
    // a unit finished before the lot arrived cannot hold it, unless a later repair says so (caught above)
    if (earliest && u.builtOn < earliest) continue;
    hit(u, "possible", "Rev " + u.rev + " uses " + line.qty + " x " + itemId + ", but the lot was recorded for " + known);
  }
  const rows = [...found.values()].sort((a, b) => (a.level === b.level ? a.unit.serial.localeCompare(b.unit.serial, "en", { numeric: true }) : a.level === "confirmed" ? -1 : 1));
  return {
    rows,
    confirmed: rows.filter((r) => r.level === "confirmed").length,
    possible: rows.filter((r) => r.level === "possible").length,
    total: units.filter((u) => !parents.has(u.id)).length,
  };
}
const scopeOf = (r) => ({ itemId: r.itemId, lotIds: r.lotIds, from: r.from, to: r.to });
/** Units recorded or repaired since the recall opened that now match it too. */
export const recallNew = (s, r) => (r.state === "Closed" ? [] : recallScope(s, scopeOf(r)).rows.filter((x) => !r.units.some((u) => u.unitId === x.unit.id) && (r.withPossible || x.level === "confirmed")));
export const openRecallFor = (s, unitIds) => (s.recalls || []).find((r) => r.state !== "Closed" && r.units.some((u) => unitIds.includes(u.unitId) && !u.result));

export const RECALL_RESULTS = ["Repaired", "Replaced", "Returned and refunded", "Scrapped", "Inspected, not affected", "Customer cannot be reached"];
export const CLAIM_RESULTS = ["Repaired", "Replaced", "No fault found", "Rejected"];
export const UNIT_STATES = ["In stock", "Installed", "Shipped", "Returned", "Scrapped"];

/** Everything inside a unit, down through the units fitted in it. */
export function contentsOf(s, unit, depth = 0, seen = new Set()) {
  if (seen.has(unit.id) || depth > 12) return [];
  seen.add(unit.id);
  return unit.parts.flatMap((p) => {
    const child = p.unitId && unitById(s, p.unitId);
    return [{ part: p, unit, depth, child }, ...(child && !p.off ? contentsOf(s, child, depth + 1, seen) : [])];
  });
}
/** Lots that failed units have in common, against how often units with that lot fail at all. */
export function claimPatterns(s) {
  const failed = new Set((s.warrantyClaims || []).filter((c) => !["No fault found", "Rejected"].includes(c.result)).map((c) => c.unitId));
  const fielded = (s.builtUnits || []).filter((u) => u.shippedOn);
  const lots = new Map();
  for (const u of fielded) {
    // removed parts count too: a chip swapped in a repair is the likeliest cause
    const inside = new Set(contentsOf(s, u).map((x) => x.part.lotId).filter(Boolean));
    for (const id of inside) {
      const row = lots.get(id) || { lotId: id, units: 0, failed: 0 };
      row.units++;
      if (failed.has(u.id)) row.failed++;
      lots.set(id, row);
    }
  }
  const base = fielded.length ? fielded.filter((u) => failed.has(u.id)).length / fielded.length : 0;
  return {
    failed: failed.size,
    fielded: fielded.length,
    rows: [...lots.values()].map((r) => ({ ...r, rate: r.failed / r.units })).filter((r) => r.failed > 1 && r.rate > base).sort((a, b) => b.rate - a.rate || b.failed - a.failed),
  };
}

export function addMonths(date, months) {
  const [y, m, d] = date.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0));
  return new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), Math.min(d, last.getUTCDate()))).toISOString().slice(0, 10);
}

/** The revision in force on a day. Building another one is allowed, but needs a note saying why. */
export const revOn = (s, itemId, day) => dated(s, day).revisions.find((r) => r.itemId === itemId);
export const buildableRevs = (s, itemId) => s.revisions.filter((r) => r.itemId === itemId && r.releasedAt);

// ---------- reading files ----------
const flat = (x) => String(x).toLowerCase().replace(/[^a-z0-9]/g, "");
const HEADS = {
  lots: {
    itemId: ["partnumber", "part", "item"], lotNo: ["lot", "lotnumber", "lotno", "batch"], qty: ["quantity", "qty"], received: ["received", "receivedon", "date"],
    supplier: ["supplier"], mpn: ["mpn", "manufacturerpartnumber"], dateCode: ["datecode"],
  },
  builds: {
    itemId: ["partnumber", "part", "item", "product"], serial: ["serial", "serialnumber", "unitserial"], rev: ["revision", "rev"], builtOn: ["builton", "built", "date", "builddate"], workOrder: ["workorder", "wo"],
    part: ["component", "componentpart", "componentpartnumber"], lot: ["componentlot", "lot"], childSerial: ["componentserial"], qty: ["quantity", "qty"], insteadOf: ["insteadof"], note: ["note"],
  },
};
const read = (text, kind, needed) => {
  const { headers, rows } = parseCsv(text);
  const at = Object.fromEntries(Object.entries(HEADS[kind]).map(([k, names]) => [k, headers.findIndex((h) => names.includes(flat(h)))]));
  const gone = needed.filter((k) => at[k[0]] < 0);
  if (gone.length) throw Error("The file needs these columns: " + gone.map((k) => k[1]).join(", ") + ".");
  return rows.map((r, i) => ({ line: i + 2, ...Object.fromEntries(Object.entries(at).map(([k, j]) => [k, j < 0 ? "" : String(r[j] ?? "").trim()])) }));
};
export const readLots = (text) =>
  read(text, "lots", [["itemId", "Part number"], ["lotNo", "Lot"], ["qty", "Quantity"], ["received", "Received"]]).map((r) => ({ ...r, qty: Number(r.qty) }));
/** One line per component. Lines with the same part number and serial make one unit. */
export function readBuilds(text) {
  const units = new Map();
  for (const r of read(text, "builds", [["itemId", "Part number"], ["serial", "Serial"], ["rev", "Revision"], ["builtOn", "Built on"]])) {
    const key = r.itemId.toUpperCase() + "|" + r.serial.toUpperCase();
    const u = units.get(key) || { line: r.line, itemId: r.itemId, serial: r.serial, rev: r.rev, builtOn: r.builtOn, workOrder: r.workOrder, note: r.note, parts: [] };
    if (u.rev !== r.rev || u.builtOn !== r.builtOn) throw Error("Line " + r.line + ": serial " + r.serial + " has two different revisions or build dates.");
    if (r.part) u.parts.push({ itemId: r.part, lotNo: r.lot, serial: r.childSerial, qty: r.qty === "" ? 1 : Number(r.qty), insteadOf: r.insteadOf, note: r.note });
    units.set(key, u);
  }
  return [...units.values()];
}

// ---------- actions ----------
export const TRACE_KINDS = ["traceRule", "lotReceive", "lotStatus", "buildRecord", "unitShip", "unitStatus", "unitSwap", "traceImport", "recallOpen", "recallAdd", "recallNotify", "recallResolve", "recallClose", "claimOpen", "claimClose"];

/** `clock` is only passed for sample data, so the invented history gets fixed dates. */
export function traceOps(s, u, { kind, id, fields: f = {} }, fail, log, clock = { at: () => new Date().toISOString(), today }) {
  const { at } = clock;
  const refuse = fail;
  let line = 0; // the line of an imported file, so a refusal can name it
  fail = (message) => refuse((line ? "Line " + line + ": " : "") + message);
  const next = (prefix) => prefix + (s.seq.trace = (s.seq.trace || 0) + 1);
  const quality = (what) => {
    if (u.role !== "Admin" && u.approvalRole !== "Quality") fail("Quality or Admin " + what + ".");
  };
  const see = (itemId) => {
    if (!visible(s, u, itemId)) fail(itemId + " is a restricted product. Ask an Admin for access.");
  };
  const text = (x, name, max = 80) => {
    const v = String(x ?? "").trim();
    if (name && !v) fail("Enter " + name + ".");
    if (v.length > max) fail("Keep " + (name || "the text") + " under " + max + " characters.");
    return v;
  };
  const day = (x, name) => {
    if (!validDate(x)) fail("Enter " + name + ".");
    if (x > clock.today()) fail("Check " + name + ". It is in the future.");
    return x;
  };
  const whole = (n, name) => {
    if (!Number.isSafeInteger(n) || n < 1) fail("Enter a whole number above zero for " + name + ".");
    return n;
  };
  const theUnit = (unitId) => {
    const unit = unitById(s, unitId) || fail("Unit not found.");
    see(unit.itemId);
    return unit;
  };
  const note = (row, message) => row.log.unshift({ at: at(), by: u.name, text: message });
  const lots = (s.traceLots ??= []);
  const units = (s.builtUnits ??= []);

  /** Check one lot against a need and hand it back. `used` is shared so a batch is counted as it goes. */
  const takeLot = (lotId, itemId, qty, on, used) => {
    const lot = lotById(s, lotId);
    if (!lot || lot.itemId !== itemId) fail("Choose a lot of " + itemId + ".");
    if (lot.state !== "Available") fail("Lot " + lot.lotNo + " is quarantined. It cannot go into a unit.");
    if (lot.received > on) fail("Lot " + lot.lotNo + " arrived on " + lot.received + ", after this date.");
    const left = lot.qty - (used.get(lotId) || 0);
    if (qty > left) fail("Lot " + lot.lotNo + " has " + left + " left. This needs " + qty + ".");
    used.set(lotId, (used.get(lotId) || 0) + qty);
  };
  const takeUnit = (child, itemId, on, host, parents) => {
    if (!child || child.itemId !== itemId) fail("No " + itemId + " unit with this serial is on record. Record it first.");
    see(child.itemId);
    if (parents.has(child.id)) fail(child.serial + " is already fitted in " + parents.get(child.id).serial + ".");
    if (!["In stock", "Returned"].includes(child.state)) fail(child.serial + " is " + child.state.toLowerCase() + ". Only a unit in stock can be fitted.");
    if (child.builtOn > on) fail(child.serial + " was built after this date.");
    if (openRecallFor(s, [child.id])) fail(child.serial + " is on an open recall.");
    if (contentsOf(s, child).some((x) => x.child?.id === host.id) || child.id === host.id) fail("A unit cannot contain itself.");
    child.state = "Installed";
    parents.set(child.id, host);
    note(child, "Fitted in " + host.itemId + " serial " + host.serial);
  };
  /** Why this unit may not leave the building, or nothing. */
  const mustNotShip = (unit) => {
    const inside = contentsOf(s, unit).filter((x) => !x.part.off);
    const held = inside.map((x) => x.part.lotId && lotById(s, x.part.lotId)).find((l) => l?.state === "Quarantined");
    if (held) fail(unit.serial + " contains quarantined lot " + held.lotNo + ". Replace the part or release the lot first.");
    const open = openRecallFor(s, [unit.id, ...inside.map((x) => x.part.unitId).filter(Boolean)]);
    if (open) fail(unit.serial + " is on open recall " + open.id + ".");
  };
  const bomLineFor = (host, itemId, insteadOf, why) => {
    const line = bomOf(s, host.revId).find((l) => l.childItemId === (insteadOf || itemId));
    if (!line) fail(itemId + " is not on the BOM of " + host.itemId + " Rev " + host.rev + ". Say which part it replaces.");
    if (insteadOf && !(s.alternates || []).some((a) => a.itemId === insteadOf && a.altItemId === itemId && a.status === "Approved") && !why)
      fail(itemId + " is not an approved alternate for " + insteadOf + ". Write down the deviation or change order that allowed it.");
    return line;
  };

  const record = (b, used, parents) => {
    const item = itemById(s, b.itemId) || fail("Unknown part " + b.itemId + ".");
    see(item.id);
    if (trackingOf(s, item.id) !== "serial") fail(item.id + " is not tracked by serial. Change its tracking rule first.");
    const serial = text(b.serial, "a serial number", 60);
    if (findUnit(s, item.id, serial)) fail(item.id + " serial " + serial + " is already on record.");
    const on = day(b.builtOn, "the build date");
    const rev = buildableRevs(s, item.id).find((r) => r.id === b.revId || r.rev === b.rev) || fail("Choose a released revision of " + item.id + ".");
    const why = text(b.note, "", 300);
    const live = revOn(s, item.id, on);
    if (live?.id !== rev.id && !why) fail("Rev " + rev.rev + " was not the revision in force on " + on + (live ? " (that was Rev " + live.rev + ")" : "") + ". Add a note saying why it was built.");
    const unit = { id: next("bu"), serial, itemId: item.id, revId: rev.id, rev: rev.rev, builtOn: on, workOrder: text(b.workOrder, "", 60), note: why, state: "In stock", customer: "", shippedOn: "", warrantyEnd: "", parts: [], log: [] };
    units.push(unit);
    const total = new Map();
    for (const p of b.parts || []) {
      const insteadOf = p.insteadOf && p.insteadOf !== p.itemId ? p.insteadOf : "";
      const line = bomLineFor(unit, p.itemId, insteadOf, p.note);
      const track = trackingOf(s, p.itemId);
      const qty = track === "serial" ? 1 : whole(p.qty, "the quantity of " + p.itemId);
      const sum = (total.get(line.childItemId) || 0) + qty;
      if (sum > line.qty) fail("Rev " + rev.rev + " needs " + line.qty + " x " + line.childItemId + ", but " + sum + " were entered for " + serial + ".");
      total.set(line.childItemId, sum);
      const row = { id: next("up"), itemId: p.itemId, qty, on, insteadOf, note: text(p.note, "", 300) };
      if (track === "serial") {
        const child = p.unitId ? unitById(s, p.unitId) : findUnit(s, p.itemId, p.serial || "");
        takeUnit(child, p.itemId, on, unit, parents);
        row.unitId = child.id;
      } else if (track === "lot") {
        const lotId = p.lotId || findLot(s, p.itemId, p.lotNo || "")?.id || fail("Lot " + (p.lotNo || "(blank)") + " of " + p.itemId + " is not on record. Receive it first.");
        takeLot(lotId, p.itemId, qty, on, used);
        row.lotId = lotId;
      } else fail(p.itemId + " is not tracked. Change its tracking rule first, or leave it out.");
      unit.parts.push(row);
    }
    note(unit, "Built as Rev " + rev.rev + (unit.workOrder ? " on " + unit.workOrder : ""));
    return unit;
  };
  const receive = (r) => {
    const item = itemById(s, r.itemId) || fail("Unknown part " + r.itemId + ".");
    see(item.id);
    if (trackingOf(s, item.id) !== "lot") fail(item.id + " is not tracked by lot. Change its tracking rule first.");
    const lotNo = text(r.lotNo, "the lot number", 60);
    if (findLot(s, item.id, lotNo)) fail("Lot " + lotNo + " of " + item.id + " is already on record.");
    const supplier = r.supplierId || s.suppliers.find((x) => same(x.name, r.supplier || ""))?.id || "";
    if ((r.supplierId && !s.suppliers.some((x) => x.id === r.supplierId)) || (r.supplier && !supplier)) fail("Unknown supplier " + (r.supplier || r.supplierId) + ".");
    const lot = { id: next("lot"), lotNo, itemId: item.id, qty: whole(r.qty, "the quantity"), received: day(r.received, "the date the lot arrived"), supplierId: supplier, mpn: text(r.mpn, ""), dateCode: text(r.dateCode, "", 30), state: "Available", log: [] };
    note(lot, "Received " + lot.qty);
    lots.push(lot);
    return lot;
  };

  const recall = () => (s.recalls || []).find((r) => r.id === id) || fail("Recall not found.");
  const picked = (r) => {
    if (r.state === "Closed") fail("This recall is closed.");
    const rows = r.units.filter((x) => (f.unitIds || []).includes(x.unitId));
    if (!rows.length) fail("Choose at least one unit.");
    return rows;
  };
  const recallRows = (rows) =>
    rows.map((x) => ({ unitId: x.unit.id, serial: x.unit.serial, itemId: x.unit.itemId, customer: x.unit.customer, level: x.level, why: x.reasons.map((r) => (r.path.length ? r.path.join(" > ") + ": " : "") + r.why).join("; "), notified: "", result: x.unit.state === "Scrapped" ? "Scrapped" : "", note: x.unit.state === "Scrapped" ? "Already scrapped when the recall opened" : "" }));

  switch (kind) {
    case "traceRule": {
      if (!canEdit(u)) quality("or an Engineer decides what is tracked"); // canEdit covers Engineer and Admin
      const item = itemById(s, f.item) || fail("Choose a part.");
      see(item.id);
      if (!Object.hasOwn(TRACKING, f.track)) fail("Choose how to track the part.");
      const inUse = lots.some((l) => l.itemId === item.id) || units.some((x) => x.itemId === item.id);
      if (inUse && f.track !== trackingOf(s, item.id)) fail(item.id + " already has records tracked " + (trackingOf(s, item.id) === "serial" ? "by serial" : "by lot") + ". Changing the rule now would break them.");
      (s.traceRules ??= {})[item.id] = f.track;
      log(s, u, "Tracking rule set", item.id, TRACKING[f.track]);
      return item.id;
    }
    case "lotReceive": {
      const lot = receive({ ...f, itemId: f.item });
      log(s, u, "Lot received", lot.itemId, lot.lotNo + " · " + lot.qty);
      return lot.id;
    }
    case "lotStatus": {
      quality("decides on a quarantine");
      const lot = lotById(s, id) || fail("Lot not found.");
      see(lot.itemId);
      if (!["Available", "Quarantined"].includes(f.state) || f.state === lot.state) fail("Choose a new status for the lot.");
      const why = text(f.reason, "a reason", 300);
      if (f.state === "Available" && (s.recalls || []).some((r) => r.state !== "Closed" && r.lotIds.includes(lot.id))) fail("Lot " + lot.lotNo + " is on an open recall. Close the recall first.");
      lot.state = f.state;
      note(lot, f.state + ": " + why);
      log(s, u, "Lot " + f.state.toLowerCase(), lot.itemId, lot.lotNo + " · " + why);
      return lot.id;
    }
    case "buildRecord": {
      const serials = (Array.isArray(f.serials) ? f.serials : []).map((x) => String(x).trim()).filter(Boolean);
      if (!serials.length || serials.length > 500) fail("Enter between 1 and 500 serial numbers.");
      const kids = f.children || {}; // part number -> serials, in the order the parents are listed
      const used = lotUse(s), parents = parentsOf(s);
      const per = {};
      for (const [itemId, list] of Object.entries(kids)) {
        if (!list.length) continue;
        per[itemId] = list.length / serials.length;
        if (!Number.isInteger(per[itemId])) fail(itemId + ": " + list.length + " serials do not divide evenly over " + serials.length + " units.");
      }
      const made = serials.map((serial, i) =>
        record({ ...f, itemId: f.item, serial, parts: [...(f.parts || []), ...Object.entries(per).flatMap(([itemId, n]) => kids[itemId].slice(i * n, (i + 1) * n).map((x) => ({ itemId, serial: x, qty: 1 })))] }, used, parents),
      );
      log(s, u, "Build recorded", f.item, made.length + " units, " + made[0].serial + (made.length > 1 ? " to " + made.at(-1).serial : ""));
      return made[0].id;
    }
    case "traceImport": {
      const newLots = f.lots || [], builds = f.builds || [];
      if (!Array.isArray(newLots) || !Array.isArray(builds) || newLots.length + builds.length > 5000) fail("Import at most 5,000 lots or units at a time.");
      if (!newLots.length && !builds.length) fail("There is nothing to import.");
      for (const l of newLots) {
        line = l.line;
        receive({ ...l, supplierId: "" });
      }
      // a card has to be on record before the workstation that contains it
      const used = lotUse(s), parents = parentsOf(s);
      const inFile = (p) => builds.find((b) => b.itemId === p.itemId && same(b.serial, p.serial));
      const done = new Set(), busy = new Set();
      const add = (b) => {
        if (done.has(b)) return;
        line = b.line;
        if (busy.has(b)) fail("These units contain each other.");
        busy.add(b);
        for (const p of b.parts) if (p.serial && inFile(p)) add(inFile(p));
        line = b.line;
        record({ ...b, revId: "" }, used, parents);
        done.add(b);
      };
      builds.forEach(add);
      log(s, u, "Trace records imported", "Traceability", newLots.length + " lots, " + builds.length + " units");
      return { lots: newLots.length, units: builds.length };
    }
    case "unitShip": {
      const list = (f.unitIds || []).map(theUnit);
      if (!list.length) fail("Choose at least one unit.");
      const customer = text(f.customer, "who the unit goes to");
      const on = day(f.date, "the ship date");
      const months = Number(f.months);
      if (!Number.isInteger(months) || months < 0 || months > 240) fail("Enter the warranty in months, from 0 to 240.");
      for (const unit of list) {
        if (unit.state !== "In stock") fail(unit.serial + " is " + unit.state.toLowerCase() + ", so it cannot ship.");
        if (on < unit.builtOn) fail(unit.serial + " was built after this ship date.");
        mustNotShip(unit);
        Object.assign(unit, { state: "Shipped", customer, shippedOn: on, warrantyEnd: addMonths(on, months) });
        note(unit, "Shipped to " + customer);
      }
      log(s, u, "Units shipped", list[0].itemId, list.map((x) => x.serial).slice(0, 10).join(", ") + (list.length > 10 ? " and " + (list.length - 10) + " more" : "") + " · " + customer);
      return list[0].id;
    }
    case "unitStatus": {
      const unit = theUnit(id);
      const allowed = { "In stock": ["Scrapped"], Shipped: ["Returned"], Returned: ["Shipped", "In stock", "Scrapped"] }[unit.state] || [];
      if (!allowed.includes(f.state)) fail(unit.serial + " is " + unit.state.toLowerCase() + " and cannot become " + String(f.state).toLowerCase() + ".");
      const why = text(f.reason, "a reason", 300);
      if (f.state === "Shipped") {
        // a repaired unit going home keeps its customer and its original warranty
        if (!unit.customer) fail(unit.serial + " has no customer yet. Put it back in stock and ship it from there.");
        mustNotShip(unit);
      }
      unit.state = f.state;
      note(unit, (f.state === "Shipped" ? "Sent back to " + unit.customer : f.state) + ": " + why);
      log(s, u, "Unit " + f.state.toLowerCase(), unit.itemId, unit.serial + " · " + why);
      return unit.id;
    }
    case "unitSwap": {
      const unit = theUnit(id);
      if (unit.state === "Scrapped") fail("This unit is scrapped.");
      const old = activeParts(unit).find((p) => p.id === f.partId) || fail("Choose a part that is in the unit now.");
      const on = day(f.date, "the repair date");
      if (on < old.on) fail("The repair cannot be before the part was fitted.");
      const why = text(f.reason, "why the part was replaced", 300);
      const itemId = f.item || old.itemId;
      const insteadOf = itemId === (old.insteadOf || old.itemId) ? "" : old.insteadOf || old.itemId;
      if (insteadOf) bomLineFor(unit, itemId, insteadOf, why);
      const qty = old.unitId ? 1 : whole(f.qty ?? old.qty, "how many were replaced");
      if (qty > old.qty) fail("Only " + old.qty + " are in the unit.");
      const row = { id: next("up"), itemId, qty, on, insteadOf, note: why };
      if (trackingOf(s, itemId) === "serial") {
        const child = findUnit(s, itemId, f.serial || "");
        takeUnit(child, itemId, on, unit, parentsOf(s));
        row.unitId = child.id;
      } else {
        const lotId = f.lotId || fail("Choose the lot of the new part.");
        takeLot(lotId, itemId, qty, on, lotUse(s));
        row.lotId = lotId;
      }
      if (qty < old.qty) {
        // 1 of 12 memory chips was replaced: 11 stay, 1 is history
        old.qty -= qty;
        unit.parts.push({ ...old, id: next("up"), qty, off: on, why });
      } else Object.assign(old, { off: on, why });
      unit.parts.push(row);
      const gone = old.unitId && unitById(s, old.unitId);
      if (gone) {
        gone.state = "Returned";
        note(gone, "Removed from " + unit.serial + ": " + why);
      }
      note(unit, "Replaced " + qty + " x " + old.itemId + ": " + why);
      log(s, u, "Part replaced", unit.itemId, unit.serial + " · " + old.itemId + " · " + why);
      return unit.id;
    }
    case "recallOpen": {
      quality("opens a recall");
      const title = text(f.title, "a title", 120);
      const action = text(f.action, "what has to be done with each unit", 500);
      const item = itemById(s, f.item) || fail("Choose the part with the problem.");
      see(item.id);
      const lotIds = f.lotIds || [];
      if (lotIds.some((x) => lotById(s, x)?.itemId !== item.id)) fail("Choose lots of " + item.id + ".");
      if ((f.from && !validDate(f.from)) || (f.to && !validDate(f.to)) || (f.from && f.to && f.from > f.to)) fail("Check the build dates.");
      const scope = recallScope(s, { itemId: item.id, lotIds, from: f.from || "", to: f.to || "" });
      const rows = scope.rows.filter((x) => f.withPossible || x.level === "confirmed");
      if (!rows.length) fail("No unit on record is affected. To stop a lot being used, quarantine it instead.");
      for (const x of rows) see(x.unit.itemId);
      s.recalls ??= [];
      const r = { id: "RCL-" + String(s.recalls.length + 1).padStart(4, "0"), title, action, itemId: item.id, lotIds, from: f.from || "", to: f.to || "", withPossible: !!f.withPossible, leftOut: scope.rows.length - rows.length, state: "Open", openedBy: u.name, openedAt: at(), units: recallRows(rows), log: [] };
      note(r, "Opened with " + rows.length + " units" + (r.leftOut ? ". " + r.leftOut + " possible units were left out" : ""));
      s.recalls.unshift(r);
      for (const lot of lotIds.map((x) => lotById(s, x)))
        if (lot.state !== "Quarantined") {
          lot.state = "Quarantined";
          note(lot, "Quarantined by " + r.id);
        }
      log(s, u, "Recall opened", r.id, item.id + " · " + rows.length + " units");
      return r.id;
    }
    case "recallAdd": {
      quality("changes a recall");
      const r = recall();
      const rows = recallNew(s, r);
      if (!rows.length) fail("No new units match this recall.");
      r.units.push(...recallRows(rows));
      note(r, rows.length + " more units added");
      log(s, u, "Recall extended", r.id, rows.map((x) => x.unit.serial).join(", "));
      return r.id;
    }
    case "recallNotify": {
      const r = recall();
      const rows = picked(r);
      const on = day(f.date, "the date the customer was told");
      for (const x of rows) x.notified = on;
      note(r, "Customer told for " + rows.map((x) => x.serial).join(", "));
      log(s, u, "Recall notice sent", r.id, rows.length + " units");
      return r.id;
    }
    case "recallResolve": {
      const r = recall();
      const rows = picked(r);
      if (!RECALL_RESULTS.includes(f.result)) fail("Choose what happened to the unit.");
      const why = text(f.note, "", 300);
      if (["Inspected, not affected", "Customer cannot be reached"].includes(f.result) && !why) fail("Add a note: what was checked, or how the customer was contacted.");
      for (const x of rows) {
        const unit = unitById(s, x.unitId);
        if (f.result === "Repaired") {
          // the as-built record has to agree that the bad part is gone
          const still = recallScope(s, scopeOf(r)).rows.find((y) => y.unit.id === unit.id && y.level === "confirmed");
          if (still) fail(unit.serial + " still has the affected part in its record. Open the unit and replace the part there first.");
        }
        if (f.result === "Scrapped" && unit.state !== "Scrapped") {
          if (unit.state === "Installed") fail(unit.serial + " is fitted in another unit. Remove it there first.");
          unit.state = "Scrapped";
          note(unit, "Scrapped under " + r.id);
        }
        if (f.result === "Returned and refunded" && unit.state === "Shipped") {
          unit.state = "Returned";
          note(unit, "Returned under " + r.id);
        }
        Object.assign(x, { result: f.result, note: why, by: u.name, at: at() });
        note(unit, r.id + ": " + f.result);
      }
      log(s, u, "Recall units settled", r.id, rows.length + " · " + f.result);
      return r.id;
    }
    case "recallClose": {
      quality("closes a recall");
      const r = recall();
      if (r.state === "Closed") fail("This recall is already closed.");
      const open = r.units.filter((x) => !x.result);
      if (open.length) fail(open.length + " unit" + (open.length === 1 ? " is" : "s are") + " still open: " + open.slice(0, 5).map((x) => x.serial).join(", ") + ".");
      if (recallNew(s, r).length) fail("More units now match this recall. Add them before closing.");
      if (r.openedBy === u.name) fail("Someone other than " + r.openedBy + " has to close this recall.");
      Object.assign(r, { state: "Closed", closedBy: u.name, closedAt: at(), summary: text(f.note, "a closing note", 500) });
      note(r, "Closed: " + r.summary);
      log(s, u, "Recall closed", r.id, r.summary);
      return r.id;
    }
    case "claimOpen": {
      const unit = theUnit(f.unitId);
      if (!unit.shippedOn) fail(unit.serial + " has not shipped, so there is no warranty yet.");
      const on = day(f.date, "the date the fault was reported");
      if (on < unit.shippedOn) fail("The fault cannot be reported before the unit shipped.");
      const fault = text(f.fault, "what went wrong", 500);
      const list = (s.warrantyClaims ??= []);
      if (list.some((c) => c.unitId === unit.id && c.state === "Open")) fail(unit.serial + " already has an open claim.");
      const c = { id: "WAR-" + String(list.length + 1).padStart(4, "0"), unitId: unit.id, serial: unit.serial, itemId: unit.itemId, customer: unit.customer, reported: on, fault, covered: on <= unit.warrantyEnd, state: "Open", by: u.name, at: at() };
      list.unshift(c);
      note(unit, c.id + " opened: " + fault);
      log(s, u, "Warranty claim opened", c.id, unit.serial + " · " + (c.covered ? "in warranty" : "out of warranty"));
      return c.id;
    }
    case "claimClose": {
      quality("decides a warranty claim");
      const c = (s.warrantyClaims || []).find((x) => x.id === id) || fail("Claim not found.");
      const unit = theUnit(c.unitId);
      if (c.state !== "Open") fail("This claim is already closed.");
      if (!CLAIM_RESULTS.includes(f.result)) fail("Choose the outcome.");
      const why = text(f.note, "what was found", 500);
      if (f.result === "Replaced") {
        const fresh = findUnit(s, unit.itemId, f.serial || "") || fail("Enter the serial of the replacement " + unit.itemId + ".");
        if (fresh.state !== "In stock") fail(fresh.serial + " is not in stock.");
        const on = day(f.date, "the date the replacement shipped");
        traceOps(s, u, { kind: "unitShip", fields: { unitIds: [fresh.id], customer: unit.customer, date: on, months: 0 } }, fail, log, clock);
        fresh.warrantyEnd = unit.warrantyEnd > on ? unit.warrantyEnd : on; // the replacement finishes the original warranty
        if (unit.state === "Shipped") unit.state = "Returned";
        c.replacedBy = fresh.serial;
        note(fresh, "Replaces " + unit.serial + " under " + c.id);
      }
      Object.assign(c, { state: "Closed", result: f.result, finding: why, closedBy: u.name, closedAt: at() });
      note(unit, c.id + " closed: " + f.result);
      log(s, u, "Warranty claim closed", c.id, f.result + " · " + why);
      return c.id;
    }
    default:
      fail("Unknown operation.");
  }
}

/** Reading: remove what a person may not see. Called from redact() when some products are restricted. */
export function hideTrace(out, hidden) {
  const gone = (id) => hidden.includes(id);
  const secret = new Set((out.builtUnits || []).filter((x) => gone(x.itemId)).map((x) => x.id));
  if (out.traceLots) out.traceLots = out.traceLots.filter((x) => !gone(x.itemId));
  if (out.builtUnits) out.builtUnits = out.builtUnits.filter((x) => !secret.has(x.id)).map((x) => ({ ...x, parts: x.parts.filter((p) => !gone(p.itemId)) }));
  if (out.recalls) out.recalls = out.recalls.filter((r) => !gone(r.itemId)).map((r) => ({ ...r, units: r.units.filter((x) => !secret.has(x.unitId)) }));
  if (out.warrantyClaims) out.warrantyClaims = out.warrantyClaims.filter((c) => !gone(c.itemId));
  for (const k of ["cadLinks", "cadImports", "cadMatches"]) if (out[k]) out[k] = out[k].filter((x) => !gone(x.itemId));
}
