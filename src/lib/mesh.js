// Inspection only. STL stores coordinates without a unit of measure.
export function parseSTL(buffer) {
  const view = new DataView(buffer),
    points = [];
  const count = buffer.byteLength >= 84 ? view.getUint32(80, true) : 0;
  if (count && 84 + 50 * count === buffer.byteLength) {
    if (count > 80000) throw Error("Too many triangles.");
    for (let i = 0; i < count; i++)
      for (let j = 0; j < 9; j++)
        points.push(view.getFloat32(96 + i * 50 + 4 * j, true));
  } else {
    const raw = new TextDecoder().decode(buffer);
    for (const m of raw.matchAll(/\bvertex\s+(\S+)\s+(\S+)\s+(\S+)/gi)) {
      points.push(+m[1], +m[2], +m[3]);
      if (points.length > 720000) throw Error("Too many triangles.");
    }
  }
  if (
    !points.length ||
    points.length % 9 ||
    !points.every((v) => Number.isFinite(v) && Math.abs(v) < 1e15)
  )
    throw Error("Invalid STL geometry.");
  const min = [Infinity, Infinity, Infinity],
    max = min.map(() => -Infinity);
  points.forEach((p, i) => {
    const k = i % 3;
    min[k] = Math.min(min[k], p);
    max[k] = Math.max(max[k], p);
  });
  const size = max.map((p, i) => p - min[i]),
    radius = Math.hypot(...size) / 2;
  if (!radius) throw Error("Empty geometry.");
  return {
    size,
    points: points.map((p, i) => (p - (min[i % 3] + size[i % 3] / 2)) / radius),
  };
}
