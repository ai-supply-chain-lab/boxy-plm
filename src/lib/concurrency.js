// Only independent quantity edits can be rebased. Recheck permissions on current state.
export function baseRecord(s, name, p) {
  const id = p?.itemId;
  if (typeof id !== "string" || !s.items?.some((x) => x.id === id)) return;
  const row =
    name === "setStock" && Object.hasOwn(s.stock, id)
      ? s.stock[id]
      : name === "setBuildQty"
        ? s.buildPlan.find((x) => x.itemId === id)
        : null;
  if (row) return JSON.stringify([name, id, row]);
}
export function mayApply(s, p) {
  const serial = s.serial || 0;
  return (
    serial === p.serial ||
    (Number.isSafeInteger(p.serial) &&
      p.serial >= 0 &&
      p.serial < serial &&
      typeof p.baseRecord === "string" &&
      baseRecord(s, p.name, p.payload) === p.baseRecord)
  );
}
