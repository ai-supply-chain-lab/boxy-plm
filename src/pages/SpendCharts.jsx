import {Button} from "../components/kit/button"
import { Card } from "../components/kit/card";
import { Pie, PieChart, ResponsiveContainer } from "recharts";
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
          <X size={15} />
        </Button>
      </div>
      {group.parts.map((x) => (
        <a key={x.id} href={"#scenario/" + x.id}>
          <b className="pn">{x.id}</b>
          <span>{x.r.description}</span>
          <strong>{dollars(x.cost)}</strong>
          <ArrowRight size={14} />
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
  const colors = [
    "#38b8d7",
    "#ffc45a",
    "#56ae97",
    "#ae9ad8",
    "#eb8976",
    "#7596c2",
  ];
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
    .map((g, i) => ({ ...g, fill: colors[i % colors.length] }))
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
          <div
            className="kit-donut"
            aria-label="Supplier share of planned spend"
          >
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <PieChart>
                <Pie
                  data={slices}
                  nameKey="key"
                  dataKey="value"
                  innerRadius="70%"
                  outerRadius="96%"
                  cornerRadius={3}
                  paddingAngle={2}
                  startAngle={90}
                  endAngle={-270}
                  stroke="none"
                  isAnimationActive={false}
                  onMouseEnter={(_, i) => setHover(slices[i]?.key)}
                  onMouseLeave={() => setHover(null)}
                  onClick={(_, i) => slices[i] && pick("vendor", slices[i].key)}
                />
              </PieChart>
            </ResponsiveContainer>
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
                <i style={{ background: colors[i % colors.length] }} />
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
