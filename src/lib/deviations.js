// Deviations and waivers: a limited, approved exception that keeps a line running without changing the design.
//   Deviation: permission given BEFORE building, for example "use part B instead of A for 200 units".
//   Waiver:    acceptance given AFTER building, for units that already exist and miss a requirement.
// Both always have a quantity limit and an end date. A permanent fix still needs an ECO.
import { openReceipts } from "./exchange.js";

export const DEVIATION_TYPES = ["Deviation", "Waiver"];
export const DEVIATION_ROUTE = ["Engineering", "Quality"];
export const today = () => new Date().toLocaleDateString("sv-SE");

export const usedOf = (d) => (d.uses || []).reduce((n, x) => n + x.qty, 0);
export const remainingOf = (d) => Math.max(0, d.qty - usedOf(d));

/** Where a deviation stands today. Time and use can end it without anyone pressing a button. */
export function deviationState(d, day = today()) {
  if (d.status !== "Approved") return d.status;
  if (!remainingOf(d)) return "Used up";
  if (d.to < day) return "Expired";
  return d.from > day ? "Scheduled" : "Active";
}
export const isLive = (d, day) => ["Active", "Scheduled"].includes(deviationState(d, day));

/**
 * How live substitutions change one part's plan at one plant.
 * A deviation is a permission, not an order: it only covers what would otherwise be short,
 * up to its remaining limit, on dates inside its window. `position(view, id, extra)` is the planning engine.
 * Returns the adjusted stock record for the part and the extra demand landing on substitutes.
 */
export function substitutions(s, view, plantId, position) {
  const covers = [];
  for (const d of s.deviations || []) {
    if (!d.substitute || d.plant !== plantId || !isLive(d)) continue;
    const st = view.stock[d.item] || { onHand: 0, onOrder: 0 };
    const mine = covers.filter((c) => c.item === d.item);
    const base = position(withReceipts(view, d.item, st, mine), d.item);
    const inWindow = base.timeline.filter((t) => t.date && t.date >= d.from && t.date <= d.to && t.need > 0);
    const gapEnd = inWindow.at(-1)?.required || 0;
    const qty = Math.min(remainingOf(d), Math.ceil(gapEnd), Math.ceil(inWindow.reduce((n, t) => n + t.need, 0)));
    if (qty > 0) {
      const first = inWindow.find((t) => t.gap > 0) || inWindow[0];
      covers.push({ id: d.id, item: d.item, substitute: d.substitute, qty, date: first.date });
    }
  }
  return covers;
}
export function withReceipts(view, itemId, st, covers) {
  if (!covers.length) return view;
  return {
    ...view,
    stock: {
      ...view.stock,
      [itemId]: { ...st, deliveries: [...openReceipts(st), ...covers.map((c) => ({ qty: c.qty, date: c.date, line: c.id }))] },
    },
  };
}
