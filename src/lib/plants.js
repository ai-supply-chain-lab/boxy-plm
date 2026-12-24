// Plants: where things are built, and how stock, builds and change dates differ by site.
//
// The company totals (s.stock, s.buildPlan) stay the single source of truth. Each extra plant
// records only its own share, and the main plant always holds the rest. That way the shares
// can never drift from the totals, whoever updates them (a screen, an import or the ERP).
//
// A plant is planned by building a view of the record as that plant sees it (plantView in plantplan.js) and
// giving that view to the ordinary planning engine. There is no second engine to keep in step.
//
// rules.js imports this file, so keep it to rules.js and exchange.js. Anything heavier makes an
// import loop that can leave constants in other files undefined. Actions are in plantOps.js.
import { validDate } from "./exchange.js";
import { faultyAt } from "./faulty.js";
import {
  bomOf,
  changeById,
  qtyPer,
  releasedRev,
  revsOf,
  startsOn,
  todayIso,
} from "./rules.js";

export const MAIN = { id: "MAIN", name: "Main plant", country: "", main: true };

// ---------- plants ----------
export const plantsOf = (s) => (s.plants?.length ? s.plants : [MAIN]);
export const multiPlant = (s) => plantsOf(s).length > 1;
export const mainPlant = (s) => plantsOf(s).find((p) => p.main) || plantsOf(s)[0];
export const plantById = (s, id) => plantsOf(s).find((p) => p.id === id);
export const plantName = (s, id) => plantById(s, id)?.name || id || "";
export const others = (s) => plantsOf(s).filter((p) => p.id !== mainPlant(s).id);

// ---------- each plant's share of stock and open orders ----------
const onOrderNumber = (r, line) => {
  const po = String(r.po || "").toUpperCase(),
    l = String(line || "").toUpperCase();
  return !!po && (l === po || l.startsWith(po + "-") || l.startsWith(po + "/"));
};
/**
 * The plant an open order is delivered to. A planner's own choice wins. Otherwise a line that came
 * from a purchase request goes where the request was sent, so the plant survives when the ERP
 * reports the order. Everything else goes to the main plant.
 */
export function receiptPlant(s, itemId, d) {
  const from = d.request
    ? s.requisitions?.find((r) => r.id === d.request)
    : s.requisitions?.find((r) => r.item === itemId && r.plant && onOrderNumber(r, d.line));
  const chosen = (!d.request && s.receiptPlants?.[d.line]) || from?.plant;
  return plantById(s, chosen) ? chosen : mainPlant(s).id;
}

/**
 * What the other plants really hold of a company total. The total always wins: when shares claim more
 * than there is, the later plants in the list get less, and the screens ask someone to fix the shares.
 */
function shares(s, itemId, key) {
  let left = s.stock?.[itemId]?.[key] || 0;
  const out = {};
  for (const p of others(s)) {
    out[p.id] = Math.min(left, s.plantStock?.[p.id]?.[itemId]?.[key] || 0);
    left -= out[p.id];
  }
  out[mainPlant(s).id] = left;
  return out;
}

/** One plant's stock record for one part, in the shape the planning engine reads. */
export function plantStockOf(s, plantId, itemId) {
  const total = s.stock?.[itemId] || { onHand: 0, onOrder: 0 };
  const at = (key) => shares(s, itemId, key)[plantId] || 0;
  const out = { ...total, onHand: at("onHand"), safety: at("safety"), service: at("service") };
  if (total.deliveries) {
    out.deliveries = total.deliveries.filter((d) => receiptPlant(s, itemId, d) === plantId);
    out.onOrder = out.deliveries.reduce((n, d) => n + d.qty, 0);
  } else out.onOrder = at("onOrder");
  return out;
}

/**
 * After an on-order total arrives as one number: give each plant the orders that were placed for it,
 * and drop shares of orders that are no longer open. `placed` holds the requests the total now covers.
 * Dated order lines carry their own plant, so they need none of this.
 */
export function settleOrders(s, itemId, placed) {
  if (!multiPlant(s) || s.stock?.[itemId]?.deliveries) return;
  const main = mainPlant(s).id;
  for (const r of placed) {
    if (!r.plant || r.plant === main || !plantById(s, r.plant)) continue;
    const row = (((s.plantStock ??= {})[r.plant] ??= {})[itemId] ??= { onHand: 0, onOrder: 0, safety: 0, service: 0 });
    row.onOrder = (row.onOrder || 0) + r.qty;
  }
  const real = shares(s, itemId, "onOrder");
  for (const p of others(s)) {
    const row = s.plantStock?.[p.id]?.[itemId];
    if (row?.onOrder > real[p.id]) row.onOrder = real[p.id];
  }
}

/** One build split over the plants, never adding up to more than the build plan's total. */
export function splitBuild(s, b) {
  let kept = b.qty;
  const main = mainPlant(s).id;
  const sites = [];
  for (const x of b.sites || []) {
    if (x.plant === main || !plantById(s, x.plant)) continue;
    const qty = Math.min(kept, x.qty);
    kept -= qty;
    sites.push({ ...x, qty, date: x.date || b.date });
  }
  return { kept, sites };
}

/** The build plan with every plant's share written out as its own row. */
export function plantBuilds(s, plantId) {
  const main = mainPlant(s).id;
  const rows = [];
  for (const b of s.buildPlan || []) {
    const { kept, sites } = splitBuild(s, b);
    rows.push({ itemId: b.itemId, plant: main, qty: kept, date: b.date, lot: b.lot || null });
    for (const x of sites)
      rows.push({ itemId: b.itemId, plant: x.plant, qty: x.qty, date: x.date, lot: x.lot || null });
  }
  return rows.filter((r) => r.qty > 0 && (!plantId || r.plant === plantId));
}

/** Places where the plants claim more than the company has. The screen lists them; nothing is hidden. */
export function splitProblems(s) {
  const out = [];
  if (!multiPlant(s)) return out;
  const side = others(s);
  const ids = new Set(side.flatMap((p) => Object.keys(s.plantStock?.[p.id] || {})));
  for (const id of ids) {
    const st = s.stock?.[id] || {};
    for (const [key, word] of [["onHand", "on hand"], ["onOrder", "on order"], ["safety", "safety stock"], ["service", "service reserve"]]) {
      if (key === "onOrder" && st.deliveries) continue;
      const claimed = side.reduce((n, p) => n + (s.plantStock[p.id]?.[id]?.[key] || 0), 0);
      if (claimed > (st[key] || 0))
        out.push({ item: id, text: `${id}: plants claim ${claimed} ${word}, but the company total is ${st[key] || 0}.` });
    }
  }
  for (const b of s.buildPlan || []) {
    const claimed = (b.sites || []).reduce((n, x) => n + x.qty, 0);
    if (claimed > b.qty)
      out.push({ item: b.itemId, text: `${b.itemId}: plants plan ${claimed} builds, but the build plan total is ${b.qty}.` });
  }
  return out;
}

// ---------- when a change starts at each plant ----------
export const hasSiteTerms = (c) => !!(c?.sites?.length || c?.dispositions?.length);
export const siteOf = (c, plantId) => c?.sites?.find((x) => x.plant === plantId);

/**
 * The day a change starts at a plant. A lot rule ("from lot 5") is turned into the date of the
 * first planned build carrying that lot number or a later one, so planning can use it.
 */
export function cutoverAt(s, c, plantId) {
  const site = siteOf(c, plantId);
  if (!site) return { date: c?.effectiveDate || "", basis: "ECO date" };
  if (!site.fromLot) return { date: site.date, basis: "Plant date" };
  const builds = plantBuilds(s, plantId).filter(
    (b) =>
      b.lot &&
      c.affected.some((a) => a.itemId === b.itemId || qtyPer(s, b.itemId, a.itemId) > 0),
  );
  const first = builds
    .filter((b) => b.lot >= site.fromLot)
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  if (!first)
    return {
      date: site.date || c.effectiveDate || "",
      basis: "Lot not planned yet",
      lot: site.fromLot,
      warning: `No planned build at ${plantName(s, plantId)} reaches lot ${site.fromLot}. Planning uses ${site.date || c.effectiveDate || "no date"} until one does.`,
    };
  const late = builds.find((b) => b.lot < site.fromLot && b.date >= first.date);
  return {
    date: first.date,
    basis: "Lot",
    lot: site.fromLot,
    warning: late
      ? `Lot ${late.lot} is planned on ${late.date}, not before lot ${first.lot} on ${first.date}. Put the lots in date order, or lot ${late.lot} will be planned with the new revision.`
      : "",
  };
}

/** The day a revision starts at a plant. */
export const plantStart = (s, r, plantId) => {
  const c = r.ecoId && changeById(s, r.ecoId);
  return (c && siteOf(c, plantId) && cutoverAt(s, c, plantId).date) || startsOn(r);
};
/** The released revision a plant builds on a date. Plants can be on different revisions on the same day. */
export function plantRev(s, itemId, plantId, date = todayIso()) {
  let best = null;
  for (const r of revsOf(s, itemId)) {
    if (r.status !== "Released" && r.status !== "Superseded") continue;
    const start = plantStart(s, r, plantId);
    if (start <= date && (!best || start >= best.start)) best = { r, start };
  }
  return best?.r;
}

/** What to do with leftover stock of one part at one plant. Falls back from exact to general. */
export function dispositionAt(c, itemId, plantId) {
  const list = c.dispositions || [];
  return (
    list.find((d) => d.item === itemId && d.plant === plantId) ||
    list.find((d) => d.item === itemId && !d.plant) ||
    list.find((d) => !d.item && d.plant === plantId) || { action: c.disposition || "", unitCost: 0 }
  );
}

/**
 * The terms the planning engine reads from a change, for one plant: its own date there, and whether
 * stock of the changed items is scrapped there. The engine knows one disposition per change, so the
 * list of items is cut down to the ones this plant scraps.
 */
export function termsAt(s, c, plantId) {
  const scrapped = c.affected.filter((a) => /^scrap/i.test(dispositionAt(c, a.itemId, plantId).action));
  return {
    ...c,
    effectiveDate: cutoverAt(s, c, plantId).date,
    disposition: scrapped.length ? "Scrap existing stock" : "",
    affected: scrapped.length ? scrapped : c.affected,
    sites: undefined,
    dispositions: undefined,
    faultyHere: faultyAt(s, c, plantId),
  };
}

/** Problems with a change's plant dates. Shown on the change page and checked on submit and release. */
export function siteProblems(s, c) {
  const out = [];
  if (c?.type !== "ECO") return out;
  for (const site of c.sites || []) {
    const name = plantName(s, site.plant);
    if (!plantById(s, site.plant)) {
      out.push(`${c.id} has a date for ${site.plant}, which is no longer a plant. Remove it.`);
      continue;
    }
    const at = cutoverAt(s, c, site.plant);
    if (!validDate(at.date)) out.push(`Set a start date for ${name}.`);
    if (c.status === "Released") continue;
    for (const a of c.affected) {
      const old = releasedRev(s, a.itemId);
      if (old && validDate(at.date) && at.date < plantStart(s, old, site.plant))
        out.push(
          `${a.itemId} Rev ${old.rev} only starts at ${name} on ${plantStart(s, old, site.plant)}. The next revision cannot start before it.`,
        );
      // The release check covers the ECO date. A plant that starts earlier needs its parts released earlier too.
      const next = s.revisions.find((r) => r.itemId === a.itemId && r.ecoId === c.id && r.status === "Pending");
      for (const l of next && validDate(at.date) ? bomOf(s, next.id) : []) {
        if (c.affected.some((x) => x.itemId === l.childItemId)) continue;
        if (releasedRev(s, l.childItemId) && !plantRev(s, l.childItemId, site.plant, at.date))
          out.push(`${a.itemId} uses ${l.childItemId}, which is not in effect at ${name} on ${at.date}. Start the plant later.`);
      }
    }
  }
  return out;
}

/** Plant start dates and dispositions for the ERP packet. Empty for a change without them. */
export function packetSites(s, c) {
  const faulty = plantsOf(s)
    .map((p) => ({ plant: p.id, items: faultyAt(s, c, p.id) }))
    .filter((x) => x.items.length);
  const spares = faulty.length ? { scrapServiceReserve: faulty } : {};
  if (!hasSiteTerms(c)) return spares;
  return {
    ...spares,
    sites: plantsOf(s).map((p) => {
      const at = cutoverAt(s, c, p.id);
      return { plant: p.id, effective: at.date, ...(at.lot ? { fromLot: at.lot } : {}) };
    }),
    ...(c.dispositions?.length
      ? { dispositions: c.dispositions.map(({ item, plant, action }) => ({ item, plant, action })) }
      : {}),
  };
}
