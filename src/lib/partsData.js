// Parts data feed, step 2: apply facts and notices to the workspace, and draft the change
// request. Rules only, no AI: every number comes from the last-time-buy calculator.
import { steady } from "./steady.js";
import { amlOf, avlOf, currentRev, flatBom, isPurchased, itemById, supplyPosition, topAssembliesUsing, categoryOf } from "./rules.js";
import { ltbPlan } from "./sourcing.js";
import { readFeed, keyOf, NOTICE_TYPES } from "./partsFeed.js";

export const PARTS_KINDS = ["partsFeed", "partsDraft", "partsMatch", "partsDismiss", "partsRules", "partsRefresh"];
/** Which notices write their own draft ECR. A person can always draft one by hand. */
export const DEFAULT_RULES = { EOL: true, PCN: false, TRADE: false, months: 24 };
export const rulesOf = (s) => ({ ...DEFAULT_RULES, ...(s.partsData?.rules || {}) });
export const factsOf = (s, mfrPartId) => s.partsData?.facts?.[mfrPartId] || null;
export const noticesOf = (s) => s.partsData?.notices || [];
export const OPEN = ["Draft", "Submitted", "In Review", "Approved", "In Work", "Rejected"];

const cents = (n) => Math.round(n * 100) / 100;
const today = () => new Date().toLocaleDateString("sv-SE");
const now = () => new Date().toISOString();
const planner = (u) => u?.role === "Admin" || u?.approvalRole === "Supply Chain";
const mayApply = (u) => planner(u) || u?.role === "Engineer";
const store = (s) => {
  const p = (s.partsData ??= {});
  p.facts ??= {};
  p.notices ??= [];
  p.syncs ??= [];
  return p;
};
const unique = (list) => [...new Set(list)];

// A feed can hold thousands of rows, so numbers are looked up in an index, not by scanning.
const numberIndex = new WeakMap();
function byNumber(s) {
  const hit = numberIndex.get(s.mfrParts);
  if (hit?.size === s.mfrParts.length) return hit.map;
  const map = new Map();
  for (const m of s.mfrParts) {
    const k = keyOf(m.mpn);
    map.set(k, [...(map.get(k) || []), m]);
  }
  numberIndex.set(s.mfrParts, { size: s.mfrParts.length, map });
  return map;
}
const nameKey = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]/g, "");
/** "Murata" and "Murata Manufacturing" are the same maker. "TI" is not proof of anything. */
const sameMaker = (a, b) => {
  const [x, y] = [nameKey(a), nameKey(b)].sort((p, q) => p.length - q.length);
  return x === y || (x.length > 2 && y.startsWith(x));
};
const makerOf = (s, mp) => s.manufacturers.find((x) => x.id === mp.mfrId)?.name || "Unknown maker";
/** Key of a match a person confirmed. Without a maker name it holds for that one notice only. */
const matchKey = (row, source, noticeKey) => [source, keyOf(row.mpn), nameKey(row.manufacturer) || "notice " + noticeKey].join("|");

/**
 * Our manufacturer parts that a provider row refers to. Two makers can use the same number, so
 * when the maker's name does not settle it, the parts come back as `maybe` for a person to confirm.
 */
export function matchParts(s, row, source, noticeKey) {
  const all = byNumber(s).get(keyOf(row.mpn)) || [];
  const chosen = s.partsData?.matches?.[matchKey(row, source, noticeKey)];
  if (chosen) return { hits: all.filter((m) => m.id === chosen), maybe: [] };
  if (row.manufacturer) {
    const named = all.filter((m) => sameMaker(makerOf(s, m), row.manufacturer));
    return named.length ? { hits: named, maybe: [] } : { hits: [], maybe: all, why: all.length ? row.mpn + ": the data names " + row.manufacturer + ", but our part is from " + unique(all.map((m) => makerOf(s, m))).join(" or ") + "." : "" };
  }
  if (new Set(all.map((m) => m.mfrId)).size > 1) return { hits: [], maybe: all, why: row.mpn + ": more than one manufacturer uses this number, and the data does not name one." };
  return { hits: all, maybe: [] };
}
const itemsUsing = (s, mfrPartId) => unique(s.aml.filter((a) => a.mfrPartId === mfrPartId).map((a) => a.itemId)).filter((id) => itemById(s, id));

// ---------- the last-time buy behind a notice ----------

/** Quantity and cost of the final buy for one of our parts, priced on the part that is going away. */
export function noticeLine(s, itemId, mp, part) {
  const stock = s.stock?.[itemId] || { onHand: 0, onOrder: 0 },
    offers = avlOf(s, mp.id);
  // Keep the buyer's chosen supplier when it sells this exact part, otherwise the lowest price.
  const offer = offers.find((o) => o.id === stock.offer) || offers.slice().sort((a, b) => a.unitPrice - b.unitPrice)[0];
  const view = offer ? { ...s, stock: { ...s.stock, [itemId]: { ...stock, offer: offer.id } } } : s;
  const plan = ltbPlan(view, itemId, s.ltb?.[itemId]?.inputs || { months: rulesOf(s).months });
  if (!plan) return null;
  const by = (name) => plan.scenarios.find((x) => x.name === name),
    base = by("Baseline");
  const price = offer ? offer.unitPrice : currentRev(s, itemId)?.cost ?? 0,
    moq = offer?.moq || 1,
    pack = offer?.pack || 1;
  // Without an offer for this part, ltbPlan may have used another maker's minimum and pack.
  const buyOf = (x) => (x.net > 0 ? Math.ceil(Math.max(x.net, moq) / pack) * pack : 0);
  const buy = buyOf(base);
  return {
    itemId,
    mfrPartId: mp.id,
    mpn: mp.mpn,
    lastOrder: part.lastOrder || "",
    lastShip: part.lastShip || "",
    replacement: part.replacement || "",
    planned: base.plan,
    after: base.tail,
    service: base.serviceQty,
    loss: base.yieldQty,
    safety: base.safety,
    onHand: base.onHand,
    onOrder: base.onOrder,
    net: base.net,
    months: plan.inputs.months,
    monthly: plan.inputs.monthly,
    moq,
    pack,
    buy,
    low: buyOf(by("Conservative")),
    high: buyOf(by("Aggressive")),
    supplier: offer?.supplier?.name || "",
    price,
    cash: cents(buy * price),
    otherSources: amlOf(s, itemId).filter((a) => a.part && a.part.id !== mp.id && a.part.lifecycle === "Active").map((a) => a.part.mpn),
  };
}
const linesFor = (s, n) =>
  n.parts.flatMap((p) => (p.mfrPartIds || []).flatMap((id) => {
    const mp = s.mfrParts.find((m) => m.id === id);
    return mp ? itemsUsing(s, id).map((item) => noticeLine(s, item, mp, p)).filter(Boolean) : [];
  }));
const costOf = (lines) => cents(lines.reduce((t, l) => t + l.cash, 0));

/** The box saved on an ECR. It is a dated snapshot, so a reviewer sees what the numbers were. */
const boxFor = (s, n) => {
  const lines = n.type === "EOL" ? linesFor(s, n) : [];
  return { id: n.id, type: n.type, at: now(), lines, cash: costOf(lines) };
};
/** The same numbers worked out from today's plan and stock. Null when nothing can be compared. */
export function liveLines(s, c) {
  const n = noticesOf(s).find((x) => x.id === c.notice?.id);
  return n && n.type === "EOL" && !n.withdrawn ? linesFor(s, n) : null;
}

/** Open change requests or orders that already deal with one of these parts. */
export const overlaps = (s, itemIds, except) =>
  s.changes.filter((c) => c.id !== except && OPEN.includes(c.status) && c.affected.some((a) => itemIds.includes(a.itemId))).map((c) => c.id);

const itemsOf = (s, n) => unique(n.parts.flatMap((p) => (p.mfrPartIds || []).flatMap((id) => itemsUsing(s, id))));
/** Parts of ours that may be meant by the notice, until a person confirms one. */
export const unsure = (s, n) => n.parts.flatMap((p) => (p.maybeIds || []).filter((id) => itemsUsing(s, id).length).map((id) => ({ mpn: p.mpn, why: p.why, mfrPartId: id, maker: makerOf(s, s.mfrParts.find((m) => m.id === id)), items: itemsUsing(s, id) })));
const firstDate = (n) => n.parts.filter((p) => p.mfrPartIds?.length).map((p) => p.lastOrder).filter(Boolean).sort()[0] || "";
const label = (n) => NOTICE_TYPES[n.type] + (n.number ? " notice " + n.number : " notice");
const partNames = (n) => {
  const m = n.parts.filter((p) => p.mfrPartIds?.length).map((p) => p.mpn);
  return m.slice(0, 3).join(", ") + (m.length > 3 ? " and " + (m.length - 3) + " more" : "");
};

function wording(s, n, box) {
  const items = itemsOf(s, n),
    names = partNames(n),
    last = firstDate(n),
    out = [];
  const products = unique(items.flatMap((id) => topAssembliesUsing(s, id))).filter((id) => !items.includes(id));
  out.push(label(n) + " from " + n.source + (n.issued ? ", issued " + n.issued : "") + ". Covers " + names + " (our " + items.join(", ") + ").");
  if (n.summary) out.push("The supplier says: " + n.summary);
  if (products.length) out.push("Used in " + products.join(", ") + ".");
  if (n.type === "EOL") {
    if (!last) out.push("The notice gives no last order date. Ask the manufacturer for it before deciding.");
    else if (last < today()) out.push("The last order date, " + last + ", has already passed. Ask the supplier about remaining stock, or use another source.");
    else out.push("Last order date: " + last + ".");
    for (const l of box.lines) {
      out.push(
        l.itemId + ": " +
          (l.buy
            ? "last-time buy " + l.buy.toLocaleString("en-US") + " of " + l.mpn + " (covers the build plan plus " + l.months + " months)."
            : "no last-time buy needed. Stock and open orders cover the need.") +
          (l.replacement ? " The manufacturer suggests " + l.replacement + "." : "") +
          (l.otherSources.length ? " Already approved from another source: " + l.otherSources.join(", ") + "." : " No other active source is approved."),
      );
    }
    out.push("The cost and the working are in the Supplier notice box on this request.");
  }
  if (n.type === "PCN") out.push((n.effective ? "The change takes effect on " + n.effective + ". " : "") + "Decide whether the part must be tested again before the changed version is used.");
  if (n.type === "TRADE") out.push("Decide whether to change source, buy ahead or accept the cost.");
  const other = overlaps(s, items);
  if (other.length) out.push("Check for overlap with " + other.join(", ") + ", which already covers one of these parts.");
  const title =
    n.type === "EOL"
      ? names + " end of life: decide last-time buy" + (last ? " by " + last : "")
      : n.type === "PCN"
        ? names + " product change: review before use"
        : names + " tariff or origin change: review cost";
  return { title: title.slice(0, 160), description: out.join(" "), items, last };
}

/** Write the draft ECR for a notice. Uses the same createChange action a person uses. */
function draft(s, u, n, handlers, log) {
  const box = boxFor(s, n),
    w = wording(s, n, box);
  const soon = n.type === "EOL" && (!w.last || Date.parse(w.last) - Date.now() <= 180 * 864e5);
  const id = handlers.createChange(s, u, {
    type: "ECR",
    title: w.title,
    reason: n.type === "TRADE" ? "Cost" : "Supply",
    priority: soon ? "High" : "Medium",
    description: w.description,
    affectedItemIds: w.items,
  });
  s.changes.find((c) => c.id === id).notice = box;
  n.ecr = id;
  n.state = "ECR drafted";
  log(s, u, "Drafted from supplier notice", id, label(n));
  return id;
}
const say = (c, text) => c.comments.push({ by: "Parts data feed", at: now(), text });

// ---------- applying a feed ----------

/** End of life sticks. Another feed that still says Active must not hide a manufacturer's notice. */
export function keepNotices(s) {
  for (const n of noticesOf(s)) {
    if (n.type !== "EOL" || n.withdrawn) continue;
    for (const p of n.parts)
      for (const id of p.mfrPartIds || []) {
        const mp = s.mfrParts.find((m) => m.id === id);
        // no source on record means a person set the status by hand, and that choice stands
        if (mp?.lifecycleSource && !["EOL", "Obsolete"].includes(mp.lifecycle)) Object.assign(mp, { lifecycle: "EOL", lifecycleSource: n.source, lifecycleAsOf: n.issued || n.receivedAt.slice(0, 10) });
      }
  }
}

const contentOf = (n) => JSON.stringify([n.type, n.effective, n.summary, n.withdrawn, n.parts.map((p) => [p.mpn, p.manufacturer, p.lastOrder, p.lastShip, p.replacement, p.mfrPartIds, p.maybeIds])]);
function applyNotice(s, u, incoming, ctx) {
  const { p, log, tally } = ctx;
  const parts = incoming.parts.map((x) => {
    const { hits, maybe, why } = matchParts(s, x, incoming.source, incoming.key);
    return { ...x, mfrPartIds: hits.map((m) => m.id), ...(maybe.length ? { maybeIds: maybe.map((m) => m.id), why } : {}) };
  });
  const content = contentOf({ ...incoming, parts });
  let n = p.notices.find((x) => x.key === incoming.key);
  if (n && n.content === content) return void tally.unchanged++;
  const known = !!n,
    before = n && firstDate(n);
  const kept = parts.flatMap((x) => x.mfrPartIds);
  if (n) for (const id of n.parts.flatMap((x) => x.mfrPartIds)) if (!kept.includes(id)) putBack(n, s.mfrParts.find((m) => m.id === id));
  if (n) Object.assign(n, incoming, { parts, content, changedAt: now() });
  else {
    s.seq.notice = (s.seq.notice || 0) + 1;
    n = { ...incoming, id: "PN-" + String(s.seq.notice).padStart(4, "0"), parts, content, receivedAt: now(), state: "New" };
    p.notices.unshift(n);
  }
  known ? tally.updated++ : tally.received++;
  log(s, u, known ? "Supplier notice updated" : "Supplier notice received", n.id, label(n) + " · " + (partNames(n) || "no confirmed match to our parts"));
  settle(s, u, n, known, before, ctx);
}

/** Undo what a notice did to a part: the supplier withdrew it, or took the part off the list. */
function putBack(n, mp) {
  if (mp?.noticeId !== n.id) return;
  const was = n.prior?.[mp.id] || {};
  delete mp.noticeId;
  delete mp.ltbDate;
  if (was.ltbDate) mp.ltbDate = was.ltbDate;
  Object.assign(mp, { lifecycle: was.lifecycle || "Active", lifecycleSource: n.source, lifecycleAsOf: today() });
}

/** Everything that follows from a notice whose parts are matched: status, dates, draft request. */
function settle(s, u, n, known, before, { p, handlers, log, tally }) {
  const { parts } = n;
  const mine = parts.flatMap((x) => x.mfrPartIds.map((id) => [s.mfrParts.find((m) => m.id === id), x]));
  if (n.type === "EOL")
    for (const [mp, x] of mine) {
      if (n.withdrawn) {
        putBack(n, mp);
        continue;
      }
      // kept so that a withdrawn notice can put things back
      if (!mp.noticeId) (n.prior ??= {})[mp.id] = { lifecycle: mp.lifecycle, ltbDate: mp.ltbDate || "" };
      if (mp.lifecycle !== "Obsolete") mp.lifecycle = "EOL";
      Object.assign(mp, { lifecycleSource: n.source, lifecycleAsOf: n.issued || today(), noticeId: n.id });
      if (x.lastOrder) mp.ltbDate = x.lastOrder;
    }
  const items = itemsOf(s, n);
  if (!items.length) return void (n.state = n.withdrawn ? "Withdrawn" : unsure(s, n).length ? "New" : "Not used");
  if (n.state === "Not used") n.state = "New";
  // Someone closed this notice and the supplier then changed it: ask that person again, do not draft.
  const reopened = n.state === "No action" && !n.withdrawn;
  if (reopened) n.state = "New";

  // Tell people whose review is open that a part under it has changed status.
  if (!known && n.type === "EOL" && !n.withdrawn)
    for (const c of s.changes)
      if (["In Review", "Approved"].includes(c.status) && c.affected.some((a) => items.includes(a.itemId)))
        say(c, label(n) + " (" + n.id + ") arrived for a part on this change. Check it before you sign or release.");

  // Two sources often report the same end of life. The second joins the first request.
  if (!n.ecr && n.type === "EOL" && !n.withdrawn) {
    const ids = mine.map(([mp]) => mp.id);
    const twin = p.notices.find((x) => x !== n && x.type === "EOL" && x.ecr && !x.withdrawn && ids.every((id) => x.parts.some((q) => q.mfrPartIds.includes(id))) && OPEN.includes(s.changes.find((c) => c.id === x.ecr)?.status));
    if (twin) Object.assign(n, { ecr: twin.ecr, state: "ECR drafted", sameAs: twin.id });
  }
  const c = n.ecr && s.changes.find((x) => x.id === n.ecr);
  if (c) {
    if (!OPEN.includes(c.status)) return void (n.state = n.withdrawn ? "Withdrawn" : "New");
    const last = firstDate(n);
    if (n.withdrawn) {
      n.state = "Withdrawn";
      say(c, "The supplier withdrew this notice. Check with the manufacturer, then cancel this request if it is no longer needed.");
    } else {
      // a second report without a date must not wipe the date we already have
      if (last || !c.notice?.lines.some((l) => l.lastOrder)) c.notice = boxFor(s, n);
      // the supplier can add parts to a notice, or take them off
      const listed = c.affected.map((a) => a.itemId),
        added = items.filter((x) => !listed.includes(x));
      const gone = n.sameAs ? [] : listed.filter((x) => !items.includes(x));
      if (c.status === "Draft") for (const itemId of added) c.affected.push({ itemId });
      const scope = (added.length ? "It now also covers " + added.join(", ") + (c.status === "Draft" ? ". " : ", which is not on this request. ") : "") + (gone.length ? "It does not cover " + gone.join(", ") + ". " : "");
      say(c, scope + (n.sameAs ? n.source + " reported the same end of life (" + n.id + "). " : "The supplier updated this notice. ") + (last ? "Last order date is " + last + (before && before !== last ? ", it was " + before : "") + ". " : "") + "The quantity and cost were worked out again. The title and description were left as written.");
    }
    return;
  }
  if (n.withdrawn) return void (n.state = "Withdrawn");
  if (n.state === "New" && !reopened && rulesOf(s)[n.type]) tally.drafted.push(draft(s, u, n, handlers, log));
}

const statusNotice = (key, source, row, mpn, earlier) => ({
  key, type: "EOL", number: "", source, issued: earlier?.issued || row.asOf, effective: "", url: "", withdrawn: false,
  summary: "Status changed to " + row.lifecycle + ". No formal notice was attached.",
  parts: [{ mpn, manufacturer: row.manufacturer, lastOrder: row.lastOrder || earlier?.parts[0].lastOrder || "", lastShip: "", replacement: "" }],
});
const FIELDS = [
  ["hts", "tariff code"],
  ["origin", "country of origin"],
  ["dutyPct", "duty rate"],
];
function applyFacts(s, u, row, ctx) {
  const { p, tally, source } = ctx;
  const { hits, maybe, why } = matchParts(s, row, source);
  if (maybe.length) {
    tally.problems.push(why);
    // the facts can wait, but an end of life must reach a person
    const key = [source, "STATUS", keyOf(row.mpn), nameKey(row.manufacturer)].join("|").toUpperCase();
    if (["EOL", "Obsolete"].includes(row.lifecycle)) applyNotice(s, u, statusNotice(key, source, row, row.mpn, p.notices.find((x) => x.key === key)), ctx);
    return;
  }
  if (!hits.length) return void tally.unknown++;
  for (const mp of hits) {
    const old = p.facts[mp.id];
    if (old && old.asOf > row.asOf) {
      tally.unchanged++;
      continue;
    }
    const { mpn: _, manufacturer, lifecycle, lastOrder: __, ...fresh } = row;
    // a later report that leaves a field out does not erase what we already know
    const next = { ...old, ...fresh };
    if (old && JSON.stringify({ ...next, asOf: "" }) === JSON.stringify({ ...old, asOf: "" })) tally.unchanged++;
    else tally.facts++;
    p.facts[mp.id] = next;
    if (lifecycle && (!mp.lifecycleAsOf || mp.lifecycleAsOf <= row.asOf)) {
      const ending = ["EOL", "Obsolete"],
        key = [source, "STATUS", mp.mpn].join("|").toUpperCase(),
        earlier = p.notices.find((x) => x.key === key);
      if (ending.includes(lifecycle) && (earlier || !ending.includes(mp.lifecycle))) {
        // the status changed with no formal notice: treat it as one, so nobody has to spot it
        applyNotice(s, u, statusNotice(key, source, row, mp.mpn, earlier), ctx);
      }
      const held = mp.noticeId && mp.lifecycleSource && ending.includes(mp.lifecycle) && lifecycle !== "Obsolete";
      if (!held && lifecycle !== mp.lifecycle) Object.assign(mp, { lifecycle, lifecycleSource: source, lifecycleAsOf: row.asOf });
    }
    const moved = old ? FIELDS.filter(([k]) => old[k] != null && row[k] != null && old[k] !== row[k]) : [];
    if (moved.length) {
      const change = Object.fromEntries(moved.map(([k]) => [k, [old[k], row[k]]]));
      applyNotice(s, u, {
        key: [source, "TRADE", mp.mpn, row.asOf, JSON.stringify(change)].join("|").toUpperCase(),
        type: "TRADE", number: "", source, issued: row.asOf, effective: "", url: "", withdrawn: false, change,
        summary: moved.map(([k, name]) => name + " changed from " + old[k] + (k === "dutyPct" ? "%" : "") + " to " + row[k] + (k === "dutyPct" ? "%" : "")).join(", ").replace(/^./, (x) => x.toUpperCase()) + ".",
        parts: [{ mpn: mp.mpn, manufacturer, lastOrder: "", lastShip: "", replacement: "" }],
      }, ctx);
    }
  }
}

export function partsOps(s, u, { kind, id, fields: f = {} }, fail, log, handlers) {
  if (kind === "partsRules") {
    if (!planner(u)) fail("Supply Chain or an Admin sets the notice rules.");
    const months = Number(f.months);
    if (!Number.isInteger(months) || months < 1 || months > 120) fail("Months of cover is a whole number from 1 to 120.");
    store(s).rules = { EOL: !!f.EOL, PCN: !!f.PCN, TRADE: !!f.TRADE, months };
    log(s, u, "Notice rules set", "parts data", JSON.stringify(s.partsData.rules));
    return;
  }
  if (!mayApply(u)) fail("An Engineer, Supply Chain or an Admin works with supplier notices.");
  if (kind === "partsFeed") {
    const feed = readFeed(f.feed, f.source, f.map);
    if (!feed.facts.length && !feed.notices.length && feed.problems.length) fail(feed.problems[0]);
    const p = store(s),
      tally = { facts: 0, received: 0, updated: 0, unchanged: 0, unknown: 0, drafted: [], problems: [...feed.problems] };
    const ctx = { p, handlers, log, tally, source: feed.source };
    // notices first: a formal notice carries the dates that a bare status change lacks
    for (const n of feed.notices) applyNotice(s, u, n, ctx);
    for (const x of feed.facts) applyFacts(s, u, x, ctx);
    keepNotices(s);
    p.syncs.unshift({ at: now(), by: u.name, source: feed.source, ...tally, problems: tally.problems.slice(0, 50), problemCount: tally.problems.length });
    p.syncs.length = Math.min(p.syncs.length, 30);
    log(s, u, "Imported parts data", feed.source, tally.facts + " parts updated, " + tally.received + " new notices, " + tally.drafted.length + " draft ECRs, " + tally.problems.length + " rows skipped");
    return tally;
  }
  if (kind === "partsRefresh") {
    const c = s.changes.find((x) => x.id === id);
    const n = c?.notice && noticesOf(s).find((x) => x.id === c.notice.id);
    if (!n || n.type !== "EOL") fail("Choose a request that came from an end-of-life notice.");
    if (c.status !== "Draft") fail("Only a Draft request can be worked out again.");
    c.notice = boxFor(s, n);
    log(s, u, "Last-time buy worked out again", c.id, c.notice.lines.map((l) => l.itemId + " × " + l.buy).join(", "));
    return;
  }
  const n = noticesOf(s).find((x) => x.id === id) || fail("Notice not found.");
  if (kind === "partsMatch") {
    const pick = unsure(s, n).find((x) => x.mfrPartId === f.mfrPartId) || fail("Choose one of the parts listed on the notice.");
    if (n.state !== "New") fail("This notice is already handled.");
    const p = store(s),
      tally = { drafted: [] };
    n.parts = n.parts.map((x) => {
      if (!x.maybeIds?.includes(pick.mfrPartId)) return x;
      (p.matches ??= {})[matchKey(x, n.source, n.key)] = pick.mfrPartId;
      const { maybeIds, why, ...rest } = x;
      return { ...rest, mfrPartIds: [pick.mfrPartId] };
    });
    n.content = contentOf(n);
    log(s, u, "Supplier notice matched", n.id, pick.mpn + " is our " + pick.items.join(", ") + " from " + pick.maker);
    settle(s, u, n, false, "", { p, handlers, log, tally });
    return tally.drafted[0];
  }
  if (kind === "partsDraft") {
    const c = s.changes.find((x) => x.id === n.ecr);
    if (c && OPEN.includes(c.status)) fail(c.id + " already covers this notice.");
    if (n.withdrawn) fail("The supplier withdrew this notice.");
    if (!itemsOf(s, n).length) fail("None of our parts use this manufacturer part.");
    return draft(s, u, n, handlers, log);
  }
  if (!["New", "Not used"].includes(n.state)) fail("This notice is already handled.");
  if (!f.reason?.trim()) fail("Say why no change is needed, so the next person knows.");
  Object.assign(n, { state: "No action", reason: f.reason.trim().slice(0, 500), by: u.name, closedAt: now() });
  log(s, u, "Supplier notice closed", n.id, n.reason);
}

// ---------- views ----------

/** Draft requests that came from a notice, for the planner's waiting list. */
export const noticeWork = (s) =>
  s.partsData ? s.changes.filter((c) => c.notice && c.status === "Draft").map((c) => ({ id: "notice-" + c.id, page: "change-" + c.id, text: c.id + " · " + c.title + " · check and submit" })).concat(
    noticesOf(s).filter((n) => n.state === "New").map((n) => ({ id: n.id, page: "partsdata/notices", text: n.id + " · " + label(n) + " · " + (partNames(n) || n.parts[0].mpn) + (unsure(s, n).length ? " · confirm which part it is" : " · needs a decision") })),
  ) : [];

/** Tariff code, origin and duty on what the plan still has to buy, for the source used to buy it. */
export const tradeRows = (s) => steady(() => trade(s));
function trade(s) {
  return s.items.filter((i) => isPurchased(s, i.id)).map((i) => {
    const p = supplyPosition(s, i.id),
      sources = amlOf(s, i.id).filter((a) => a.part);
    const used = sources.find((a) => a.part.id === p.offer?.mfrPartId) || sources[0],
      f = used && factsOf(s, used.part.id);
    const price = p.offer ? p.offer.unitPrice : currentRev(s, i.id)?.cost ?? null;
    const value = price == null ? null : cents(p.buy * price);
    return { itemId: i.id, description: currentRev(s, i.id)?.description, mpn: used?.part.mpn || "", facts: f, buy: p.buy, value, duty: value == null || f?.dutyPct == null ? null : cents((value * f.dutyPct) / 100) };
  });
}
/** What a duty change adds to, or takes off, the buying still planned. Null when it cannot be known. */
export function dutyEffect(s, n) {
  if (!n.change?.dutyPct) return null;
  const [from, to] = n.change.dutyPct,
    ids = n.parts.flatMap((p) => p.mfrPartIds || []);
  let total = 0;
  for (const itemId of itemsOf(s, n)) {
    const p = supplyPosition(s, itemId);
    if (!ids.includes(p.offer?.mfrPartId)) continue;
    if (p.offer.unitPrice == null) return null;
    total += (p.buy * p.offer.unitPrice * (to - from)) / 100;
  }
  return cents(total);
}

// The most cautious answer across every approved source, because purchasing may use any of them.
const worst = (list, order) => order.find((x) => list.includes(x));
/** PFAS, SVHC and carbon of one product, part by part, with what is missing shown as missing. */
export function materials(s, itemId) {
  const top = isPurchased(s, itemId) ? [{ item: itemById(s, itemId), rev: currentRev(s, itemId), qty: 1 }] : flatBom(s, itemId);
  const rows = top.filter((x) => x.item && !categoryOf(x.item.category).make).map(({ item, rev, qty }) => {
    const sources = amlOf(s, item.id).filter((a) => a.part),
      main = sources.find((a) => a.preference === "Primary") || sources[0];
    const facts = sources.map((a) => factsOf(s, a.part.id));
    const all = (k) => (facts.length ? facts.map((f) => f?.[k]?.status || "Unknown") : ["Unknown"]);
    const list = (k, flag) => unique(facts.filter((f) => f?.[k]?.status === flag).flatMap((f) => f[k].substances.map((x) => x.name + (x.cas ? " (" + x.cas + ")" : ""))));
    const each = main && factsOf(s, main.part.id)?.carbon?.kg;
    return {
      itemId: item.id, description: rev?.description, qty, mpn: main?.part.mpn || "", sources: sources.map((a) => a.part.mpn),
      pfas: worst(all("pfas"), ["Contains", "Unknown", "None declared"]), pfasNames: list("pfas", "Contains"),
      svhc: worst(all("svhc"), ["Above 0.1%", "Unknown", "Below 0.1%"]), svhcNames: list("svhc", "Above 0.1%"),
      scip: facts.map((f) => f?.svhc?.scip).filter(Boolean).join(", "),
      carbonEach: each ?? null, carbon: each == null ? null : each * qty,
    };
  });
  const tally = (k, v) => rows.filter((r) => r[k] === v).length,
    known = rows.filter((r) => r.carbon != null);
  return {
    rows,
    parts: rows.length,
    pfas: { contains: tally("pfas", "Contains"), unknown: tally("pfas", "Unknown"), none: tally("pfas", "None declared") },
    svhc: { above: tally("svhc", "Above 0.1%"), unknown: tally("svhc", "Unknown"), below: tally("svhc", "Below 0.1%") },
    carbon: { kg: Math.round(known.reduce((t, r) => t + r.carbon, 0) * 100) / 100, known: known.length, missing: rows.length - known.length },
  };
}

/** Remove money from notice boxes for roles that may not see supplier prices. */
export const hideNoticeMoney = (changes) =>
  changes.map((c) => (c.notice ? { ...c, notice: { ...c.notice, cash: null, lines: c.notice.lines.map((l) => ({ ...l, price: null, cash: null })) } } : c));
