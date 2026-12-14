import { buildSeed } from "../src/data/seed.js";

/** A workspace with about `n` items, made by copying the sample parts with new numbers. */
export function bigWorkspace(n) {
  const s = buildSeed();
  const copies = Math.max(1, Math.ceil(n / s.items.length));
  const out = { ...s, items: [], revisions: [], bomLines: [], aml: [], mfrParts: [], avl: [], stock: { ...s.stock } };
  let line = 100000;
  for (let k = 0; k < copies; k++) {
    const tag = k === 0 ? "" : "-" + k;
    const ren = (id) => (k === 0 ? id : id + tag);
    for (const it of s.items) {
      const id = ren(it.id);
      out.items.push({ ...it, id, number: ren(it.number) });
      if (s.stock[it.id]) out.stock[id] = { ...s.stock[it.id] };
    }
    for (const r of s.revisions) out.revisions.push({ ...r, id: ren(r.id), itemId: ren(r.itemId) });
    for (const l of s.bomLines)
      out.bomLines.push({ ...l, id: "l" + line++, parentRevId: ren(l.parentRevId), childItemId: ren(l.childItemId) });
    for (const m of s.mfrParts || []) out.mfrParts.push({ ...m, id: ren(m.id) });
    for (const a of s.aml || []) out.aml.push({ ...a, id: ren(a.id), itemId: ren(a.itemId), mfrPartId: ren(a.mfrPartId) });
    for (const v of s.avl || []) out.avl.push({ ...v, id: ren(v.id), mfrPartId: ren(v.mfrPartId) });
  }
  return out;
}
