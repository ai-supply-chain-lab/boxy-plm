// The record as one plant sees it, and the company position as the sum of its plants.
//
// Every plant is planned by giving a narrowed copy of the record to the ordinary planning engine in
// rules.js. The company plan then adds the plants up, so the Supply plan, the Plants page and the
// planning feed can never disagree. Stock in one plant does not hide a shortage in another.
//
// rules.js imports this file and this file imports rules.js. That is safe because nothing here runs
// while the files load. Keep it that way: no top-level constant may use an import.
import { bomOf, changeById, plannedBuilds, planGaps, supplyPosition, todayIso } from "./rules.js";
import { hasSiteTerms, mainPlant, multiPlant, plantBuilds, plantById, plantsOf, plantStart, plantStockOf, siteOf, termsAt } from "./plants.js";
import { during } from "./steady.js";
import { carryForward, mbomFor, stampOf } from "./mbom.js";
import { isLive, substitutions, withReceipts } from "./deviations.js";

/** Whole units, without letting a rounding error in the last decimal add one more. */
export const wholeUp = (n) => Math.ceil(n - 1e-6) + 0; // "+ 0" turns -0 into 0

/** What a supplier would be asked for to cover a need: at least the minimum order, in whole packs. */
export const orderQty = (n, moq = 1, pack = 1) => (n > 0 ? Math.ceil(Math.max(n, moq) / pack) * pack : 0);

// Everything in the view except stock and purchase requests, which are read live.
function frame(s, plantId) {
  const revisions = s.revisions.map((r) => {
    const c = r.ecoId && siteOf(changeById(s, r.ecoId), plantId);
    return c && r.status !== "Pending" ? { ...r, effective: plantStart(s, r, plantId) } : r;
  });
  const swaps = new Map();
  if (s.mboms?.length)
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
  return {
    plantScope: plantId,
    revisions,
    bomLines,
    changes: s.changes.map((c) =>
      c.type === "ECO" && c.status === "Released" && (hasSiteTerms(c) || c.faulty) ? termsAt(s, c, plantId) : c,
    ),
    buildPlan: plantBuilds(s, plantId),
  };
}
const requestsAt = (s, plantId) =>
  (s.requisitions || []).filter((r) => (plantById(s, r.plant) ? r.plant : mainPlant(s).id) === plantId);
const stockIds = (s, plantId) =>
  new Set([...Object.keys(s.stock || {}), ...Object.keys(s.plantStock?.[plantId] || {})]);

/** Same record, narrowed to one plant: its stock, its builds, its start dates and its manufacturing BOMs. */
export function plantView(s, plantId) {
  return {
    ...s,
    ...frame(s, plantId),
    requisitions: requestsAt(s, plantId),
    stock: Object.fromEntries([...stockIds(s, plantId)].map((id) => [id, plantStockOf(s, plantId, id)])),
  };
}

/** A plant's stock, worked out part by part when it is asked for. A large library asks for one part at a time. */
const liveStock = (s, plantId) => {
  const has = (id) => typeof id === "string" && (Object.hasOwn(s.stock || {}, id) || Object.hasOwn(s.plantStock?.[plantId] || {}, id));
  return new Proxy(
    {},
    {
      has: (_, id) => has(id),
      get: (_, id) => (has(id) ? plantStockOf(s, plantId, id) : undefined),
      ownKeys: () => [...stockIds(s, plantId)],
      getOwnPropertyDescriptor: (_, id) =>
        has(id) ? { value: plantStockOf(s, plantId, id), enumerable: true, configurable: true, writable: true } : undefined,
    },
  );
};

const viewCache = new WeakMap();
/** One view per plant, kept while the parts of the record it was built from stay the same. `epoch` comes from rules.js. */
export const plantViews = (s, epoch) => during("views", s, () => findViews(s, epoch));
function findViews(s, epoch) {
  const sign = [
    epoch, todayIso(), s.revisions.length, s.bomLines.length, s.changes?.length,
    JSON.stringify([s.plants, s.buildPlan, s.mboms]),
  ].join("|");
  const hit = viewCache.get(s);
  if (hit?.sign === sign) return hit.views;
  const views = plantsOf(s).map((p) => {
    const view = { ...s, ...frame(s, p.id), stock: liveStock(s, p.id) };
    Object.defineProperty(view, "requisitions", { get: () => requestsAt(s, p.id), enumerable: true });
    return { plant: p.id, view };
  });
  viewCache.set(s, { sign, views });
  return views;
}

/** True when a company figure has to be added up from plants: several plants, or terms only a plant view knows. */
export const plannedByPlant = (s) =>
  !s.plantScope &&
  (multiPlant(s) || !!s.mboms?.some((m) => m.status === "Released") || !!s.deviations?.some((d) => d.substitute && isLive(d)));

/** One part at one plant, with live deviations applied. `covers` comes from substitutions() for the same view. */
export function plantPosition(s, view, plantId, id, covers, extra = []) {
  const mine = covers.filter((c) => c.item === id);
  const out = covers.filter((c) => c.substitute === id);
  const lent = out.map((c) => ({
    date: c.date, need: c.qty, per: 1, builds: c.qty, item: s.items.find((i) => i.id === c.item), deviation: c.id,
  }));
  const st = view.stock[id] || { onHand: 0, onOrder: 0 };
  const p = supplyPosition(withReceipts(view, id, st, mine), id, [...lent, ...extra]);
  const covered = mine.reduce((n, c) => n + c.qty, 0);
  return {
    ...p,
    plant: plantId,
    gross: wholeUp(p.gross),
    net: wholeUp(p.net),
    onOrder: p.onOrder - covered, // a deviation is not a purchase order
    covered,
    deviations: [...mine, ...out].map((c) => c.id),
  };
}

// Stock of each plant on every day something moves at any plant.
function together(plants) {
  const dates = [...new Set(plants.flatMap((p) => p.timeline.map((d) => d.date)))].sort();
  const required = new Map(); // what each plant has had to buy so far
  return dates.map((date) => {
    const row = { date, need: 0, received: 0, orders: [], balance: 0, gap: 0 };
    for (const p of plants) {
      const own = p.timeline.find((d) => d.date === date);
      row.balance += (own || p.timeline.filter((d) => d.date < date).at(-1))?.balance ?? p.onHand ?? 0;
      if (!own) continue;
      row.need += own.need;
      row.received += own.received;
      row.orders.push(...own.orders);
      row.gap += own.gap;
      required.set(p.plant, wholeUp(own.required));
    }
    // A plant that is still short from an earlier day keeps counting, so the last row equals the net shortage.
    row.required = [...required.values()].reduce((a, b) => a + b, 0);
    return row;
  });
}

// Which open receipts to pull forward, latest first. A plant never needs more than its own late cover.
function pullForward(plants, units) {
  const room = new Map(plants.map((p) => [p.plant, Math.max(0, p.net - Math.max(0, p.reserve - p.balance))]));
  const late = plants
    .flatMap((p) => p.confirmed.filter((r) => p.firstGap && r.date > p.firstGap).map((r) => ({ ...r, plant: p.plant })))
    .sort((a, b) => b.date.localeCompare(a.date));
  const moves = [];
  for (const r of late) {
    const qty = Math.min(units, r.qty, wholeUp(room.get(r.plant)));
    if (!(qty > 0)) continue;
    moves.push({ ...r, qty });
    units -= qty;
    room.set(r.plant, room.get(r.plant) - qty);
  }
  return moves;
}

/**
 * One part for the whole company: the plants added up. A supplier takes one order and can deliver to
 * several plants, so the minimum and the pack are applied once, to the total.
 * Extra demand goes to the plant it names, otherwise to the main plant.
 */
export function companyPosition(s, itemId, extra, epoch) {
  const main = mainPlant(s).id;
  const plants = plantViews(s, epoch).map(({ plant, view }) =>
    plantPosition(
      s, view, plant, itemId,
      s.deviations?.length ? substitutions(s, view, plant, supplyPosition) : [],
      extra.filter((x) => (plantById(s, x.plant) ? x.plant : main) === plant),
    ),
  );
  const [one] = plants;
  const sum = (get) => plants.reduce((n, p) => n + (get(p) || 0), 0);
  const first = (key) => plants.map((p) => p[key]).filter(Boolean).sort()[0] || "";
  const order = (n) => orderQty(n, one.moq, one.pack);
  const blocked = plants.map((p) => p.blocked).find(Boolean) || "";
  const wanted = order(sum((p) => Math.max(0, p.net - p.onTheWay)));
  // One new order serves every plant, so only what it cannot cover has to be pulled forward.
  const lateBuy = order(sum((p) => Math.max(0, p.reserve - p.balance)));
  const expedite = Math.max(0, sum((p) => p.net) - lateBuy);
  const total = {};
  for (const k of ["gross", "net", "onHand", "onOrder", "unconfirmed", "balance", "coverGap", "safety", "service", "reserve", "onTheWay", "scrapped", "surplus", "covered", "excess"])
    total[k] = sum((p) => p[k]);
  for (const k of ["byProduct", "chase", "confirmed"])
    total[k] = plants.flatMap((p) => p[k].map((x) => ({ ...x, plant: p.plant })));
  for (const k of ["orderBy", "firstGap", "firstShort", "scrapDate"]) total[k] = first(k);
  // The stress test needs the scrap terms. They only add up when every plant scraps the part.
  const terms = plants.map((p) => p.scrapTerms);
  const scrapTerms = terms.every(Boolean)
    ? {
        from: terms.map((t) => t.from).sort()[0],
        later: terms.some((t) => t.later),
        faulty: terms.every((t) => t.faulty),
        safety: terms.reduce((n, t) => n + t.safety, 0),
        service: terms.reduce((n, t) => n + t.service, 0),
      }
    : undefined;
  return {
    ...one,
    ...total,
    scrapTerms,
    faulty: plants.map((p) => p.faulty).find(Boolean) || "",
    plant: undefined,
    deviations: [...new Set(plants.flatMap((p) => p.deviations))],
    timeline: together(plants),
    expedite,
    moves: pullForward(plants, expedite),
    purchasesAfterRush: blocked ? 0 : lateBuy,
    buy: blocked ? 0 : wanted,
    blocked,
    uncovered: blocked ? wanted : 0,
    plants,
  };
}

/**
 * The record to use when judging a draft ECO. A plant BOM belongs to one revision, so a new revision
 * starts without one. Comparing the plant BOM before with the engineering BOM after would report the
 * plant's own extras as an effect of the change. Until the plant releases a BOM for the new revision,
 * the check uses the one it would start from: its current BOM with the engineering change applied.
 */
export function likeForLike(s, ecoId) {
  if (!s.mboms?.length || s.plantScope) return s; // a plant view already has its BOMs in place
  const add = [];
  for (const a of changeById(s, ecoId)?.affected || []) {
    const of = (rev) => s.revisions.find((r) => r.itemId === a.itemId && r.rev === rev);
    const was = of(a.fromRev),
      next = of(a.toRev);
    const eng = next?.status === "Pending" ? bomOf(s, next.id) : [];
    if (!was || !eng.length) continue;
    for (const { id: plant } of plantsOf(s)) {
      const own = mbomFor(s, a.itemId, plant, was.id);
      if (!own || mbomFor(s, a.itemId, plant, next.id)) continue;
      const id = own.id + "/next";
      add.push({ ...own, id, revId: next.id, stamp: stampOf(s, next.id), ...carryForward(own, eng, id + "-") });
    }
  }
  return add.length ? { ...s, mboms: [...s.mboms, ...add] } : s;
}

/**
 * A released change as it stood just before release, so its effect can still be worked out afterwards.
 * Without this the "before" and the "after" are the same design and every figure is zero.
 */
export function beforeRelease(s, ecoId) {
  const c = changeById(s, ecoId);
  if (c?.type !== "ECO" || c.status !== "Released") return s;
  const previous = new Set();
  const revisions = s.revisions.map((r) => {
    if (r.ecoId !== ecoId || !["Released", "Superseded"].includes(r.status)) return r;
    // Only the newest release hands its place back. An older one was already replaced by a later change.
    if (r.status === "Released") previous.add(r.itemId + "|" + c.affected.find((a) => a.itemId === r.itemId)?.fromRev);
    return { ...r, status: "Pending", effective: undefined, releasedAt: null };
  });
  return {
    ...s,
    revisions: revisions.map((r) =>
      r.status === "Superseded" && previous.has(r.itemId + "|" + r.rev) ? { ...r, status: "Released" } : r,
    ),
    changes: s.changes.map((x) => (x.id === ecoId ? { ...x, status: "Approved" } : x)),
  };
}

/** Where a company shortage sits, for example [{ plant: "NORTH", net: 1520 }]. Empty when one plant is planned. */
export const shortAt = (p) => (p.plants?.length > 1 ? p.plants.filter((x) => x.net > 0) : []);

/** Planned builds of a made item at every plant. */
export const companyBuilds = (s, itemId, epoch) =>
  plantViews(s, epoch).flatMap(({ plant, view }) => plannedBuilds(view, itemId).map((o) => ({ ...o, plant })));

/** Assemblies no plant could look inside, each listed once per product and date. */
export function companyGaps(s, epoch) {
  const seen = new Map();
  for (const { view } of plantViews(s, epoch))
    for (const g of planGaps(view)) seen.set([g.itemId, g.product, g.date].join("|"), g);
  return [...seen.values()];
}
