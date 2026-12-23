// Supply position and change exposure, plant by plant. Uses the ordinary planning engine on plantView().
import { currentRev, isPurchased, plannedBuilds, stockOf, supplyPosition } from "./rules.js";
import { assess } from "./finance.js";
import { cutoverAt, dispositionAt, multiPlant, plantsOf, termsAt } from "./plants.js";
import { substitutions } from "./deviations.js";
import { beforeRelease, likeForLike, orderQty, plantPosition, plantView } from "./plantview.js";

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
  s = beforeRelease(s, id);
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
    replacements: a.replacements,
    totals: { ...a.totals, scrap: sum("scrap"), rework, exposure: cents(a.totals.stranded + a.totals.committed + rework) },
  };
}

/** Splits an amount by weight, to the cent, so the shares always add up to it. */
function split(amount, weights) {
  const all = weights.reduce((n, w) => n + w, 0);
  if (!all) return weights.map((_, i) => (i ? 0 : amount));
  let sum = 0, given = 0;
  return weights.map((w) => {
    sum += w;
    const share = cents(cents((amount * sum) / all) - given);
    given = cents(given + share);
    return share;
  });
}

/**
 * Buys follow the Supply plan's rule: one order per part for the whole company, so the supplier's
 * minimum and pack are applied once, to the total. Each plant carries its share by the units it needs.
 */
function shareOrders(s, id, plants) {
  const views = new Map();
  // A plant the change leaves alone still shares the order, so its need counts toward the minimum.
  const unchanged = (plant, part) => {
    if (!views.has(plant)) views.set(plant, plantView(likeForLike(s, id), plant));
    const x = supplyPosition(views.get(plant), part);
    const toBuy = x.blocked ? 0 : Math.max(0, x.net - x.onTheWay);
    return { toBuy, toBuyBefore: toBuy };
  };
  const buys = plants.map((p) => new Map(p.lines.map((x) => [x.id, x])));
  const shared = new Map();
  for (const part of new Set(plants.flatMap((p) => p.lines.map((x) => x.id)))) {
    const one = buys.map((m) => m.get(part)).find(Boolean);
    if (one.made) {
      shared.set(part, plants.map(() => ({ newBuy: 0, avoided: 0 })));
      continue;
    }
    const rows = buys.map((m, i) => m.get(part) || unchanged(plants[i].plant, part));
    const order = (key) => orderQty(rows.reduce((n, x) => n + x[key], 0), one.moq, one.pack);
    const change = cents((order("toBuy") - order("toBuyBefore")) * one.price);
    const moved = rows.map((x) => x.toBuy - x.toBuyBefore);
    const up = split(Math.max(0, change), moved.map((n) => Math.max(0, n)));
    const down = split(Math.max(0, -change), moved.map((n) => Math.max(0, -n)));
    shared.set(part, rows.map((_, i) => ({ newBuy: up[i], avoided: down[i] })));
  }
  return plants.map((p, i) => {
    const lines = p.lines.map((x) => ({ ...x, ...shared.get(x.id)[i] }));
    const sum = (k) => cents(lines.reduce((n, x) => n + x[k], 0));
    return { ...p, lines, totals: { ...p.totals, newBuys: sum("newBuy"), avoided: sum("avoided") } };
  });
}

/** The whole change, added up from its plants. Same shape as assess(), plus one entry per plant. */
export function assessSites(s, id) {
  s = beforeRelease(s, id);
  const c = s.changes.find((x) => x.id === id);
  const plants = shareOrders(s, id, plantsOf(s).map((p) => assessPlant(s, id, p.id)));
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
    replacements: plants.flatMap((p) => p.replacements),
    totals,
    plants,
  };
}
/** True when a change must be added up plant by plant instead of from company totals. */
export const bySite = (s, c) => !s.plantScope && multiPlant(s);
