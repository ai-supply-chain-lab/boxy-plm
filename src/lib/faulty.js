// "Is this part faulty?" An ECO that scraps old stock normally leaves the service reserve on the shelf,
// because good spares still repair units in the field. When the part itself is faulty the spares are bad
// too, so a yes scraps them with the rest.
//
// The answer is kept on the change per part: c.faulty = { "320-09001": true }. It counts only where the
// old stock is scrapped, so a plant that reworks or uses up its stock keeps its own terms.
//
// No top-level constant here may use an import: rules.js and plants.js load each other.
import { bomOf, whereUsed } from "./rules.js";
import { dispositionAt, mainPlant, plantsOf, plantStockOf } from "./plants.js";

const isScrap = (action) => /^scrap/i.test(action || "");

/** Parts whose old stock an ECO deals with: items that get a new revision, and parts its BOMs drop. */
export function oldParts(s, c) {
  const ids = new Set();
  if (c?.type !== "ECO") return [];
  for (const a of c.affected || []) {
    if (!a.fromRev) continue;
    ids.add(a.itemId);
    const parts = (letter) =>
      bomOf(s, s.revisions.find((r) => r.itemId === a.itemId && r.rev === letter)?.id)
        .filter((l) => l.qty > 0)
        .map((l) => l.childItemId);
    const next = new Set(parts(a.toRev));
    for (const id of parts(a.fromRev)) if (!next.has(id)) ids.add(id);
  }
  return [...ids];
}

/** Parts this ECO scraps in full at one plant, spares included. */
export function faultyAt(s, c, plantId = s.plantScope || mainPlant(s).id) {
  if (c.faultyHere) return c.faultyHere; // a plant's view has it worked out already
  if (!Object.values(c.faulty || {}).includes(true)) return [];
  return oldParts(s, c).filter((id) => c.faulty[id] === true && isScrap(dispositionAt(c, id, plantId).action));
}

/** The parts to ask about: old stock or spares exist at a plant that scraps them. */
export function faultyQuestions(s, c) {
  return oldParts(s, c)
    .map((id) => {
      const at = plantsOf(s)
        .filter((p) => isScrap(dispositionAt(c, id, p.id).action))
        .map((p) => plantStockOf(s, p.id, id));
      const sum = (k) => at.reduce((n, x) => n + (x?.[k] || 0), 0);
      return { id, onHand: sum("onHand"), service: sum("service"), answer: c.faulty?.[id] ?? null };
    })
    .filter((x) => x.onHand > 0 || x.service > 0);
}

/** Assemblies outside the ECO that still use a part. If it is faulty, new units have to be bought for them. */
export const stillUsing = (s, c, id) =>
  whereUsed(s, id).map((x) => x.item.id).filter((parent) => !c.affected.some((a) => a.itemId === parent));

/** Questions that must be answered before the ECO goes for approval: the ones that decide what happens to spares. */
export const faultyProblems = (s, c) =>
  c?.type !== "ECO"
    ? []
    : faultyQuestions(s, c)
        .filter((x) => x.service > 0 && x.answer === null)
        .map((x) => `Say whether ${x.id} is faulty. It decides if its ${x.service} service spares are scrapped too.`);

/** Save answers from the change page. null clears one. Returns the text for the audit trail. */
export function setFaulty(s, c, answers, fail) {
  if (c.type !== "ECO") fail("Only a change order scraps stock.");
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) fail("Answer yes or no for each part.");
  const known = oldParts(s, c);
  const next = { ...c.faulty };
  for (const [id, v] of Object.entries(answers)) {
    if (v === null) delete next[id];
    else if (typeof v !== "boolean") fail("Answer yes or no for each part.");
    else if (!known.includes(id)) fail(`${c.id} does not replace or remove ${id}.`);
    else next[id] = v;
  }
  if (Object.keys(next).length) c.faulty = next;
  else delete c.faulty;
  return Object.entries(answers).map(([id, v]) => `${id}: ${v === null ? "cleared" : v ? "yes" : "no"}`).join(", ");
}
