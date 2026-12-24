// Price history, the last-time-buy calculator and the alternates engine.
import { steady } from "./steady.js";
import {
  amlOf,
  avlOf,
  currentRev,
  supplyPosition,
  lastTimeBuy,
  isPurchased,
  itemById,
} from "./rules.js";
import { validDate } from "./exchange.js";
import { raiseRequisition } from "./followup.js";

const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
const clamp = (n, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, n));

// ---------- price history ----------

/** Invented quarterly history for the demo, ending at each approved price. */
export function seedHistory(avl, mfrParts, aml, suppliers, end = "2026-11-02") {
  const drift = (itemId, life) =>
    ["EOL", "Obsolete"].includes(life)
      ? 0.18
      : life === "NRND"
        ? 0.09
        : itemId.startsWith("310")
          ? 0.12
          : itemId.startsWith("340")
            ? -0.06
            : itemId.startsWith("300")
              ? 0.04
              : 0.02;
  const out = [];
  for (const v of avl) {
    const mp = mfrParts.find((m) => m.id === v.mfrPartId),
      itemId = aml.find((a) => a.mfrPartId === v.mfrPartId)?.itemId,
      source = suppliers.find((x) => x.id === v.supplierId)?.name;
    if (!mp || !itemId || !source) continue;
    const total = drift(itemId, mp.lifecycle);
    for (let i = 0; i < 6; i++) {
      const d = new Date(end + "T12:00:00Z");
      d.setUTCMonth(d.getUTCMonth() - (5 - i) * 3);
      // a small repeatable wobble so the lines are not perfectly straight
      const wobble = i === 5 ? 0 : (((v.id.length * 7 + i * 13) % 5) - 2) / 200;
      const price = v.unitPrice / (1 + (total * (5 - i)) / 5) + v.unitPrice * wobble;
      out.push({
        id: [itemId, mp.mpn, source, d.toISOString().slice(0, 10)]
          .join("|")
          .toUpperCase(),
        itemId,
        mpn: mp.mpn,
        source,
        price: round(price, price < 1 ? 4 : 2),
        lead: v.leadTimeWeeks,
        available: null,
        asOf: d.toISOString().slice(0, 10),
        origin: "approved",
      });
    }
  }
  return out;
}

/** Every known price point for a part: saved history, quotes and today's approved offers. */
export function pricePoints(s, itemId) {
  const seen = new Set(),
    out = [];
  const add = (p) => {
    const k = [p.mpn, p.source, p.asOf].join("|").toUpperCase();
    if (p.price == null || seen.has(k)) return;
    seen.add(k);
    out.push(p);
  };
  for (const p of s.priceHistory || []) if (p.itemId === itemId) add(p);
  for (const q of s.quotes || [])
    if (q.itemId === itemId)
      add({ ...q, origin: "quote", lead: q.lead, available: q.available });
  if (!out.some((p) => p.origin === "approved"))
    for (const a of amlOf(s, itemId))
      for (const v of avlOf(s, a.part.id))
        add({
          itemId,
          mpn: a.part.mpn,
          source: v.supplier?.name,
          price: v.unitPrice,
          lead: v.leadTimeWeeks,
          available: null,
          asOf: new Date().toLocaleDateString("sv-SE"),
          origin: "approved",
        });
  return out.sort((a, b) => a.asOf.localeCompare(b.asOf));
}

/** One line per source, with trend, range and the gap to the standard cost. */
export function priceStats(s, itemId) {
  const groups = new Map();
  for (const p of pricePoints(s, itemId)) {
    const k = p.mpn + " · " + p.source;
    if (!groups.has(k))
      groups.set(k, { key: k, mpn: p.mpn, source: p.source, points: [] });
    groups.get(k).points.push(p);
  }
  const standard = currentRev(s, itemId)?.cost ?? null;
  const series = [...groups.values()].map((g) => {
    const first = g.points[0],
      latest = g.points.at(-1),
      prices = g.points.map((p) => p.price);
    return {
      ...g,
      first: first.price,
      latest: latest.price,
      asOf: latest.asOf,
      lead: latest.lead,
      min: Math.min(...prices),
      max: Math.max(...prices),
      changePct: first.price
        ? round(((latest.price - first.price) / first.price) * 100, 1)
        : 0,
      variance: standard == null ? null : round(latest.price - standard, 4),
    };
  });
  series.sort((a, b) => a.latest - b.latest);
  const best = series[0] || null;
  return {
    itemId,
    standard,
    series,
    best,
    sources: series.length,
    spread: series.length > 1 ? round(series.at(-1).latest - best.latest, 4) : 0,
    variancePct:
      best && standard
        ? round(((best.latest - standard) / standard) * 100, 1)
        : null,
  };
}

/** Parts whose buying price moved the most. Used by the page and by Ask Boxy. */
export const priceMovers = (s) => steady(() => movers(s));
function movers(s) {
  return s.items
    .filter((i) => isPurchased(s, i.id))
    .map((i) => {
      const st = priceStats(s, i.id),
        used = supplyPosition(s, i.id);
      const line =
        st.series.find(
          (x) =>
            x.source === used.offer?.supplier?.name &&
            amlOf(s, i.id).some(
              (a) => a.part.id === used.offer?.mfrPartId && a.part.mpn === x.mpn,
            ),
        ) || st.best;
      return {
        id: i.id,
        description: currentRev(s, i.id)?.description,
        line,
        stats: st,
        buy: used.buy,
        // what the trend adds to the buy now planned
        effect: line ? round((line.latest - line.first) * used.buy) : 0,
      };
    })
    .filter((x) => x.line)
    .sort((a, b) => Math.abs(b.line.changePct) - Math.abs(a.line.changePct));
}

/** Add one quote to the history. */
export function priceOp(s, u, f, fail, log) {
  const price = Number(f.price);
  if (
    !amlOf(s, f.item).some(
      (a) => a.part.mpn.toUpperCase() === String(f.mpn || "").toUpperCase(),
    )
  )
    fail("Choose a manufacturer part approved for this item.");
  if (!f.source?.trim()) fail("Name the supplier or source.");
  if (!Number.isFinite(price) || price <= 0) fail("Enter a price above zero.");
  if (!validDate(f.asOf) || f.asOf > new Date().toLocaleDateString("sv-SE"))
    fail("Use a quote date that is not in the future.");
  const id = [f.item, f.mpn, f.source.trim(), f.asOf].join("|").toUpperCase();
  s.priceHistory ??= [];
  if (s.priceHistory.some((p) => p.id === id))
    fail("That source already has a quote on this date.");
  s.priceHistory.push({
    id,
    itemId: f.item,
    mpn: f.mpn,
    source: f.source.trim(),
    price,
    lead: f.lead === "" || f.lead == null ? null : Number(f.lead),
    available: f.available === "" || f.available == null ? null : Number(f.available),
    asOf: f.asOf,
    origin: "manual",
    by: u.name,
  });
  log(s, u, "Quote recorded", f.item, f.source + " " + price + " on " + f.asOf);
}

// ---------- last-time buy ----------

export const LTB_DEFAULTS = { months: 24, service: 5, yield: 2, low: 0.8, high: 1.25 };

/** Three demand scenarios for the final purchase of a part that is going away. */
export function ltbPlan(s, itemId, input = {}) {
  const p = supplyPosition(s, itemId),
    rev = currentRev(s, itemId);
  if (!rev) return null;
  const price = p.offer?.unitPrice ?? rev.cost ?? 0;
  const dates = (s.buildPlan || []).map((b) => b.date).filter(Boolean).sort();
  const span = dates.length
    ? Math.max(
        1,
        Math.round(
          (Date.parse(dates.at(-1)) - Date.parse(dates[0])) / (30.4 * 864e5),
        ) + 1,
      )
    : 1;
  const num = (v, d) => (Number.isFinite(Number(v)) && v !== "" && v != null ? Number(v) : d);
  const months = clamp(num(input.months, LTB_DEFAULTS.months), 0, 240),
    monthly = Math.max(0, num(input.monthly, Math.round(p.gross / span))),
    service = clamp(num(input.service, LTB_DEFAULTS.service), 0, 100),
    loss = clamp(num(input.yield, LTB_DEFAULTS.yield), 0, 50),
    low = clamp(num(input.low, LTB_DEFAULTS.low), 0, 10),
    high = clamp(num(input.high, LTB_DEFAULTS.high), 0, 10);
  const total = (mult) => {
    const tail = Math.ceil(monthly * months * mult),
      // spares are covered once, by the percentage or the fixed reserve, whichever is larger
      serviceQty = Math.max(Math.ceil(((p.gross + tail) * service) / 100), p.service),
      yieldQty = Math.ceil(((p.gross + tail + serviceQty) * loss) / 100);
    return { tail, serviceQty, yieldQty, need: p.gross + tail + serviceQty + yieldQty };
  };
  const floor = total(low).need + p.safety,
    onHand = p.onHand - (p.faulty ? p.scrapped : 0), // faulty units cover nothing
    onOrder = p.onOrder - p.unconfirmed; // orders nobody has dated cannot cover a final buy
  const scenarios = [
    ["Conservative", low],
    ["Baseline", 1],
    ["Aggressive", high],
  ].map(([name, mult]) => {
    const t = total(mult);
    const net = Math.max(0, t.need + p.safety - onHand - onOrder);
    const buy = net > 0 ? Math.ceil(Math.max(net, p.moq) / p.pack) * p.pack : 0;
    // what is left over if you buy this much and demand comes in at the conservative level
    const excess = Math.max(0, onHand + onOrder + buy - floor);
    return {
      name,
      mult,
      plan: p.gross,
      ...t,
      safety: p.safety,
      onHand,
      onOrder,
      net,
      buy,
      cash: round(buy * price),
      excess,
      excessValue: round(excess * price),
    };
  });
  return {
    itemId,
    description: rev.description,
    price,
    moq: p.moq,
    pack: p.pack,
    lead: p.lead,
    serviceReserve: p.service,
    faulty: p.faulty,
    scrapDate: p.scrapDate,
    inputs: { months, monthly, service, yield: loss, low, high },
    deadline: lastTimeBuy(s, itemId),
    scenarios,
    saved: s.ltb?.[itemId] || null,
  };
}

/** Parts with a manufacturer end-of-life notice, soonest deadline first. */
export const ltbParts = (s) =>
  s.items
    .filter((i) => isPurchased(s, i.id))
    .map((i) => ({ id: i.id, ltb: lastTimeBuy(s, i.id), rev: currentRev(s, i.id) }))
    .filter((x) => x.ltb)
    .sort((a, b) => a.ltb.date.localeCompare(b.ltb.date));

export function ltbOp(s, u, f, fail, log) {
  if (u.role !== "Admin" && u.approvalRole !== "Supply Chain")
    fail("Supply Chain or Admin records the last-time-buy decision.");
  const plan = ltbPlan(s, f.item, f.inputs);
  const pick = plan?.scenarios.find((x) => x.name === f.scenario);
  if (!pick) fail("Choose a part and a scenario.");
  (s.ltb ??= {})[f.item] = {
    inputs: plan.inputs,
    scenario: pick.name,
    buy: pick.buy,
    cash: pick.cash,
    by: u.name,
    at: new Date().toISOString(),
    note: (f.note || "").trim(),
  };
  log(s, u, "Last-time buy decided", f.item, pick.name + " · buy " + pick.buy);
  if (pick.buy > 0) {
    // the decision must not stop at a note: raise the request someone has to act on
    const pr = raiseRequisition(s, u, { item: f.item, qty: pick.buy, reason: "Last-time buy", needBy: plan.deadline?.date, note: (f.note || "").trim() });
    log(s, u, "Purchase request raised", pr.id, pr.item + " × " + pr.qty + " · need by " + (pr.needBy || "not set"));
    return pr.id;
  }
}

// ---------- alternates ----------

export const ALT_WEIGHTS = { qualification: 40, availability: 25, lead: 20, price: 15 };
const QUAL = { Approved: 100, Conditional: 60, Unqualified: 20 };
export const weightsOf = (s) => ({ ...ALT_WEIGHTS, ...(s.altWeights || {}) });

const quoteStock = (s, itemId, mpn, source) =>
  (s.quotes || [])
    .filter(
      (q) =>
        q.itemId === itemId &&
        q.mpn.toUpperCase() === mpn.toUpperCase() &&
        (!source || q.source === source),
    )
    .sort((a, b) => b.asOf.localeCompare(a.asOf))[0]?.available ?? null;

/** Ranked substitutes for a part. Every score shows its four ingredients. */
export function alternates(s, itemId, weights = weightsOf(s)) {
  const base = supplyPosition(s, itemId),
    basePrice = base.offer?.unitPrice ?? currentRev(s, itemId)?.cost ?? 0,
    short = base.net;
  const rows = [];
  // 1. Other approved sources for the same part number. No design change needed.
  for (const a of amlOf(s, itemId))
    for (const v of avlOf(s, a.part.id)) {
      if (v.id === base.offer?.id) continue;
      rows.push({
        kind: "source",
        itemId,
        label: a.part.mpn + " · " + v.supplier?.name,
        mpn: a.part.mpn,
        supplier: v.supplier?.name,
        qualification: ["EOL", "Obsolete"].includes(a.part.lifecycle)
          ? "Conditional"
          : "Approved",
        why:
          a.part.lifecycle === "Active"
            ? "Already on the approved manufacturer list"
            : "Approved, but the manufacturer status is " + a.part.lifecycle,
        available: quoteStock(s, itemId, a.part.mpn, v.supplier?.name),
        price: v.unitPrice,
        lead: v.leadTimeWeeks,
        moq: v.moq,
      });
    }
  // 2. Different part numbers that engineering has listed as substitutes.
  for (const link of s.alternates || []) {
    if (link.itemId !== itemId || !itemById(s, link.altItemId)) continue;
    const p = supplyPosition(s, link.altItemId),
      free = Math.max(0, p.onHand - (p.faulty ? p.scrapped : 0) + p.onOrder - p.unconfirmed - p.gross - p.reserve),
      quoted = amlOf(s, link.altItemId)
        .map((a) => quoteStock(s, link.altItemId, a.part.mpn))
        .filter((x) => x != null);
    rows.push({
      kind: "part",
      itemId: link.altItemId,
      label: link.altItemId + " · " + currentRev(s, link.altItemId)?.description,
      mpn: amlOf(s, link.altItemId)[0]?.part.mpn,
      supplier: p.offer?.supplier?.name,
      qualification: QUAL[link.status] ? link.status : "Unqualified",
      why: link.note || "Listed by engineering",
      available: quoted.length ? free + Math.max(...quoted) : free,
      price: p.offer?.unitPrice ?? currentRev(s, link.altItemId)?.cost ?? null,
      lead: p.lead,
      moq: p.moq,
    });
  }
  const sumW =
    weights.qualification + weights.availability + weights.lead + weights.price || 1;
  return rows
    .map((r) => {
      const parts = {
        qualification: QUAL[r.qualification],
        availability:
          r.available == null
            ? 50
            : short > 0
              ? clamp((r.available / short) * 100)
              : 100,
        lead: clamp(100 * (1 - (r.lead || 0) / 26)),
        price: r.price ? clamp((100 * basePrice) / r.price) : 50,
      };
      return {
        ...r,
        parts: Object.fromEntries(
          Object.entries(parts).map(([k, v]) => [k, Math.round(v)]),
        ),
        score: Math.round(
          (parts.qualification * weights.qualification +
            parts.availability * weights.availability +
            parts.lead * weights.lead +
            parts.price * weights.price) /
            sumW,
        ),
        saving: r.price != null ? round((basePrice - r.price) * (base.buy || 0)) : null,
        needsApproval: r.qualification !== "Approved",
      };
    })
    .sort((a, b) => b.score - a.score);
}

export function alternateOps(s, u, { kind, fields: f = {} }, fail, log) {
  if (kind === "altWeights") {
    if (u.role !== "Admin" && u.approvalRole !== "Supply Chain")
      fail("Supply Chain or Admin sets the scoring weights.");
    const w = {};
    for (const k of Object.keys(ALT_WEIGHTS)) {
      const n = Number(f[k]);
      if (!Number.isFinite(n) || n < 0 || n > 100)
        fail("Each weight is a number from 0 to 100.");
      w[k] = n;
    }
    if (!Object.values(w).some(Boolean)) fail("At least one weight must be above zero.");
    s.altWeights = w;
    log(s, u, "Alternate weights set", "alternates", JSON.stringify(w));
    return;
  }
  // The list of substitutes is an engineering decision.
  if (!["Engineer", "Admin"].includes(u.role))
    fail("An Engineer or Admin maintains the list of substitutes.");
  s.alternates ??= [];
  if (f.remove) {
    s.alternates = s.alternates.filter((x) => x.id !== f.remove);
    log(s, u, "Alternate removed", f.remove);
    return;
  }
  if (
    !isPurchased(s, f.item) ||
    !isPurchased(s, f.alt) ||
    f.item === f.alt ||
    !QUAL[f.status]
  )
    fail("Choose two different bought parts and a qualification status.");
  const id = f.item + ">" + f.alt,
    row = { id, itemId: f.item, altItemId: f.alt, status: f.status, note: (f.note || "").trim() };
  const old = s.alternates.find((x) => x.id === id);
  if (old) Object.assign(old, row);
  else s.alternates.push(row);
  log(s, u, "Alternate listed", f.item, f.alt + " · " + f.status);
}
