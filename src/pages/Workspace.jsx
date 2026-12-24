import {SupplierPerformance} from "../components/Manufacturing.jsx"
import {WORKSPACE_KEY,factoryMode} from "../lib/storage.js"
import {Gate} from "../components/Readiness.jsx"
import {replyRate,qualification} from "../lib/readiness.js"
import {SupplierFiles} from "../components/SupplierFiles.jsx"
import { Input } from "../components/kit/input";
import { Button } from "../components/kit/button";
import { ageDays, calendarDays as days } from "../lib/calendar.js";
import { UnsavedGuard } from "../components/UnsavedGuard.jsx";
import { declarations } from "../lib/flow.js";
import { RouteSummary, followsWorkflow, Insights, QualityFields } from "./Flow.jsx";
import { waiting, ask, localTime } from "../lib/work.js";
import { insight, INSIGHT_EXAMPLES } from "../lib/insight.js";
import { InsightAnswer, Preflight } from "./Edge.jsx";
import { QuoteRequests } from "./ControlPage.jsx";

import { Planner } from "./Planner.jsx";
import { ReleaseSummary } from "./ReleaseSummary.jsx";
import { BoxyHome } from "../boxy/Home.jsx";
import { Mesh, Markup } from "./Drawing.jsx";
import { headers, keepOn, validateFeed, comparePacket } from "../lib/exchange.js";
import { useState, useRef, useEffect, useMemo } from "react";
import { useStore } from "../lib/store.jsx";
import { Term } from "../components/ui.jsx";
import { DataTable } from "../components/DataTable.jsx";
import { SyncHealth } from "../components/SyncHealth.jsx";
import {
  topAssembliesUsing,
  currentRev,
  dated,
  supplyPosition,
  isPurchased,
  amlOf,
  avlOf,
  sourcingFlags,
  lastTimeBuy,
  money,
  whereUsed,
  flatBom,
  rolledCost,
  packet,
  toCsv,
  canEdit,
  changeById,
  bomOf,
} from "../lib/rules.js";
const fmt = (n) => Number(n).toLocaleString("en-US"),
  today = () => new Date().toLocaleDateString("sv-SE");
const EMPTY_HELP = {
  quality:
    "Nothing logged yet. This is where you track quality problems: an NCR (a part failed), a CAPA (the fix) or a SCAR (a supplier fix). Press + New record to log the first one.",
  compliance:
    "No evidence records yet. Press + New evidence to attach a RoHS or REACH certificate to a part, so rows above stop showing Missing.",
  factory:
    "No builds scheduled yet. Press + New build to plan a production build and check its readiness gates.",
  config:
    "No variants yet. A variant swaps one part for another on a date. Press + New variant to preview it.",
};
const dayLabel = n => n + (n === 1 ? " day" : " days");
const Part = ({ id }) => (
  <a className="pn" href={"#item-" + id}>
    {id}
  </a>
);
const Tag = ({ tone = "info", children }) => (
  <span className={"stamp " + tone}>{children}</span>
);
const heading = (name, sub, action, finding) => (
  <div className={"heading" + (finding ? " finding-head" : "")}>
    <div>
      {finding ? (
        <h1>
          <span className="eyebrow">{name}</span>
          <span className="sr">: </span>
          <span className="finding">{finding}</span>
        </h1>
      ) : (
        <h1>{name}</h1>
      )}
      <div className="muted asof">{sub}</div>
    </div>
    <div className="inline">{action}</div>
  </div>
);
// Plain text of a cell, so react nodes (links, tags) can still be sorted safely.
const cellText = (c) => {
  if (c == null || typeof c === "boolean") return "";
  if (Array.isArray(c)) return c.map(cellText).join(" ");
  if (typeof c === "object") {
    if (c.props && "children" in c.props) return cellText(c.props.children);
    if (c.props && c.props.id != null) return String(c.props.id);
    if (c.props && c.props.value != null) return String(c.props.value);
    return "";
  }
  return String(c);
};
const sortKey = (raw) => {
  const s = cellText(raw).trim();
  if (!s || s === "-") return "";
  const cleaned = s.replace(/[$,%\s]/g, "").replace(/,/g, "");
  if (/^-?\d+(\.\d+)?$/.test(cleaned)) return Number(cleaned);
  return s.toLowerCase();
};
const NUM_HEAD = /^(Qty|Quantity|Arriving|Demand|Balance|Buy|Reserve|Cost|Spend|On hand|On order|Gap|Short|MOQ|Unit|Ext|Price|Lead|Pull|Excess|Age|Stock|Delta)/i;
function Grid({ heads, rows, empty, viewKey }) {
  const columns = useMemo(
    () =>
      heads.map((h, j) => ({
        id: "c" + j,
        header: h || (() => <span className="sr">Actions</span>),
        size: /^(Actions|Evidence)$/.test(h) ? 190 : j === 0 ? 155 : 140,
        enableSorting: !!h && h !== "Actions",
        meta: {
          num: NUM_HEAD.test(h || ""),
          sticky: j === 0,
        },
        accessorFn: (r) => sortKey(r[j]),
        cell: ({ row }) => row.original[j],
      })),
    [heads],
  );
  return (
    <DataTable
      viewKey={viewKey}
      columns={columns}
      data={rows}
      getRowId={(_, i) => String(i)}
      empty={empty || "No matching records."}
    />
  );
}
function download(name, text) {
  const url = URL.createObjectURL(
    new Blob([text], { type: "application/octet-stream" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
function Csv({ rows }) {
  return (
    <Button variant="outline"
      className="ghost"
      onClick={() =>
        download(
          "Boxy-" + today() + ".csv",
          toCsv(
            rows.map((row) =>
              row.map((x) =>
                typeof x === "string" && /^[=+@-]/.test(x) ? "'" + x : x,
              ),
            ),
          ),
        )
      }
    >
      ↓ Export CSV
    </Button>
  );
}
function Modal({ close, title, children }) {
  const ref = useRef();
  useEffect(() => {
    ref.current.showModal();
  }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={close}>
      <div className="heading">
        <h2>{title}</h2>
        <Button variant="outline" className="ghost" aria-label="Close" onClick={close}>
          ×
        </Button>
      </div>
      {children}
    </dialog>
  );
}
function positions(s) {
  return s.items
    .filter((i) => isPurchased(s, i.id))
    .map(({ id }) => {
      const p = supplyPosition(s, id),
        r = currentRev(s, id),
        flags = sourcingFlags(s, id),
        ltb = lastTimeBuy(s, id);
      const cover = p.gross
        ? Math.max(0, Math.round((100 * (p.gross - p.net)) / p.gross))
        : 100;
      return {
        ...p,
        safety:s.stock[id]?.safety||0,
        id,
        r,
        flags,
        ltb,
        cover,
        cost: p.buy * (p.offer?.unitPrice ?? r.cost),
      };
    })
    .filter((x) => x.gross > 0)
    .sort(
      (a, b) =>
        Number(!!b.ltb) - Number(!!a.ltb) ||
        a.cover - b.cover ||
        b.cost - a.cost,
    );
}
function DeskHome() {
  const { s } = useStore();
  const all = useMemo(() => positions(s), [s]);
  return <BoxyHome all={all} board={<Board />} />;
}
function Board({ reports }) {
  const { s } = useStore();
  const all = positions(s);
  return (
    <Planner all={all} reports={reports}>
      {reports && (
        <>
          <Insights all={all} />
          <Trend />
          <section className="pane">
            <h2>Change cycle</h2>
            <Grid
              heads={["Change", "Status", "Age / cycle", "Approvals", "Due"]}
              rows={s.changes.map((c) => [
                <a href={"#change-" + c.id}>{c.id}</a>,
                c.status,
                dayLabel(ageDays(c.createdAt, c.releasedAt || today())),
                c.approvals.filter((a) => a.decision === "Approved").length,
                c.due || "-",
              ])}
            />
          </section>
          <section className="pane">
            <h2>Cost by product</h2>
            <Grid
              heads={["Assembly", "Build", "Units", "Unit cost", "Extended"]}
              rows={s.buildPlan.map((b) => {
                const cost = rolledCost(dated(s, b.date), b.itemId);
                return [
                  <Part id={b.itemId} />,
                  b.date,
                  b.qty,
                  money(cost),
                  money(cost * b.qty),
                ];
              })}
            />
          </section>
        </>
      )}
    </Planner>
  );
}
function Scenario({ arg }) {
  const { s, user, run } = useStore(),
    [id, set] = useState(arg || "320-00310"),
    [scale, mult] = useState(100),
    [alt, pick] = useState("320-00315"),
    [cut, date] = useState("2027-06-01"),
    [fee, cost] = useState(0);
  const [terms, choose] = useState({}),
    stock = s.stock[id] || {},
    offers = amlOf(s, id).flatMap((a) => avlOf(s, a.part.id)),
    offer =
      offers.find((o) => o.id === (terms.offer || stock.offer)) || offers[0];
  const pack = terms.pack ?? offer?.pack ?? 1,
    eta = terms.eta ?? stock.eta ?? "",
    basis = {
      ...s,
      stock: {
        ...s.stock,
        [id]: { onOrder: 0, onHand: 0, ...stock, eta, offer: offer?.id },
      },
      avl: s.avl.map((o) => (o.id !== offer?.id ? o : { ...o, pack: +pack })),
      buildPlan: s.buildPlan.map((b) => ({
        ...b,
        qty: Math.round((b.qty * scale) / 100),
      })),
    };
  const x = supplyPosition(basis, id),
    late = x.byProduct
      .filter((b) => b.buildDate >= cut)
      .reduce((a, b) => a + b.need, 0),
    unit = offer?.unitPrice ?? currentRev(s, id).cost;
  const first = supplyPosition(
      { ...basis, buildPlan: basis.buildPlan.filter((b) => b.date < cut) },
      id,
    ),
    other = supplyPosition(basis, alt);

  const altPrice = other.offer?.unitPrice ?? currentRev(s, alt).cost;
  const opts = s.items
    .filter((i) => isPurchased(s, i.id))
    .map((i) => (
      <option key={i.id} value={i.id}>
        {i.id} · {currentRev(s, i.id).description}
      </option>
    ));
  return (
    <>
      {heading(
        "What-if analysis",
        "Compare procurement options without changing the build plan.",
        <a className="btn ghost" href={"#item-" + id}>
          Open part
        </a>,
      )}
      <div className="sim-grid">
        <section className="sim-card assumptions" aria-label="Scenario assumptions">
          <p className="sim-kicker">1 · Temporary simulation (does not modify the build plan)</p>
          <div className="fields" style={{ margin: 0, padding: 0, border: 0, background: "transparent", boxShadow: "none" }}>
            <label>
              Component
              <select
                value={id}
                onChange={(e) => {
                  set(e.target.value);
                  choose({});
                }}
              >
                {opts}
              </select>
            </label>
            <label>
              Build volume · {scale}%
              <input
                type="range"
                min="0"
                max="250"
                step="5"
                value={scale}
                onChange={(e) => mult(+e.target.value)}
              />
            </label>
            <label>
              Supplier offer
              <select
                value={offer?.id || ""}
                onChange={(e) => choose({ offer: e.target.value })}
              >
                {offers.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.supplier.name} · {money(o.unitPrice)} · {o.leadTimeWeeks} wk
                    · min {o.moq}
                  </option>
                ))}
                {!offers.length && <option>No offer · using item cost</option>}
              </select>
            </label>
            <label>
              Pack multiple
              <Input
                type="number"
                min="1"
                value={pack}
                onChange={(e) => choose({ ...terms, pack: e.target.value })}
              />
            </label>
            {stock.deliveries ? (
              <div className="sim-stat">
                <small>Receipt schedule</small>
                <span style={{ fontSize: 13 }}>
                  Managed in Supply imports ·{" "}
                  <a href={"#exchange/" + id}>Manage receipts</a>
                </span>
              </div>
            ) : (
              <label>
                Open order arrival
                <Input
                  type="date"
                  value={eta}
                  onChange={(e) => choose({ ...terms, eta: e.target.value })}
                />
              </label>
            )}
          </div>
        </section>
        <section className="sim-card commit-box" aria-label="Commit supply terms">
          <div>
            <p className="sim-kicker">2 · Persist supplier terms</p>
            <p className="muted small" style={{ margin: "0 0 8px" }}>
              Saving updates this part&apos;s approved supplier offer, pack multiple
              ({pack}), and open-order ETA. Build volume ({scale}%) stays temporary.
            </p>
            <dl style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "4px 10px", margin: 0, fontSize: 13 }}>
              <dt className="muted">Supplier</dt>
              <dd style={{ margin: 0, fontWeight: 600 }}>{offer?.supplier?.name || "None"}</dd>
              <dt className="muted">Unit price</dt>
              <dd style={{ margin: 0, fontWeight: 600 }}>{money(unit)}</dd>
              <dt className="muted">Suggested buy</dt>
              <dd style={{ margin: 0, fontWeight: 600 }}>{fmt(x.buy)} ({money(x.buy * unit)})</dd>
            </dl>
          </div>
          <Button
            title="Supply Chain or Admin can apply terms"
            disabled={
              !offer ||
              !(user.role === "Admin" || user.approvalRole === "Supply Chain")
            }
            onClick={() =>
              run(
                "operation",
                { kind: "terms", id, fields: { offer: offer.id, pack, eta } },
                "Saved supplier, pack and arrival date.",
              )
            }
          >
            Apply supply terms
          </Button>
        </section>
      </div>
      <section className="pane">
        <Market id={id} />
        <h2>Projected inventory</h2>
        <div className="sim-metrics">
          <div className={"sim-stat" + (x.net > 0 ? " bad" : " ok")}>
            <small>Net shortage</small>
            <strong>{fmt(x.net)}</strong>
          </div>
          <div className="sim-stat">
            <small>Suggested buy</small>
            <strong>{fmt(x.buy)}</strong>
          </div>
          <div className="sim-stat">
            <small>Estimated buy cost</small>
            <strong>{money(x.buy * unit)}</strong>
          </div>
          <div className={"sim-stat" + (x.firstGap ? " bad" : " ok")}>
            <small>First gap</small>
            <strong>{x.firstGap || "None"}</strong>
          </div>
          <div className="sim-stat">
            <small>Lead-time cutoff</small>
            <strong>{x.orderBy || "-"}</strong>
          </div>
        </div>
        {x.timeline.length > 1 && (() => {
          const vals = x.timeline.map((t) => t.balance);
          const minV = Math.min(0, x.reserve, ...vals);
          const maxV = Math.max(1, x.reserve, ...vals);
          const span = Math.max(1, maxV - minV);
          const W = 680, H = 128, padL = 52, padR = 20, padT = 16, padB = 26;
          const parsedTimes = x.timeline.map((t) => (t.date ? Date.parse(t.date + "T12:00:00Z") : NaN));
          const allDated = parsedTimes.every((ms) => !Number.isNaN(ms));
          const minT = allDated ? Math.min(...parsedTimes) : 0;
          const maxT = allDated ? Math.max(...parsedTimes) : Math.max(1, x.timeline.length - 1);
          const spanT = Math.max(1, maxT - minT);
          const xAt = (i) =>
            padL +
            (((allDated ? parsedTimes[i] : i) - minT) / spanT) *
              (W - padL - padR);
          const yAt = (v) => padT + ((maxV - v) / span) * (H - padT - padB);
          const threshY = yAt(x.reserve);
          const pts = x.timeline.map((t, i) => `${xAt(i).toFixed(1)},${yAt(t.balance).toFixed(1)}`).join(" ");
          const shortLbl = (d) =>
            d ? new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "Start";
          return (
            <div className="sim-chart-wrap" role="img" aria-label={`Projected inventory trajectory from ${shortLbl(x.timeline[0].date)} to ${shortLbl(x.timeline[x.timeline.length - 1].date)}`}>
              <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet">
                <rect x={padL} y={threshY} width={W - padL - padR} height={Math.max(0, H - padB - threshY)} fill="var(--bad-bg)" opacity="0.7" />
                <line x1={padL} y1={threshY} x2={W - padR} y2={threshY} stroke="var(--bad)" strokeWidth="1.2" strokeDasharray="4 4" />
                <text x={padL - 6} y={threshY + 4} textAnchor="end" fontSize="10.5" fill="var(--bad)">{fmt(x.reserve)}</text>
                <text x={padL - 6} y={padT + 4} textAnchor="end" fontSize="10.5" fill="var(--muted)">{fmt(maxV)}</text>
                {minV < x.reserve && (
                  <text x={padL - 6} y={H - padB} textAnchor="end" fontSize="10.5" fill="var(--bad)">{fmt(minV)}</text>
                )}
                <polyline fill="none" stroke="var(--chart-1)" strokeWidth="2.2" points={pts} />
                {x.timeline.map((t, i) => {
                  const cx = xAt(i), cy = yAt(t.balance);
                  const showTick = i === 0 || i === x.timeline.length - 1 || x.timeline.length <= 5;
                  return (
                    <g key={i}>
                      <circle
                        cx={cx}
                        cy={cy}
                        r="4.2"
                        fill={t.balance < keepOn(x.scrapTerms, t.date || "", x.reserve) ? "var(--bad)" : "var(--ok)"}
                        stroke="var(--panel)"
                        strokeWidth="1.5"
                      >
                        <title>{`${t.date || "Start"}: balance ${fmt(t.balance)}`}</title>
                      </circle>
                      {showTick && (
                        <text x={cx} y={H - 8} textAnchor={i === 0 ? "start" : i === x.timeline.length - 1 ? "end" : "middle"} fontSize="10.5" fill="var(--muted)">
                          {shortLbl(t.date)}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
              <div className="sim-chart-legend">
                <span>Dashed line: {x.service ? "safety stock and service reserve" : "safety reserve"} ({fmt(x.reserve)}) · Shaded zone: below reserve</span>
                <span>Min balance: {fmt(Math.min(...vals))} · Ending balance: {fmt(vals[vals.length - 1])}</span>
              </div>
            </div>
          );
        })()}
        <p>
          Reserve {fmt(x.reserve)} · First gap {x.firstGap || "None"} ·
          Lead-time cutoff {x.orderBy || "-"} ·{" "}
          <a href={"#exchange/" + id}>Manage receipts</a>
        </p>
        <Grid
          heads={[
            "Date",
            "PO lines",
            "Arriving",
            "Demand",
            "Balance",
            "Buy needed to date",
          ]}
          rows={x.timeline.map((t) => [
            t.date,
            t.orders.join(", ") || "-",
            fmt(t.received),
            fmt(t.need),
            <b className={t.balance < keepOn(x.scrapTerms, t.date, x.reserve) ? "short" : ""}>
              {fmt(t.balance)}
            </b>,
            fmt(t.required),
          ])}
        />
        {x.expedite > 0 && (
          <div className="note">
            <b>Check earlier delivery before buying</b>
            <p>
              Ask for{" "}
              {x.moves
                .map(
                  (r) =>
                    fmt(r.qty) +
                    " units on " +
                    r.line +
                    " (now " +
                    r.date +
                    ")",
                )
                .join(", ")}{" "}
              by {x.firstGap}. If confirmed, the new purchase falls from{" "}
              {fmt(x.buy)} to {fmt(x.purchasesAfterRush)} units. That avoids{" "}
              {money((x.buy - x.purchasesAfterRush) * unit)} of estimated
              purchases before expedite fees.
            </p>
            <Button variant="outline" size="sm"
              className="ghost small"
              onClick={() => {
                const key = run("operation", {
                  kind: "record",
                  fields: {
                    type: "Task",
                    item: id,
                    title: "Confirm earlier delivery · " + id,
                    notes: x.moves
                      .map(
                        (r) =>
                          r.line + " · move " + r.qty + " to " + x.firstGap,
                      )
                      .join(", "),
                    state: "Open",
                    owner: s.users.find((u) => u.id === s.currentUserId).name,
                    due: today(),
                  },
                });
                if (key) location.hash = "inbox";
              }}
            >
              Create follow-up task
            </Button>
          </div>
        )}
        {x.unconfirmed > 0 && (
          <p className="note">
            {fmt(x.unconfirmed)} units on order have no confirmed arrival, so this projection leaves
            them out.
          </p>
        )}
        {x.blocked && (
          <p className="note bad">
            {fmt(x.uncovered)} units have no approved source. {x.blocked}.
          </p>
        )}
        <h3>Demand by build</h3>
        <Grid
          heads={[
            "Product",
            "Build date",
            "Needed by",
            "Units",
            "Per unit",
            "Required",
            "Balance after need",
          ]}
          rows={x.byProduct.map((b) => [
            <Part id={b.item.id} />,
            b.buildDate,
            b.date,
            b.builds,
            b.per,
            fmt(b.need),
            fmt(x.timeline.find((t) => t.date === b.date)?.balance ?? 0),
          ])}
        />
        <p>
          {fmt(x.gross)} required · {fmt(x.onHand)} in stock · {fmt(x.onOrder)}{" "}
          on order · <b>{fmt(x.net)} short</b>
        </p>
      </section>
      <section className="pane">
        <h2>Replacement strategy</h2>
        <p>
          Candidate status · {currentRev(s, alt).lifecycle} ·{" "}
          {amlOf(s, alt).length} manufacturer sources ·{" "}
          {other.offer?.supplier?.name || "Cost estimate only"}
        </p>
        {currentRev(s, alt).lifecycle !== "Production" && (
          <div className="note bad">
            Engineering approval needed. This alternate is outside Production.
          </div>
        )}
        <div className="fields">
          <label>
            Candidate replacement
            <select value={alt} onChange={(e) => pick(e.target.value)}>
              {opts}
            </select>
          </label>
          <label>
            Cutover date
            <Input
              type="date"
              value={cut}
              onChange={(e) => date(e.target.value)}
            />
          </label>
          <label>
            Redesign cost (USD)
            <Input
              type="number"
              min="0"
              value={fee}
              onChange={(e) => cost(+e.target.value)}
            />
          </label>
        </div>
        {alt === id ? (
          <p>Select a different replacement.</p>
        ) : (
          <Grid
            heads={[
              "Scenario",
              "Original buy",
              "Extra alternate buy",
              "Estimated spend",
            ]}
            rows={[
              [x.buy, 0, "Buy original"],
              [first.buy, late, "Staged replacement"],
              [0, x.gross, "Full redesign"],
            ].map(([n, q, label]) => {
              const transfer = x.byProduct.filter(
                (t) =>
                  label === "Full redesign" ||
                  (label === "Staged replacement" && t.buildDate >= cut),
              );
              const extra =
                supplyPosition(basis, alt, transfer).buy - other.buy;
              return [
                label,
                fmt(n),
                fmt(extra),
                money(n * unit + extra * altPrice + (q ? fee : 0)),
              ];
            })}
          />
        )}
        <p className="muted">
          Illustrative 1:1 substitution across all affected builds. Alternate
          stock uses dated receipts and reserve levels. Verify qualification,
          inventory and delivery before purchasing.
        </p>
        <a
          href="#new-ecr"
          className="btn"
          onClick={() => sessionStorage.setItem("plm-new-affected", id)}
        >
          Raise change request
        </a>
      </section>
      <UnsavedGuard dirty={scale !== 100 || Object.keys(terms).length > 0 || cut !== "2027-06-01"} what="this what-if analysis" />
    </>
  );
}
const areas = {
  quality: [
    "Quality & CAPA",
    "Track issues through corrective action, verification and engineering change.",
    ["NCR", "CAPA", "8D", "SCAR", "Audit", "Complaint", "Training"],
  ],
  compliance: [
    "Compliance",
    "Record evidence by manufacturer part and check the assembly below.",
    ["Evidence"],
  ],
  portal: [
    "Supplier desk",
    "Track qualification, supplier requests and responses.",
    ["Qualification", "Request"],
  ],
  factory: [
    "Manufacturing",
    "Build readiness and production handoff.",
    ["Build"],
  ],
  config: [
    "Configurations",
    "Compare dated bills of materials and save variant substitutions.",
    ["Variant"],
  ],
  inbox: [
    "Notifications",
    "Review assignments, deadlines and escalations.",
    ["Task"],
  ],
};
const actionTypes = ["NCR", "CAPA", "8D", "SCAR", "Audit", "Complaint"];
function Editor({ row, close, types }) {
  const { s, run, toast } = useStore(),
    [f, update] = useState(
      row || {
        type: types[0],
        state: "Open",
        item: "",
        owner: s.users.find((x) => x.id === s.currentUserId).name,
      },
    );
  function field(k, label, type = "text", required = false) {
    const attrs = {
      value: f[k] ?? "",
      disabled:
        !!window.team &&
        f.type === "Request" &&
        ["response", "ack"].includes(k),
      required,
      onChange: (e) =>
        update({
          ...f,
          ...(k === "item"
            ? { mp: "", linkedCapa: "", supplier: "" }
            : k === "mp"
              ? { supplier: "" }
              : {}),
          [k]: type === "checkbox" ? e.target.checked : e.target.value,
        }),
    };
    return (
      <label key={k}>
        {label}
        {Array.isArray(type) ? (
          <select {...attrs}>
            <option value="">Select…</option>
            {type.map((x) => (
              <option key={x.id || x} value={x.id || x}>
                {x.name || x}
              </option>
            ))}
          </select>
        ) : type === "area" ? (
          <textarea {...attrs} />
        ) : (
          <Input
            {...attrs}
            type={type}
            checked={type === "checkbox" ? !!f[k] : undefined}
          />
        )}
      </label>
    );
  }
  const parts = s.items.map((i) => ({
    id: i.id,
    name: i.id + " · " + currentRev(s, i.id).description,
  }));
  const quality = actionTypes.includes(f.type);
  return (
    <Modal close={close} title={row?.id || "New record"}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (
            run(
              "operation",
              { kind: "record", id: row?.id, fields: f },
              "Record saved.",
            )
          )
            close();
        }}
      >
        <div className="fields">
          {!row && field("type", "Record type", types, true)}
          {field("title", "Title", "text", true)}
          {field(
            "state",
            "Status",
            f.type === "Build"
              ? ["Open", "In progress", "Ready"]
              : ["Open", "In progress", "Waiting", "Closed"],
            true,
          )}
          {field(
            "item",
            "Part or assembly",
            parts,
            quality ||
              ["Training", "Evidence", "Build", "Variant"].includes(f.type),
          )}
          {field(
            "owner",
            "Owner",
            s.users.map((u) => u.name),
            true,
          )}
          {field(
            "due",
            f.type === "Evidence" ? "Certificate expiry" : f.type==="Qualification"?"Requalify by":"Due date",
            "date",
            ["Training", "Evidence"].includes(f.type),
          )}
          {(quality || ["Qualification", "Request"].includes(f.type)) &&
            field("supplier", "Supplier", s.suppliers, !quality)}
          <QualityFields f={f} field={field} />
          {quality && (
            <>
              {field(
                "severity",
                "Severity",
                ["Critical", "Major", "Minor"],
                true,
              )}
              {field("source", "Source", [
                "Incoming",
                "Line",
                "Field",
                "Audit",
              ])}
              {field("team", "Team")}
              {f.type!=="CAPA"&&field("contain", "Containment", "area")}
              {field("cause", "Root cause", "area")}
              {field("fix", "Corrective action", "area")}
              {field("prevent", "Preventive action", "area")}
              {field("verify", "Effectiveness check", "area")}
              {f.type === "8D" &&
                field("recognition", "Closure and recognition")}
            </>
          )}
          {f.type === "Training" && (
            <>
              {field(
                "file",
                "Training document",
                s.files
                  .filter(
                    (x) =>
                      x.data &&
                      x.ownerType === "revision" &&
                      (!x.supersededBy || row?.file === x.id),
                  )
                  .map((x) => ({
                    id: x.id,
                    name:
                      x.name + " · v" + (x.version || 1) + " · " + x.ownerId,
                  })),
                true,
              )}
              {field("completion", "Training completed", "date")}
              {field("verify", "Assessment or acknowledgement", "area")}
            </>
          )}
          {f.type === "Evidence" && (
            <>
              {field(
                "mp",
                "Manufacturer part",
                amlOf(s, f.item).map((a) => ({
                  id: a.part.id,
                  name: a.part.mpn,
                })),
                true,
              )}
              {field(
                "standard",
                "Requirement",
                ["RoHS", "REACH", "Conflict minerals", "ECCN"],
                true,
              )}
              {field(
                "result",
                "Assessment",
                ["Compliant", "Non-compliant", "Unknown", "Exempt"],
                true,
              )}
              {field(
                "certificate",
                "Certificate / classification reference",
                "text",
                true,
              )}
              {field(
                "file",
                "Evidence attachment",
                s.files
                  .filter((x) => x.data&&(x.ownerType!=="supplier"||x.item===f.item&&x.supplier===f.supplier))
                  .map((x) => ({
                    id: x.id,
                    name: x.name + " · v" + (x.version || 1),
                  })),
              )}
            </>
          )}
          {f.type === "Qualification" && (
            <>
              <p>Save the score and findings in Notes before an independent Quality reviewer closes the qualification.</p>
              {field("rating", "Score (0–100)", "number", true)}
              {field(
                "result",
                "Decision",
                ["Approved", "Conditional", "Rejected"],
                true,
              )}
            </>
          )}
          {f.type === "Request" && (
            <>
              {field("response", "Supplier response", "area")}
              {field("ack", "Acknowledged on", "date")}
            </>
          )}
          {f.type === "Variant" && (
            <>
              {field("original", "Replace leaf part", parts, true)}
              {field("replacement", "With", parts, true)}
              {field("effective", "Effective date", "date", true)}
            </>
          )}
          {f.type === "Build" && (
            <>
              {field("site", "Site", "text", true)}
              {field(
                "stage",
                "NPI stage",
                ["Prototype", "EVT", "DVT", "PVT", "Production"],
                true,
              )}
              {field("route", "Work centers / operations", "area")}
              {field("material", "Materials verified", "checkbox")}
              {field("drawing", "Drawing released", "checkbox")}
              {field("test", "Test passed", "checkbox")}
            </>
          )}
          {f.baseline && (
            <div>
              <b>Manufacturing BOM</b>
              {f.baseline.map((line, i) => (
                <label key={line[1]}>
                  {line[1]} · qty {line[3]}
                  <Input
                    placeholder="Work center"
                    value={f.centers?.[line[1]] || ""}
                    onChange={(e) =>
                      update({
                        ...f,
                        centers: { ...f.centers, [line[1]]: e.target.value },
                      })
                    }
                  />
                </label>
              ))}
              <Csv
                rows={[
                  [
                    "Sequence",
                    "Part",
                    "Rev",
                    "Qty",
                    "Unit",
                    "Description",
                    "Work center",
                  ],
                  ...f.baseline.map((l) => [...l, f.centers?.[l[1]] || ""]),
                ]}
              />
            </div>
          )}
          {f.type === "Evidence" && (
            <p>
              Attach the certificate to a revision or draft change, then link it
              here. Independent Quality or Admin review is required for closure.
            </p>
          )}
          {quality && (
            <p>
              Quality or Admin closes the record after reviewing root cause,
              actions and effectiveness. Save the open investigation before
              requesting closure.
            </p>
          )}
          {field("notes", "Notes", "area")}
        </div>
        {toast?.kind === "error" && <p role="alert">{toast.text}</p>}
        <Button>Save record</Button>
      </form>
    </Modal>
  );
}
const isAre = (n) => (n === 1 ? "is" : "are");
/** Live one-line findings for the Quality and Compliance headings. */
function qualityFinding(records) {
  const open = records.filter((x) => x.state !== "Closed");
  if (!open.length) return "No quality records are open.";
  const late = open.filter((x) => x.due && x.due < today()).length;
  return `${open.length} quality ${open.length === 1 ? "record is" : "records are"} open. ${
    late ? `${late} ${isAre(late)} past due.` : "None is past due."
  }`;
}
function complianceFinding(e) {
  if (!e) return "Checking evidence on file.";
  if (!e.total) return `${e.id} has no bought parts to check for ${e.std}.`;
  const need = e.total - e.ok;
  if (!need) return `All ${e.total} sources for ${e.id} have current ${e.std} evidence.`;
  const parts = [
    [e.missing, "missing"],
    [e.expired, "expired"],
    [e.review, "to review"],
    [need - e.missing - e.expired - e.review, "other"],
  ]
    .filter(([n]) => n > 0)
    .map(([n, w]) => n + " " + w);
  return `${need} of ${e.total} ${e.total === 1 ? "source" : "sources"} for ${e.id} ${need === 1 ? "needs" : "need"} ${e.std} evidence: ${parts.join(", ")}.`;
}
function Records({ page }) {
  const { s, run, user, askPrompt } = useStore(),
    [modal, set] = useState(null),
    [filter, search] = useState(""),
    [title, sub, types] = areas[page];
  const [evidence, setEvidence] = useState(null);
  const finding =
    page === "quality"
      ? qualityFinding((s.records || []).filter((x) => types.includes(x.type)))
      : page === "compliance"
        ? complianceFinding(evidence)
        : null;
  const advisory =
    page === "compliance" && evidence
      ? (s.releaseStandards || []).includes(evidence.std)
        ? ` ${evidence.std} evidence is required at release.`
        : " Advisory only: missing evidence does not block release."
      : "";
  const queue = page === "inbox" ? waiting(s, user) : [];
  const records = (s.records || []).filter(
    (x) =>
      types.includes(x.type) &&
      (page !== "inbox" || [user.id, user.name].includes(x.owner)) &&
      JSON.stringify(x).toLowerCase().includes(filter.toLowerCase()),
  );
  const [supplier, pick] = useState("");
  const rows = records.filter((x) => !supplier || x.supplier === supplier);
  const exportRows = [
    ["ID", "Title", "Item", "Owner", "Due", "Status", "Result", "Details"],
    ...rows.map((x) => [
      x.id,
      x.title,
      x.item,
      x.owner,
      x.due,
      x.state,
      x.result,
      JSON.stringify(x),
    ]),
  ];
  return (
    <>
      {heading(
        title,
        sub + advisory,
        <>
          <Csv rows={exportRows} />
          <Button disabled={user.role === "Viewer"} onClick={() => set({})}>
            + New {types.length === 1 ? types[0].toLowerCase() : "record"}
          </Button>
        </>,
        finding,
      )}
      {["quality","compliance"].includes(page)&&<Gate key={page} page={page} edit={set}/>}
      {page==="portal"&&s.demo&&<SupplierPerformance supplier={supplier}/>}
      {page==="portal"&&s.files.some(x=>x.ownerType==="supplier")&&<details className="pane"><summary>Submitted supplier declarations</summary><p>Unverified PDFs. Scan before opening, then link reviewed evidence under Compliance.</p>{s.files.filter(x=>x.ownerType==="supplier").map(x=><div className="reviewLine" key={x.id}>{x.supplier} · {x.item} · {x.ownerId}<FileLink file={x}/></div>)}</details>}
      {page === "portal" && <><QuoteRequests /><SupplierFiles /></>}
      {page === "inbox" && (
        <section className="pane">
          <h2>Waiting for action</h2>
          {queue.map((x) => (
            <a
              className="queue"
              key={x.id}
              href={
                "#" +
                (x.page ||
                  Object.keys(areas).find((k) =>
                    areas[k][2].includes(x.type),
                  ) ||
                  "inbox")
              }
            >
              {x.text}
            </a>
          ))}
          {!queue.length && <p>No actions assigned to you.</p>}
        </section>
      )}
      {page === "portal" && (
        <section className="pane">
          <div className="panelhead">
            <h2>Supplier scorecard</h2>
            <select
              aria-label="Supplier"
              value={supplier}
              onChange={(e) => pick(e.target.value)}
            >
              <option value="">All suppliers</option>
              {s.suppliers.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </div>
          <Grid
            heads={[
              "Supplier",
              "Offers",
              "Average lead",
              "Open issues",
              "Latest rating","Qualification","On-time replies",
            ]}
            rows={s.suppliers
              .filter((v) => !supplier || v.id === supplier)
              .map((v) => {
                const a = s.avl.filter((x) => x.supplierId === v.id),
                  r = (s.records || []).filter((x) => x.supplier === v.id);
                return [
                  v.name,
                  a.length,
                  a.length
                    ? (
                        a.reduce((n, x) => n + x.leadTimeWeeks, 0) / a.length
                      ).toFixed(1) + " wk"
                    : "-",
                  r.filter(
                    (x) => actionTypes.includes(x.type) && x.state !== "Closed",
                  ).length,
                  r.find((x) => x.type === "Qualification")?.rating ??
                    "Unrated",qualification(s,v.id),replyRate(r),
                ];
              })}
          />
          <p>
            {window.team
              ? "Requests appear in the assigned supplier account. The supplier sees title, part, due date, notes and their response."
              : "Offline demo. Export requests for review or start the team server for separate supplier sign-in."}
          </p>
        </section>
      )}
      {["config", "factory", "compliance"].includes(page) && (
        <Configuration page={page} onSummary={page === "compliance" ? setEvidence : undefined} />
      )}
      <section className="pane">
        <div className="panelhead">
          <h2>Register · {rows.length}</h2>
          <Input
            aria-label="Search records" value={filter}
            placeholder="Search records"
            onChange={(e) => search(e.target.value)}
          />
        </div>
        <Grid
          heads={[
            "Record",
            "Title",
            "Part",
            "Owner",
            "Due",
            "Status",
            "Actions",
          ]}
          rows={rows.map((x) => [
            x.id,
            <details>
              <summary>{x.title}</summary>
              {Object.entries(x)
                .filter(([, v]) => v)
                .map(([k, v]) => (
                  <div key={k}>
                    {k} · {String(v)}
                  </div>
                ))}
              {x.lot&&s.demo&&<div className="reviewLine"><b>Related records</b>{s.records.filter(y=>y.lot===x.lot&&y.id!==x.id).map(y=><Button key={y.id} size="sm" variant="outline" onClick={()=>{search(y.id);document.querySelector('[aria-label="Search records"]').focus()}}>{y.id}</Button>)}</div>}
              {x.file && s.files.find((t) => t.id === x.file) && (
                <FileLink file={s.files.find((t) => t.id === x.file)} />
              )}
            </details>,
            x.item && <Part id={x.item} />,
            x.owner,
            x.due || "No date",
            <Tag
              tone={
                x.state === "Closed" || x.state === "Ready"
                  ? "ok"
                  : x.due && x.due < today()
                    ? "bad"
                    : "info"
              }
            >
              {x.state}
            </Tag>,
            <div className="inline">
              {["Training", "Evidence","Qualification", ...actionTypes].includes(x.type) &&
              x.state === "Closed" ? (
                <Button variant="outline" size="sm"
                  className="ghost small"
                  onClick={() =>
                    askPrompt({
                      title: "Reopen closed record?",
                      body: "Reopening returns this record to Open and logs your reason in the quality audit trail.",
                      promptLabel: "Reason for reopening",
                      promptPlaceholder:
                        "Explain why this closed record requires re-review...",
                      minLength: 5,
                      confirmLabel: "Reopen record",
                      onConfirm: (reason) =>
                        run(
                          "operation",
                          { kind: "reopen", id: x.id, fields: { reason } },
                          "Record reopened for review.",
                        ),
                    })
                  }
                >
                  Reopen
                </Button>
              ) : (
                <Button variant="outline" size="sm" className="ghost small" onClick={() => set(x)}>
                  Edit
                </Button>
              )}
              {page === "quality" &&
                (x.ecr ? (
                  <a href={"#change-" + x.ecr}>{x.ecr}</a>
                ) : (
                  <Button size="sm" variant="outline"
                    className="ghost small"
                    onClick={() => {
                      const id = run("operation", {
                        kind: "escalate",
                        id: x.id,
                      });
                      if (id) location.hash = "change-" + id;
                    }}
                  >
                    Create ECR
                  </Button>
                ))}
            </div>,
          ])}
        />
        {!rows.length && (
          <p className="muted">
            {EMPTY_HELP[page] ||
              `Use the new record button to add ${types.join(" / ")}. Saved records appear here and in Activity.`}
          </p>
        )}
      </section>
      {modal && (
        <Editor
          close={() => set(null)}
          types={types}
          row={modal.type ? modal : null}
        />
      )}
    </>
  );
}
function Configuration({ page, onSummary }) {
  const { s, run } = useStore(),
    [id, pick] = useState(s.demo?"200-08001":"200-00021"),
    [date, set] = useState(today()),
    [other, compare] = useState("2027-06-30"),
    [variant, choose] = useState(""),
    [std, standard] = useState("RoHS"),[filterStatus,setStatus]=useState("All");
  const d = dated(s, date),
    b = dated(s, other),
    variants = (s.records || []).filter(
      (x) => x.type === "Variant" && x.item === id,
    ),
    v = variants.find((x) => x.id === variant && x.effective <= other);
  function flat(db, swap) {
    const out = {};
    if (currentRev(db, id))
      for (const r of flatBom(db, id)) {
        const k = swap?.original === r.item.id ? swap.replacement : r.item.id;
        out[k] = (out[k] || 0) + r.qty;
      }
    return out;
  }
  const a = flat(d),
    z = flat(b, v),
    keys = Array.from(new Set([...Object.keys(a), ...Object.keys(z)])),
    comp = page === "compliance",
    mfg = page === "factory";
  const data = comp
    ? declarations(
        s,
        isPurchased(s, id)
          ? [id]
          : Object.keys(a).filter((k) => isPurchased(s, k)),
        std,
        date,
      )
    : mfg
      ? Object.keys(a)
          .filter((k) => a[k])
          .map((k, i) => [
            (i + 1) * 10,
            k,
            currentRev(d, k)?.rev,
            a[k],
            currentRev(d, k)?.uom,
            currentRev(d, k)?.description,
          ])
      : keys.map((k) => [
          k,
          currentRev(d, k)?.rev || "-",
          a[k] || 0,
          currentRev(b, k)?.rev || "-",
          z[k] || 0,
          (z[k] || 0) - (a[k] || 0),
        ]);
  const tally = (k) => (comp ? data.filter((r) => r[5] === k).length : 0);
  const summary = comp && {
    id, std, total: data.length,
    ok: tally("Compliant") + tally("Exempt"),
    missing: tally("Missing"), expired: tally("Expired"), review: tally("Review needed"),
  };
  const summaryKey = summary ? JSON.stringify(summary) : "";
  useEffect(() => {
    if (onSummary && summaryKey) onSummary(JSON.parse(summaryKey));
  }, [onSummary, summaryKey]);
  const heads = comp
    ? ["Part", "MPN", "Supplier", "Evidence", "Expiry", std]
    : mfg
      ? ["Operation", "Part", "Rev", "Qty", "Unit", "Description"]
      : ["Part", "From rev", "From qty", "To rev", "To qty", "Delta"];
  return (
    <section className="pane">
      <div className="panelhead">
        <h2>
          {comp
            ? "Assembly evidence"
            : mfg
              ? "Manufacturing pick list"
              : "Effective BOM comparison"}
        </h2>
        <Csv rows={[heads, ...data]} />
      </div>
      <div className="fields">
        <label>
          {comp ? "Part or assembly" : "Assembly"}
          <select
            value={id}
            onChange={(e) => {
              pick(e.target.value);
              choose("");
            }}
          >
            {s.items
              .filter((i) => comp || bomOf(s, currentRev(s, i.id).id).length)
              .map((i) => (
                <option key={i.id}>{i.id}</option>
              ))}
          </select>
        </label>
        <label>
          As of
          <Input
            type="date"
            value={date}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        {comp ? (
          <label>
            Requirement
            <select value={std} onChange={(e) => standard(e.target.value)}>
              {["RoHS", "REACH", "ECCN", "Conflict minerals"].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
        ) : (
          !mfg && (
            <>
              <label>
                Compare to
                <Input
                  type="date"
                  value={other}
                  onChange={(e) => compare(e.target.value)}
                />
              </label>
              <label>
                Variant
                <select
                  value={variant}
                  onChange={(e) => choose(e.target.value)}
                >
                  <option value="">Standard</option>
                  {variants.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.title} · {x.effective}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )
        )}
      </div>
      {comp&&<div className="toolbar" role="group" aria-label="Evidence status">{["All","Missing","Expired","Review needed","Unknown","Compliant","Exempt","Non-compliant"].map(key=>{const count=key==="All"?data.length:data.filter(r=>r[5]===key).length;return count||key===filterStatus?<Button key={key} size="sm" aria-pressed={key===filterStatus} variant={key===filterStatus?"default":"outline"} onClick={()=>setStatus(key)}>{key} · {count}</Button>:null})}</div>}
      {comp ? (
        <p>
          {data.filter((x) => !["Compliant", "Exempt"].includes(x[5])).length}{" "}
          of {data.length} source rows require review. All listed manufacturers
          are checked. <Term k="Missing">Missing</Term> means no{" "}
          <Term k="RoHS">RoHS</Term> or <Term k="REACH">REACH</Term>{" "}
          certificate is on file yet. Use New evidence to add one.
        </p>
      ) : (
        <p>
          {mfg
            ? "Flattened engineering BOM for staging. Verify route before release."
            : "One-for-one variant preview only. "}
          {variant && !v && "Selected variant is not effective yet. "}Dates
          before available revision history may be incomplete.
        </p>
      )}
      {mfg && (
        <Button variant="outline"
          className="ghost"
          disabled={!data.length}
          onClick={() =>
            run(
              "operation",
              {
                kind: "record",
                fields: {
                  type: "Build",
                  title: id + " · " + date,
                  item: id,
                  state: "Open",
                  notes: toCsv([heads, ...data]),
                  baseline: data,
                  asOf: date,
                },
              },
              "Manufacturing baseline saved. Edit the new build below to assign site and operations.",
            )
          }
        >
          Save manufacturing baseline
        </Button>
      )}
      <div className="limit">
        <Grid heads={heads} rows={comp&&filterStatus!=="All"?data.filter(r=>r[5]===filterStatus):data} />
      </div>
    </section>
  );
}
export function upload(list, run, ownerType, ownerId, replaceId, notify) {
  for (const f of [...list]) {
    if (f.size > (window.team ? 16000000 : 1000000)) {
      notify?.(
        "File exceeds the " + (window.team ? 16 : 1) + " MB limit.",
        "error",
      );
      continue;
    }
    const reader = new FileReader();
    reader.onload = () =>
      run(
        "attachFile",
        {
          ownerType,
          ownerId,
          replaceId,
          name: f.name,
          type: f.type,
          size: f.size,
          data: reader.result.split(",")[1],
        },
        "Attached " + f.name,
      );
    reader.readAsDataURL(f);
  }
}
export function VersionHistory({ file }) {
  const { s } = useStore();
  const history = [],
    seen = new Set([file.id]);
  let f = file;
  while (f.previous && !seen.has(f.previous)) {
    f = s.files.find((x) => x.id === f.previous);
    if (!f) break;
    history.push(f);
    seen.add(f.id);
  }
  return history.length ? (
    <details>
      <summary>Earlier versions ({history.length})</summary>
      {history.map((x) => (
        <p key={x.id}>
          <FileLink file={x} /> · {x.addedBy} · {localTime(x.addedAt)}
        </p>
      ))}
    </details>
  ) : null;
}
export function ReplaceFile({ file: f }) {
  const { run, notify } = useStore();
  return (
    <label
      className="ghost small"
      style={{ cursor: "pointer", position: "relative" }}
    >
      Replace · v{(f.version || 1) + 1}
      <input
        type="file"
        aria-label={"Replace " + f.name}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          opacity: 0,
          cursor: "pointer",
        }}
        onChange={(e) => {
          upload(e.target.files, run, f.ownerType, f.ownerId, f.id, notify);
          e.target.value = "";
        }}
      />
    </label>
  );
}
export function FileLink({ file: f }) {
  return f.data ? (
    <a
      href={"data:application/octet-stream;base64," + f.data}
      download={f.name}
    >
      <span>{f.name}</span> · v{f.version || 1}
      {f.supersededBy ? " (archived)" : ""}
    </a>
  ) : (
    <span>{f.name} · sample</span>
  );
}
function Documents() {
  const { s, run } = useStore(),
    [q, set] = useState(""),
    [preview, view] = useState(null);
  return (
    <>
      {heading(
        "Documents",
        "Rotate STL models, annotate drawings and review PDF files. Other formats are available for download.",
        <Input
          aria-label="Search files"
          placeholder="Search files"
          onChange={(e) => set(e.target.value)}
        />,
      )}
      <section className="pane">
        <Grid
          heads={["File", "Owner", "Date", "Added by", "Review"]}
          rows={s.files
            .filter((x) => !x.supersededBy || q)
            .map((f) => ({
              ...f,
              r: s.revisions.find((r) => r.id === f.ownerId),
            }))
            .filter((f) =>
              (f.name + " " + (f.r?.itemId || f.ownerId))
                .toLowerCase()
                .includes(q.toLowerCase()),
            )
            .map((f) => [
              <div>
                <FileLink file={f} />
                <VersionHistory file={f} />
              </div>,
              f.r ? (
                <>
                  <Part id={f.r.itemId} /> · {f.r.rev}
                </>
              ) : (
                <a href={"#change-" + f.ownerId}>{f.ownerId}</a>
              ),
              localTime(f.addedAt),
              f.addedBy,
              f.data && (
                <Button variant="outline" size="sm" className="ghost small" onClick={() => view(f)}>
                  Review
                </Button>
              ),
            ])}
        />
      </section>
      {preview && (
        <Modal title={preview.name} close={() => view(null)}>
          {/\.stl$/i.test(preview.name) ? (
            <Mesh file={preview} />
          ) : /^image\/(png|jpeg|webp|gif)$/.test(preview.type) ? (
            <Markup file={preview} />
          ) : preview.type === "application/pdf" ? (
            <iframe
              title="PDF preview"
              width="100%"
              height="380"
              src={"data:application/pdf;base64," + preview.data}
            />
          ) : (
            <FileLink file={preview} />
          )}
          {(s.records || [])
            .filter((r) => r.file === preview.id && r.type === "Note" && !r.pin)
            .map((r) => (
              <p key={r.id}>
                {r.by} · {r.title}
              </p>
            ))}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (
                run("operation", {
                  kind: "record",
                  fields: {
                    type: "Note",
                    title: e.target.note.value,
                    file: preview.id,
                  },
                })
              )
                e.target.reset();
            }}
          >
            <label>
              Review comment
              <Input name="note" required />
            </label>
            <Button>Add comment</Button>
          </form>
        </Modal>
      )}
    </>
  );
}
export function ChangeTools({ c }) {
  const { s, user, run, askConfirm, notify } = useStore(),
    edit = canEdit(user),
    draft = c.status === "Draft";
  const delta = c.affected.reduce((sum, a) => {
    const r = s.revisions.find(
        (r) => r.itemId === a.itemId && r.rev === a.toRev,
      ),
      old = s.revisions.find(
        (r) => r.itemId === a.itemId && r.rev === a.fromRev,
      );
    return (
      sum +
      (r ? rolledCost(s, a.itemId, r.id) : 0) -
      (old ? rolledCost(s, a.itemId, old.id) : 0)
    );
  }, 0);
  return (
    <section className="card wide">
      <h2>Review package</h2>
      <RouteSummary c={c} />
      {c.type === "ECO" && !c.routing && !followsWorkflow(s, c) && (
        <>
          <p>
            First review · {c.first || "Parallel"} · Due{" "}
            {c.due || "unscheduled"} · Unit cost change {money(delta)} across
            one of each affected item
          </p>
          {draft && edit && (
            <form
              className="inline"
              onSubmit={(e) => {
                e.preventDefault();
                run(
                  "operation",
                  {
                    kind: "route",
                    id: c.id,
                    fields: Object.fromEntries(new FormData(e.target)),
                  },
                  "Route saved.",
                );
              }}
            >
              <label>
                First signature{" "}
                <select name="first" defaultValue={c.first}>
                  {["Engineering", "Supply Chain", "Quality"].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              <Input
                type="date"
                aria-label="Review deadline"
                name="due"
                defaultValue={c.due}
              />
              <Button>Set route</Button>
            </form>
          )}
          {edit && ["Approved", "In Review"].includes(c.status) && (
            <Button
              onClick={() =>
                askConfirm({
                  title: "Recall change to Draft?",
                  body: "Clearing signatures returns this change to Draft and reopens revision and BOM edits. Existing approvals will need to be re-signed.",
                  confirmLabel: "Clear signatures",
                  tone: "danger",
                  onConfirm: () => run("operation", { kind: "recall", id: c.id }),
                })
              }
            >
              Recall for edits
            </Button>
          )}
        </>
      )}
      {s.files
        .filter((x) => x.ownerId === c.id && !x.supersededBy)
        .map((x) => (
          <div key={x.id}>
            <FileLink file={x} />
            <VersionHistory file={x} />{" "}
            {edit && draft && <ReplaceFile file={x} />}
            {edit && draft && !x.previous && (
              <Button variant="outline"
                className="ghost"
                onClick={() => run("removeFile", { fileId: x.id })}
              >
                Remove
              </Button>
            )}
          </div>
        ))}
      {edit && draft && (
        <label>
          Attach review file{" "}
          <input
            type="file"
            onChange={(e) => upload(e.target.files, run, "change", c.id, undefined, notify)}
          />
        </label>
      )}
    </section>
  );
}
function ERP() {
  const { s, run, notify, replaceState } = useStore(),
    [fail, set] = useState(""),
    [busy, wait] = useState(false);
  const [scope, selectScope] = useState("All releases");
  const queue = s.changes.filter(
    (x) => x.type === "ECO" && x.status === "Released",
  );
  const category = (x) =>
    x.readback?.count || x.receipt?.status?.includes("failed")
      ? "Needs review"
      : x.receipt?.status === "Gateway matched"
        ? "Gateway matched"
        : x.receipt
          ? "Simulated"
          : "Pending";
  const live = window.team?.erp;
  async function sync(c, p,readback=false) {
    wait(true);
    try {
      const reply = live
        ? await fetch(readback?"/erp-readback":"/erp", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: c.id }),
          }).then((r) => r.json())
        : { items: p.items.filter((x) => x.id !== fail) };
      if (live) {
        if (reply.state) replaceState(reply.state);
        if (reply.error) notify(reply.error, "error");
        else
          notify(
            reply.detail || "Synced " + c.id + " with ERP gateway.",
            reply.status?.includes("failed") ? "error" : "ok",
          );
        return;
      }
      const mismatch = comparePacket(p, reply);
      const detail = mismatch.length
        ? mismatch.slice(0, 8).join(" · ")
        : "Matched " + p.items.length + " items · " + c.id;
      run(
        "operation",
        {
          kind: "receipt",
          id: c.id,
          fields: {
            status:
              (live ? "Gateway" : "Simulation") +
              (mismatch.length ? " failed" : " matched"),
            detail,
          },
        },
        detail,
      );
    } catch {
      notify("No receipt. Retry after checking the connection.", "error");
    } finally {
      wait(false);
    }
  }
  return (
    <>
      {heading(
        "ERP handoff",
        live
          ? window.team.sandbox
            ? "ERP sandbox · stage released orders for review"
            : "Configured gateway · released orders only"
          : "Local simulation · nothing is sent to ERP from this demo",
      )}
      <p className="muted" style={{ marginTop: 0 }}>
        {Object.keys(window.team?.erpMapping||{}).length>0&&<span>Field mapping · {Object.entries(window.team.erpMapping).map(([k,v])=>k+" → "+v).join(", ")}. </span>}
        <Term k="ERP">ERP</Term> is the system that buys, stocks and builds
        through your configured gateway. After release, send
        the new part data so purchasing and the factory use the new revision.
        {window.team?.automatic&&<b> Automatic delivery enabled for new releases. {queue.filter(c=>c.erpQueue).length} queued. </b>}
        Run the <Term k="Pre-flight check">pre-flight check</Term> first, send,
        then compare what the ERP received.
      </p>
      <SyncHealth />
      {!live && (
        <section className="pane">
          <label>
            Simulate missing ERP part{" "}
            <select value={fail} onChange={(e) => set(e.target.value)}>
              <option value="">All rows accepted</option>
              {s.changes.flatMap((c) =>
                c.status === "Released"
                  ? c.affected.map((a) => (
                      <option key={c.id + a.itemId}>{a.itemId}</option>
                    ))
                  : [],
              )}
            </select>
          </label>
        </section>
      )}
      <section className="pane">
        <div className="panelhead">
          <h2>Transfer queue</h2>
          <select
            aria-label="Transfer status"
            value={scope}
            onChange={(e) => selectScope(e.target.value)}
          >
            {[
              "All releases",
              "Pending",
              "Simulated",
              "Needs review",
              "Gateway matched",
            ].map((k) => (
              <option key={k} value={k}>
                {k} (
                {
                  queue.filter((x) => k === "All releases" || category(x) === k)
                    .length
                }
                )
              </option>
            ))}
          </select>
        </div>
        <p>
          Check the ERP before retrying an unconfirmed delivery. A simulation
          cannot confirm a live transfer.
        </p>
        <Csv
          rows={[
            [
              "Order",
              "Status",
              "Last attempt",
              "Comparison differences",
              "Attempts",
            ],
            ...queue.map((x) => [
              x.id,
              category(x),
              localTime(x.receipt?.at),
              x.readback?.count ?? "Unverified",
              (x.transferHistory?.length || 0) + Number(!!x.receipt),
            ]),
          ]}
        />
      </section>
      {queue
        .filter((c) => scope === "All releases" || category(c) === scope)
        .map((c) => {
          const p = c.exportPacket || packet(s, c);
          return (
            <section key={c.id} className="pane">
              <div className="panelhead">
                <h2>
                  <a href={"#change-" + c.id}>{c.id}</a> · {c.title}
                </h2>
                <Tag
                  tone={c.receipt?.status.includes("failed") ? "bad" : "info"}
                >
                  {c.receipt?.status || "Pending"}
                </Tag>
              </div>
              <p>
                Effective {c.effectiveDate} · {c.disposition}
              </p>
              <ReleaseSummary p={p} receipt={c.receipt} />
              <ReceiptReview c={c} />
              {!!c.transferHistory?.length && (
                <details>
                  <summary>
                    Previous attempts ({c.transferHistory.length})
                  </summary>
                  {c.transferHistory.map((r, i) => (
                    <p key={i}>
                      {localTime(r.at)} · {r.by} · {r.status} · {r.detail}
                    </p>
                  ))}
                </details>
              )}
              <details>
                <summary>Release data sent to the ERP · {p.items.length} items</summary>
                <pre>{JSON.stringify(p, null, 2)}</pre>
              </details>
              <Preflight c={c} />
              <p>
                {c.receipt?.detail} {localTime(c.receipt?.at)}
              </p>
              <div className="inline">
                <Button variant="outline"
                  className="ghost"
                  onClick={() =>
                    download(c.id + ".json", JSON.stringify(p, null, 2))
                  }
                >
                  Download payload
                </Button>
                {window.team?.erpConnector&&<Button variant="outline" disabled={busy} onClick={()=>sync(c,p,true)}>Compare live ERP</Button>}
                <Button
                  disabled={
                    busy ||
                    (live && window.team?.automatic && !!c.erpQueue) ||
                    (live && c.receipt?.status === "Gateway matched") ||
                    p.items.some((x) => x.missing || !x.uom)
                  }
                  onClick={() => sync(c, p)}
                >
                  {live
                    ? window.team?.automatic && c.erpQueue ? "Queued" : c.receipt?.status === "Gateway matched"
                      ? "Already matched"
                      : c.receipt?.status?.includes("failed")
                        ? "Retry transfer"
                        : window.team.sandbox
                          ? "Stage in sandbox"
                          : "Send to gateway"
                    : "Simulate sync"}
                </Button>
              </div>
            </section>
          );
        })}
    </>
  );
}
function Audit() {
  const { s, user, askConfirm, notify, replaceState } = useStore(),
    [q, set] = useState("");
  return (
    <>
      {heading(
        "Activity & backup",
        "Changes, decisions and before/after values",
        <Button
          onClick={() =>
            download("Boxy-" + today() + ".json", JSON.stringify(s))
          }
        >
          Save backup
        </Button>,
      )}
      <section className="pane">
        {window.team && !window.team.sso && user.role === "Admin" && (
          <ControlRoom />
        )}
        {!window.team && (
          <label>
            Restore Boxy backup{" "}
            <input
              type="file"
              accept=".json"
              onChange={async (e) => {
                try {
                  const x = JSON.parse(await e.target.files[0].text());
                  if (
                    !!x.demo!==factoryMode||x.version !== 2 ||
                    !x.items?.length ||
                    !x.users?.length ||
                    !x.audit ||
                    !x.revisions ||
                    !x.buildPlan
                  )
                    throw Error();
                  askConfirm({
                    title: "Replace workspace with backup?",
                    body: `Restore ${x.items.length} parts and ${x.changes?.length || 0} changes from the selected backup file? Unsaved local edits will be replaced.`,
                    confirmLabel: "Restore backup",
                    tone: "danger",
                    onConfirm: () => {
                      try {
                        localStorage.setItem(WORKSPACE_KEY, JSON.stringify(x));
                        replaceState(x, "Backup restored.");
                      } catch {
                        notify("Browser storage full. Export and clear large files first.", "error");
                      }
                    },
                  });
                } catch {
                  notify("Use a backup from this workspace type and check browser storage.", "error");
                }
              }}
            />
          </label>
        )}
        <Input
          placeholder="Filter activity"
          aria-label="Filter activity"
          onChange={(e) => set(e.target.value)}
        />
        <Grid
          heads={["Time", "Person", "Action", "Record", "Details"]}
          rows={s.audit
            .filter((x) =>
              JSON.stringify(x).toLowerCase().includes(q.toLowerCase()),
            )
            .map((x) => [
              new Date(x.at).toLocaleString(),
              x.user,
              x.action,
              x.target,
              <details>
                <summary>Inspect</summary>
                <pre>
                  {x.detail}
                  {JSON.stringify(x.delta, null, 2)}
                </pre>
              </details>,
            ])}
        />
      </section>
    </>
  );
}
function Assistant() {
  const { s } = useStore(),
    [q, set] = useState("Which parts are short?"),
    [answer, show] = useState("Which parts are short?"),
    [ai, text] = useState("");
  const cross = insight(s, answer);
  const response = cross ? null : ask(s, answer);
  const id = answer.match(/\d{3}-\d{5}/)?.[0],
    vendor = s.suppliers.find((x) =>
      answer.toLowerCase().includes(x.name.toLowerCase()),
    ),
    c = changeById(s, answer.toUpperCase().match(/EC[RO]-\d+/)?.[0]);
  const rows = positions(s).filter((x) =>
    id
      ? x.id === id
      : vendor
        ? amlOf(s, x.id).some((m) =>
            avlOf(s, m.part.id).some((o) => o.supplierId === vendor.id),
          )
        : /risk|EOL/i.test(answer)
          ? x.flags.length
          : x.net,
  );
  return (
    <>
      {heading(
        "Ask Boxy",
        window.team?.ai
          ? "Optional model summary via configured gateway"
          : "Local rule-based answers · no AI connection",
      )}
      <section className="pane">
        <form
          className="inline"
          onSubmit={(e) => {
            e.preventDefault();
            show(q);
            text("");
          }}
        >
          <Input
            style={{ flex: 1 }}
            aria-label="Question"
            value={q}
            onChange={(e) => set(e.target.value)}
          />
          <Button>Ask</Button>
        </form>
        <div className="inline">
          {[
            "Which parts are short?",
            "Show sourcing risks",
            "What if Mouser stops shipping?",
            "Where is 320-00310 used?",
            "Summarize ECO-0006",
            "Who supplies 700-00500?",
            "When to order 320-00310?",
            ...INSIGHT_EXAMPLES,
          ].map((t) => (
            <Button variant="outline" size="sm"
              key={t}
              className="ghost small"
              onClick={() => {
                set(t);
                show(t);
                text("");
              }}
            >
              {t}
            </Button>
          ))}
        </div>
      </section>
      {cross && (
        <section className="pane">
          <InsightAnswer data={cross} />
        </section>
      )}
      <section className="pane" hidden={!!cross}>
        <h2>{answer}</h2>
        {response ? (
          response.length ? (
            response.map((x) => (
              <p key={x.id}>
                <Part id={x.id} /> · {x.name}
                <br />
                {x.text}
              </p>
            ))
          ) : (
            <p>Enter a part number, manufacturer part number or description.</p>
          )
        ) : c ? (
          <>
            <a href={"#change-" + c.id}>{c.title}</a>
            <p>
              {c.status} · {c.reason} · {c.priority} priority
            </p>
            {c.affected.map((a) => (
              <div key={a.itemId}>
                <Part id={a.itemId} /> {a.fromRev} → {a.toRev}
              </div>
            ))}
          </>
        ) : vendor && !id ? (
          <>
            <p>
              {vendor.name} is listed for {rows.length} parts with planned
              demand. Alternate listings require availability and qualification
              checks.
            </p>
            <Grid
              heads={[
                "Part",
                "Demand",
                "Other listed sources",
                "Products using part",
                "Review",
              ]}
              rows={rows.map((x) => {
                const other = [
                  ...new Set(
                    amlOf(s, x.id)
                      .flatMap((m) => avlOf(s, m.part.id))
                      .filter((o) => o.supplierId !== vendor.id)
                      .map((o) => o.supplier.name),
                  ),
                ];
                return [
                  <Part id={x.id} />,
                  fmt(x.gross),
                  other.join(", ") || <Tag tone="bad">None listed</Tag>,
                  x.byProduct.map((b) => (
                    <div key={b.item.id}>
                      <Part id={b.item.id} /> · {fmt(b.need)}
                    </div>
                  )),
                  <a href={"#scenario/" + x.id}>Review</a>,
                ];
              })}
            />
          </>
        ) : !id && !/risk|EOL|short|buy|supply/i.test(answer) ? (
          <p>Enter a part number, change ID or one of the questions above.</p>
        ) : (
          <>
            {id && (
              <p>
                <Part id={id} /> · Top assemblies{" "}
                {topAssembliesUsing(s, id).map((x) => (
                  <span key={x}>
                    <Part id={x} />{" "}
                  </span>
                ))}{" "}
                · Direct parents{" "}
                {whereUsed(s, id).map((x) => (
                  <span key={x.item.id}>
                    <Part id={x.item.id} />{" "}
                  </span>
                ))}
              </p>
            )}
            <Grid
              heads={["Part", "Net gap", "Suggested buy", "Evidence"]}
              rows={rows.map((x) => [
                <Part id={x.id} />,
                fmt(x.net),
                fmt(x.buy),
                <a href={"#scenario/" + x.id}>
                  {x.flags.map((f) => f.text).join(", ") || "Inspect demand"}
                </a>,
              ])}
            />
          </>
        )}
        {rows.length === 1 && id && (
          <div className="note">
            <b>How the purchase was calculated</b>
            {rows.map((x) => (
              <p key={x.id}>
                {fmt(x.gross)} required · {fmt(x.onHand)} on hand ·{" "}
                {fmt(x.onOrder)} on order · {fmt(x.reserve)} reserved. The
                largest dated gap is {fmt(x.net)}. Minimum {fmt(x.moq)} and pack
                size {fmt(x.pack)} yield {fmt(x.buy)} units.{" "}
                {x.orderBy && "Order by " + x.orderBy + "."}{" "}
                <a href={"#scenario/" + id}>Review the dated balances</a>
              </p>
            ))}
          </div>
        )}
        {window.team?.ai && (
          <Button
            onClick={async () => {
              try {
                const r = await fetch("/ai", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    question: answer,
                    context:
                      c || rows.map((x) => [x.id, x.net, x.buy, x.flags]),
                  }),
                });
                const j = await r.json();
                text(j.answer || j.error || "No answer returned.");
              } catch {
                text("Gateway unavailable.");
              }
            }}
          >
            Send displayed context for AI summary
          </Button>
        )}
        <p>{ai}</p>
      </section>
    </>
  );
}
export function Workspace({ page, arg }) {
  if (areas[page]) return <Records page={page} />;
  return {
    calendar: <Calendar />,
    exchange: <Exchange arg={arg} />,
    desk: <DeskHome />,
    reports: <Board reports />,
    scenario: <Scenario arg={arg} />,
    files: <Documents />,
    erp: <ERP />,
    audit: <Audit />,
    assist: <Assistant />,
  }[page];
}
function Market({ id }) {
  const { s } = useStore(),
    [data, set] = useState(null);
  const parts = amlOf(s, id).map((a) => a.part.mpn);
  useEffect(() => set(null), [id]);
  return (
    <div>
      <div className="panelhead">
        <h2>Market check</h2>
        {window.team?.market ? (
          <Button
            onClick={async () => {
              try {
                const r = await fetch("/market", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ parts }),
                });
                const d = await r.json();
                set(Array.isArray(d.offers) ? d.offers : []);
              } catch {
                set([]);
              }
            }}
          >
            Refresh offers
          </Button>
        ) : (
          <Tag>
            {s.quotes?.some((q) => q.itemId === id)
              ? "Imported quotes"
              : "Offline · sample offers"}
          </Tag>
        )}
      </div>
      {data && (
        <Grid
          heads={["MPN", "Source", "Available", "Price", "Lifecycle", "As of"]}
          rows={data
            .filter((x) => parts.includes(x.mpn))
            .map((x) => [
              x.mpn,
              x.source,
              x.available,
              x.price == null ? "Unavailable" : money(x.price),
              x.lifecycle,
              x.asOf,
            ])}
        />
      )}
      {(s.quotes || []).some((q) => q.itemId === id) && (
        <Grid
          heads={[
            "Imported source",
            "MPN",
            "Available",
            "Price",
            "Lead",
            "Status",
            "Quote age",
          ]}
          rows={s.quotes
            .filter((q) => q.itemId === id)
            .map((q) => [
              q.source,
              q.mpn,
              q.available,
              q.price == null ? "Unavailable" : money(q.price),
              q.lead == null ? "Unknown" : q.lead + " wk",
              q.lifecycle,
              dayLabel(days(q.asOf)),
            ])}
        />
      )}
      <p>
        {parts.join(" · ") || "No qualified manufacturer parts"} ·{" "}
        {sourcingFlags(s, id)
          .map((x) => x.text)
          .join(" · ") || "No sourcing flags"}{" "}
        {lastTimeBuy(s, id) && " · Last buy " + lastTimeBuy(s, id).date}
      </p>
    </div>
  );
}
function Trend() {
  const { s, run } = useStore(),
    rows = s.snapshots || [];
  return (
    <section className="pane">
      <div className="panelhead">
        <h2>Spend and shortage history</h2>
        <Button variant="outline"
          className="ghost"
          onClick={() =>
            run("operation", { kind: "snapshot" }, "Plan saved to history.")
          }
        >
          Capture plan
        </Button>
      </div>
      {rows.length > 0 && (
        <Grid
          heads={[
            "Captured",
            "Planner",
            "Short parts",
            "Estimated spend",
            "Change vs prior",
          ]}
          rows={rows.map((x, i) => [
            new Date(x.at).toLocaleString(),
            x.name,
            x.short,
            money(x.spend),
            rows[i + 1] ? money(x.spend - rows[i + 1].spend) : "Baseline",
          ])}
        />
      )}
      <p>
        {rows.length
          ? "Compare snapshots to see how the plan has changed."
          : "Capture the current plan to start tracking changes in spend and shortages."}
      </p>
    </section>
  );
}

function Exchange({ arg }) {
  const { s, user, run, askConfirm } = useStore();
  const [feedMessage, setFeedMessage] = useState("");
  const [costs, showCosts] = useState([]);
  const [type, setType] = useState("deliveries"),
    [text, edit] = useState(""),
    [q, search] = useState(arg || "");
  const { rows, errors } = validateFeed(s, type, text);
  const templates = {
    stock: "320-00310,300,50",
    deliveries:
      "320-00310,PO-014-1,400,2027-05-12\n320-00310,PO-027-1,600,2027-06-01",
    market:
      "320-00310,CVP-8812Q,Sample distributor,1200,6.25,16,EOL," + today(),
  };
  const permitted =
    user.role === "Admin" || user.approvalRole === "Supply Chain";
  const lines = Object.entries(s.stock)
    .flatMap(([id, st]) =>
      (
        st.deliveries ??
        (st.onOrder
          ? [{ date: st.eta, qty: st.onOrder, line: "Aggregate" }]
          : [])
      ).map((x) => [id, x.line, x.qty, x.date || "Undated"]),
    )
    .filter((x) => x.join(" ").toLowerCase().includes(q.toLowerCase()));
  const quotes = (s.quotes || []).filter((x) =>
    [x.itemId, x.mpn, x.source]
      .join(" ")
      .toLowerCase()
      .includes(q.toLowerCase()),
  );
  return (
    <>
      {heading(
        "Supply imports",
        "Review a CSV before updating your plan. Each import applies as one change.",
        <a className="btn ghost" href="#calendar">
          Order calendar
        </a>,
      )}
      <section className="pane">
        <div className="panelhead">
          <div className="switches">
            {Object.entries({
              deliveries: "Open orders",
              stock: "Inventory",
              market: "Supplier quotes",
            }).map(([k, v]) => (
              <Button
                key={k}
                aria-pressed={k === type}
                onClick={() => {
                  edit("");
                  setFeedMessage("");
                  setType(k);
                }}
              >
                {v}
              </Button>
            ))}
          </div>
          <Button variant="outline"
            className="ghost"
            onClick={() =>
              download(type + ".csv", headers[type] + "\n" + templates[type])
            }
          >
            Download example
          </Button>
        </div>
        <p>
          {
            {
              deliveries:
                "Include every open PO line for each listed part. The new schedule replaces its entire open quantity. Use a single zero-quantity line to clear a schedule. Line IDs must be unique.",
              stock:
                "Updates on-hand and protected safety stock for listed parts. Add a fourth column, service_reserve, to set spares aside for service. Without it, service reserves stay as they are. Existing deliveries are preserved.",
              market:
                "Use approved MPNs with Active, NRND, EOL or Obsolete status. The latest quote updates manufacturer lifecycle and sourcing flags. Omit the part column for unique MPNs. Prices are in USD. Quotes inform review without changing approved prices.",
            }[type]
          }
        </p>
        {type === "market" && window.team?.digikey && permitted && (
          <div>
            <Button variant="outline"
              className="ghost"
              onClick={async () => {
                edit("");
                setFeedMessage("Looking up approved manufacturer numbers…");
                try {
                  const r = await fetch("/digikey", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: "{}",
                  });
                  if (!r.ok) throw Error();
                  const data = await r.json();
                  edit(data.text);
                  setFeedMessage(
                    data.skipped.length
                      ? "Skipped or blocked · " + data.skipped.join(", ")
                      : "Review results before applying.",
                  );
                } catch {
                  setFeedMessage("Check credentials, API limits and connection.");
                }
              }}
            >
              Preview DigiKey quotes
            </Button>
            <p role="status">{feedMessage}</p>
            {window.team.marketHours > 0 && (
              <small>
                Automatic refresh every {window.team.marketHours} hours. New
                quotes stream automatically via live sync.
              </small>
            )}
          </div>
        )}
        {type === "deliveries" && permitted && window.team?.erpConnector && (
          <div>
            <Button variant="outline"
              className="ghost"
              onClick={async () => {
                edit("");
                setFeedMessage("Reading live ERP open purchase orders…");
                try {
                  const r = await fetch("/erp-open-pos", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: "{}",
                  });
                  const data = await r.json();
                  if (!r.ok) throw Error();
                  edit(data.text || "");
                  setFeedMessage(
                    data.count
                      ? "Loaded " + data.count + " live open PO lines. Review before applying."
                      : "No open purchase orders returned for tracked parts.",
                  );
                } catch {
                  setFeedMessage(
                    "Open PO feed unavailable. Confirm updated ERP adapter deployment.",
                  );
                }
              }}
            >
              Preview ERP open POs
            </Button>
            <p role="status">{feedMessage}</p>
          </div>
        )}
        {type === "stock" && permitted && window.team?.erpConnector && (
          <div>
            <Button variant="outline"
              className="ghost"
              onClick={async () => {
                showCosts([]);
                setFeedMessage("Reading ERP inventory…");
                edit("");
                try {
                  const r = await fetch("/erp-inventory", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: "{}",
                  });
                  const data = await r.json();
                  if (!r.ok || !data.text) throw Error();
                  showCosts(data.costs || []);
                  edit(data.text);
                  setFeedMessage(
                    "Review quantities before applying. Unmatched or unavailable parts remain unchanged. " +
                      data.missing.join(", "),
                  );
                } catch {
                  setFeedMessage(
                    "Inventory unavailable. Check the ERP mapping and token.",
                  );
                }
              }}
            >
              Preview ERP stock and cost
            </Button>
            <p role="status">{feedMessage}</p>
            {!!costs.length && (
              <details open>
                <summary>
                  Average cost comparison · confirm base currency is USD before
                  comparing
                </summary>
                <p>Inventory import preserves PLM costs. Export for review.</p>
                <Csv
                  rows={[
                    ["Part", "ERP average", "PLM unit cost"],
                    ...costs.map((x) => [
                      x.id,
                      x.cost,
                      currentRev(s, x.id)?.cost,
                    ]),
                  ]}
                />
                <Grid
                  heads={[
                    "Part",
                    "ERP average",
                    "PLM unit cost",
                    "Variance",
                  ]}
                  rows={costs.map((x) => [
                    x.id,
                    x.cost,
                    currentRev(s, x.id)?.cost,
                    (x.cost - currentRev(s, x.id)?.cost).toFixed(3),
                  ])}
                />
              </details>
            )}
          </div>
        )}
        <label>
          Choose CSV{" "}
          <input
            key={type}
            type="file"
            accept=".csv,text/csv"
            onChange={async (e) => {
              const f = e.target.files[0];
              if (f)
                edit(f.size > 500000 ? "File exceeds 500 KB" : await f.text());
            }}
          />
        </label>
        <p>Or paste rows with this header</p>
        <code>{headers[type]}</code>
        <textarea
          aria-label="CSV import"
          rows="5"
          value={text}
          placeholder={headers[type] + "\n" + templates[type]}
          onChange={(e) => edit(e.target.value)}
        />
        {text && (
          <>
            <h3>
              Preview · {rows.length} valid rows · {errors.length} errors
            </h3>
            {errors.length > 0 && (
              <div role="alert" className="note bad">
                {errors.slice(0, 8).map((e) => (
                  <div key={e}>{e}</div>
                ))}
              </div>
            )}
            {!!rows.length && (
              <Grid
                heads={
                  type === "market"
                    ? headers[type].split(",")
                    : type === "stock"
                      ? ["Part", "On hand from", "To", "Safety stock from", "To", "Service reserve from", "To"]
                      : [
                          "Part",
                          "Open from",
                          "Open to",
                          "Lines",
                          "First arrival",
                        ]
                }
                rows={
                  type === "market"
                    ? rows
                        .slice(0, 10)
                        .map((x) => [
                          x.itemId,
                          x.mpn,
                          x.source,
                          x.available,
                          x.price,
                          x.lead,
                          x.lifecycle,
                          x.asOf,
                        ])
                    : [...new Set(rows.map((x) => x.id))]
                        .slice(0, 10)
                        .map((id) => {
                          const a = rows.filter((x) => x.id === id),
                            st = s.stock[id] || {};
                          return type === "stock"
                            ? [
                                id,
                                st.onHand || 0,
                                a[0].onHand,
                                st.safety || 0,
                                a[0].safety,
                                st.service || 0,
                                a[0].service ?? (st.service || 0),
                              ]
                            : [
                                id,
                                st.onOrder || 0,
                                a.reduce((n, x) => n + x.qty, 0),
                                a.length,
                                a.map((x) => x.date).sort()[0],
                              ];
                        })
                }
              />
            )}
            <p>
              Preview shows up to ten entries. Unlisted parts stay unchanged.
            </p>
          </>
        )}
        <div className="inline">
          <Button
            disabled={!permitted || !!errors.length}
            onClick={() =>
              askConfirm({
                title: "Apply supply import?",
                body: `Update workspace ${type === "market" ? "supplier quotes" : type === "stock" ? "inventory levels" : "open PO schedules"} with ${rows.length} validated rows.`,
                confirmLabel: "Apply " + rows.length + " rows",
                onConfirm: () => {
                  if (
                    run(
                      "operation",
                      { kind: "feed", fields: { type, text } },
                      "Plan updated.",
                    )
                  )
                    edit("");
                },
              })
            }
          >
            Apply import
          </Button>
          {!permitted && "Supply Chain or Admin required."}
        </div>
      </section>
      <section className="pane">
        <div className="panelhead">
          <h2>
            Current{" "}
            {type === "market"
              ? "quotes"
              : type === "stock"
                ? "inventory"
                : "orders"}
          </h2>
          <Input
            aria-label="Filter imports"
            placeholder="Filter records"
            value={q}
            onChange={(e) => search(e.target.value)}
          />
        </div>
        {type === "deliveries" ? (
          <Grid
            heads={["Part", "PO line", "Quantity", "Arrival"]}
            rows={lines.map(([id, ...x]) => [<Part id={id} />, ...x])}
          />
        ) : type === "stock" ? (
          <Grid
            heads={["Part", "On hand", "Safety stock", "Service reserve", "On order"]}
            rows={Object.entries(s.stock)
              .filter(([id]) => id.includes(q))
              .map(([id, x]) => [
                <Part id={id} />,
                x.onHand,
                x.safety || 0,
                x.service || 0,
                x.onOrder,
              ])}
          />
        ) : (
          <Grid
            heads={[
              "Part",
              "MPN",
              "Source",
              "Available",
              "Unit price",
              "Lead",
              "Lifecycle",
              "Quoted",
            ]}
            rows={quotes.map((x) => [
              <Part id={x.itemId} />,
              x.mpn,
              x.source,
              x.available,
              x.price == null ? "Unavailable" : money(x.price),
              x.lead == null ? "Unknown" : x.lead + " wk",
              x.lifecycle,
              x.asOf,
            ])}
          />
        )}
      </section>
      <section className="pane">
        <h2>Import history</h2>
        <Grid
          heads={["When", "By", "Dataset", "Rows"]}
          rows={(s.imports || []).map((x) => [
            new Date(x.at).toLocaleString(),
            x.by,
            x.type,
            x.count,
          ])}
        />
      </section>
    </>
  );
}
function Calendar() {
  const { s } = useStore(),
    [q, set] = useState(""),
    [horizon, range] = useState("All");
  const list = positions(s)
    .filter((x) => x.net)
    .map((x) => {
      const deadline = [x.orderBy, x.ltb?.date].filter(Boolean).sort()[0];
      const remaining = deadline ? days(today(), deadline) : null;
      return { ...x, deadline, remaining };
    })
    .filter(
      (x) =>
        (x.id + " " + x.r.description)
          .toLowerCase()
          .includes(q.toLowerCase()) &&
        (horizon === "All" ||
          (x.remaining !== null && x.remaining <= +horizon)),
    )
    .sort((a, b) => (a.deadline || "z").localeCompare(b.deadline || "z"));
  const fields = [
    "Part",
    "First gap",
    "Order by",
    "Lead weeks",
    "Short",
    "Buy",
    "Est. USD",
    "Safety stock",
    "Service reserve",
    "Pull forward",
    "Buy if expedited",
  ];
  return (
    <>
      {heading(
        "Order calendar",
        "Order by the earlier of the lead-time cutoff and the recorded last-time buy.",
        <>
          <Csv
            rows={[
              fields,
              ...list.map((x) => [
                x.id,
                x.firstGap,
                x.deadline || "",
                x.lead,
                x.net,
                x.buy,
                x.cost,
                x.safety,
                x.service,
                x.expedite,
                x.purchasesAfterRush,
              ]),
            ]}
          />
          <a className="btn" href="#exchange">
            Import supply data
          </a>
        </>,
      )}
      <section className="pane">
        <div className="panelhead">
          <h2>
            {list.length} planned buys ·{" "}
            {money(list.reduce((a, x) => a + x.cost, 0))}
          </h2>
          <div className="inline">
            <Input
              value={q}
              onChange={(e) => set(e.target.value)}
              aria-label="Find planned part"
              placeholder="Find part"
            />
            <select
              aria-label="Order horizon"
              value={horizon}
              onChange={(e) => range(e.target.value)}
            >
              <option>All</option>
              <option value="0">Due or overdue</option>
              <option value="30">Within 30 days</option>
              <option value="90">Within 90 days</option>
            </select>
          </div>
        </div>
        <Grid
          heads={[
            "Part",
            "First gap",
            "Order by",
            "Timing",
            "Reserve",
            "Buy",
            "Pull forward",
            "Estimated cost",
            "Review",
          ]}
          rows={list.map((x) => [
            <Part id={x.id} />,
            x.firstGap,
            x.deadline || "Unknown",
            <Tag
              tone={
                x.remaining === null || x.remaining < 0
                  ? "bad"
                  : x.remaining <= 30
                    ? "warn"
                    : "info"
              }
            >
              {x.remaining === null
                ? "Check lead"
                : x.remaining < 0
                  ? "Past due"
                  : x.remaining === 1
                    ? "1 day"
                    : x.remaining + " days"}
            </Tag>,
            fmt(x.reserve),
            fmt(x.buy),
            x.expedite ? fmt(x.expedite) : "-",
            money(x.cost),
            <a href={"#scenario/" + x.id}>Review →</a>,
          ])}
        />
        <p>
          Calendar weeks only. Reserve is protected at each build. Suggested
          buys assume current delivery dates. Pull forward shows units to
          expedite instead. Review before purchasing. Check quoted availability
          before placing orders.
        </p>
      </section>
    </>
  );
}
function ReceiptReview({ c }) {
  const { run } = useStore(),
    [error, set] = useState(""),
    r = c.readback;
  return (
    <details className="readback">
      <summary>
        Compare with what the ERP received (read-back file){r && " · " + r.count + " differences"}
      </summary>
      <p>
        Choose actual ERP data mapped to the downloaded JSON format. Include the
        order ID and complete items. This comparison does not send a
        transaction.
      </p>
      <label>
        Read-back JSON{" "}
        <input
          type="file"
          accept=".json"
          onChange={async (e) => {
            try {
              const file = e.target.files[0];
              if (!file) return;
              if (file.size > 1000000) throw Error();
              const fields = JSON.parse(await file.text());
              if (fields.order !== c.id || !Array.isArray(fields.items))
                throw Error();
              run(
                "operation",
                { kind: "readback", id: c.id, fields },
                "File compared.",
              );
              set("");
            } catch {
              set(
                "Use a JSON file under 1 MB with an items array and order " +
                  c.id,
              );
            }
          }}
        />
      </label>
      <p role="alert">{error}</p>
      {r && (
        <>
          <p>
            {new Date(r.at).toLocaleString()} · {r.by} ·{" "}
            {r.count
              ? r.count + " discrepancies, showing up to 100"
              : "All released fields match the file"}
          </p>
          {r.differences.map((x, i) => (
            <div key={i}>{x}</div>
          ))}
        </>
      )}
    </details>
  );
}

function ControlRoom() {
  const { user, askConfirm, pullLatest } = useStore(),
    [info, display] = useState(),
    [code, reveal] = useState(""),
    [msg, status] = useState("");
  async function request(command, extra = {}) {
    status("");
    try {
      const response = await fetch("/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command, ...extra }),
      });
      const data = await response.json();
      if (data.error) throw Error(data.error);
      if (data.drill) {
        status(
          "Restored a temporary copy of " +
            data.file +
            " · " +
            data.drill.items +
            " items · " +
            data.drill.files +
            " attachments · " +
            data.drill.changes +
            " changes · " +
            data.drill.accounts +
            " enabled accounts. Active database unchanged.",
        );
        return;
      }
      if (data.accounts) {
        display(data);
        if (command === "backup") status("Backup written and verified.");
        return;
      }
      reveal(data.code || "");
      await request("inspect");
      await pullLatest(true);
      status("Account updated and synced.");
    } catch (e) {
      status(e.message);
    }
  }
  useEffect(() => {
    request("inspect");
  }, []);
  return (
    <section className="pane">
      <div className="panelhead">
        <h2>Team administration</h2>
        <Button variant="outline" className="ghost" onClick={() => request("drill")}>
          Test latest restore
        </Button>
        <Button onClick={() => request("backup")}>
          Create verified backup
        </Button>
      </div>
      <p role="status">{msg || info?.problem}</p>
      {info && (
        <>
          <p>
            Verified {info.journal.count} journal entries · Latest local backup{" "}
            {info.backups[0] || "unavailable"}
          </p>
          <details>
            <summary>Verify history and view backup names</summary>
            <pre>{info.journal.head + "\n" + info.backups.join("\n")}</pre>
            <Button variant="outline" className="ghost" onClick={() => request("inspect")}>
              Recheck journal
            </Button>
          </details>
          <h3>Staff and supplier access</h3>
          <form
            className="inline"
            onSubmit={(e) => {
              e.preventDefault();
              request("create", Object.fromEntries(new FormData(e.target)));
              e.target.reset();
            }}
          >
            <Input
              name="name"
              aria-label="New staff name"
              placeholder="Full name"
              maxLength={65}
              required
            />
            <select name="role" aria-label="New role">
              {[
                "Viewer",
                "Engineer",
                "Engineering",
                "Supply Chain",
                "Quality",
                "Admin",
              ].map((x) => (
                <option key={x} value={x}>
                  {x}
                  {["Engineering", "Supply Chain", "Quality"].includes(x)
                    ? " approver"
                    : ""}
                </option>
              ))}
            </select>
            <Button>Create account</Button>
          </form>
          {code && (
            <div className="note">
              <b>Copy this private sign-in code now. It is shown once.</b>
              <pre>{code}</pre>
              <Button onClick={() => reveal("")}>Hide code</Button>
            </div>
          )}
          <div className="limit">
            <Grid
              heads={["Name", "Role", "Access", "Manage"]}
              rows={info.accounts.map((x) => [
                x.name,
                x.approvalRole || x.role,
                x.active ? "Enabled" : "Off",
                user.id === x.id ? (
                  "Signed in"
                ) : (
                  <div className="inline">
                    <Button variant="outline" size="sm"
                      className="small ghost"
                      onClick={() =>
                        askConfirm({
                          title: "Issue replacement access code?",
                          body: `Generate a new code for ${x.name} and immediately end any active sessions for this account.`,
                          confirmLabel: "Issue new code",
                          onConfirm: () => request("issue", { id: x.id }),
                        })
                      }
                    >
                      Issue code
                    </Button>
                    {x.active && (
                      <Button variant="outline" size="sm"
                        className="small ghost"
                        onClick={() =>
                          askConfirm({
                            title: "Revoke account access?",
                            body: `${x.name} will be signed out immediately and cannot access the team workspace until re-enabled.`,
                            confirmLabel: "Revoke access",
                            tone: "danger",
                            onConfirm: () => request("disable", { id: x.id }),
                          })
                        }
                      >
                        Disable
                      </Button>
                    )}
                  </div>
                ),
              ])}
            />
          </div>
        </>
      )}
    </section>
  );
}
