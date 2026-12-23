// Supply position and change exposure, plant by plant. Uses the ordinary planning engine on plantView().
import { changeById, currentRev, itemById, isPurchased, plannedBuilds, stockOf, supplyPosition } from "./rules.js";
import { assess } from "./finance.js";
import {
  cutoverAt,
  dispositionAt,
  hasSiteTerms,
  mainPlant,
  multiPlant,
  plantBuilds,
  plantById,
  plantsOf,
  plantStart,
  plantStockOf,
  siteOf,
  termsAt,
} from "./plants.js";
import { mbomFor } from "./mbom.js";
import { substitutions, withReceipts } from "./deviations.js";

const cents = (n) => Math.round(n * 100) / 100;

// ---------- the record as one plant sees it ----------
/** Same record, narrowed to one plant: its stock, its builds, its start dates and its manufacturing BOMs. */
export function plantView(s, plantId) {
  const revisions = s.revisions.map((r) => {
    const c = r.ecoId && siteOf(changeById(s, r.ecoId), plantId);
    return c && r.status !== "Pending" ? { ...r, effective: plantStart(s, r, plantId) } : r;
  });
  const swaps = new Map();
  for (const r of s.revisions) {
    const m = mbomFor(s, r.itemId, plantId, r.id);
    if (m) swaps.set(r.id, m);
  }
  const bomLines = swaps.size ? s.bomLines.filter((l) => !swaps.has(l.parentRevId)) : s.bomLines;
  for (const [revId, m] of swaps)
    m.lines.forEach((l, i) =>
      bomLines.push({
        id: m.id + "/" + l.id,
        parentRevId: revId,
        childItemId: l.childItemId,
        qty: l.qty * (1 + (l.scrapPct || 0) / 100),
        refDes: l.refDes || "",
        find: (i + 1) * 10,
      }),
    );
  const ids = new Set([
    ...Object.keys(s.stock || {}),
    ...Object.keys(s.plantStock?.[plantId] || {}),
  ]);
  return {
    ...s,
    plantScope: plantId,
    revisions,
    bomLines,
    changes: s.changes.map((c) =>
      c.type === "ECO" && c.status === "Released" && hasSiteTerms(c) ? termsAt(s, c, plantId) : c,
    ),
    requisitions: (s.requisitions || []).filter((r) => (plantById(s, r.plant) ? r.plant : mainPlant(s).id) === plantId),
    stock: Object.fromEntries([...ids].map((id) => [id, plantStockOf(s, plantId, id)])),
    buildPlan: plantBuilds(s, plantId),
  };
}

/** Every bought part at one plant: need, stock, orders, shortage and buy, with live deviations applied. */
export function plantPlan(s, plantId) {
  const view = plantView(s, plantId);
  const covers = substitutions(s, view, plantId, supplyPosition);
  const rows = view.items
    .filter((i) => isPurchased(view, i.id))
    .map(({ id }) => {
      const mine = covers.filter((c) => c.item === id);
      const extra = covers
        .filter((c) => c.substitute === id)
        .map((c) => ({ date: c.date, need: c.qty, per: 1, builds: c.qty, item: itemById(s, c.item), deviation: c.id }));
      const st = view.stock[id] || { onHand: 0, onOrder: 0 };
      const p = supplyPosition(withReceipts(view, id, st, mine), id, extra);
      const covered = mine.reduce((n, c) => n + c.qty, 0);
      return {
        ...p,
        id,
        plant: plantId,
        description: currentRev(s, id)?.description,
        gross: Math.ceil(p.gross),
        net: Math.ceil(p.net),
        onOrder: p.onOrder - covered, // a deviation is not a purchase order
        covered,
        deviations: [...mine, ...covers.filter((c) => c.substitute === id)].map((c) => c.id),
      };
    })
    .filter((x) => x.gross > 0 || x.onHand > 0 || x.onOrder > 0);
  return { plant: plantId, view, rows, assemblies: assembliesAt(view), covers, short: rows.filter((x) => x.net > 0) };
}

/** Subassemblies at one plant: what the builds need, what stock covers, and what is left to make. */
function assembliesAt(view) {
  return view.items
    .filter((i) => /assembly$/i.test(i.category))
    .map(({ id }) => {
      const orders = plannedBuilds(view, id).filter((o) => !o.top);
      const st = stockOf(view, id);
      const make = orders.filter((o) => o.qty > 0);
      return {
        id,
        description: currentRev(view, id)?.description,
        gross: Math.ceil(orders.reduce((n, o) => n + o.need, 0)),
        onHand: st.onHand || 0,
        onOrder: st.onOrder || 0,
        make: Math.ceil(make.reduce((n, o) => n + o.qty, 0)),
        start: make.map((o) => o.start).sort()[0] || "",
      };
    })
    .filter((x) => x.gross > 0 || x.onHand > 0 || x.onOrder > 0);
}

/** What one change order does at one plant, on that plant's own start date. */
export function assessPlant(s, id, plantId) {
  const c = s.changes.find((x) => x.id === id);
  const at = cutoverAt(s, c, plantId);
  const view = plantView(s, plantId);
  // Rework typed in for the whole ECO is added once, in assessSites. The general disposition is replaced per part.
  view.changes = s.changes.map((x) =>
    x.id === id ? { ...termsAt(s, x, plantId), financeInputs: {} } : x,
  );
  const a = assess(view, id, at.date);
  const lines = a.lines.map((x) => {
    const d = dispositionAt(c, x.id, plantId);
    const units = x.price ? Math.round(x.stranded / x.price) : 0;
    return {
      ...x,
      plant: plantId,
      action: d.action,
      strandedUnits: units,
      scrap: /^scrap/i.test(d.action) ? x.stranded : 0,
      rework: /^rework/i.test(d.action) ? cents(units * (d.unitCost || 0)) : 0,
    };
  });
  const sum = (k) => cents(lines.reduce((n, x) => n + x[k], 0));
  const rework = sum("rework");
  return {
    plant: plantId,
    cutover: at,
    lines,
    totals: { ...a.totals, scrap: sum("scrap"), rework, exposure: cents(a.totals.stranded + a.totals.committed + rework) },
  };
}

/** The whole change, added up from its plants. Same shape as assess(), plus one entry per plant. */
export function assessSites(s, id) {
  const c = s.changes.find((x) => x.id === id);
  const plants = plantsOf(s).map((p) => assessPlant(s, id, p.id));
  const totals = {};
  for (const p of plants) for (const [k, v] of Object.entries(p.totals)) totals[k] = cents((totals[k] || 0) + v);
  const general = Math.max(0, Number(c.financeInputs?.rework) || 0);
  totals.rework = cents(totals.rework + general);
  totals.exposure = cents(totals.exposure + general);
  return {
    id,
    date: c.effectiveDate,
    disposition: c.disposition,
    lines: plants.flatMap((p) => p.lines),
    totals,
    plants,
  };
}
/** True when a change must be added up plant by plant instead of from company totals. */
export const bySite = (s, c) => !s.plantScope && multiPlant(s);
