// Manufacturing BOMs. The engineering BOM says what the product is. A manufacturing BOM says how one
// plant builds it: extra consumables, scrap allowance, the step each part is used at, and parts that
// arrive another way. It always points at one engineering revision, and every difference needs a reason.
import { bomOf, currentRev, releasedRev, revById, shortDate, todayIso } from "./rules.js";
import { plantRev, plantStart } from "./plants.js";

const revLines = (s, revId) =>
  bomOf(s, revId)
    .map((l) => [l.childItemId, l.qty])
    .sort((a, b) => a[0].localeCompare(b[0]));
export const stampOf = (s, revId) => JSON.stringify(revLines(s, revId));

export const mbomById = (s, id) => s.mboms?.find((m) => m.id === id);

/** The released manufacturing BOM a plant builds this revision from, if there is a valid one. */
export function mbomFor(s, itemId, plantId, revId) {
  let best = null;
  for (const m of s.mboms || [])
    if (
      m.itemId === itemId &&
      m.plant === plantId &&
      m.revId === revId &&
      m.status === "Released" &&
      m.stamp === stampOf(s, revId) &&
      (!best || m.version > best.version)
    )
      best = m;
  return best;
}

/**
 * The lines a plant BOM starts with for a new engineering revision: the plant's own choices from its
 * last BOM, then whatever engineering changed. A part that is new to the BOM gets engineering's quantity.
 */
export function carryForward(last, eng, prefix) {
  const before = new Map(last ? JSON.parse(last.stamp) : []);
  const mine = new Map((last?.lines || []).map((l) => [l.childItemId, l]));
  const lines = [],
    reasons = {};
  const keep = (part) => {
    if (last?.reasons?.[part]) reasons[part] = last.reasons[part];
  };
  const push = (childItemId, qty, from = {}) =>
    lines.push({ id: prefix + (lines.length + 1), childItemId, qty, refDes: from.refDes || "", step: from.step || "", scrapPct: from.scrapPct || 0 });
  for (const l of eng) {
    const own = mine.get(l.childItemId);
    if (own) {
      const custom = own.qty !== before.get(l.childItemId) && before.get(l.childItemId) === l.qty;
      push(l.childItemId, custom ? own.qty : l.qty, { ...own, refDes: l.refDes });
      if (custom) keep(l.childItemId);
    } else if (last && before.has(l.childItemId) && l.qty > 0) keep(l.childItemId); // left out before, still left out
    else if (l.qty > 0) push(l.childItemId, l.qty, { refDes: l.refDes });
  }
  for (const l of last?.lines || [])
    if (!before.has(l.childItemId) && !eng.some((e) => e.childItemId === l.childItemId)) {
      push(l.childItemId, l.qty, l);
      keep(l.childItemId);
    }
  return { lines, reasons };
}

/** Draft, Released, Replaced or Out of date, with one plain sentence on what it means. */
export function mbomState(s, m) {
  const rev = revById(s, m.revId);
  if (!rev) return { state: "Out of date", tone: "bad", text: "The engineering revision it was based on was cancelled." };
  const changed = m.stamp !== stampOf(s, m.revId);
  if (m.status === "Draft")
    return changed
      ? { state: "Draft", tone: "warn", text: `The engineering BOM of Rev ${rev.rev} changed after this draft was started. Check the differences.` }
      : { state: "Draft", tone: "neutral", text: "Being written. Planning does not use it yet." };
  if (changed)
    return { state: "Out of date", tone: "bad", text: `The engineering BOM of Rev ${rev.rev} changed after release. Planning uses the engineering BOM until this is redone.` };
  if (mbomFor(s, m.itemId, m.plant, m.revId)?.id !== m.id)
    return { state: "Replaced", tone: "neutral", text: "A newer version for the same revision is in use." };
  const now = plantRev(s, m.itemId, m.plant);
  if (rev.status !== "Pending" && plantStart(s, rev, m.plant) > todayIso())
    return { state: "Released", tone: "info", text: `Ready. It starts when Rev ${rev.rev} takes effect at this plant on ${shortDate(plantStart(s, rev, m.plant))}.` };
  if (rev.status === "Superseded" && now?.id !== rev.id)
    return { state: "Released", tone: "neutral", text: `Built from Rev ${rev.rev}, an earlier revision. Used only for builds dated before the newer one starts.` };
  if (rev.status === "Pending")
    return { state: "Released", tone: "info", text: `Ready. It starts when ${rev.ecoId} is released and Rev ${rev.rev} takes effect.` };
  return { state: "Released", tone: "ok", text: `In use for Rev ${rev.rev}. Planning at this plant uses it.` };
}

const KIND_ORDER = ["Quantity differs", "Added at the plant", "Left out", "Same", "Reference only"];
/** Line by line: how the plant's BOM differs from engineering's, and which differences lack a reason. */
export function reconcile(s, m) {
  const eng = new Map(bomOf(s, m.revId).map((l) => [l.childItemId, l]));
  const made = new Map(m.lines.map((l) => [l.childItemId, l]));
  return [...new Set([...eng.keys(), ...made.keys()])]
    .map((id) => {
      const e = eng.get(id),
        p = made.get(id);
      const kind = !e
        ? "Added at the plant"
        : !p
          ? e.qty === 0
            ? "Reference only"
            : "Left out"
          : e.qty === p.qty
            ? "Same"
            : "Quantity differs";
      const reason = m.reasons?.[id] || "";
      const needs = !["Same", "Reference only"].includes(kind);
      return { id, kind, engQty: e?.qty ?? null, qty: p?.qty ?? null, line: p, reason, missing: needs && !reason };
    })
    .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.id.localeCompare(b.id));
}

/** Everything that stops this manufacturing BOM from being released, in plain words. */
export function mbomProblems(s, m) {
  const out = [];
  const rev = revById(s, m.revId);
  if (!rev) return ["The engineering revision no longer exists. Start again from the current one."];
  if (!m.lines.length) out.push("Add at least one part.");
  for (const r of reconcile(s, m)) if (r.missing) out.push(`${r.id}: say why it is ${r.kind === "Left out" ? "left out" : r.kind === "Added at the plant" ? "added" : "a different quantity"}.`);
  for (const l of m.lines) {
    const child = currentRev(s, l.childItemId);
    const own = child?.status === "Pending" && child.ecoId === rev.ecoId;
    if (!child || (!releasedRev(s, l.childItemId) && !own)) out.push(`${l.childItemId} has never been released.`);
    else if (child.lifecycle === "Obsolete") out.push(`${l.childItemId} is obsolete.`);
  }
  return out;
}

/** Plants whose manufacturing BOM must be redone because this change gives the item a new revision. */
export function mbomFollowUps(s, c) {
  const out = [];
  for (const a of c.affected || []) {
    const next = s.revisions.find((r) => r.itemId === a.itemId && r.rev === a.toRev);
    const plants = new Set((s.mboms || []).filter((m) => m.itemId === a.itemId && m.status === "Released").map((m) => m.plant));
    for (const plant of plants) {
      const ready = next && mbomFor(s, a.itemId, plant, next.id);
      const draft = next && s.mboms.find((m) => m.itemId === a.itemId && m.plant === plant && m.revId === next.id && m.status === "Draft");
      out.push({ item: a.itemId, plant, rev: a.toRev, revId: next?.id, ready: !!ready, draft: draft?.id || "" });
    }
  }
  return out;
}
