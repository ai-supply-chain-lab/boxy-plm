import { columns, schedule, validDate, splitReceipts } from "./exchange.js";
import { isPurchased, bomOf, chooseOffer, stockOf, addScrap, scrapCuts, todayIso, withScrap } from "./rules.js";
import { explode, scrapLeft, shiftDate } from "./mrp.js";
import { cutoverAt, plantsOf, termsAt } from "./plants.js";
import { likeForLike, orderQty, plantView, wholeUp } from "./plantview.js";
import { isLive } from "./deviations.js";
const validMonth = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
export function months(start) {
  if (!validMonth(start)) throw Error("Choose a starting month.");
  return Array.from({ length: 18 }, (_, i) =>
    new Date(Date.UTC(+start.slice(0, 4), +start.slice(5) - 1 + i, 1))
      .toISOString()
      .slice(0, 7),
  );
}
/**
 * Reads Boxy's monthly forecast CSV: Product, Month (YYYY-MM) and Quantity,
 * with optional Plant, Program and Confirmed columns. One row per product, plant,
 * program and month.
 */
export function parseForecast(text) {
  if (text.length > 3000000) throw Error("Limit the forecast file to 3 MB.");
  const lines = text
    .replace(/^\uFEFF/, "")
    .trim()
    .split(/\r?\n/)
    .filter((x) => x.trim());
  const headers = columns(lines.shift() || "");
  if (new Set(headers).size !== headers.length)
    throw Error("Remove duplicate column headers.");
  const missing = ["Product", "Month", "Quantity"].filter(
    (h) => !headers.includes(h),
  );
  if (missing.length)
    throw Error(
      "Add the " +
        missing.join(", ") +
        " column" +
        (missing.length > 1 ? "s" : "") +
        ". Download the sample CSV to see the format.",
    );
  const seen = new Set(),
    rows = [];
  for (const [i, line] of lines.entries()) {
    const cells = columns(line);
    const fail = (message) => {
      throw Error("Row " + (i + 2) + " · " + message);
    };
    if (cells.length !== headers.length)
      fail("Column count differs from the header.");
    const r = Object.fromEntries(headers.map((k, j) => [k, cells[j]]));
    const plant = r.Plant || "",
      program = r.Program || "",
      material = r.Product || "",
      month = r.Month,
      value = r.Quantity;
    if (!material) fail("Missing product.");
    if (!validMonth(month)) fail("Use YYYY-MM for Month.");
    if (!/^\d+(?:\.0+)?$/.test(value) || !Number.isSafeInteger(+value))
      fail("Expected whole units for " + month + ".");
    const key = JSON.stringify([plant, material, program, month]);
    if (seen.has(key)) fail("Duplicate product, plant, program and month.");
    seen.add(key);
    rows.push({
      plant,
      program,
      material,
      month,
      qty: +value,
      firm: /^(yes|true|1)$/i.test(r.Confirmed || ""),
    });
  }
  if (!rows.length) throw Error("No monthly quantities found.");
  return rows;
}
/**
 * Net one part month by month. Each demand row has the build day and, when the part goes into a
 * subassembly first, "by": the earlier day it must be on hand.
 */
export function netMonths(demand, stock = {}, terms = {}, retire = "", { today = "", scrapFrom = "", scrapAll = false, needs = null } = {}) {
  let balance = stock.onHand ?? 0;
  const receipts =
    stock.deliveries ??
    (stock.onOrder ? [{ qty: stock.onOrder, date: stock.eta }] : []);
  const dated = receipts
    .filter((x) => validDate(x.date) && x.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date));
  const undated = receipts
    .filter((x) => !validDate(x.date) || x.date < today)
    .reduce((a, b) => a + b.qty, 0);
  let i = 0,
    scrap = scrapFrom
      ? scrapLeft(balance, demand.filter((d) => d.day < scrapFrom).reduce((n, d) => n + d.qty, 0), scrapAll ? 0 : stock.service)
      : 0;
  const series = demand.map(({ day, qty, by = day }, k) => {
    if (scrap && day >= scrapFrom) {
      balance -= scrap;
      scrap = 0;
    }
    const opening = balance;
    let before = 0,
      late = 0;
    while (i < dated.length && dated[i].date <= by) before += dated[i++].qty;
    while (i < dated.length && dated[i].date.slice(0, 7) <= day.slice(0, 7))
      late += dated[i++].qty;
    // A retired part needs no safety stock, but units in the field still need spares. A faulty part
    // gets no spares before its stock is scrapped, and good ones after that if builds still use it.
    const spares = scrapAll && (day < scrapFrom || retire) ? 0 : stock.service || 0;
    const reserve = (retire && day >= retire ? 0 : stock.safety || 0) + spares;
    const net = needs ? needs[k] : qty ? Math.max(0, qty + reserve - opening - before) : 0;
    const multiple = terms.pack || 1;
    const suggested = net
      ? Math.ceil(Math.max(net, terms.moq || 1) / multiple - 1e-6) * multiple
      : 0;
    const orderBy =
      suggested && terms.leadTimeWeeks != null
        ? new Date(Date.parse(by) - terms.leadTimeWeeks * 7 * 86400000)
            .toISOString()
            .slice(0, 10)
        : "";
    balance = opening + before + suggested - qty + late;
    return {
      day,
      by,
      qty,
      opening,
      before,
      late,
      net,
      suggested,
      orderBy,
      closing: balance,
    };
  });
  return { series, undated };
}
export function horizon(s, rows, options) {
  const run = explodeMonths(s, rows, options);
  if (!run.builds.length && !run.inputs.length) throw Error("No forecast quantities in this horizon.");
  const warnings = new Set(run.warnings);
  const parts = [...run.demand.keys()].map((id) => partMonths(s, id, [run], warnings));
  return { parts, trace: run.trace, axis: run.axis, inputs: run.inputs, warnings: [...warnings] };
}

/**
 * The same forecast with every plant planned on its own stock, start dates and plant BOMs, then added up.
 * Each row names its plant. A supplier takes one order for all plants, so the minimum and the pack are
 * applied once a month to the total, as in the supply plan. What rounding adds is used by whichever
 * plant needs it next. Pass `only` to see one plant by itself.
 *
 * Trace and input rows carry the plant as their last value.
 */
export function horizonByPlant(s, rows, { only = "", ...options }) {
  const base = options.ecoId ? likeForLike(s, options.ecoId) : s;
  const runs = plantsOf(s)
    .filter((p) => !only || p.id === only)
    .map(({ id }) => {
      const view = plantView(base, id);
      const eco = options.ecoId && s.changes.find((c) => c.id === options.ecoId);
      if (eco)
        view.changes = view.changes.map((c) =>
          c.id === eco.id ? { ...c, effectiveDate: cutoverAt(s, eco, id).date } : c,
        );
      const mine = rows.filter((r) => r.plant === id);
      return { plant: id, ...explodeMonths(view, mine, { ...options, terms: eco ? termsAt(s, eco, id) : null }) };
    });
  if (!runs.some((r) => r.inputs.length)) throw Error("No forecast quantities in this horizon.");
  const warnings = new Set(runs.flatMap((r) => r.warnings));
  if (s.deviations?.some((d) => d.substitute && isLive(d) && runs.some((r) => r.plant === d.plant)))
    warnings.add("A live deviation swaps a part for now. The supply plan counts it. This forecast does not.");
  const ids = [...new Set(runs.flatMap((r) => [...r.demand.keys()]))];
  const tag = (key) => runs.flatMap((r) => r[key].map((row) => [...row, r.plant]));
  return {
    parts: ids.map((id) => partMonths(s, id, runs, warnings)),
    trace: tag("trace"),
    axis: runs[0].axis,
    inputs: tag("inputs"),
    warnings: [...warnings],
  };
}

function explodeMonths(
  s,
  rows,
  { start, day = 1, percent = 100, ecoId = "", swap = null, terms: ecoTerms = null },
) {
  const axis = months(start);
  if (
    !Number.isInteger(day) ||
    day < 1 ||
    day > 28 ||
    ![80, 100, 130].includes(percent)
  )
    throw Error("Check the build day and scenario.");
  const eco = ecoId && s.changes.find((c) => c.id === ecoId);
  if (
    ecoId &&
    (!eco ||
      !validDate(eco.effectiveDate) ||
      !["Draft", "In Review", "Approved"].includes(eco.status))
  )
    throw Error("Choose an open ECO with an effective date.");
  if (
    swap &&
    (!validDate(swap.date) ||
      swap.from === swap.to ||
      ![swap.from, swap.to].every(
        (id) => s.items.some((x) => x.id === id) && isPurchased(s, id),
      ))
  )
    throw Error("Select two different purchased parts and a cutover date.");
  const demand = new Map(),
    trace = [],
    warnings = new Set(),
    totals = new Map(),
    changed = new Set();
  const days = axis.map((m) => m + "-" + String(day).padStart(2, "0"));
  const empty = () => days.map((day) => ({ day, qty: 0 }));
  const get = (id) => {
    if (!demand.has(id)) demand.set(id, empty());
    return demand.get(id);
  };
  const effective = new Map();
  for (const c of s.changes)
    if (c.status === "Released" && c.type === "ECO")
      for (const a of c.affected) effective.set(a.itemId + "|" + a.toRev, c);
  for (const r of rows) {
    const j = axis.indexOf(r.month);
    if (j < 0) continue;
    const key = r.material + "|" + r.month;
    const t = totals.get(key) || { id: r.material, j, firm: 0, plan: 0 };
    t[r.firm ? "firm" : "plan"] += r.qty;
    totals.set(key, t);
  }
  const transitions = new Map(),
    previous = new Map();
  const items = new Set(s.items.map((x) => x.id));
  const inputs = [],
    builds = [],
    views = [];
  const history = new Map();
  for (const [i, date] of days.entries()) {
    const revisions = new Map();
    for (const r of s.revisions) {
      if (!["Superseded", "Released"].includes(r.status)) continue;
      const c = effective.get(r.itemId + "|" + r.rev);
      const when =
        r.effective || c?.effectiveDate || r.releasedAt?.slice(0, 10) || "";
      if (i === 0) {
        const past = history.get(r.itemId) || [];
        past.push({ r, when, order: c?.id || r.ecoId || "" });
        history.set(r.itemId, past);
      }
      if (
        when <= date &&
        (!revisions.has(r.itemId) || revisions.get(r.itemId).when <= when)
      )
        revisions.set(r.itemId, { r, when, order: c?.id || r.ecoId || "" });
    }
    if (eco && date >= eco.effectiveDate)
      for (const a of eco.affected) {
        const r = s.revisions.find(
          (x) =>
            x.itemId === a.itemId &&
            x.ecoId === eco.id &&
            x.status === "Pending",
        );
        if (!r) throw Error("Missing pending revision for " + a.itemId);
        revisions.set(a.itemId, { r, when: eco.effectiveDate, order: eco.id });
      }
    if (swap && date >= swap.date && !revisions.has(swap.to)) {
      const draft = s.revisions.find(
        (r) => r.itemId === swap.to && r.status === "Working",
      );
      if (draft) {
        revisions.set(swap.to, {
          r: draft,
          when: swap.date,
          order: "Simulation",
        });
        warnings.add(
          swap.to + " is unreleased. This substitution is for review only.",
        );
      }
    }
    views.push(revisions);
    function walk(id, qty, path, root) {
      if (!items.has(id) || s.hidden?.items?.includes(id))
        throw Error("Unknown or restricted item " + id);
      const rev = revisions.get(id);
      if (!rev) throw Error("No released revision for " + id + " on " + date);
      if (path.includes(id) || path.length > 20)
        throw Error("Invalid BOM path at " + id);
      if (isPurchased(s, id)) {
        get(id);
        return;
      }
      const lines = bomOf(s, rev.r.id);
      const prior =
        previous.get(id) ??
        (rev.when >= start + "-01"
          ? history
              .get(id)
              ?.filter((x) => x.when < rev.when)
              .sort((a, b) => b.when.localeCompare(a.when))[0]
          : null);
      if (prior && prior.r.id !== rev.r.id) {
        const old = bomOf(s, prior.r.id)
          .filter((x) => x.qty > 0)
          .map((x) => x.childItemId);
        const next = lines.filter((x) => x.qty > 0).map((x) => x.childItemId);
        for (const part of old.filter((x) => !next.includes(x))) {
          if (s.hidden?.items?.includes(part))
            throw Error("Restricted prior BOM");
          if (isPurchased(s, part)) get(part);
          transitions.set(part, {
            type: "Removed",
            when: rev.when,
            order: rev.order,
            parent: id,
          });
        }
        for (const part of next.filter((x) => !old.includes(x)))
          transitions.set(part, {
            type: "Added",
            when: rev.when,
            order: rev.order,
            parent: id,
          });
      }
      previous.set(id, rev);
      for (const line of lines) {
        if (!line.qty) continue;
        const replace =
          swap &&
          date >= swap.date &&
          line.childItemId === swap.from &&
          (!swap.parents || swap.parents.includes(id));
        const child = replace ? swap.to : line.childItemId;
        if (replace) {
          changed.add(line.childItemId);
          get(line.childItemId);
        }
        trace.push([
          date,
          root,
          id,
          rev.r.rev,
          rev.when,
          rev.order,
          child,
          revisions.get(child)?.r.rev || "",
          line.qty,
          qty * line.qty,
          replace ? swap.date : "",
        ]);
        walk(child, qty * line.qty, [...path, id], root);
      }
    }
    for (const t of totals.values())
      if (t.j === i) {
        const qty = t.firm + Math.round((t.plan * percent) / 100);
        inputs.push([date, t.id, qty, revisions.get(t.id)?.r.rev || ""]);
        if (qty) {
          walk(t.id, qty, [], t.id);
          builds.push({ itemId: t.id, qty, date, month: i });
        }
      }
  }
  if (swap && changed.size) {
    transitions.set(swap.from, {
      type: "Removed",
      when: swap.date,
      order: "Simulation",
    });
    transitions.set(swap.to, {
      type: "Added",
      when: swap.date,
      order: "Simulation",
    });
  }
  if (swap && !changed.size)
    warnings.add("No matching BOM demand after the proposed cutover.");
  // Same arithmetic as the supply plan: use subassembly stock first, then ask for parts one build
  // lead time earlier at each level. Quantities stay in the month of the finished build.
  const today = todayIso(),
    cuts = scrapCuts(s, today);
  if (eco) addScrap(cuts, s, ecoTerms || eco);
  const { demand: needs } = explode({
    builds: builds.filter((b) => !isPurchased(s, b.itemId)),
    revisionOf: (b, id) => views[b.month].get(id)?.r,
    linesOf: (rev, b) =>
      bomOf(s, rev.id).map((l) =>
        swap &&
        b.date >= swap.date &&
        l.childItemId === swap.from &&
        (!swap.parents || swap.parents.includes(rev.itemId))
          ? { ...l, childItemId: swap.to }
          : l,
      ),
    made: (id) => !isPurchased(s, id),
    leadWeeks: (id, rev) => Number(rev?.leadTimeWeeks) || 0,
    stockOf: (id) => {
      const st = stockOf(s, id);
      return {
        onHand: st.onHand || 0,
        safety: st.safety || 0,
        service: st.service || 0,
        receipts: splitReceipts(st, today).confirmed,
        scrapFrom: cuts.get(id)?.date,
        scrapAll: !!cuts.get(id)?.faulty,
      };
    },
  });
  const asks = new Map(); // every dated need, so shortages are found in the order they happen
  const ask = (id, row) => (asks.get(id) || asks.set(id, []).get(id)).push(row);
  for (const b of builds)
    if (isPurchased(s, b.itemId)) {
      get(b.itemId)[b.month].qty += b.qty;
      ask(b.itemId, { date: b.date, buildDate: b.date, need: b.qty, month: b.month });
    }
  for (const [id, rows] of needs) {
    if (!isPurchased(s, id)) continue;
    for (const r of rows) {
      ask(id, { date: r.date, buildDate: r.build.date, need: r.need, month: r.build.month });
      const bucket = get(id)[r.build.month];
      bucket.qty += r.need;
      if (r.need > 0 && !(bucket.by < r.date)) bucket.by = r.date;
    }
  }
  return { state: s, demand, asks, transitions, cuts, empty, today, trace, axis, inputs, builds, warnings: [...warnings] };
}

/**
 * Whole-unit months for several plants under one supplier order. Each plant's own need comes from
 * netMonths(). `spare` is what earlier rounding left over.
 */
function poolMonths(list, terms) {
  const near = 1e-6; // a scrap allowance can give part of a unit
  let spare = 0;
  return list[0].map((_, i) => {
    const at = list.map((series) => series[i]);
    const sum = (get) => at.reduce((n, b) => n + get(b), 0);
    const floor = (key) => sum((b) => Math.floor(b[key] + near));
    const need = sum((b) => b.suggested),
      net = Math.max(0, need - spare),
      suggested = orderQty(net, terms.moq || 1, terms.pack || 1);
    const opening = floor("opening") + spare,
      before = sum((b) => b.before),
      late = sum((b) => b.late);
    spare += suggested - need;
    const closing = floor("closing") + spare;
    const by = at.filter((b) => b.suggested).map((b) => b.by).sort()[0] || at.map((b) => b.by).sort()[0];
    return {
      day: at[0].day,
      by,
      qty: opening + before + suggested + late - closing,
      opening,
      before,
      late,
      net,
      suggested,
      orderBy: suggested && terms.leadTimeWeeks != null ? shiftDate(by, -7 * terms.leadTimeWeeks) : "",
      closing,
    };
  });
}

/**
 * What one plant has to buy for each month's builds, in whole units. Found day by day like the supply
 * plan: a later build with a longer lead time can need the part before an earlier build does, and an
 * order that lands between the two covers only one of them. The months add up to the net shortage.
 */
function monthlyNeeds(r, id, stock, cut) {
  const asks = (r.asks.get(id) || []).filter((x) => x.need > 0);
  const { demands, scrapTerms } = withScrap(stock, cut, asks);
  const { timeline } = schedule(scrapTerms ? { ...stock, scrapTerms } : stock, demands, 0, r.today);
  const needs = r.empty().map(() => 0);
  let sofar = 0,
    month = 0;
  for (const d of timeline) {
    const at = asks.filter((x) => x.date === d.date).map((x) => x.month);
    if (at.length) month = Math.max(...at);
    const add = wholeUp(d.required) - sofar;
    if (add > 0) {
      needs[month] += add;
      sofar += add;
    }
  }
  return needs;
}

/** One part over the months, for one plant or for several added up. */
function partMonths(s, id, runs, warnings) {
  const { offer, blocked } = chooseOffer(s, id, stockOf(s, id).offer);
  const terms = offer || {};
  if (blocked) warnings.add(blocked + ". Choose an alternate for " + id + ".");
  const moved = runs.map((r) => r.transitions.get(id)).filter(Boolean);
  const transition = moved.sort((a, b) => a.when.localeCompare(b.when))[0];
  const each = runs.map((r) => {
    const buckets = r.demand.get(id) || r.empty(),
      stock = stockOf(r.state, id),
      own = r.transitions.get(id) || transition,
      cut = r.cuts.get(id);
    const retired = own?.type === "Removed" && !buckets.some((b) => b.day >= own.when && b.qty > 0);
    const { series, undated } = netMonths(buckets, stock, {}, retired ? own.when : "", {
      today: r.today,
      scrapFrom: cut?.date,
      scrapAll: !!cut?.faulty,
      needs: monthlyNeeds(r, id, stock, cut),
    });
    // spares set aside for service are not leftovers, unless the part is faulty
    const keep = retired && cut?.faulty ? 0 : stock.service || 0;
    return { plant: r.plant, series, undated, retired, keep, net: series.reduce((n, b) => n + b.suggested, 0) };
  });
  const sum = (get) => each.reduce((n, x) => n + get(x), 0);
  const series = poolMonths(each.map((x) => x.series), terms);
  const undated = sum((x) => x.undated);
  if (undated) warnings.add("Undated and overdue receipts excluded. Confirm delivery dates in ERP.");
  if (!offer) warnings.add("Some parts lack supplier terms. Their order dates are unknown.");
  if (!s.stock[id]) warnings.add("Missing inventory treated as zero.");
  const buys = series.filter((b) => b.suggested);
  return {
    id,
    transition,
    series,
    undated,
    terms,
    first: buys[0],
    last: buys.at(-1),
    retired: each.every((x) => x.retired),
    remaining: Math.max(0, series.at(-1).closing - sum((x) => x.keep)),
    // whole units each plant is short of, before the supplier's minimum and pack
    plants: each.length > 1 ? each.map(({ plant, net }) => ({ plant, net })) : [],
  };
}
