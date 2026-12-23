// Planning feed: the data a planning system needs, as flat tables it can load as is.
// Pure functions of a state that redact() has already filtered for the token's user.
// The feed is generic. It names no planning product and assumes none.
import { validDate, openReceipts } from "./exchange.js";
import {
  bomOf,
  categoryOf,
  currentRev,
  amlOf,
  avlOf,
  toCsv,
  stockOf,
} from "./rules.js";

const day = (x) => String(x || "").slice(0, 10) || null;
const startOf = (r) => r.effective || day(r.releasedAt) || "";
export const hidden = (s, id) => !!s.hidden?.items?.includes(id);

/**
 * Stock rows with every open order, including one placed from a purchase request that the ERP has
 * not reported yet. Without it a planning system would ask for the same units again.
 */
const stockRows = (s) =>
  [...new Set([...Object.keys(s.stock || {}), ...(s.requisitions || []).map((r) => r.item)])]
    .filter((id) => !hidden(s, id))
    .map((id) => {
      const x = stockOf(s, id);
      return { id, x, orders: openReceipts(x) };
    });

/** Every released revision of an item with the dates it applies. The end date is the first day it no longer applies. */
export function effectivity(s) {
  const byItem = new Map();
  for (const r of s.revisions) {
    if (!["Released", "Superseded"].includes(r.status)) continue;
    if (!byItem.has(r.itemId)) byItem.set(r.itemId, []);
    byItem.get(r.itemId).push(r);
  }
  const rows = [];
  for (const list of byItem.values()) {
    // Same rule as dated() in rules.js: on a tie, the revision recorded last wins.
    const sorted = list
      .map((r, i) => ({ r, i, from: startOf(r) }))
      .sort((a, b) => a.from.localeCompare(b.from) || a.i - b.i);
    sorted.forEach((x, i) => {
      const to = sorted[i + 1]?.from ?? null;
      if (to === x.from) return; // replaced on the day it started, so it never applied
      rows.push({ rev: x.r, from: x.from || null, to });
    });
  }
  return rows;
}

const orderRows = (s, open) =>
  s.changes
    .filter((c) => c.type === "ECO" && open.includes(c.status))
    .flatMap((c) => c.affected.map((a) => ({ c, a })))
    .filter(({ a }) => !hidden(s, a.itemId));
const COMING = ["In Review", "Approved", "Released"];

/** name: [what it holds, column names, rows(state)] */
export const PLANNING_TABLES = {
  items: [
    "Every part and product: make or buy, unit, lifecycle, current revision, standard cost.",
    ["item", "description", "category", "makeOrBuy", "unit", "lifecycle", "revision", "standardCost", "leadTimeWeeks"],
    (s) =>
      s.items
        .filter((i) => !hidden(s, i.id))
        .map((i) => {
          const r = currentRev(s, i.id);
          return {
            item: i.id,
            description: r?.description ?? "",
            category: i.category,
            makeOrBuy: categoryOf(i.category).make ? "Make" : "Buy",
            unit: r?.uom ?? "",
            lifecycle: r?.lifecycle ?? "",
            revision: r?.rev ?? "",
            standardCost: r?.cost ?? null,
            leadTimeWeeks: r?.leadTimeWeeks ?? null,
          };
        }),
  ],
  bom: [
    "Released bills of material, one row per line, with the dates each revision applies.",
    ["parent", "parentRevision", "effectiveFrom", "effectiveTo", "component", "quantity", "unit"],
    (s) =>
      effectivity(s)
        .filter((x) => !hidden(s, x.rev.itemId))
        .flatMap((x) =>
          bomOf(s, x.rev.id)
            .filter((l) => l.qty > 0)
            .map((l) => ({
              parent: x.rev.itemId,
              parentRevision: x.rev.rev,
              effectiveFrom: x.from,
              effectiveTo: x.to,
              component: l.childItemId,
              quantity: l.qty,
              unit: currentRev(s, l.childItemId)?.uom ?? "",
            })),
        ),
  ],
  sources: [
    "Approved manufacturers and the supplier terms for each: price, lead time, minimum, pack.",
    ["item", "manufacturer", "mpn", "manufacturerStatus", "lastTimeBuyDate", "preference", "supplier", "unitPrice", "leadTimeWeeks", "minimumOrder", "packSize"],
    (s) =>
      s.items
        .filter((i) => !hidden(s, i.id))
        .flatMap((i) =>
          amlOf(s, i.id).flatMap((a) => {
            const base = {
              item: i.id,
              manufacturer: a.mfr?.name ?? "",
              mpn: a.part?.mpn ?? "",
              manufacturerStatus: a.part?.lifecycle ?? "",
              lastTimeBuyDate: a.part?.ltbDate ?? null,
              preference: a.preference ?? "",
            };
            const offers = avlOf(s, a.part?.id);
            return (offers.length ? offers : [null]).map((v) => ({
              ...base,
              supplier: v?.supplier?.name ?? null,
              unitPrice: v?.unitPrice ?? null,
              leadTimeWeeks: v?.leadTimeWeeks ?? null,
              minimumOrder: v?.moq ?? null,
              packSize: v ? v.pack ?? 1 : null,
            }));
          }),
        ),
  ],
  inventory: [
    "Stock on hand, total on order, safety stock and service reserve.",
    ["item", "onHand", "onOrder", "safetyStock", "serviceReserve"],
    (s) =>
      stockRows(s).map(({ id, x, orders }) => ({
        item: id,
        onHand: x.onHand || 0,
        onOrder: orders.reduce((n, d) => n + d.qty, 0),
        safetyStock: x.safety || 0,
        serviceReserve: x.service || 0,
      })),
  ],
  receipts: [
    "Open orders one by one. An empty date means the supplier has not confirmed one.",
    ["item", "order", "quantity", "dueDate"],
    (s) =>
      stockRows(s)
        .flatMap(({ id, x, orders }) =>
          orders.map((d) => ({
            item: id,
            order: (x.deliveries && d.line) || "",
            quantity: d.qty,
            dueDate: validDate(d.date) ? d.date : null,
          })),
        ),
  ],
  demand: [
    "The build plan: what is to be built, how many and when.",
    ["item", "date", "quantity"],
    (s) =>
      (s.buildPlan || [])
        .filter((b) => !hidden(s, b.itemId))
        .map((b) => ({ item: b.itemId, date: b.date || null, quantity: b.qty })),
  ],
  cutovers: [
    "Item revisions that change through an ECO. Firm means released. Not firm means it can still change.",
    ["change", "status", "firm", "effectiveDate", "item", "fromRevision", "toRevision", "stockDisposition"],
    (s) =>
      orderRows(s, COMING).map(({ c, a }) => ({
        change: c.id,
        status: c.status,
        firm: c.status === "Released",
        effectiveDate: c.effectiveDate || null,
        item: a.itemId,
        fromRevision: a.fromRev,
        toRevision: a.toRev,
        stockDisposition: c.disposition || "",
      })),
  ],
  "cutover-lines": [
    "The component changes inside each cutover: added, removed or a new quantity.",
    ["change", "firm", "effectiveDate", "parent", "component", "action", "fromQuantity", "toQuantity"],
    (s) =>
      orderRows(s, COMING).flatMap(({ c, a }) => {
        const rev = (letter) => s.revisions.find((r) => r.itemId === a.itemId && r.rev === letter);
        const old = new Map((a.fromRev ? bomOf(s, rev(a.fromRev)?.id) : []).map((l) => [l.childItemId, l.qty]));
        const next = new Map(bomOf(s, rev(a.toRev)?.id).map((l) => [l.childItemId, l.qty]));
        return [...new Set([...old.keys(), ...next.keys()])]
          .filter((id) => old.get(id) !== next.get(id))
          .map((id) => ({
            change: c.id,
            firm: c.status === "Released",
            effectiveDate: c.effectiveDate || null,
            parent: a.itemId,
            component: id,
            action: !old.has(id) ? "Added" : !next.has(id) ? "Removed" : "Quantity",
            fromQuantity: old.get(id) ?? 0,
            toQuantity: next.get(id) ?? 0,
          }));
      }),
  ],
  "purchase-requests": [
    "Buys a planner has asked for in Boxy, with the ERP order number once one exists.",
    ["request", "item", "quantity", "needBy", "status", "order"],
    (s) =>
      (s.requisitions || [])
        .filter((r) => !hidden(s, r.item))
        .map((r) => ({ request: r.id, item: r.item, quantity: r.qty, needBy: r.needBy || null, status: r.status, order: r.po || null })),
  ],
};

// Which feed tables to load again after a change to each part of the record.
const TOUCHES = {
  items: ["items"],
  revisions: ["items", "bom", "cutovers", "cutover-lines"],
  bomLines: ["bom", "cutover-lines"],
  changes: ["cutovers", "cutover-lines", "bom"],
  stock: ["inventory", "receipts"],
  buildPlan: ["demand"],
  aml: ["sources"],
  avl: ["sources"],
  mfrParts: ["sources"],
  requisitions: ["purchase-requests"],
};

const FEED = { base: "/api/v1/planning", tables: PLANNING_TABLES, touches: TOUCHES };

/** What moved, oldest first, from position `after`. Says which tables to load again, never who did it or the values. */
export function planningEvents(s, after, limit, eventOf, { tables: all, touches } = FEED) {
  const total = s.audit.length;
  // The log only grows. A position beyond its end means the workspace was replaced: start again.
  if (after > total) return { events: [], next: total, more: false, reset: true };
  const partOf = new Map();
  for (const a of s.aml || []) partOf.set(a.mfrPartId, a.itemId);
  const revs = new Map(s.revisions.map((r) => [r.id, r.itemId]));
  const lines = new Map(s.bomLines.map((l) => [l.id, l.parentRevId]));
  const known = new Set(s.items.map((i) => i.id));
  const itemsOf = (d) => {
    if (["items", "stock", "buildPlan"].includes(d.table)) return [d.id];
    if (d.table === "revisions") return [revs.get(d.id) ?? (d.field === "itemId" ? d.before : null)];
    if (d.table === "bomLines")
      return [revs.get(lines.get(d.id) ?? (d.field === "parentRevId" ? d.before : null)), d.field === "childItemId" ? d.before : null];
    if (d.table === "aml") return d.field === "itemId" ? [d.before, d.after] : [];
    if (d.table === "mfrParts") return [partOf.get(d.id)];
    if (d.table === "avl") return d.field === "mfrPartId" ? [partOf.get(d.before), partOf.get(d.after)] : [partOf.get((s.avl || []).find((v) => v.id === d.id)?.mfrPartId)];
    if (d.table === "plantStock") return [d.field]; // plant, then item
    if (d.table === "deviations") {
      const x = (s.deviations || []).find((r) => r.id === d.id);
      return [x?.item, x?.substitute];
    }
    if (d.table === "mboms") return [(s.mboms || []).find((r) => r.id === d.id)?.itemId];
    if (d.table === "requisitions") return [(s.requisitions || []).find((r) => r.id === d.id)?.item];
    return [];
  };
  const events = [];
  let seq = after;
  while (seq < total && events.length < limit) {
    const e = s.audit[total - 1 - seq]; // newest is first in the log
    seq += 1;
    const delta = e.delta || [];
    const tables = [...new Set(delta.flatMap((d) => touches[d.table] || []))];
    const items = [...new Set([...delta.flatMap(itemsOf), e.target].filter((id) => known.has(id) && !hidden(s, id)))];
    const change = s.changes.find((c) => c.id === e.target)?.id || null;
    // An import that kept no before and after values: the reader cannot tell what moved, so load all.
    const bulk = !delta.length && /^Imported/i.test(e.action || "");
    if (!tables.length && !change && !bulk) continue;
    events.push({ position: seq, at: e.at, event: eventOf(e), change, items, tables: bulk ? Object.keys(all) : tables });
  }
  return { events, next: seq, more: seq < total, reset: false };
}

const count = (v, d) => {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) && n >= 0 ? n : d;
};
// A cell that starts like a formula would run when the file is opened in a spreadsheet.
const plain = (v) => (typeof v === "string" && /^[=+\-@\t\r]/.test(v) ? "'" + v : v ?? "");

/** Answer GET /api/v1/planning/... Returns { status, body, type? }. */
export function planningFeed(s, seg, qs, eventOf, feed = FEED) {
  const stamp = { serial: s.serial || 0, asOf: new Date().toISOString() };
  if (!seg[1])
    return {
      status: 200,
      body: {
        data: {
          ...stamp,
          position: s.audit.length,
          tables: Object.entries(feed.tables).map(([name, [about, columns, rows]]) => ({ name, about, columns, rows: rows(s).length })),
        },
      },
    };
  if (seg[2]) return { status: 404, body: { error: "Resource not found." } };
  if (seg[1] === "events") {
    const limit = Math.min(1000, Math.max(1, count(qs.get("limit"), 200)));
    const { events, ...rest } = planningEvents(s, count(qs.get("after"), 0), limit, eventOf, feed);
    return { status: 200, body: { data: events, ...stamp, ...rest } };
  }
  const table = Object.hasOwn(feed.tables, seg[1]) && feed.tables[seg[1]];
  if (!table) return { status: 404, body: { error: "No planning table called " + seg[1] + ". GET " + feed.base + " lists them." } };
  const [, columns, build] = table;
  const rows = build(s);
  if (qs.get("format") === "csv")
    return { status: 200, type: "text/csv; charset=utf-8", body: toCsv([columns, ...rows.map((r) => columns.map((c) => plain(r[c])))]) + "\n" };
  const limit = Math.min(5000, Math.max(1, count(qs.get("limit"), 1000))),
    offset = count(qs.get("cursor"), 0);
  return {
    status: 200,
    body: {
      ...stamp,
      data: rows.slice(offset, offset + limit),
      page: { limit, total: rows.length, next: offset + limit < rows.length ? String(offset + limit) : null },
    },
  };
}

export const PLANNING_ROUTES = [
  ["GET /api/v1/planning", "Planning feed: the list of tables, row counts, the record's serial and your starting position for events."],
  ["GET /api/v1/planning/{table}", "One table: " + Object.keys(PLANNING_TABLES).join(", ") + ". Add ?format=csv for a file."],
  ["GET /api/v1/planning/events", "What moved since ?after=position, and which tables to load again."],
];
