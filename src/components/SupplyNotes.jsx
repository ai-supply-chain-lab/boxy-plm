// Things the supply plan could not count, shown where a planner makes the buying decision.
import { Link, ItemLink, Icon } from "./ui.jsx";
import { DataTable } from "./DataTable.jsx";
import { planGaps, shortDate } from "../lib/rules.js";
import { shortAt } from "../lib/plantview.js";
import { plantName } from "../lib/plants.js";

const day = (iso) => shortDate(iso + "T12:00:00");

/** Which plants are short of a part, as plain text for a table cell, a tooltip or a file. */
export const shortAtText = (s, p) => shortAt(p).map((x) => `${plantName(s, x.plant)} ${x.net.toLocaleString()}`).join(" \u00b7 ");

/** Assemblies the plan could not look inside. Their parts are missing from every number below. */
export function PlanGaps({ s }) {
  const gaps = planGaps(s);
  if (!gaps.length) return null;
  const byItem = new Map();
  for (const g of gaps) {
    if (!byItem.has(g.itemId)) byItem.set(g.itemId, { ...g, products: new Set() });
    byItem.get(g.itemId).products.add(g.product);
  }
  const rows = [...byItem.values()];
  return (
    <div className="banner edit" role="status">
      <Icon name="alert" size={20} />
      <div>
        <b>
          Demand is missing below {rows.length} {rows.length === 1 ? "assembly" : "assemblies"}.
        </b>{" "}
        The plan cannot see the parts inside, so it cannot ask you to buy them.
        <ul className="problems">
          {rows.slice(0, 8).map((g) => (
            <li key={g.itemId}>
              <ItemLink id={g.itemId} /> · {g.reason} · used by {[...g.products].join(", ")}
            </li>
          ))}
          {rows.length > 8 && <li>and {rows.length - 8} more</li>}
        </ul>
      </div>
    </div>
  );
}

const chaseColumns = [
  { id: "p", header: "Part number", size: 120, accessorFn: (r) => r.id, cell: ({ getValue }) => <ItemLink id={getValue()} /> },
  { id: "l", header: "Order", size: 140, accessorFn: (r) => r.line || "Open order" },
  { id: "q", header: "Quantity", size: 100, meta: { num: true }, accessorFn: (r) => r.qty, cell: ({ getValue }) => getValue().toLocaleString() },
  { id: "w", header: "Why it does not count", size: 220, accessorFn: (r) => r.why, cell: ({ row: { original: r } }) => (r.why === "Overdue" ? "Overdue since " + day(r.date) : r.why) },
  { id: "s", header: "Supplier", size: 160, accessorFn: (r) => r.supplier || "Not set" },
];

/** Open orders with no arrival anyone has promised, across the parts given. */
export function ChaseList({ rows }) {
  const lines = rows.flatMap((x) =>
    x.p.chase.map((r) => ({ ...r, id: x.i.id, supplier: x.p.offer?.supplier?.name })),
  );
  if (!lines.length) return null;
  const units = lines.reduce((n, r) => n + r.qty, 0);
  return (
    <section className="sp-section" aria-labelledby="sp-chase-title">
      <h2 id="sp-chase-title">
        Orders to confirm{" "}
        <span className="h-sub">
          {units.toLocaleString()} units with no date, or a date that has passed. They are not counted as cover.
        </span>
      </h2>
      <DataTable
        label="Orders to confirm"
        viewKey="supply-chase"
        data={lines}
        getRowId={(r, i) => r.id + "|" + r.line + "|" + i}
        columns={chaseColumns}
      />
      <p className="muted small">
        Ask the supplier before you buy more. Once the order has a date, load it on{" "}
        <Link to="exchange">Import supply data</Link> and the shortage updates.
      </p>
    </section>
  );
}
