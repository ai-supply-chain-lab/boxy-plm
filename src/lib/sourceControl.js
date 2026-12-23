// Approved manufacturers under change control. A released part changes its sources only through an
// ECO: the edit waits on the draft, the reviewers see it, and it takes effect when the ECO releases.
// Prices, lead times and manufacturer status stay open, because they are news, not design decisions.
import { amlOf, changeById, pendingRev, releasedRev } from "./rules.js";

const same = (a, b) => String(a || "").trim().toUpperCase() === String(b || "").trim().toUpperCase();

/**
 * Where a source edit for this item goes: null means straight onto the list (the item has never
 * been released), otherwise the draft ECO that must carry it.
 */
export function sourceGate(s, itemId, fail) {
  if (!releasedRev(s, itemId)) return null;
  const p = pendingRev(s, itemId),
    eco = p && changeById(s, p.ecoId);
  if (!eco)
    fail(itemId + " is released. Add it to an ECO to change its approved manufacturers.");
  if (eco.status !== "Draft") fail("Source list is frozen for review.");
  return eco;
}

/** Add an approved manufacturer part, reusing the record when the same part is already known. */
export function linkSource(s, { itemId, mfrId, mpn, lifecycle, preference, rohs }, fail) {
  if (amlOf(s, itemId).some((a) => a.part?.mfrId === mfrId && same(a.part?.mpn, mpn)))
    fail(mpn + " is already an approved source for " + itemId + ".");
  s.seq.misc += 1;
  const n = s.seq.misc;
  let mp = s.mfrParts.find((m) => m.mfrId === mfrId && same(m.mpn, mpn));
  if (!mp) {
    mp = { id: `mp${n}`, mfrId, mpn, lifecycle, rohs, reach: "Unknown" };
    s.mfrParts.push(mp);
  }
  s.aml.push({ id: `a${n}`, itemId, mfrPartId: mp.id, preference });
  return mp;
}

/** Remove the link. Supplier offers go only when no other item uses the manufacturer part. */
export function unlinkSource(s, link) {
  s.aml = s.aml.filter((x) => x.id !== link.id);
  if (!s.aml.some((x) => x.mfrPartId === link.mfrPartId))
    s.avl = s.avl.filter((v) => v.mfrPartId !== link.mfrPartId);
}

/** Put an edit on the draft ECO instead of the live list. */
export function stageSource(s, u, eco, edit, fail, log) {
  const list = (eco.sourceEdits ??= []);
  if (edit.op === "remove") {
    const link = amlOf(s, edit.itemId).find((a) => a.id === edit.amlId);
    if (list.some((e) => e.op === "remove" && e.amlId === edit.amlId))
      fail("This ECO already removes that source.");
    Object.assign(edit, { mpn: link.part?.mpn, mfrId: link.part?.mfrId, preference: link.preference });
  } else {
    const clash = (x) => x.mfrId === edit.mfrId && same(x.mpn, edit.mpn);
    if (
      amlOf(s, edit.itemId).some((a) => a.part && clash(a.part)) ||
      list.some((e) => e.op === "add" && e.itemId === edit.itemId && clash(e))
    )
      fail(edit.mpn + " is already an approved source for " + edit.itemId + ".");
  }
  s.seq.misc += 1;
  edit.id = "src" + s.seq.misc;
  edit.by = u.name;
  list.push(edit);
  log(s, u, edit.op === "add" ? "Source addition proposed" : "Source removal proposed", eco.id, edit.itemId + " " + edit.mpn);
  return { changeId: eco.id, staged: edit.id };
}

/** Called for each item as its ECO releases. */
export function applySourceEdits(s, u, eco, itemId, fail, log) {
  for (const e of (eco.sourceEdits || []).filter((x) => x.itemId === itemId)) {
    if (e.op === "add") linkSource(s, e, fail);
    else {
      const link = s.aml.find((x) => x.id === e.amlId);
      if (!link) fail(e.mpn + " is no longer on the source list of " + itemId + ". Withdraw that edit and release again.");
      unlinkSource(s, link);
    }
    log(s, u, e.op === "add" ? "AML entry added" : "AML entry removed", itemId, e.mpn + " by " + eco.id);
  }
}
