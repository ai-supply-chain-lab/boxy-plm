// Multi-level material requirements. Pure: no React, no storage, no knowledge of the app state.
// Every lookup arrives as a function, so the supply plan, the 18-month view and what-if checks
// all run the same arithmetic.
//
// The method is the textbook one. Work down one level at a time. At each made item, use stock
// first, plan a build for what is left, and ask for its components one build lead time earlier.

const DAY = 86400000;
const MAX_DEPTH = 20;

/** Move an ISO date by whole days. A blank or broken date stays as it is. */
export function shiftDate(date, days) {
  const t = Date.parse(date || "");
  if (!Number.isFinite(t) || !days) return date || "";
  return new Date(t + days * DAY).toISOString().slice(0, 10);
}

/**
 * How stock on hand that a change will scrap leaves the shelf. Builds before the cutover may
 * still use it. Whatever they leave is lost.
 */
export const scrapLeft = (onHand, needBefore, service = 0) => Math.max(0, onHand - needBefore - service);

/**
 * Lowest level at which each item appears, so an item is netted only after every parent has
 * asked for it.
 */
function levels(builds, childrenOf) {
  const level = new Map();
  const visit = (build, id, depth, path) => {
    if (path.has(id) || depth > MAX_DEPTH) return;
    if (level.has(id) && level.get(id) >= depth) return;
    level.set(id, depth);
    path.add(id);
    for (const l of childrenOf(build, id)) visit(build, l.childItemId, depth + 1, path);
    path.delete(id);
  };
  // builds that use the same BOMs give the same levels, so visit each product and date once
  const seen = new Set();
  for (const b of builds) {
    const key = b.itemId + "|" + b.date;
    if (seen.has(key)) continue;
    seen.add(key);
    visit(b, b.itemId, 0, new Set());
  }
  return level;
}

/**
 * Explode dated builds through every level.
 *
 * builds           [{ itemId, qty, date }] finished builds. They are the plan, so they are not
 *                  reduced by finished stock.
 * revisionOf(b,id) the revision build b uses, or a falsy value when there is none
 * linesOf(rev,b)   [{ childItemId, qty }]
 * made(id)         true when we build it, false when we buy it
 * leadWeeks(id,rev) build time of a made item
 * stockOf(id)      { onHand, safety, service, receipts: [{ date, qty }], scrapFrom, scrapAll } for a made item.
 *                  scrapAll means the part is faulty, so its spares are scrapped too
 *
 * Returns
 *   demand  Map id -> [{ build, date, need, per, depth }]  what builds need, and when
 *   orders  Map id -> [{ build, due, start, need, fromStock, qty }]  planned builds of made items
 *   gaps    [{ itemId, build, reason }]  made items the plan could not look inside
 */
export function explode({ builds, revisionOf, linesOf, made, leadWeeks, stockOf }) {
  const demand = new Map(),
    orders = new Map(),
    gaps = [],
    gapSeen = new Set();
  const childrenOf = (b, id) => {
    if (!made(id)) return [];
    const rev = revisionOf(b, id);
    return rev ? linesOf(rev, b).filter((l) => l.qty > 0) : [];
  };
  const level = levels(builds, childrenOf);

  // open requirements, one entry per item, build and date
  const open = new Map();
  // items waiting at each level, so the next one is found without looking through all of them
  const waiting = [],
    served = [];
  const ask = (id, build, date, need, per, depth) => {
    if (depth > MAX_DEPTH) return;
    if (!open.has(id)) {
      open.set(id, new Map());
      (waiting[level.get(id) || 0] ??= []).push(id);
    }
    const rows = open.get(id),
      key = build + "|" + date,
      row = rows.get(key);
    if (row) {
      row.need += need;
      row.per += per;
      row.depth = Math.max(row.depth, depth);
    } else rows.set(key, { build, date, need, per, depth });
  };
  const pass = (id, build, due, qty, per, depth) => {
    const b = builds[build],
      rev = revisionOf(b, id);
    if (!rev) {
      const key = id + "|" + build;
      if (!gapSeen.has(key)) {
        gapSeen.add(key);
        gaps.push({ itemId: id, build: b, reason: "No released revision on the build date" });
      }
      return;
    }
    const start = shiftDate(due, -7 * (leadWeeks(id, rev) || 0));
    for (const l of linesOf(rev, b))
      if (l.qty > 0) ask(l.childItemId, build, start, qty * l.qty, per * l.qty, depth + 1);
    return start;
  };

  builds.forEach((b, i) => {
    if (!made(b.itemId)) return;
    const start = pass(b.itemId, i, b.date, b.qty, 1, 0);
    if (!orders.has(b.itemId)) orders.set(b.itemId, []);
    orders.get(b.itemId).push({ build: b, due: b.date, start: start ?? b.date, need: b.qty, fromStock: 0, qty: b.qty, top: true });
  });

  const shelf = new Map(); // running stock per made item
  while (open.size) {
    const at = waiting.findIndex((q, n) => q && q.length > (served[n] || 0));
    const id = waiting[at][served[at] || 0];
    served[at] = (served[at] || 0) + 1;
    const rows = [...open.get(id).values()].sort(
      (a, b) => a.date.localeCompare(b.date) || builds[a.build].date.localeCompare(builds[b.build].date) || a.build - b.build,
    );
    open.delete(id);
    if (!demand.has(id)) demand.set(id, []);
    for (const r of rows)
      demand.get(id).push({ build: builds[r.build], date: r.date, need: r.need, per: r.per, depth: r.depth });
    if (!made(id)) continue;

    if (!shelf.has(id)) {
      const st = stockOf(id) || {};
      const cut = st.scrapFrom || "";
      const before = cut
        ? rows.filter((r) => builds[r.build].date < cut).reduce((n, r) => n + r.need, 0)
        : 0;
      shelf.set(id, {
        balance: st.onHand || 0,
        // spares of a faulty part are not protected before they are scrapped
        early: (st.safety || 0) + (st.scrapAll ? 0 : st.service || 0),
        reserve: (st.safety || 0) + (st.service || 0),
        receipts: (st.receipts || []).slice().sort((a, b) => a.date.localeCompare(b.date)),
        cut,
        scrap: cut ? scrapLeft(st.onHand || 0, before, st.scrapAll ? 0 : st.service) : 0,
      });
    }
    const st = shelf.get(id);
    for (const r of rows) {
      while (st.receipts.length && st.receipts[0].date <= r.date) st.balance += st.receipts.shift().qty;
      if (st.scrap && builds[r.build].date >= st.cut) {
        st.balance -= st.scrap;
        st.scrap = 0;
      }
      const qty = r.need > 0 ? Math.max(0, r.need + (builds[r.build].date < st.cut ? st.early : st.reserve) - st.balance) : 0;
      st.balance += qty - r.need;
      if (r.need > 0) {
        if (!orders.has(id)) orders.set(id, []);
        orders.get(id).push({
          build: builds[r.build],
          due: r.date,
          start: shiftDate(r.date, -7 * (leadWeeks(id, revisionOf(builds[r.build], id)) || 0)),
          need: r.need,
          fromStock: Math.max(0, r.need - qty),
          qty,
        });
      }
      // a covered requirement still passes its quantity per unit down, with nothing to make
      pass(id, r.build, r.date, qty, r.per, r.depth);
    }
  }
  return { demand, orders, gaps };
}
