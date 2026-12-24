// The plan is checked for changes each time a part is asked for, because some callers edit the record in
// place. That check reads the whole build plan, so asking for every part took build plan x parts steps.
// Inside steady() nothing edits the record, so one check per record is enough.
//
// Only wrap work that reads. touch() in rules.js forgets everything here, so a change made through
// apply() is still seen.
let kept = null;

/** Run a read-only pass over many parts. Must not be async: what is kept lasts only for this call. */
export function steady(work) {
  if (kept) return work();
  kept = new Map();
  try {
    return work();
  } finally {
    kept = null;
  }
}
/** What make() returned for this record earlier in the same pass, or a fresh answer outside one. */
export function during(kind, record, make) {
  if (!kept) return make();
  if (!kept.has(kind)) kept.set(kind, new WeakMap());
  const known = kept.get(kind);
  if (!known.has(record)) known.set(record, make());
  return known.get(record);
}
export const forget = () => kept?.clear();
