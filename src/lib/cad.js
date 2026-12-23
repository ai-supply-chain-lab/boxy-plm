// CAD import: turns a BOM read from KiCad, Onshape or a CSV export into lines on a Draft change order.
// The screen and the saved action both use planCadImport, so what the preview shows is what gets saved.
import { can, visible } from "./access.js";
import { similarItems } from "./followup.js";
import { parseCsv } from "./migrate.js";
import { CATEGORIES, amlOf, bomOf, canEdit, changeById, currentRev, itemById, pendingRev, releasedRev, workingRev } from "./rules.js";

export const SOURCES = { kicad: "KiCad", onshape: "Onshape", csv: "CSV file" };
const MAX_ROWS = 5000;

// ---------- reference designators ----------
/** "C1-C3, C7" becomes [C1, C2, C3, C7]. Text that is not a plain range is kept as it is. */
export function splitRefs(text) {
  return String(text || "")
    .split(/[,;\s]+/)
    .filter(Boolean)
    .flatMap((x) => {
      const m = x.match(/^([A-Za-z_]+)(\d+)-([A-Za-z_]*)(\d+)$/);
      if (!m || (m[3] && m[3] !== m[1]) || +m[4] < +m[2] || +m[4] - +m[2] > 10000) return [x];
      return Array.from({ length: +m[4] - +m[2] + 1 }, (_, i) => m[1] + (+m[2] + i));
    });
}
/** The reverse: a sorted, short text with ranges, the way the rest of Boxy writes them. */
export function joinRefs(refs) {
  const list = [...new Set(refs)]
    .map((r) => [r, r.match(/^(.*?)(\d+)$/)])
    .sort((a, b) => (a[1]?.[1] ?? a[0]).localeCompare(b[1]?.[1] ?? b[0]) || (+a[1]?.[2] || 0) - (+b[1]?.[2] || 0));
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const [ref, m] = list[i];
    let j = i;
    while (m && list[j + 1]?.[1]?.[1] === m[1] && list[j + 1][1][2] === String(+m[2] + (j + 1 - i))) j++;
    out.push(j > i ? ref + "-" + list[j][0] : ref);
    i = j;
  }
  return out.join(", ");
}
const sameRefs = (a, b) => joinRefs(splitRefs(a)) === joinRefs(splitRefs(b));

// ---------- reading rows ----------
const flat = (x) => String(x).toLowerCase().replace(/[^a-z0-9]/g, "");
const NAMES = {
  partNumber: ["boxypn", "boxypartnumber", "boxyid", "partnumber", "partno", "pn", "ipn", "internalpartnumber", "itemnumber"],
  mpn: ["mpn", "manufacturerpartnumber", "manufacturerpartno", "manufacturerpn", "mfrpartnumber", "mfrpart", "mfrpn", "mfgpartnumber", "mfgpn"],
  manufacturer: ["manufacturer", "mfr", "mfg", "manufacturername"],
  description: ["description", "name"],
  value: ["value", "val", "comment"],
  footprint: ["footprint", "package"],
  revision: ["revision", "rev", "partrevision"],
  quantity: ["quantity", "qty", "count"],
  refs: ["reference", "references", "refs", "refdes", "designator", "designators", "ref"],
  dnp: ["dnp", "donotpopulate", "dnf"],
};
const pick = (fields, key) => {
  const names = Object.keys(fields);
  for (const want of NAMES[key]) {
    const hit = names.find((n) => flat(n) === want && String(fields[n] ?? "").trim() && fields[n] !== "~");
    if (hit) return String(fields[hit]).trim();
  }
  return "";
};
/** One row per distinct part. The key identifies the part in the CAD tool, so a match can be remembered. */
function group(list) {
  const rows = new Map();
  for (const p of list) {
    const key = (p.partNumber && "pn:" + p.partNumber) || (p.mpn && "mpn:" + p.mpn) || p.key || "val:" + [p.value, p.footprint || p.description].join("|");
    const old = rows.get(key);
    if (old) {
      old.qty += p.qty;
      old.refs.push(...p.refs);
    } else rows.set(key, { ...p, key, refs: [...p.refs] });
  }
  return [...rows.values()].map(({ refs, ...r }) => ({ ...r, qty: Number(r.qty.toFixed(6)), refDes: joinRefs(refs) }));
}

/** Placed KiCad components to BOM rows. Parts marked "do not populate" are listed apart, not counted. */
export function kicadRows(parts) {
  const row = (p) => ({
    partNumber: pick(p.fields, "partNumber"),
    mpn: pick(p.fields, "mpn"),
    manufacturer: pick(p.fields, "manufacturer"),
    description: pick(p.fields, "description"),
    value: p.value,
    footprint: p.footprint,
    revision: "",
    qty: 1,
    refs: [p.ref],
  });
  return {
    rows: group(parts.filter((p) => p.fitted).map(row)),
    notFitted: group(parts.filter((p) => !p.fitted).map(row)),
  };
}

/** A BOM exported to CSV by KiCad, Onshape, Altium, SOLIDWORKS or similar. The first line must be headings. */
export function csvRows(text) {
  const { headers, rows } = parseCsv(text);
  const has = (key) => headers.some((h) => NAMES[key].includes(flat(h)));
  if (!has("quantity") && !has("refs")) throw Error("The file needs a heading line with a Quantity or Reference column.");
  if (!["partNumber", "mpn", "value", "description"].some(has)) throw Error("The file needs a column that names the part, such as Part Number, MPN or Value.");
  const fitted = [], notFitted = [];
  rows.forEach((cells, i) => {
    const fields = Object.fromEntries(headers.map((h, j) => [h, cells[j] ?? ""]));
    const refs = splitRefs(pick(fields, "refs"));
    const said = pick(fields, "quantity");
    const qty = said ? Number(said) : refs.length;
    if (!Number.isFinite(qty) || qty <= 0) throw Error("Line " + (i + 2) + ": the quantity \"" + said + "\" is not a number above zero.");
    if (said && refs.length > 1 && refs.length !== qty)
      throw Error("Line " + (i + 2) + ": quantity " + qty + " does not match its " + refs.length + " reference designators.");
    const row = { qty, refs };
    for (const k of ["partNumber", "mpn", "manufacturer", "description", "value", "footprint", "revision"]) row[k] = pick(fields, k);
    if (!row.partNumber && !row.mpn && !row.value && !row.description) throw Error("Line " + (i + 2) + " does not name a part.");
    const dnp = flat(pick(fields, "dnp"));
    (dnp && !["0", "no", "false"].includes(dnp) ? notFitted : fitted).push(row);
  });
  return { rows: group(fitted), notFitted: group(notFitted) };
}

const label = (r) => r.partNumber || r.mpn || [r.value, r.description].filter(Boolean).join(" · ") || r.key;
export { label as rowLabel };

/**
 * Onshape's bill of materials reply to rows. Columns are found by propertyName, because the visible
 * heading can be renamed by the user. Only the top level is read: each Boxy BOM is one level.
 */
export function onshapeRows(bom) {
  if (!Array.isArray(bom?.headers) || !Array.isArray(bom?.rows)) throw Error("Onshape did not return a bill of materials.");
  const id = (...names) => bom.headers.find((h) => names.includes(flat(h.propertyName || "")))?.id ?? bom.headers.find((h) => names.includes(flat(h.name || "")))?.id;
  const col = {
    partNumber: id("partnumber"),
    qty: id("quantity", "qty"),
    description: id("description"),
    name: id("name"),
    revision: id("revision"),
    manufacturer: id("manufacturer", "vendor"),
    mpn: id("mpn", "manufacturerpartnumber", "vendorpartnumber"),
  };
  if (!col.qty) throw Error("The Onshape BOM has no Quantity column. Add it to the BOM table in Onshape.");
  const text = (row, k) => {
    const v = col[k] && row.headerIdToValue?.[col[k]];
    return v == null ? "" : String(typeof v === "object" ? (v.displayName ?? v.name ?? "") : v).trim();
  };
  const top = Math.min(...bom.rows.map((r) => r.indentLevel ?? 0));
  const deeper = bom.rows.filter((r) => (r.indentLevel ?? 0) > top).length;
  const rows = bom.rows
    .filter((r) => (r.indentLevel ?? 0) === top)
    .map((r, i) => {
      const name = text(r, "name");
      const qty = Number(text(r, "qty"));
      if (!Number.isFinite(qty) || qty <= 0) throw Error("Onshape row " + (i + 1) + " (" + (text(r, "partNumber") || name) + ") has no usable quantity.");
      const from = r.itemSource || {};
      return {
        key: "os:" + [from.documentId, from.elementId, from.partId, from.fullConfiguration || from.configuration].filter(Boolean).join("/"),
        partNumber: text(r, "partNumber"),
        mpn: text(r, "mpn"),
        manufacturer: text(r, "manufacturer"),
        description: text(r, "description") || name,
        value: "",
        footprint: "",
        revision: text(r, "revision"),
        qty,
        refs: [],
      };
    });
  return { rows: group(rows), notFitted: [], notes: deeper ? [deeper + " rows inside subassemblies are not read here. Import each subassembly as its own part."] : [] };
}

// ---------- planning the change ----------
const matchKey = (source, key) => source + "|" + key;

/** Which Boxy part is this CAD row? Never guesses from a value such as "10k": that needs a person, once. */
export function matchRow(s, source, row) {
  const up = (x) => String(x || "").trim().toUpperCase();
  const byMpn = (code) => (code ? [...new Set(s.items.filter((i) => amlOf(s, i.id).some((a) => up(a.part?.mpn) === code)).map((i) => i.id))] : []);
  const exact = (code) => s.items.find((i) => up(i.id) === code)?.id;
  const number = up(row.partNumber);
  const direct = number && exact(number);
  const makers = [...new Set([...byMpn(up(row.mpn)), ...(direct ? [] : byMpn(number))])];
  if (direct) {
    if (makers.length && !makers.includes(direct))
      return { itemId: null, options: [direct, ...makers], why: "The part number says " + direct + " but the manufacturer part belongs to " + makers.join(", ") + "." };
    return { itemId: direct, how: "Part number" };
  }
  if (makers.length === 1) return { itemId: makers[0], how: "Manufacturer part number" };
  if (makers.length > 1) return { itemId: null, options: makers, why: "Several parts use this manufacturer part number." };
  const old = (s.cadMatches || []).find((m) => m.id === matchKey(source, row.key));
  if (old && itemById(s, old.itemId)) return { itemId: old.itemId, how: "Matched before by " + old.by };
  return { itemId: null, options: [], why: number || row.mpn ? "Boxy has no part with this number." : "The CAD file gives no part number." };
}

/** Where the lines would go: the draft revision that already exists, or a new change order. */
export function cadTarget(s, itemId, changeId = "") {
  const item = itemById(s, itemId);
  if (!item) return { problem: "Choose the assembly this BOM belongs to." };
  if (!CATEGORIES.find((c) => c.name === item.category)?.make) return { problem: itemId + " is a bought part, so it has no BOM of its own." };
  const pending = pendingRev(s, itemId);
  if (pending) {
    const eco = changeById(s, pending.ecoId);
    if (eco?.status !== "Draft") return { problem: itemId + " is already being changed on " + pending.ecoId + ", which is " + (eco?.status || "locked").toLowerCase() + ". Finish or recall that change first." };
    if (changeId && changeId !== eco.id) return { problem: itemId + " already has a draft on " + eco.id + ". Use that change order." };
    return { rev: pending, changeId: eco.id };
  }
  const eco = changeId && changeById(s, changeId);
  if (changeId && (eco?.type !== "ECO" || eco.status !== "Draft")) return { problem: "Choose a change order that is still a Draft." };
  const rev = releasedRev(s, itemId) || workingRev(s, itemId);
  return rev ? { rev, changeId: changeId || null } : { problem: itemId + " has no revision to change." };
}

/**
 * choices: { [row key]: { itemId } | { create: { category, description, allowDuplicate } } | { skip: true }, plus useRevision }
 * remove: part numbers on the current BOM that the person agreed to take off.
 */
export function planCadImport(s, { source, project, itemId, changeId = "", rows = [], choices = {}, remove = [] }) {
  const target = cadTarget(s, itemId, changeId);
  // A first import that ended in a cancelled change order does not tie the project to that assembly.
  const link = (s.cadLinks || []).find((l) => l.id === project && (s.cadImports || []).some((i) => i.project === l.id && changeById(s, i.changeId)?.status !== "Cancelled"));
  const waiting = [], skipped = [], create = [];
  const merged = new Map();
  for (const row of rows) {
    const c = choices[row.key] || {};
    if (c.skip) {
      skipped.push(row);
      continue;
    }
    const m = c.itemId ? { itemId: itemById(s, c.itemId) ? c.itemId : null, how: "Chosen by you", options: [], why: "Unknown part." } : matchRow(s, source, row);
    if (!c.itemId && c.create) {
      create.push({ row, ...c.create, similar: similarItems(s, c.create.description, c.create.category).filter((x) => x.score >= 0.85) });
      continue;
    }
    if (!m.itemId) {
      waiting.push({ row, ...m });
      continue;
    }
    const now = currentRev(s, m.itemId)?.rev;
    const revision = row.revision && row.revision !== now ? { cad: row.revision, boxy: now, settled: c.useRevision === now } : null;
    const old = merged.get(m.itemId);
    if (old) {
      old.qty = Number((old.qty + row.qty).toFixed(6));
      old.refDes = joinRefs([...splitRefs(old.refDes), ...splitRefs(row.refDes)]);
      old.rows.push(row);
      old.revision ||= revision;
    } else merged.set(m.itemId, { itemId: m.itemId, how: m.how, rows: [row], qty: row.qty, refDes: row.refDes, revision });
  }
  const base = target.rev ? bomOf(s, target.rev.id) : [];
  const lines = [...merged.values()].map((l) => {
    const now = base.find((b) => b.childItemId === l.itemId);
    // CAD tools for mechanical parts have no designators. Keep the ones Boxy has instead of blanking them.
    const refDes = l.refDes || now?.refDes || "";
    return { ...l, refDes, now, status: !now ? "added" : now.qty !== l.qty || !sameRefs(now.refDes, refDes) ? "changed" : "same" };
  });
  // Lines the CAD file does not have. A schematic knows nothing about screws or firmware, so they stay
  // unless this same project brought them in earlier.
  const absent = base
    .filter((b) => !merged.has(b.childItemId))
    .map((b) => ({ line: b, itemId: b.childItemId, cameFromCad: !!link?.items?.includes(b.childItemId), remove: remove.includes(b.childItemId) }));
  const revisions = lines.filter((l) => l.revision && !l.revision.settled);
  const counts = {
    added: lines.filter((l) => l.status === "added").length + create.length,
    changed: lines.filter((l) => l.status === "changed").length,
    same: lines.filter((l) => l.status === "same").length,
    removed: absent.filter((a) => a.remove).length,
  };
  const problems = [];
  if (target.problem) problems.push(target.problem);
  if (!rows.length) problems.push("The CAD file has no parts to import.");
  if (link && link.itemId !== itemId && itemById(s, itemId)) problems.push("This CAD project already belongs to " + link.itemId + ". Choose that assembly, or save the design as a new project in your CAD tool.");
  if (waiting.length) problems.push(waiting.length + " part" + (waiting.length === 1 ? " needs" : "s need") + " a match.");
  if (revisions.length) problems.push(revisions.length + " revision difference" + (revisions.length === 1 ? "" : "s") + " to settle.");
  for (const c of create) {
    if (!c.description?.trim() || !CATEGORIES.some((x) => x.name === c.category)) problems.push("Give the new part for " + label(c.row) + " a description and a category.");
    else if (c.similar.length && !c.allowDuplicate) problems.push("The new part \"" + c.description + "\" looks like " + c.similar[0].id + ". Use that part, or tick Create anyway.");
  }
  if (!problems.length && !counts.added && !counts.changed && !counts.removed) problems.push("The BOM in Boxy already matches the CAD file. No change order is needed.");
  return { target, link, lines, waiting, skipped, create, absent, revisions, counts, problems };
}

export const CAD_KINDS = ["cadImport"];

const short = (x, n = 200) => (typeof x === "string" ? x.slice(0, n) : "");
export function cadOps(s, u, { fields: f = {} }, fail, log, handlers) {
  if (!canEdit(u) || !can(s, u, "cad")) fail("CAD import permission required. Ask an Engineer or an Admin.");
  if (!Object.hasOwn(SOURCES, f.source)) fail("Unknown CAD source.");
  const project = short(f.project, 400);
  if (!project) fail("The CAD project has no identity.");
  if (!Array.isArray(f.rows) || f.rows.length > MAX_ROWS) fail("Import at most " + MAX_ROWS.toLocaleString("en-US") + " different parts at a time.");
  const rows = f.rows.map((r) => {
    const row = Object.fromEntries(["key", "partNumber", "mpn", "manufacturer", "description", "value", "footprint", "revision"].map((k) => [k, short(r?.[k], 300)]));
    if (!row.key || !Number.isFinite(r.qty) || r.qty <= 0) fail("A CAD row has no identity or quantity.");
    return { ...row, qty: r.qty, refDes: short(r.refDes, 200000) };
  });
  if (new Set(rows.map((r) => r.key)).size !== rows.length) fail("The CAD rows repeat a part.");
  const remove = Array.isArray(f.remove) ? f.remove : [];
  const plan = planCadImport(s, { source: f.source, project, itemId: f.item, changeId: f.changeId || "", rows, choices: f.choices || {}, remove });
  if (plan.problems.length) fail(plan.problems.join(" "));
  for (const id of [f.item, ...plan.lines.map((l) => l.itemId), ...remove]) if (!visible(s, u, id)) fail(id + " is a restricted product. Ask an Admin for access.");

  const title = short(f.title) || "CAD project";
  const version = short(f.label);
  const from = SOURCES[f.source] + " project \"" + title + "\"" + (version ? " (" + version + ")" : "");
  let changeId = plan.target.changeId;
  if (!changeId)
    changeId = handlers.createChange(s, u, {
      type: "ECO",
      title: "Update " + f.item + " BOM from " + SOURCES[f.source],
      reason: "Performance",
      priority: "Medium",
      description: "BOM imported from " + from + ". " + plan.counts.added + " added, " + plan.counts.changed + " changed, " + plan.counts.removed + " removed. Set the effective date and the disposition before submitting.",
    });
  if (!changeById(s, changeId).affected.some((a) => a.itemId === f.item)) handlers.addAffected(s, u, { changeId, itemId: f.item });
  const rev = pendingRev(s, f.item);

  const made = plan.create.map((c) => {
    const r = c.row;
    const attrs = Object.fromEntries(Object.entries({ value: r.value, package: r.footprint.split(":").pop(), "CAD manufacturer": r.manufacturer, "CAD part number": r.mpn || r.partNumber }).filter(([, v]) => v));
    const itemId = handlers.createItem(s, u, { category: c.category, description: c.description, attrs, allowDuplicate: !!c.allowDuplicate });
    handlers.addAffected(s, u, { changeId, itemId });
    return { itemId, row: r };
  });
  for (const a of plan.absent) if (a.remove) handlers.removeBomLine(s, u, { lineId: bomOf(s, rev.id).find((l) => l.childItemId === a.itemId).id });
  for (const l of plan.lines) {
    if (l.revision) log(s, u, "CAD revision resolved", f.item, l.itemId + " · CAD " + l.revision.cad + ", Boxy " + l.revision.boxy);
    if (l.status === "changed") handlers.updateBomLine(s, u, { lineId: bomOf(s, rev.id).find((b) => b.childItemId === l.itemId).id, patch: { qty: l.qty, refDes: l.refDes } });
    if (l.status === "added") handlers.addBomLine(s, u, { revId: rev.id, childItemId: l.itemId, qty: l.qty, refDes: l.refDes });
  }
  for (const m of made) handlers.addBomLine(s, u, { revId: rev.id, childItemId: m.itemId, qty: m.row.qty, refDes: m.row.refDes });

  const at = new Date().toISOString();
  s.cadMatches ??= [];
  for (const { itemId, row } of [...plan.lines.flatMap((l) => l.rows.map((row) => ({ itemId: l.itemId, row }))), ...made]) {
    const id = matchKey(f.source, row.key);
    const old = s.cadMatches.find((m) => m.id === id);
    if (old?.itemId === itemId) continue;
    s.cadMatches = s.cadMatches.filter((m) => m.id !== id);
    s.cadMatches.push({ id, itemId, by: u.name, at });
  }
  const items = [...plan.lines.map((l) => l.itemId), ...made.map((m) => m.itemId)];
  s.cadLinks ??= [];
  const link = s.cadLinks.find((l) => l.id === project);
  const now = { itemId: f.item, source: f.source, title, url: short(f.url, 1000), items: [...new Set([...(link?.items || []), ...items])] };
  if (link) Object.assign(link, now);
  else s.cadLinks.push({ id: project, ...now });
  s.seq.cad = (s.seq.cad || 0) + 1;
  (s.cadImports ??= []).unshift({
    id: "ci" + s.seq.cad, project, source: f.source, title, label: version, itemId: f.item, changeId, by: u.name, at,
    ...plan.counts, skipped: plan.skipped.map(label), created: made.map((m) => m.itemId),
  });
  log(s, u, "CAD BOM imported", changeId, f.item + " from " + from + " · " + plan.counts.added + " added, " + plan.counts.changed + " changed, " + plan.counts.removed + " removed" + (plan.skipped.length ? " · left out: " + plan.skipped.map(label).slice(0, 10).join(", ") : ""));
  return changeId;
}
