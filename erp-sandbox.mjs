// In-memory example of the ERP gateway contract. No network listener or production credentials.
export function createSandbox(stock = [], orders = []) {
  const releases = new Map(),
    revisions = new Map(),
    lines = new Map();
  return function post(p) {
    if (p.action === "inventory")
      return { rows: stock.filter((x) => p.parts.includes(x.part)) };
    if (p.action === "open_pos")
      return {
        complete: true,
        rows: orders.filter((x) => p.parts.includes(x.part)),
      };
    const old = releases.get(p.order);
    if (!old) {
      if (
        !p.order ||
        !p.effective ||
        !p.items?.length ||
        new Set(p.items.map((i) => i.id)).size !== p.items.length
      )
        throw Error("Invalid release");
      for (const item of p.items) {
        if (
          !item.id ||
          !item.rev ||
          !item.uom ||
          !Array.isArray(item.lines) ||
          item.lines.some(
            (l) => !l.part || !Number.isFinite(l.qty) || l.qty < 0,
          )
        )
          throw Error("Invalid ERP item");
        const key = JSON.stringify([item.id, item.rev]);
        if (revisions.has(key)) throw Error("Revision already exists");
      }
      const keys = p.items.map(({ lines: bom, ...item }) => {
        const key = JSON.stringify([item.id, item.rev]);
        revisions.set(key, structuredClone(item));
        lines.set(key, structuredClone(bom));
        return key;
      });
      releases.set(p.order, {
        keys,
        request: JSON.stringify(p),
        effective: p.effective,
        disposition: p.disposition,
      });
    } else if (p.action !== "readback" && old.request !== JSON.stringify(p))
      throw Error("Conflicting release ID");
    const r = releases.get(p.order);
    return structuredClone({
      order: p.order,
      effective: r.effective,
      disposition: r.disposition,
      items: r.keys.map((k) => ({ ...revisions.get(k), lines: lines.get(k) })),
    });
  };
}
