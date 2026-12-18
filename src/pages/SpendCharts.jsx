import {Button} from "../components/kit/button"
import { Card } from "../components/kit/card";
import { Pie } from "../components/Pie.jsx";
import { useState } from "react";
import { X, ArrowRight } from "lucide-react";
const dollars = (n) =>
  n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  });
const abbrev = (n) =>
  n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    notation: "compact",
    maximumFractionDigits: 1,
  });
const monthLabel = (key) =>
  key === "Unknown"
    ? "TBD"
    : new Date(key + "-01T12:00:00")
        .toLocaleDateString("en-US", { month: "short", year: "2-digit" })
        .replace(" ", " ’");
function summarize(rows, keyFor) {
  const groups = new Map();
  for (const x of rows) {
    const key = keyFor(x);
    if (!groups.has(key)) groups.set(key, { key, value: 0, parts: [] });
    const group = groups.get(key);
    group.value += x.cost;
    group.parts.push(x);
  }
  return Array.from(groups.values());
}
function Breakdown({ section, group, onClose }) {
  if (!group) return null;
  return (
    <div className="breakdown">
      <div>
        <strong>
          {section === "date" ? monthLabel(group.key) : group.key}
        </strong>
        <span>{dollars(group.value)}</span>
        <Button preserveLayout
          className="plain"
          aria-label="Close breakdown"
          onClick={onClose}
        >
          <X size={16} />
        </Button>
      </div>
      {group.parts.map((x) => (
        <a key={x.id} href={"#scenario/" + x.id}>
          <b className="pn">{x.id}</b>
          <span>{x.r.description}</span>
          <strong>{dollars(x.cost)}</strong>
          <ArrowRight size={16} />
        </a>
      ))}
    </div>
  );
}
export function SpendCharts({ rows, deadline }) {
  const [selected, choose] = useState(null);
  const [measure, setMeasure] = useState("Spend");
  const total = rows.reduce((sum, x) => sum + x.cost, 0);
  const orders = summarize(
    rows,
    (x) => deadline(x)?.slice(0, 7) || "Unknown",
  ).sort((a, b) => a.key.localeCompare(b.key));
  const suppliers = summarize(
    rows,
    (x) => x.offer?.supplier?.name || "Unassigned",
  ).sort((a, b) => b.value - a.value);
  const value = (g) => (measure === "Spend" ? g.value : g.parts.length);
  const peak = Math.max(1, ...orders.map(value));
  // Suppliers are ranked by spend; the ramp alternates teal and ink tones so
  // neighbouring slices stay apart while staying inside the palette roles.
  const colors = [
    "var(--teal, var(--link))",
    "color-mix(in srgb, var(--ink2) 80%, var(--bg))",
    "color-mix(in srgb, var(--teal, var(--link)) 55%, var(--bg))",
    "color-mix(in srgb, var(--ink2) 45%, var(--bg))",
    "color-mix(in srgb, var(--teal, var(--link)) 30%, var(--bg))",
    "color-mix(in srgb, var(--ink2) 25%, var(--bg))",
  ];
  const colorMap = new Map(
    suppliers.map((g, i) => [g.key, colors[Math.min(i, colors.length - 1)]]),
  );
  const colorFor = (name) => colorMap.get(name) || colors[0];
  const nowMonth = new Date().toISOString().slice(0, 7);
  const barTone = (monthKey) => {
    if (monthKey === "Unknown") return "var(--muted)";
    // Late red only for months whose order date has already passed.
    if (monthKey <= nowMonth) return "var(--late, var(--bad))";
    return "var(--teal, var(--link))";
  };
  function pick(section, key) {
    choose(
      selected?.section === section && selected.key === key
        ? null
        : { section, key },
    );
  }
  function pressed(section, key) {
    return selected?.section === section && selected.key === key;
  }
  const [hover, setHover] = useState(null);
  const slices = suppliers
    .map((g) => ({ ...g, fill: colorFor(g.key) }))
    .filter((g) => g.value > 0);
  const active = slices.find(
    (g) =>
      g.key ===
      (hover ?? (selected?.section === "vendor" ? selected.key : null)),
  );
  if (!rows.length)
    return (
      <section className="pane">
        <h2>Planned purchases</h2>
        <p>No shortages in the current build plan.</p>
      </section>
    );
  return (
    <div className="spendcharts">
      <Card className="surface spend-panel">
        <div className="charthead">
          <h2>Order deadlines</h2>
          <div className="seg" role="group" aria-label="Chart measure">
            {["Spend", "Parts"].map((m) => (
              <Button preserveLayout
                className={measure === m ? "on" : ""}
                aria-pressed={measure === m}
                key={m}
                onClick={() => setMeasure(m)}
              >
                {m}
              </Button>
            ))}
          </div>
        </div>
        <p>
          {measure === "Spend" ? "Estimated purchases" : "Short parts"} by order
          month
        </p>
        <div className="months">
          <div>
            {orders.map((g) => (
              <Button preserveLayout
                key={g.key}
                title={
                  monthLabel(g.key) +
                  " · " +
                  dollars(g.value) +
                  " · " +
                  g.parts.length +
                  " parts"
                }
                aria-pressed={pressed("date", g.key)}
                onClick={() => pick("date", g.key)}
              >
                <span className="barspace">
                  <span
                    style={{
                      height: value(g)
                        ? "max(3px, " + (100 * value(g)) / peak + "%)"
                        : "0px",
                      background: pressed("date", g.key)
                        ? "var(--ink)"
                        : barTone(g.key),
                    }}
                  >
                    <b>{measure === "Spend" ? abbrev(value(g)) : value(g)}</b>
                  </span>
                </span>
                <span>{monthLabel(g.key)}</span>
              </Button>
            ))}
          </div>
        </div>
        <ul className="lp-chartkey" aria-label="Bar colours">
          {orders.some((g) => g.key !== "Unknown" && g.key <= nowMonth) && (
            <li>
              <i style={{ background: barTone(nowMonth) }} /> Order date passed
            </li>
          )}
          <li>
            <i style={{ background: barTone("9999-12") }} /> Upcoming
          </li>
        </ul>
        {selected?.section === "date" && (
          <Breakdown
            section="date"
            group={orders.find((g) => g.key === selected.key)}
            onClose={() => choose(null)}
          />
        )}
      </Card>
      <Card className="surface spend-panel">
        <div className="charthead">
          <h2>Spend by supplier</h2>
        </div>
        <p>Estimated purchases across all builds</p>
        <div className="supplierchart">
          <div className="kit-donut">
            <Pie
              data={slices}
              activeKey={active?.key}
              label={
                "Supplier share of planned spend: " +
                slices
                  .map(
                    (g) =>
                      g.key +
                      " " +
                      Math.round((100 * g.value) / total) +
                      "% (" +
                      dollars(g.value) +
                      ")",
                  )
                  .join(", ")
              }
              onHover={setHover}
              onPick={(key) => pick("vendor", key)}
            />
            <div className="share-value">
              <strong>
                {active
                  ? Math.round((100 * active.value) / total) + "%"
                  : abbrev(total)}
              </strong>
              <small>{active ? active.key : "Planned USD"}</small>
            </div>
          </div>
          <div className="legendlist">
            {suppliers.map((g, i) => (
              <Button preserveLayout
                key={g.key}
                aria-pressed={pressed("vendor", g.key)}
                onMouseEnter={() => setHover(g.key)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(g.key)}
                onBlur={() => setHover(null)}
                onClick={() => pick("vendor", g.key)}
              >
                <i style={{ background: colorFor(g.key) }} />
                <span>{g.key}</span>
                <b>{dollars(g.value)}</b>
              </Button>
            ))}
          </div>
        </div>
        {selected?.section === "vendor" && (
          <Breakdown
            section="vendor"
            group={suppliers.find((g) => g.key === selected.key)}
            onClose={() => choose(null)}
          />
        )}
      </Card>
    </div>
  );
}
