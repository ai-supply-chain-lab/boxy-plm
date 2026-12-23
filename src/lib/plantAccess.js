// What a role may see of plant records. Called by redact() in access.js.
/** Hide manufacturing BOMs and deviations of restricted products, and rework costs from roles without cost access. */
export function redactPlants(out, s, hidden, costs) {
  if (hidden.length) {
    if (s.mboms)
      out.mboms = s.mboms.filter(
        (m) => !hidden.includes(m.itemId) && !m.lines.some((l) => hidden.includes(l.childItemId)),
      );
    if (s.deviations)
      out.deviations = s.deviations.filter((d) => !hidden.includes(d.item) && !hidden.includes(d.substitute));
  }
  if (costs === "none")
    out.changes = (out.changes || s.changes).map((c) =>
      c.dispositions ? { ...c, dispositions: c.dispositions.map((d) => ({ ...d, unitCost: null })) } : c,
    );
}
