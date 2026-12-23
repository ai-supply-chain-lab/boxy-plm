// The part of the ERP packet that goes beyond item, revision and BOM lines:
// previous revision, removed lines, make or buy, and approved sources.
// Every field is optional, so packets frozen before these fields existed still compare cleanly.

/**
 * Extra fields for one released item. `use` carries the lookups from rules.js,
 * passed in so this file never imports rules.js back.
 */
export function packetExtras(s, a, r, use) {
  const previous = a.fromRev
    ? s.revisions.find((x) => x.itemId === a.itemId && x.rev === a.fromRev)
    : null;
  const now = new Set(use.bomOf(s, r.id).map((l) => l.childItemId));
  const item = use.itemById(s, a.itemId);
  // A released revision keeps a copy of the sources that were approved with it.
  const sources =
    r.sources ||
    use.amlOf(s, a.itemId).map((x) => ({ ...x, vendors: use.avlOf(s, x.part?.id) }));
  return {
    previousRev: a.fromRev || null,
    removed: previous
      ? use
          .bomOf(s, previous.id)
          .filter((l) => !now.has(l.childItemId))
          .map((l) => ({ part: l.childItemId, qty: l.qty, ref: l.refDes }))
      : [],
    supply:
      item?.category === "Software"
        ? "software"
        : use.isPurchased(s, a.itemId)
          ? "buy"
          : "make",
    sources: sources
      .filter((x) => x.part?.mpn)
      .map((x) => ({
        manufacturer: x.mfr?.name || "",
        mpn: x.part.mpn,
        preferred: x.preference === "Primary",
        // Bought directly from the maker, so in the ERP the vendor is the maker.
        suppliers: [
          ...new Set(
            (x.vendors || [])
              .map((v) =>
                v.supplier?.type === "Direct" ? x.mfr?.name : v.supplier?.name,
              )
              .filter(Boolean),
          ),
        ],
      })),
  };
}

/** The source an ERP shows on the item itself: the preferred one, or the first. */
export const mainSource = (sources) =>
  sources?.find((x) => x.preferred) || sources?.[0];

export const suppliersOf = (sources) => [
  ...new Set((sources || []).flatMap((x) => x.suppliers || [])),
];

/**
 * Check the extra fields for one item. Only looks at what the ERP reply carries,
 * so a gateway that does not know these fields yet still passes.
 */
export function compareExtras(item, reply) {
  const errors = [];
  const main = mainSource(item.sources);
  if (main && Object.hasOwn(reply, "mpn") && reply.mpn !== main.mpn)
    errors.push(
      item.id + " manufacturer part expected " + main.mpn + " / received " + (reply.mpn || "missing"),
    );
  if (Array.isArray(reply.vendors))
    for (const name of suppliersOf(item.sources))
      if (!reply.vendors.includes(name))
        errors.push(item.id + " supplier " + name + " is not on the ERP item");
  if (Array.isArray(reply.stillOpen))
    for (const rev of reply.stillOpen)
      errors.push(item.id + " revision " + rev + " is still active in the ERP");
  return errors;
}

/** A line that only documents something, such as firmware. ERPs may not store it. */
export const isReference = (line) => line.qty === 0 && line.ref === "REF";
