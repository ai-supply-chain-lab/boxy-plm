// Ask Boxy, cross-module questions. Each answer joins data from two or more
// areas (changes, supply, sourcing, price) and lists the records it used.
import { steady } from "./steady.js";
import { exposures } from "./finance.js";
import { alternates, ltbPlan, ltbParts } from "./sourcing.js";
import { supplyPosition, isPurchased, currentRev, lastTimeBuy, sourcingFlags } from "./rules.js";

const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12 };
const part = (id) => ({ href: "#item-" + id, text: id });
const usd = (n) => ({ money: n });
const iso = (d) => d.toISOString().slice(0, 10);

function positions(s) {
  return steady(() => s.items
    .filter((i) => isPurchased(s, i.id))
    .map((i) => ({ id: i.id, rev: currentRev(s, i.id), ...supplyPosition(s, i.id) })));
}

/** Returns null when the question is not one of the cross-module kinds. */
export function insight(s, question, now = new Date()) {
  const q = String(question || "").toLowerCase();
  const day = now.toLocaleDateString("sv-SE");

  // 1. Which ECOs create more than $X in excess inventory?
  if (/\beco'?s?\b/.test(q) && /excess|stranded|exposure|inventory|write/.test(q)) {
    const m =
      q.match(/\$\s*([\d][\d,.]*)\s*(k|thousand|m|million)?\b/) ||
      q.match(/(?:more than|over|above|exceed\w*)\s*([\d][\d,.]*)\s*(k|thousand|m|million)?\b/);
    const limit = m
      ? Number(m[1].replace(/,/g, "")) * ({ k: 1e3, thousand: 1e3, m: 1e6, million: 1e6 }[m[2]] || 1)
      : 0;
    const all = exposures(s),
      rows = all.filter((x) => x.exposure > limit);
    return {
      title: "Open ECOs with more than " + limit.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }) + " of exposed inventory",
      summary: rows.length
        ? rows.length + " of " + all.length + " open ECOs pass that limit."
        : "None of the " + all.length + " open ECOs pass that limit. The largest is " +
          (all[0] ? all[0].change.id + " at $" + Math.round(all[0].exposure).toLocaleString("en-US") : "zero") + ".",
      heads: ["ECO", "Title", "Status", "Stranded stock", "Open orders", "Exposure", "Financial sign-off"],
      rows: (rows.length ? rows : all).map((x) => [
        { href: "#change-" + x.change.id, text: x.change.id },
        x.change.title,
        x.change.status,
        usd(x.stranded),
        usd(x.committed),
        usd(x.exposure),
        !x.state.required ? "Not needed" : x.state.valid ? "Signed" : "Missing",
      ]),
      note: "Exposure is stock on the shelf plus open orders that the change leaves without demand, plus entered rework. Uses changes, BOMs, the build plan, stock and prices.",
    };
  }

  // 2. Which components threaten next quarter's production?
  if (/threat|at risk|jeopard|endanger/.test(q) && /quarter|production|build/.test(q)) {
    const qStart = new Date(Date.UTC(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3 + 3, 1)),
      qEnd = new Date(Date.UTC(qStart.getUTCFullYear(), qStart.getUTCMonth() + 3, 0));
    const end = iso(qEnd);
    const rows = positions(s)
      .filter((p) => p.net > 0 && ((p.firstGap && p.firstGap <= end) || (p.orderBy && p.orderBy <= end)))
      .map((p) => {
        const ltb = lastTimeBuy(s, p.id);
        const why = [
          p.orderBy && p.orderBy < day ? "Order date has passed" : p.orderBy ? "Must be ordered in the quarter" : "",
          ltb && !ltb.passed ? "Last-time buy " + ltb.date : "",
          ...sourcingFlags(s, p.id).filter((f) => f.level !== "info").map((f) => f.text),
        ].filter(Boolean);
        return { p, why, late: p.orderBy && p.orderBy < day };
      })
      .sort((a, b) => (b.late ? 1 : 0) - (a.late ? 1 : 0) || String(a.p.orderBy).localeCompare(String(b.p.orderBy)));
    return {
      title: "Components that threaten production through " + end,
      summary: rows.length
        ? rows.length + " short parts either gap or must be ordered by " + end + ". " + rows.filter((r) => r.late).length + " are already past their order date."
        : "No short part gaps or needs ordering before " + end + ".",
      heads: ["Part", "Description", "Short", "First gap", "Order by", "Lead", "Why it is a threat"],
      rows: rows.map(({ p, why }) => [part(p.id), p.rev?.description, p.net, p.firstGap || "", p.orderBy || "", p.lead + " wk", why.join(" · ")]),
      note: "Next quarter is " + iso(qStart) + " to " + end + ". A part counts when its first shortage, or the date it must be ordered by, falls on or before the end of that quarter. Uses the build plan, stock, open orders, lead times and sourcing status.",
    };
  }

  // 3. What happens if a supplier increases lead time by N weeks?
  if (/lead[ -]?time/.test(q) && /increase|slip|longer|add|extend|by\b|goes up|delay/.test(q)) {
    const m = q.match(/(\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve)\s*(?:more\s*)?weeks?/);
    const weeks = m ? WORDS[m[1]] || Number(m[1]) : 4;
    const vendor = s.suppliers.find((x) => q.includes(x.name.toLowerCase()));
    const rows = positions(s)
      .filter((p) => p.net > 0 && p.orderBy && (!vendor || p.offer?.supplierId === vendor.id))
      .map((p) => {
        const next = iso(new Date(Date.parse(p.orderBy) - weeks * 7 * 864e5));
        return { p, next, was: p.orderBy < day, now: next < day };
      })
      .sort((a, b) => a.next.localeCompare(b.next));
    const fresh = rows.filter((r) => r.now && !r.was);
    return {
      title: "If " + (vendor ? vendor.name : "every supplier") + " adds " + weeks + " weeks of lead time",
      summary: rows.length
        ? fresh.length + " more parts would pass their order date, on top of " + rows.filter((r) => r.was).length + " already late. " + rows.length + " short parts are affected in total."
        : "No short part is bought from " + (vendor?.name || "a listed supplier") + ".",
      heads: ["Part", "Supplier", "Short", "Lead now", "Order by now", "Order by after", "Result"],
      rows: rows.map(({ p, next, was, now }) => [
        part(p.id),
        p.offer?.supplier?.name || "",
        p.net,
        p.lead + " wk",
        p.orderBy,
        next,
        was ? "Already late" : now ? "Becomes late" : "Still in time",
      ]),
      note: "The order-by date moves earlier by the extra weeks. Late means the date is before today (" + day + "). Uses the build plan, stock, open orders and the selected supplier offer.",
    };
  }

  // 4. Which approved alternates could reduce procurement spending?
  if (/alternat|substitut|second source/.test(q) && /reduc|sav|cheap|spend|cost|lower/.test(q)) {
    const rows = positions(s)
      .filter((p) => p.buy > 0)
      .flatMap((p) => {
        const best = alternates(s, p.id)
          .filter((a) => a.qualification === "Approved" && a.saving > 0)
          .sort((a, b) => b.saving - a.saving)[0];
        return best ? [{ p, best }] : [];
      })
      .sort((a, b) => b.best.saving - a.best.saving);
    const total = rows.reduce((t, r) => t + r.best.saving, 0);
    return {
      title: "Approved alternates that lower planned spending",
      summary: rows.length
        ? "Switching " + rows.length + " planned buys to an approved alternate saves about $" + Math.round(total).toLocaleString("en-US") + "."
        : "No approved alternate is cheaper than the source now selected.",
      heads: ["Part", "Planned buy", "Price now", "Approved alternate", "Its price", "Lead", "Saving"],
      rows: rows.map(({ p, best }) => [
        { href: "#alternates/" + p.id, text: p.id },
        p.buy,
        usd(p.offer?.unitPrice ?? p.rev?.cost),
        best.label,
        usd(best.price),
        best.lead + " wk",
        usd(best.saving),
      ]),
      note: "Only alternates already approved are counted, so no engineering change is needed. Check stock and minimum order before switching. Uses the approved manufacturer list, supplier offers and the supply plan.",
    };
  }

  // 5. How much should we buy before a component becomes obsolete?
  if (/last[- ]?time[- ]?buy|\bltb\b|obsolete|end[ -]of[ -]life|\beol\b/.test(q) && /how much|how many|buy|purchase|order/.test(q)) {
    const id = q.match(/\b\d{3}-\d{5}\b/)?.[0];
    const list = id ? [{ id }] : ltbParts(s).filter((x) => !x.ltb.passed);
    const rows = list.map((x) => ltbPlan(s, x.id)).filter(Boolean);
    return {
      title: "Last-time-buy recommendation",
      summary: rows.length
        ? rows.map((p) => p.itemId + ": buy " + p.scenarios[1].buy.toLocaleString("en-US") + " (baseline)").join(". ") + "."
        : "No part has an open last-time-buy notice.",
      heads: ["Part", "Buy by", "Conservative", "Baseline", "Aggressive", "Baseline cash", "Excess risk at baseline"],
      rows: rows.map((p) => [
        { href: "#ltb/" + p.itemId, text: p.itemId },
        p.deadline?.date || "No notice",
        p.scenarios[0].buy,
        p.scenarios[1].buy,
        p.scenarios[2].buy,
        usd(p.scenarios[1].cash),
        usd(p.scenarios[1].excessValue),
      ]),
      note: "Assumes " + (rows[0]?.inputs.months ?? 24) + " more months of demand after the build plan, " + (rows[0]?.inputs.service ?? 5) + "% service stock and " + (rows[0]?.inputs.yield ?? 2) + "% yield loss. Change the assumptions in the last-time-buy calculator. Uses the build plan, stock, open orders, the end-of-life notice and prices.",
    };
  }
  return null;
}

export const INSIGHT_EXAMPLES = [
  "Which ECOs will create more than $50,000 in excess inventory?",
  "Which components threaten next quarter's production?",
  "What happens if a supplier increases lead time by eight weeks?",
  "Which approved alternates could reduce procurement spending?",
  "How much should we buy before a component becomes obsolete?",
];
