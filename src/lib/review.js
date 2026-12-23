import {
  currentRev,
  pendingRev,
  whereUsed,
  sourcingFlags,
  supplyPosition,
  byBuild,
  isPurchased,
  bomOf,
} from "./rules.js";
import { impact, today } from "./controls.js";
import { assess } from "./finance.js";
import { plantBuilds, splitBuild } from "./plants.js";

export function entryWarnings(s, id) {
  const flags = sourcingFlags(s, id);
  const life = currentRev(s, id)?.lifecycle;
  if (["Obsolete", "Not for New Design"].includes(life))
    flags.push({ level: "error", text: life });
  if (isPurchased(s, id)) {
    const plan = supplyPosition(s, id);
    if (plan.firstShort)
      flags.push({ level: "warn", text: "Plan short on " + plan.firstShort });
  }
  return flags;
}

// Walk released uses but stop following any path already removed by this ECO.
export function missingUses(s, c) {
  const included = new Set(c.affected.map((a) => a.itemId));
  const results = new Map();
  for (const id of included) {
    const rev = pendingRev(s, id);
    if (
      rev?.ecoId !== c.id ||
      !["Obsolete", "Not for New Design"].includes(rev.lifecycle)
    )
      continue;
    const seen = new Set([id]),
      queue = [id];
    for (const child of queue) {
      for (const { item } of whereUsed(s, child)) {
        const parent = item.id,
          pending = pendingRev(s, parent);
        if (
          pending?.ecoId === c.id &&
          !bomOf(s, pending.id).some((l) => l.childItemId === child)
        )
          continue;
        if (!included.has(parent)) {
          if (!results.has(parent))
            results.set(parent, {
              id: parent,
              uses: new Set(),
              direct: false,
              busy: pending?.ecoId,
            });
          const row = results.get(parent);
          row.uses.add(id);
          if (child === id) row.direct = true;
        }
        if (!seen.has(parent)) {
          seen.add(parent);
          queue.push(parent);
        }
      }
    }
  }
  return [...results.values()].sort(
    (a, b) => Number(b.direct) - Number(a.direct) || a.id.localeCompare(b.id),
  );
}

function shift(day, n) {
  return new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
}

// The build plan from a day on. Each plant can build on its own date, so each share is checked by itself.
function buildsFrom(s, start) {
  return (s.buildPlan || []).flatMap((b) => {
    if (!b.sites?.length) return b.date >= start ? [b] : [];
    const split = splitBuild(s, b);
    const kept = b.date >= start ? split.kept : 0;
    const sites = split.sites.filter((x) => x.date >= start);
    const qty = kept + sites.reduce((n, x) => n + x.qty, 0);
    return qty ? [{ ...b, sites, qty }] : [];
  });
}

/**
 * Can the parts that take over be there in time for this cutover? Lists the ones that cannot, and the
 * next start date after a planned build for which they can. That date asks more of the old part.
 */
function replacementCheck(plan, c, date) {
  const lateOn = (day) => assess(plan, c.id, day).replacements.filter((x) => x.late);
  const late = lateOn(date);
  if (!late.length) return {};
  const later = [...new Set(plantBuilds(plan).map((b) => shift(b.date, 1)))].filter((d) => d > date).sort();
  // The day after the last build needs no new parts at all, so it is not an answer.
  const inTime = later.slice(0, -1).find((d) => !lateOn(d).length) || "";
  return { late, inTime };
}

// The effective date is inclusive. Never split a day's builds or spend the safety reserve.
export function runout(s, c, start = today()) {
  if (
    c.status !== "Draft" ||
    c.type !== "ECO" ||
    c.disposition !== "Use up existing stock"
  )
    return null;
  if (s.revisions.some((r) => r.restricted))
    return {
      message:
        "A restricted BOM may affect demand. Ask a planner with full access to check run-out.",
    };
  const plan = {
    ...s,
    buildPlan: buildsFrom(s, start),
  };
  const retiring = impact(plan, c.id, start).filter(
    (x) => x.old.gross > x.gross,
  );
  if (!retiring.length)
    return {
      message:
        "No planned build uses fewer purchased parts yet. Check the draft BOM and upcoming builds.",
    };
  const limits = [];
  // With more than one plant, the first plant to run out sets the date.
  const stores = retiring
    .filter((x) => !x.made)
    .flatMap((x) =>
      x.plants
        ? x.plants.map((now, i) => ({ id: x.id, reserve: now.reserve, old: x.old.plants[i], less: x.old.plants[i].gross > now.gross, plant: now.plant }))
        : [{ id: x.id, reserve: x.reserve, old: x.old, less: true }],
    )
    .filter((x) => x.less);
  for (const x of stores) {
    const at = x.plant ? { plant: x.plant } : {};
    let free = (x.old.onHand || 0) - x.reserve;
    const receipts = x.old.confirmed.slice().sort((a, b) => a.date.localeCompare(b.date));
    // Walk the finished builds. A receipt helps a build only if it lands before the part is needed.
    for (const d of byBuild(x.old)) {
      while (receipts.length && receipts[0].date <= d.needBy) free += receipts.shift().qty;
      if (!d.need) continue;
      if (free < d.need) {
        limits.push({
          id: x.id,
          ...at,
          date: d.date,
          left: Math.max(0, free),
          short: true,
        });
        break;
      }
      free -= d.need;
      if (free === 0) {
        limits.push({
          id: x.id,
          ...at,
          date: shift(d.date, 1),
          left: 0,
          short: false,
        });
        break;
      }
    }
  }
  const first = limits.sort((a, b) => a.date.localeCompare(b.date))[0];
  if (!first) {
    // Stock outlasts the plan. Compare a switch after each build and keep the
    // earliest date that leaves the least stock without demand.
    const days = [...new Set(plantBuilds(plan).map((b) => shift(b.date, 1)))];
    const options = [...new Set([start, ...days])]
      .sort()
      .map((date) => ({ date, ...assess(plan, c.id, date).totals }));
    const best = options.reduce((a, b) => (b.exposure < a.exposure ? b : a));
    return {
      ...replacementCheck(plan, c, best.date),
      id: retiring[0].id,
      date: best.date,
      left: null,
      short: false,
      surplus: true,
      options,
    };
  }
  const check = replacementCheck(plan, c, first.date);
  const dates = [
    ...new Set(
      [
        shift(first.date, -1),
        first.date,
        shift(first.date, 1),
        c.effectiveDate,
        check.inTime,
      ].filter((d) => d && d >= start),
    ),
  ].sort();
  return {
    ...first,
    ...check,
    options: dates.map((date) => ({
      date,
      ...assess(plan, c.id, date).totals,
    })),
  };
}
