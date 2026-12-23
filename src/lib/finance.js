// Financial impact of an ECO, and the sign-off that gates its release.
// Each dollar lands in exactly one bucket, so the buckets can be added up.
import { impact, today } from "./controls.js";
import { changeById, rolledCost, dated } from "./rules.js";
import { validDate } from "./exchange.js";
import { assessSites, bySite } from "./plantplan.js";
import { plantBuilds } from "./plants.js";

const round = (n) => Math.round(n * 100) / 100;

// Stock on the shelf that no remaining demand will use.
// Stock that a change scraps is lost whatever later demand says.
const idleOnHand = (p) =>
  Math.max(p.scrapped || 0, p.onHand - p.gross - p.reserve, 0);
// Open orders that no remaining demand will use, after the shelf stock is counted.
const idleOnOrder = (p) =>
  Math.max(0, p.onHand + p.onOrder - p.gross - p.reserve) - idleOnHand(p);

const hash = (text) => {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16);
};

/** The content of the change that a sign-off covers. Editing any of it voids the sign-off. */
export function fingerprint(s, c) {
  const revs = s.revisions.filter(
    (r) => r.ecoId === c.id && r.status === "Pending",
  );
  const ids = new Set(revs.map((r) => r.id));
  return hash(
    JSON.stringify([
      c.affected,
      c.effectiveDate,
      c.disposition,
      c.financeInputs || {},
      ...(c.sites || c.dispositions ? [c.sites || [], c.dispositions || []] : []),
      revs.map((r) => [r.id, r.cost, r.lifecycle]),
      s.bomLines
        .filter((l) => ids.has(l.parentRevId))
        .map((l) => [l.parentRevId, l.childItemId, l.qty]),
      ...(c.sourceEdits?.length ? [c.sourceEdits] : []),
    ]),
  );
}

/**
 * The record as of a date, for costing. dated() keeps released revisions only,
 * so a part that has never been released would cost zero and a swap to it
 * would look like a saving. Such parts keep their own revisions here.
 */
export function costView(s, date) {
  const d = dated(s, date);
  const have = new Set(d.revisions.map((r) => r.itemId));
  return {
    ...d,
    revisions: [...d.revisions, ...s.revisions.filter((r) => !have.has(r.itemId))],
  };
}

/** Dollar effect of releasing this ECO on the given cutover date. */
export function assess(s, id, cutover) {
  const c = changeById(s, id);
  if (!c || c.type !== "ECO") return null;
  if (!cutover && bySite(s, c)) return assessSites(s, id);
  const date = validDate(cutover)
    ? cutover
    : validDate(c.effectiveDate)
      ? c.effectiveDate
      : today();
  const scrapAll = /^scrap/i.test(c.disposition || "");
  const lines = impact(s, id, date).map((x) => {
    // Plant by plant: stock one plant strands is not used up by another plant's demand.
    const pairs = x.plants ? x.plants.map((p, i) => [p, x.old.plants[i]]) : [[x, x.old]];
    const added = (idle) => pairs.reduce((n, [now, was]) => n + Math.max(0, idle(now) - idle(was)), 0) * x.price;
    const stranded = added(idleOnHand);
    const committed = added(idleOnOrder);
    return {
      id: x.id,
      description: x.description,
      made: !!x.made,
      price: x.price,
      demandBefore: x.old.gross,
      demandAfter: x.gross,
      onHand: x.onHand,
      onOrder: x.onOrder,
      stranded: round(stranded),
      committed: round(committed),
      scrap: scrapAll ? round(stranded) : 0,
      scrapQty: x.scrapped || 0,
      newBuy: round(Math.max(0, x.amount - x.old.amount)),
      avoided: round(Math.max(0, x.old.amount - x.amount)),
    };
  });
  const sum = (k) => round(lines.reduce((t, x) => t + x[k], 0));
  const rework = Math.max(0, Number(c.financeInputs?.rework) || 0);
  // Recurring effect: cost of each planned build before and after the change.
  const next = {
    ...s,
    revisions: s.revisions.map((r) =>
      r.ecoId === id && r.status === "Pending"
        ? { ...r, status: "Released", effective: date }
        : r,
    ),
  };
  let savings = 0,
    units = 0;
  for (const b of plantBuilds(s)) {
    if (b.date < date) continue;
    const before = rolledCost(costView(s, b.date), b.itemId),
      after = rolledCost(costView(next, b.date), b.itemId);
    if (before !== after) {
      savings += (before - after) * b.qty;
      units += b.qty;
    }
  }
  const stranded = sum("stranded"),
    committed = sum("committed");
  return {
    id,
    date,
    disposition: c.disposition,
    lines,
    totals: {
      stranded,
      committed,
      scrap: sum("scrap"), // part of stranded, never added twice
      rework,
      exposure: round(stranded + committed + rework),
      newBuys: sum("newBuy"),
      avoided: sum("avoided"),
      savings: round(savings), // shown beside the gate, never blocks it
      savingsUnits: units,
    },
  };
}

/** Does this ECO need a financial sign-off, and does it hold a valid one? */
export function financeState(s, c, a = assess(s, c.id)) {
  if (!a || c.type !== "ECO") return { required: false, valid: true };
  if (c.status === "Released")
    return { required: !!c.finance, valid: true, signed: c.finance };
  const t = a.totals;
  const required = t.exposure > 0 || t.newBuys > 0 || t.avoided > 0;
  const signed = c.finance || null;
  let reason = "";
  if (!required) reason = "This change moves no inventory or purchase money.";
  else if (!signed) reason = "Supply Chain has not signed the financial impact.";
  else if (signed.hash !== fingerprint(s, c))
    reason = "The change was edited after sign-off. Sign again.";
  else if (signed.totals && t.exposure > signed.totals.exposure * 1.1 + 1000)
    reason =
      "Exposure has grown more than 10% since sign-off because stock or orders moved. Sign again.";
  else if (signed.totals && t.newBuys > signed.totals.newBuys * 1.1 + 1000)
    reason =
      "New purchases have grown more than 10% since sign-off because the build plan or stock moved. Sign again.";
  return {
    required,
    signed,
    valid: !required || (!!signed && !reason),
    reason,
  };
}

/** Sign-off and inputs. Called from operations(). */
export function financeOps(s, u, { kind, id, fields: f = {} }, fail, log, may) {
  const c = changeById(s, id);
  if (!c || c.type !== "ECO") fail("Choose an ECO.");
  if (["Released", "Cancelled"].includes(c.status))
    fail("This ECO is already finished.");
  if (kind === "financeInputs") {
    if (!may("finance") && !["Engineer", "Admin"].includes(u.role))
      fail("Supply Chain, an Engineer or an Admin enters rework cost.");
    const rework = Number(f.rework);
    if (!Number.isFinite(rework) || rework < 0)
      fail("Enter a rework cost of zero or more.");
    c.financeInputs = { rework };
    log(s, u, "Financial inputs", id, "rework " + rework);
    return;
  }
  if (!may("finance"))
    fail("Supply Chain or an Admin signs the financial impact.");
  if (!validDate(c.effectiveDate))
    fail("Set the effective date first. The numbers depend on the cutover.");
  const a = assess(s, id);
  if (a.totals.exposure > 0 && !f.note?.trim())
    fail("Say how the exposed stock and orders will be handled.");
  c.finance = {
    by: u.name,
    userId: u.id,
    at: new Date().toISOString(),
    hash: fingerprint(s, c),
    date: a.date,
    totals: a.totals,
    note: (f.note || "").trim(),
  };
  log(
    s,
    u,
    "Financial sign-off",
    id,
    "exposure " + a.totals.exposure + " · new buys " + a.totals.newBuys,
  );
}

/** Open ECOs ranked by exposure. Used by reports, the API and Ask Boxy. */
export function exposures(s) {
  return s.changes
    .filter(
      (c) =>
        c.type === "ECO" &&
        ["Draft", "In Review", "Approved"].includes(c.status),
    )
    .map((c) => {
      const a = assess(s, c.id);
      return { change: c, ...a.totals, state: financeState(s, c, a) };
    })
    .sort((a, b) => b.exposure - a.exposure);
}
