// Maps canonical keys to partner field names. Reject aliases that could discard fields.
const names = [
  "order",
  "effective",
  "disposition",
  "items",
  "id",
  "rev",
  "description",
  "uom",
  "lifecycle",
  "lines",
  "part",
  "qty",
  "ref",
  "onHand",
  "averageCost",
  "poLine",
  "quantity",
  "arrival",
  "previousRev",
  "removed",
  "supply",
  "sources",
  "manufacturer",
  "mpn",
  "preferred",
  "suppliers",
  "leadDays",
];
export function fieldMap(env) {
  const m = JSON.parse(env.ERP_FIELD_MAP || "{}");
  if (
    !m ||
    Array.isArray(m) ||
    typeof m !== "object" ||
    Object.entries(m).some(
      ([k, v]) =>
        !names.includes(k) ||
        typeof v !== "string" ||
        !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(v) ||
        [
          "constructor",
          "prototype",
          "action",
          "parts",
          "rows",
          "complete",
        ].includes(v),
    ) ||
    new Set(names.map((k) => m[k] ?? k)).size !== names.length
  )
    throw Error("Invalid or overlapping ERP field mapping");
  return m;
}
export function translate(value, env, inbound = false) {
  const aliases = fieldMap(env);
  const map = new Map(
    Object.entries(aliases).map(([k, v]) => (inbound ? [v, k] : [k, v])),
  );
  function visit(x) {
    if (Array.isArray(x)) return x.map(visit);
    if (!x || typeof x !== "object") return x;
    const pairs = Object.entries(x).map(([k, v]) => [
      map.get(k) ?? k,
      visit(v),
    ]);
    if (new Set(pairs.map(([k]) => k)).size !== pairs.length)
      throw Error("Ambiguous ERP fields");
    return Object.fromEntries(pairs);
  }
  return visit(value);
}
