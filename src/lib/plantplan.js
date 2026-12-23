// Supply position and change exposure, plant by plant. Uses the ordinary planning engine on plantView().
import { currentRev, isPurchased, plannedBuilds, stockOf, supplyPosition } from "./rules.js";
import { assess } from "./finance.js";
import { cutoverAt, dispositionAt, multiPlant, plantsOf, termsAt } from "./plants.js";
import { substitutions } from "./deviations.js";
import { likeForLike, plantPosition, plantView } from "./plantview.js";

export { plantView };
const cents = (n) => Math.round(n * 100) / 100;

/** Every bought part at one plant: need, stock, orders, shortage and buy, with live deviations applied. */
export function plantPlan(s, plantId) {
  const view = plantView(s, plantId);
  const covers = substitutions(s, view, plantId, supplyPosition);
  const rows = view.items
    .filter((i) => isPurchased(view, i.id))
    .map(({ id }) => ({
      ...plantPosition(s, view, plantId, id, covers),
      id,
      description: currentRev(s, id)?.description,
    }))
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
  const view = plantView(likeForLike(s, id), plantId);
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
