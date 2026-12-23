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
    buildPlan: (s.buildPlan || []).filter((b) => b.date >= start),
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
  for (const x of retiring) {
    if (x.made) continue;
    let free = (x.old.onHand || 0) - x.reserve;
    const receipts = x.old.confirmed.slice().sort((a, b) => a.date.localeCompare(b.date));
    // Walk the finished builds. A receipt helps a build only if it lands before the part is needed.
    for (const d of byBuild(x.old)) {
      while (receipts.length && receipts[0].date <= d.needBy) free += receipts.shift().qty;
      if (!d.need) continue;
      if (free < d.need) {
        limits.push({
          id: x.id,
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
    const days = [...new Set(plan.buildPlan.map((b) => shift(b.date, 1)))];
    const options = [...new Set([start, ...days])]
      .sort()
      .map((date) => ({ date, ...assess(plan, c.id, date).totals }));
    const best = options.reduce((a, b) => (b.exposure < a.exposure ? b : a));
    return {
      id: retiring[0].id,
      date: best.date,
      left: null,
      short: false,
      surplus: true,
      options,
    };
  }
  const dates = [
    ...new Set(
      [
        shift(first.date, -1),
        first.date,
        shift(first.date, 1),
        c.effectiveDate,
      ].filter((d) => d >= start),
    ),
  ].sort();
  return {
    ...first,
    options: dates.map((date) => ({
      date,
      ...assess(plan, c.id, date).totals,
    })),
  };
}
