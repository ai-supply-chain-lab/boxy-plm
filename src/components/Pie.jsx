// Hand-written SVG donut. Replaces the single recharts PieChart the app used.
const SIZE = 100;
const CENTER = SIZE / 2;
const OUTER = 48; // 96% of the half-size, as before
const INNER = 35; // 70% of the half-size, as before
const PAD_DEG = 2;

const point = (radius, deg) => {
  // 0 deg is twelve o'clock, angles grow clockwise
  const rad = ((deg - 90) * Math.PI) / 180;
  return [CENTER + radius * Math.cos(rad), CENTER + radius * Math.sin(rad)];
};

const fmt = (n) => n.toFixed(3);

function sectorPath(start, end) {
  const large = end - start > 180 ? 1 : 0;
  const [ox1, oy1] = point(OUTER, start);
  const [ox2, oy2] = point(OUTER, end);
  const [ix2, iy2] = point(INNER, end);
  const [ix1, iy1] = point(INNER, start);
  return [
    `M${fmt(ox1)} ${fmt(oy1)}`,
    `A${OUTER} ${OUTER} 0 ${large} 1 ${fmt(ox2)} ${fmt(oy2)}`,
    `L${fmt(ix2)} ${fmt(iy2)}`,
    `A${INNER} ${INNER} 0 ${large} 0 ${fmt(ix1)} ${fmt(iy1)}`,
    "Z",
  ].join(" ");
}

function ringPath() {
  // A full ring cannot be drawn as one arc, so draw two halves per circle.
  const circle = (r, sweep) =>
    `M${CENTER} ${CENTER - r} A${r} ${r} 0 1 ${sweep} ${CENTER} ${CENTER + r} A${r} ${r} 0 1 ${sweep} ${CENTER} ${CENTER - r} Z`;
  return circle(OUTER, 1) + " " + circle(INNER, 0);
}

export function layoutSlices(data) {
  const total = data.reduce((sum, d) => sum + d.value, 0);
  if (!total) return [];
  if (data.length === 1) return [{ ...data[0], d: ringPath(), share: 1 }];
  const pad = PAD_DEG;
  const usable = 360 - pad * data.length;
  let cursor = 0;
  return data.map((slice) => {
    const sweep = (usable * slice.value) / total;
    const start = cursor + pad / 2;
    const end = start + Math.max(sweep, 0.01);
    cursor += sweep + pad;
    return { ...slice, d: sectorPath(start, end), share: slice.value / total };
  });
}

/**
 * data: [{ key, value, fill }]; activeKey dims every other slice.
 * label: accessible summary for the whole chart (role="img").
 */
export function Pie({ data, activeKey, label, onHover, onPick, className = "" }) {
  const sectors = layoutSlices(data);
  return (
    <svg
      className={"pie " + className}
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      role="img"
      aria-label={label}
      data-active={activeKey ? "" : undefined}
      onMouseLeave={() => onHover?.(null)}
    >
      {sectors.map((s) => (
        <path
          key={s.key}
          d={s.d}
          fill={s.fill}
          fillRule="evenodd"
          className={"pie-sector" + (s.key === activeKey ? " on" : "")}
          onMouseEnter={() => onHover?.(s.key)}
          onClick={() => onPick?.(s.key)}
        />
      ))}
    </svg>
  );
}
