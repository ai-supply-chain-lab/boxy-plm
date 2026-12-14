import { useState } from "react";
import { Button } from "./kit/button";
import { Card } from "./kit/card";
import { DataTable } from "./DataTable.jsx";
import { useStore } from "../lib/store.jsx";
import { factoryMode } from "../lib/storage.js";
import "./factory.css";
const usd = (n) =>
  n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  });
const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
export function FactorySwitch({ page }) {
  const { s } = useStore();
  if (window.team) return null;
  if (!factoryMode)
    return page === "desk" ? (
      <div className="factorySwitch">
        <span>
          <b>Manufacturing demo</b> · Explore a separate sample workspace with
          545 parts and 25 suppliers.
        </span>
        <Button asChild variant="outline" size="sm">
          <a href="?demo=manufacturing#desk">Open manufacturing demo</a>
        </Button>
      </div>
    ) : null;
  return (
    <>
      <div className="factorySwitch">
        <span>
          <b>Synthetic data</b> · Manufacturing demo · December 13, 2026
        </span>
        <a href="?demo=starter#desk">Return to starter workspace</a>
      </div>
      {page === "desk" && (
        <Card className="reviewPanel factoryIntro">
          <h2>Manufacturing review</h2>
          <div className="factoryRoutes">
            {[
              ["items", s.items.length, "Engineering items"],
              ["changes", s.changes.length, "Changes"],
              [
                "quality",
                s.records.filter((x) =>
                  ["CAPA", "Complaint", "Audit", "8D", "SCAR", "NCR"].includes(
                    x.type,
                  ),
                ).length,
                "Investigations",
              ],
              ["portal", s.suppliers.length, "Suppliers"],
              [
                "compliance",
                s.records.filter((x) => x.type === "Evidence").length,
                "Declarations",
              ],
              ["reports", "12", "Months of receipts"],
            ].map(([path, n, label]) => (
              <a key={path} href={"#" + path}>
                <strong>{n}</strong>
                {label}
              </a>
            ))}
          </div>
          <details>
            <summary>
              Try a release, a corrective action or a CAD import
            </summary>
            <p>
              Compare <a href="#change-ECO-0119">ECO-0119</a> with{" "}
              <a href="#change-ECO-0123">ECO-0123</a> in{" "}
              <a href="#compliance">Compliance</a>. The first has complete
              declarations at the sample date. The second has evidence gaps.
              Other approval and financial gates still apply.
            </p>
            <p>
              Open <a href="#quality">CAPA-S08</a> for an ineffective check.
              Search the register for SIM-PO-08-28 to see the related
              investigation records. In <a href="#portal">Supplier desk</a>,
              review late deliveries and qualification decisions.
            </p>
            <p>
              Switch to Priya Raman. In <a href="#item-200-08000">200-08000</a>,
              choose pending Rev E and open the BOM. Use Paste CSV to load the
              examples. Preview and resolve conflicts before saving.
            </p>
            <div className="reviewLine">
              <a
                download="Altium-demo.csv"
                href={
                  "data:text/csv;charset=utf-8," +
                  encodeURIComponent(
                    "Part Number,Revision,Quantity,Designator\n320-08000,A,3,U1\n330-08001,B,2,J2\n340-08002,A,24,C3",
                  )
                }
              >
                Altium CSV · revision conflict
              </a>
              <a
                download="SOLIDWORKS-demo.tsv"
                href={
                  "data:text/tab-separated-values;charset=utf-8," +
                  encodeURIComponent(
                    "ITEM NO.\tPART NUMBER\tREV\tQTY.\n1\t320-08000\tA\t4\n2\t330-08001\tA\t3",
                  )
                }
              >
                SOLIDWORKS TSV · matching parts
              </a>
              <a
                download="CAD-errors.csv"
                href={
                  "data:text/csv;charset=utf-8," +
                  encodeURIComponent(
                    "Part,Qty\n320-08000,1\n320-08000,3\nUNKNOWN,4\n330-08001,-1",
                  )
                }
              >
                Invalid CSV · check rejection
              </a>
            </div>
          </details>
        </Card>
      )}
    </>
  );
}
export function SupplierPerformance({ supplier }) {
  const { s } = useStore();
  const rows = s.suppliers
    .filter((v) => !supplier || v.id === supplier)
    .map((v) => {
      const lines = s.demo.ledger.filter((l) => l.supplier === v.id);
      const late = lines.filter((l) => l.arrived > l.promised);
      const issues = s.records.filter(
        (x) => x.type === "SCAR" && x.supplier === v.id && x.state !== "Closed",
      );
      return {
        id: v.id,
        name: v.name,
        total: lines.length,
        late: late.length,
        onTime: lines.length
          ? Math.round(((lines.length - late.length) * 100) / lines.length)
          : null,
        issues: issues.length,
        delay: Math.max(
          0,
          ...late.map(
            (l) => (Date.parse(l.arrived) - Date.parse(l.promised)) / 86400000,
          ),
        ),
      };
    })
    .sort((a, b) => b.late - a.late);
  return (
    <details className="pane">
      <summary>Delivery performance · 2026 receipts</summary>
      <p>
        Actual receipt date against promise, separate from RFQ response time.
        Highest late counts first.
      </p>
      <DataTable
        data={rows}
        label="Delivery performance"
        viewKey="supplier-delivery"
        getRowId={(x) => x.id}
        columns={Object.entries({
          name: "Supplier",
          total: "Lines",
          onTime: "On time %",
          late: "Late",
          delay: "Worst delay (days)",
          issues: "Open SCARs",
        }).map(([accessorKey, header]) => ({ accessorKey, header }))}
      />
    </details>
  );
}
export function ReceiptHistory() {
  const { s } = useStore();
  const [month, pick] = useState(11),
    [supplier, select] = useState(""),
    [metric, measure] = useState("closing");
  const ledger = s.demo.ledger.filter(
    (x) => !supplier || x.supplier === supplier,
  );
  const cost = ledger.length > 0 && ledger[0].unit != null;
  const data = months.map((m, i) => {
    const rows = ledger.filter((r) => Number(r.arrived.slice(5, 7)) === i + 1);
    const sum = (fn) => rows.reduce((n, x) => n + fn(x), 0);
    return {
      m,
      rows,
      spend: sum((x) => x.unit * x.received),
      closing: sum((x) => x.closing),
      received: sum((x) => x.received),
      late: sum((x) => Number(x.arrived > x.promised)),
    };
  });
  const max = Math.max(1, ...data.map((r) => r[metric]));
  const current = data[month];
  return (
    <Card className="reviewPanel">
      <div className="reviewLine">
        <h2>Purchasing and inventory</h2>
        <select
          aria-label="History supplier"
          value={supplier}
          onChange={(e) => select(e.target.value)}
        >
          <option value="">All suppliers</option>
          {s.suppliers.map((v) => (
            <option value={v.id} key={v.id}>
              {v.name}
            </option>
          ))}
        </select>
      </div>
      <p>
        2026 · 50 tracked parts across 25 suppliers. December through the 13th.
        Select a month to inspect receipts.
      </p>
      <div className="reviewLine">
        {Object.entries({
          closing: "Closing units",
          received: "Received units",
          late: "Late deliveries",
          ...(cost ? { spend: "Spend" } : {}),
        }).map(([k, label]) => (
          <Button
            size="sm"
            key={k}
            onClick={() => measure(k)}
            aria-pressed={metric === k}
            variant={metric === k ? "default" : "outline"}
          >
            {label}
          </Button>
        ))}
      </div>
      <div className="receiptChart">
        {data.map((r, i) => (
          <button
            key={i}
            type="button"
            aria-pressed={month === i}
            onClick={() => pick(i)}
            title={
              r.m + " · " + (metric === "spend" ? usd(r.spend) : r[metric])
            }
          >
            <span>
              <i
                style={{ height: Math.max(1, (r[metric] / max) * 100) + "%" }}
              />
            </span>
            {r.m}
          </button>
        ))}
      </div>
      <strong aria-live="polite">
        {current.m} · {current.received.toLocaleString()} units received ·{" "}
        {current.closing.toLocaleString()} on hand · {current.late} late{" "}
        {cost ? "· " + usd(current.spend) : ""}
      </strong>
      <details>
        <summary>{current.rows.length} purchase lines</summary>
        <DataTable
          key={month + supplier}
          data={current.rows}
          getRowId={(r) => r.po}
          label="Receipt history"
          viewKey="receipt-history"
          columns={Object.entries({
            po: "PO",
            item: "Part",
            supplier: "Supplier",
            promised: "Due",
            arrived: "Received on",
            opening: "Opening",
            received: "Receipts",
            used: "Issued",
            closing: "Closing",
            ...(cost ? { unit: "Unit USD" } : {}),
          }).map(([key, header]) => ({
            id: key,
            header,
            accessorFn: (x) =>
              key === "supplier"
                ? s.suppliers.find((v) => v.id === x.supplier)?.name
                : x[key],
            ...(key === "item"
              ? {
                  cell: ({ getValue }) => (
                    <a href={"#item-" + getValue()}>{getValue()}</a>
                  ),
                }
              : {}),
          }))}
        />
      </details>
      <details>
        <summary>Monthly KPI history</summary>
        <DataTable
          viewKey="factory-months"
          label="Purchase and inventory trends"
          data={data}
          getRowId={(x) => x.m}
          columns={Object.entries({
            m: "2026",
            received: "Units received",
            closing: "Closing units",
            late: "Late lines",
            ...(cost ? { spend: "Spend USD" } : {}),
          }).map(([accessorKey, header]) => ({
            accessorKey,
            header,
            ...(accessorKey === "spend"
              ? { cell: ({ getValue }) => usd(getValue()) }
              : {}),
          }))}
        />
      </details>
    </Card>
  );
}
