import { steady } from "../lib/steady.js";
import {Horizon} from "../components/Horizon.jsx"
import { Input } from "../components/kit/input";
import { Button } from "../components/kit/button";
import { dated } from "../lib/rules.js";
import { useMemo, useState } from "react";
import { Clock } from "lucide-react";
import { DataTable } from "../components/DataTable.jsx";
import { useStore } from "../lib/store.jsx";
import {
  ItemLink,
  PageIntro,
  Term,
  EditText,
  CopyCsv,
  Select,
  go,
} from "../components/ui.jsx";
import {
  currentRev,
  supplyPosition,
  lastTimeBuy,
  isPurchased,
  shortDate,
  byBuild,
} from "../lib/rules.js";
import { PlanGaps, ChaseList, shortAtText } from "../components/SupplyNotes.jsx";
import { mainPlant, multiPlant, plantBuilds, plantName, splitProblems } from "../lib/plants.js";

const n = (v) => v.toLocaleString();
const columns = [
  { id: "part", header: "Part number", size: 120, accessorFn: (x) => x.i.number, cell: ({ row }) => <ItemLink id={row.original.i.id} /> },
  { id: "desc", header: "Description", size: 220, accessorFn: (x) => x.r.description },
  { id: "gross", header: () => <Term k="Gross requirement">Gross req.</Term>, size: 95, meta: { num: true }, accessorFn: (x) => x.p.gross, cell: ({ getValue }) => n(getValue()) },
  { id: "hand", header: () => <Term k="On hand">On hand</Term>, size: 90, meta: { num: true }, accessorFn: (x) => x.p.onHand, cell: ({ getValue }) => n(getValue()) },
  { id: "order", header: () => <Term k="On order">On order</Term>, size: 90, meta: { num: true }, accessorFn: (x) => x.p.onOrder, cell: ({ getValue, row: { original: { p } } }) => p.unconfirmed ? <span title={n(p.unconfirmed) + " have no confirmed arrival and are not counted"}>{n(getValue())} <small className="muted">{p.unconfirmed === p.onOrder ? "not confirmed" : n(p.unconfirmed) + " not confirmed"}</small></span> : n(getValue()) },
  { id: "net", header: () => <Term k="Net shortage">Net shortage</Term>, size: 110, meta: { num: true }, accessorFn: (x) => x.p.net, cell: ({ getValue }) => getValue() ? <b className="short">{n(getValue())}</b> : <span className="muted">covered</span> },
  { id: "moq", header: () => <Term k="MOQ">MOQ</Term>, size: 80, meta: { num: true }, accessorFn: (x) => x.p.moq, cell: ({ getValue }) => n(getValue()) },
  { id: "buy", header: "Suggested buy", size: 115, meta: { num: true }, accessorFn: (x) => x.p.buy, cell: ({ getValue, row: { original: { p } } }) => p.blocked ? <span className="short" title={p.blocked}>No source for {n(p.uncovered)}</span> : getValue() ? <b>{n(getValue())}</b> : "" },
  { id: "lead", header: "Lead time", size: 90, meta: { num: true }, accessorFn: (x) => x.p.lead, cell: ({ getValue }) => getValue() + " wk" },
  {
    id: "deadline", header: "Deadline", size: 190,
    accessorFn: (x) => (x.ltb && !x.ltb.passed ? x.ltb.date : x.ltb?.passed ? "9999" : "99999"),
    cell: ({ row: { original: { i, ltb } } }) => (
      <>
        {ltb && !ltb.passed && (
          <Button className="linkish ltb" onClick={() => { sessionStorage.setItem("plm-item-tab", "supply"); go(`item-${i.id}`); }}>
            <Clock size={16} aria-hidden="true" /> Last buy by {shortDate(ltb.date + "T12:00:00")}
          </Button>
        )}
        {ltb?.passed && <span className="muted">Last buy closed</span>}
      </>
    ),
  },
];

/** With more than one plant, say where each shortage sits, next to the total. */
const columnsFor = (s) =>
  multiPlant(s)
    ? columns.toSpliced(columns.findIndex((c) => c.id === "net") + 1, 0, {
        id: "where", header: "Short at", size: 235,
        accessorFn: (x) => shortAtText(s, x.p),
        // break the line between plants, never inside one
        cell: ({ getValue }) => getValue().split(" \u00b7 ").map((t, i) => <span key={t}>{i > 0 && " \u00b7 "}<span className="nowrap">{t}</span></span>),
      })
    : columns;

const today = () => new Date().toLocaleDateString("sv-SE");
const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const colDate = (iso) =>
  new Date(iso + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** One sentence about the plan, computed from the rows the table shows. */
function supplyFinding(rows, now = today()) {
  const short = rows.filter((x) => x.p.net > 0);
  const late = short.filter((x) => x.p.orderBy && x.p.orderBy < now);
  if (!rows.length) return "No bought part has demand, stock or open orders yet.";
  if (!short.length) return `All ${plural(rows.length, "bought part is", "bought parts are")} covered for the planned builds.`;
  const lead = `${plural(short.length, "part is", "parts are")} short for the next builds.`;
  if (!late.length) return `${lead} Each can still be ordered in time.`;
  if (late.length === short.length)
    return `${lead} ${short.length === 1 ? "It is" : "All are"} already past ${short.length === 1 ? "its" : "their"} order date.`;
  return `${lead} ${late.length} ${late.length === 1 ? "is" : "are"} already past ${late.length === 1 ? "its" : "their"} order date.`;
}

/** Projected stock after each build date, per part and plant: the time-phased view of the plan. */
function CoverageGrid({ s, rows: parts, onlyShort }) {
  const now = today();
  const many = multiPlant(s);
  // One row per plant, because a balance added up over plants can look covered while one of them is short.
  const rows = many
    ? parts.flatMap((x) => x.p.plants.filter((p) => (onlyShort ? p.net > 0 : p.gross || p.onHand || p.onOrder)).map((p) => ({ ...x, p, plant: p.plant })))
    : parts;
  const plan = plantBuilds(s);
  const dates = [...new Set(plan.map((b) => b.date))].sort();
  const builds = (d) => plan.filter((b) => b.date === d);
  const data = rows.map((x) => {
    // columns are finished builds; the part itself is needed earlier, while assemblies are built
    const groups = byBuild(x.p);
    let last = x.p.onHand;
    const cells = dates.map((d) => {
      const g = groups.find((r) => r.date === d);
      if (g?.need) last = g.balance;
      const isShort = !!g?.need && g.short;
      return {
        d,
        need: Math.ceil((g?.need || 0) - 1e-6), // a scrap allowance can give part of a unit
        balance: Math.floor(last + 1e-6),
        isShort,
        isLate: isShort && !!g.orderBy && g.orderBy < now,
        orderBy: g?.orderBy || "",
        needBy: g?.needBy || "",
      };
    });
    return { ...x, cells };
  });
  const cellColumn = (d, k) => ({
    id: "d" + k,
    header: () => (
      <span className="sp-colhead">
        <b>{colDate(d)}</b>
        <span>
          {builds(d).map((b) => `${b.itemId} × ${b.qty.toLocaleString()}${many && b.plant !== mainPlant(s).id ? " at " + plantName(s, b.plant) : ""}`).join(", ")}
        </span>
      </span>
    ),
    size: 132,
    meta: { num: true },
    accessorFn: (x) => x.cells[k].balance,
    cell: ({ row }) => {
      const c = row.original.cells[k];
      const tone = c.isLate ? "late" : c.isShort ? "short" : c.need ? "covered" : "idle";
      const what = c.isLate
        ? `Short, order date ${shortDate(c.orderBy + "T12:00:00")} has passed`
        : c.isShort
          ? c.orderBy
            ? `Short, order by ${shortDate(c.orderBy + "T12:00:00")}`
            : "Short, lead time unknown"
          : c.need
            ? "Covered"
            : "No demand on this date";
      return (
        <span className={"sp-cell sp-" + tone} title={`Needs ${c.need.toLocaleString()}${c.needBy ? " by " + shortDate(c.needBy + "T12:00:00") : ""}. ${what}.`}>
          <span className="sr">{what}. Projected stock </span>
          {c.balance < 0 ? "−" + Math.abs(c.balance).toLocaleString() : c.balance.toLocaleString()}
          {c.need > 0 && <small>needs {c.need.toLocaleString()}</small>}
        </span>
      );
    },
  });
  const gridColumns = [
    { id: "part", header: "Part number", size: 128, meta: { sticky: true }, accessorFn: (x) => x.i.number, cell: ({ row }) => <ItemLink id={row.original.i.id} /> },
    ...(many ? [{ id: "plant", header: "Plant", size: 118, accessorFn: (x) => plantName(s, x.plant) }] : []),
    { id: "start", header: () => <Term k="On hand">On hand</Term>, size: 96, meta: { num: true }, accessorFn: (x) => x.p.onHand, cell: ({ getValue }) => <span className="sp-cell sp-idle">{n(getValue())}</span> },
    ...dates.map(cellColumn),
  ];
  if (!dates.length) return null;
  return (
    <section className="sp-grid" aria-labelledby="sp-grid-title">
      <div className="sp-grid-head">
        <h2 id="sp-grid-title">
          Coverage by build <span className="h-sub">projected stock once each build has its parts, confirmed receipts included{many ? ", one row per plant" : ""}</span>
        </h2>
        <ul className="sp-legend" aria-label="Legend">
          <li><i className="sp-sw sp-covered" aria-hidden="true" />Covered</li>
          <li><i className="sp-sw sp-idle" aria-hidden="true" />No demand</li>
          <li><i className="sp-sw sp-short" aria-hidden="true" />Short</li>
          <li><i className="sp-sw sp-late" aria-hidden="true" />Short, past order date</li>
        </ul>
      </div>
      <DataTable
        label="Coverage by build"
        viewKey="supply-grid"
        data={data}
        getRowId={(x) => x.i.id + (x.plant || "")}
        columns={gridColumns}
        empty="Nothing to show. Pick All bought parts to see covered parts too."
      />
    </section>
  );
}

export default function SupplyPlan() {
  const { s, user, run } = useStore();
  const [monthly,setMonthly]=useState(null)
  const [show, setShow] = useState("short");
  const canPlan = user.role==="Admin"||user.approvalRole==="Supply Chain";
  const rows = useMemo(
    () => steady(() =>
      s.items
        .filter((i) => isPurchased(s, i.id))
        .map((i) => ({
          i,
          r: currentRev(s, i.id),
          p: supplyPosition(s, i.id),
          ltb: lastTimeBuy(s, i.id),
        }))
        .filter((x) => x.p.gross > 0 || x.p.onHand > 0 || x.p.onOrder > 0)
        .sort(
          (a, b) =>
            (b.ltb && !b.ltb.passed ? 1 : 0) -
              (a.ltb && !a.ltb.passed ? 1 : 0) ||
            (b.p.net > 0) - (a.p.net > 0) ||
            b.p.lead - a.p.lead,
        )),
    [s],
  );
  const buildColumns = [
    { id: "product", header: "Product", size: 120, accessorFn: (b) => b.itemId, cell: ({ row }) => <ItemLink id={row.original.itemId} /> },
    { id: "desc", header: "Description", size: 260, accessorFn: (b) => currentRev(s, b.itemId)?.description },
    { id: "rev", header: "Rev", size: 80, accessorFn: (b) => currentRev(dated(s, b.date), b.itemId)?.rev || "No revision" },
    {
      id: "date",
      header: "Build date",
      size: 170,
      accessorFn: (b) => b.date,
      cell: ({ row: { original: b } }) => (
        <Input
          type="date"
          aria-label={"Build date " + b.itemId}
          disabled={!canPlan}
          value={b.date}
          onChange={(e) =>
            run("operation", { kind: "schedule", id: b.itemId, fields: { date: e.target.value } })
          }
        />
      ),
    },
    {
      id: "qty",
      header: "Still to build",
      size: 130,
      meta: { num: true },
      accessorFn: (b) => b.qty,
      cell: ({ row: { original: b } }) => (
        <EditText
          type="number"
          value={b.qty}
          disabled={!canPlan}
          onSave={(v) =>
            run("setBuildQty", { itemId: b.itemId, qty: v }, "Build plan updated. Shortages recalculated.")
          }
          ariaLabel={`Still to build of ${b.itemId}`}
        />
      ),
    },
  ];
  const short = rows.filter((x) => x.p.net > 0);
  const shown = show === "short" ? short : rows;
  const csv = [
    [
      "Part number",
      "Description",
      "Gross requirement",
      "On hand",
      "On order",
      "Not confirmed",
      "Net shortage",
      ...(multiPlant(s) ? ["Short at"] : []),
      "MOQ",
      "Suggested buy",
      "Lead time (weeks)",
      "Last-time buy by",
    ],
    ...shown.map(({ i, r, p, ltb }) => [
      i.number,
      r.description,
      p.gross,
      p.onHand,
      p.onOrder,
      p.unconfirmed,
      p.net,
      ...(multiPlant(s) ? [shortAtText(s, p)] : []),
      p.moq,
      p.buy,
      p.lead,
      ltb?.date || "",
    ]),
  ];

  const partColumns = useMemo(() => columnsFor(s), [s]);

  return (
    <>
      <div className="page-head finding-head">
        <div>
          <h1>
            <span className="eyebrow">Supply plan</span>
            <span className="sr">: </span>
            <span className="finding">
              {monthly ? "Forecast demand, translated through the BOM revision in effect each month." : supplyFinding(rows)}
            </span>
          </h1>
          <p className="muted asof">
            {monthly
              ? "ERP owns purchase orders."
              : `${plural(s.buildPlan.length, "build", "builds")} planned, ${plural(s.buildPlan.reduce((a, b) => a + Number(b.qty || 0), 0), "unit", "units")} still to build. ${short.length} of ${rows.length} stocked, ordered or demanded parts are short.`}
          </p>
        </div>
        <div className="actions">
          <a className="btn ghost" href="#calendar">
            Order calendar
          </a>
          <a className="btn ghost" href="#exchange">
            Import supply data
          </a>
          {!monthly&&<CopyCsv rows={csv} />}
        </div>
      </div>
      <div className="hz-tabs" role="group" aria-label="Planning view">{["Build plan","18-month forecast"].map((x,i)=><Button key={x} variant={!!monthly===!!i?"default":"outline"} aria-pressed={!!monthly===!!i} onClick={()=>setMonthly(!!i)}>{x}</Button>)}</div>
      <div hidden={!monthly}>{monthly!==null&&<Horizon />}</div>
      {!monthly&&<>
      <PageIntro
        id="supply"
        purpose={
          <>
            What we still plan to build, what that needs, and what we are short.
            This is where the BOM turns into a buying decision.
          </>
        }
        can={[
          "Change a build quantity and watch every shortage update.",
          "Open a part to see which products drive its demand.",
          "Look for the clock: a last-time-buy deadline means this is the final chance to order.",
        ]}
      >
        <p>
          <b>How the numbers work.</b>{" "}
          <Term k="Gross requirement">Gross requirement</Term> is builds times
          quantity per product, added up over the build plan. Take off what is{" "}
          <Term k="On hand">on hand</Term> and{" "}
          <Term k="On order">on order</Term> to get the{" "}
          <Term k="Net shortage">net shortage</Term>. Apply the supplier minimum
          and round up to the pack multiple. A receipt that arrives after the
          part is needed cannot cover that build.
        </p>
        <p>
          <b>When a part is needed.</b> A server built on 3 May needs its cards
          before that day, and the cards need their parts before that. The plan
          steps back one build time at each level. Assemblies already in stock
          are used first, so they lower the need for the parts inside them.
        </p>
        <p>
          Each build uses the released BOM effective on its date. An open order
          with no date, or a date that has passed, does not count as cover. It
          is listed under Orders to confirm. A change order that is not released yet
          does not move these numbers.
        </p>
        {multiPlant(s) && (
          <p>
            <b>More than one plant.</b> Each plant is planned with its own stock, BOM and start dates, and this page adds
            them up. Stock at one plant does not hide a shortage at another. One order can serve several plants, so the
            minimum and pack are applied once, to the total. See <a href="#plants">Plants</a> for each plant by itself.
          </p>
        )}
      </PageIntro>

      <section className="sp-section" aria-labelledby="sp-plan-title">
        <h2 id="sp-plan-title">
          Build plan{" "}
          <span className="h-sub">
            units still to build of each product we sell
          </span>
        </h2>
        <DataTable
          label="Build plan"
          viewKey="build-plan"
          data={s.buildPlan}
          getRowId={(b) => b.itemId}
          columns={buildColumns}
        />
      </section>

      <div className="filters sp-filters">
        <Select
          label="Show parts"
          value={show}
          onChange={setShow}
          options={[
            { value: "short", label: `Short parts only (${short.length})` },
            { value: "all", label: `All bought parts (${rows.length})` },
          ]}
        />
      </div>
      <PlanGaps s={s} />
      {splitProblems(s).map((w) => <p className="note bad" key={w.text} role="status">{w.text} This plan counts the company total only. Fix the share on <a href="#plants">Plants</a>.</p>)}
      <CoverageGrid s={s} rows={shown} onlyShort={show === "short"} />
      <section className="sp-section" aria-labelledby="sp-parts-title">
        <h2 id="sp-parts-title">
          What to buy <span className="h-sub">net shortage against the whole plan, rounded to MOQ and pack</span>
        </h2>
        <DataTable
          viewKey="supply"
          label="Bought parts and shortages"
          data={shown}
          getRowId={(x) => x.i.id}
          columns={partColumns}
          empty="Nothing is short. Every bought part is covered by stock and open orders."
        />
      </section>
      <ChaseList rows={rows} />
    </>}
    </>
  );
}
