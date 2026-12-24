import { steady } from "../lib/steady.js";
import {Sessions} from "../components/Sessions.jsx"
// Planning intelligence pages: financial ECO gate, price history, last-time buy,
// alternates, bulk edit, permissions, API and integrations, audit trail.
import { Input } from "../components/kit/input";
import { Button } from "../components/kit/button";
import { useMemo, useState, useEffect, isValidElement } from "react";
import { useStore } from "../lib/store.jsx";
import { PageIntro, Term } from "../components/ui.jsx";
import { DataTable } from "../components/DataTable.jsx";
import { shortAtText } from "../components/SupplyNotes.jsx";
import { mainPlant, multiPlant, plantName, plantsOf } from "../lib/plants.js";
import { PartsData, Materials } from "./PartsData.jsx";
import { ImportParts } from "./ImportParts.jsx";
import { CadImport } from "./CadImport.jsx";
import { Traceability } from "./Traceability.jsx";
import {
  money,
  toCsv,
  currentRev,
  isPurchased,
  amlOf,
  supplyPosition,
  LIFECYCLES,
} from "../lib/rules.js";
import { localTime } from "../lib/work.js";
import { can, canSignImpact, level, roleOf, CAPS, FIXED, ROLES } from "../lib/access.js";
import { assess, financeState } from "../lib/finance.js";
import {
  priceStats,
  priceMovers,
  ltbPlan,
  ltbParts,
  alternates,
  weightsOf,
  ALT_WEIGHTS,
} from "../lib/sourcing.js";
import { Directory } from "../components/Directory.jsx";
import { DATASETS, bulkRows, previewBulk, parsePaste } from "../lib/bulk.js";
import { api, ROUTES, TOOLS, EVENTS, syncHistory } from "../lib/api.js";
import { deadlines, policyOf, preflight, PR_STATES, planWatch, erpCsv, expectedArrival } from "../lib/followup.js";
import { canEdit, changeById } from "../lib/rules.js";
import { ChangeAgent } from "./ChangeAgent.jsx";
import { WriteApi } from "./OpenApi.jsx";

const fmt = (n) => Number(n ?? 0).toLocaleString("en-US");
const today = () => new Date().toLocaleDateString("sv-SE");

const heading = (name, sub, action) => (
  <div className="heading">
    <div>
      <h1>{name}</h1>
      <div className="muted">{sub}</div>
    </div>
    <div className="inline">{action}</div>
  </div>
);
const Tag = ({ tone = "neutral", children }) => (
  <span className={"stamp " + tone}>{children}</span>
);
const Part = ({ id }) => (
  <a className="pn" href={"#item-" + id}>
    {id}
  </a>
);
function cell(c) {
  if (c && typeof c === "object" && !isValidElement(c))
    return "href" in c ? <a href={c.href}>{c.text}</a> : money(c.money);
  return typeof c === "number" ? fmt(c) : c;
}
const gridText = (c) =>
  c == null || typeof c === "boolean"
    ? ""
    : typeof c === "number"
      ? c
      : typeof c === "object" && !isValidElement(c)
        ? c.text ?? c.money ?? ""
        : typeof c === "object"
          ? [].concat(c.props?.children ?? c).map(gridText).join(" ")
          : String(c);
function Grid({ heads, rows, empty = "Nothing to show." }) {
  const columns = useMemo(
    () =>
      heads.map((h, j) => ({
        id: "c" + j,
        header: h || (() => <span className="sr">Actions</span>),
        size: 150,
        enableSorting: !!h && h !== "Actions",
        accessorFn: (r) => {
          const v = gridText(r[j]);
          return typeof v === "number" ? v : String(v).toLowerCase();
        },
        cell: ({ row }) => cell(row.original[j]),
      })),
    [heads],
  );
  return (
    <DataTable
      inline
      columns={columns}
      data={rows}
      getRowId={(_, i) => String(i)}
      empty={empty}
    />
  );
}
function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
const safe = (x) =>
  typeof x === "string" && /^[=+@-]/.test(x) ? "'" + x : x;
function Csv({ name, rows, label = "↓ Export CSV" }) {
  return (
    <Button variant="outline"
      className="ghost"
      onClick={() =>
        download(name + "-" + today() + ".csv", toCsv(rows.map((r) => r.map(safe))))
      }
    >
      {label}
    </Button>
  );
}
function Kpis({ items }) {
  return (
    <div className="edge-kpis">
      {items.map(([label, value, sub, tone]) => (
        <div key={label} className={"edge-kpi " + (tone || "")}>
          <span>{label}</span>
          <strong>{value}</strong>
          {sub && <small>{sub}</small>}
        </div>
      ))}
    </div>
  );
}
function PartSelect({ value, onChange, ids, label = "Part" }) {
  const { s } = useStore();
  return (
    <label>
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {ids.map((id) => (
          <option key={id} value={id}>
            {id} · {currentRev(s, id)?.description}
          </option>
        ))}
      </select>
    </label>
  );
}
const bought = (s) =>
  s.items.filter((i) => isPurchased(s, i.id)).map((i) => i.id);
function HiddenCosts() {
  const { s, user } = useStore();
  if (!s.hidden || s.hidden.costs === "full") return null;
  return (
    <div className="note">
      <b>
        {s.hidden.costs === "none"
          ? "Costs are hidden for your role."
          : "Supplier prices are hidden for your role."}
      </b>{" "}
      You are {user.name} ({roleOf(user)}).{" "}
      {s.hidden.costs === "limited" &&
        "Money figures on this page use the standard unit cost instead. "}
      An Admin can change this under <a href="#access">Permissions</a>.
    </div>
  );
}

// ---------- 1. Financial ECO gate ----------

export function FinanceGate({ c }) {
  const { s, user, run } = useStore();
  const a = useMemo(() => assess(s, c.id), [s, c.id]);
  const [note, setNote] = useState("");
  const [rework, setRework] = useState(String(c.financeInputs?.rework ?? ""));
  if (!a) return null;
  if (s.hidden?.costs === "none")
    return (
      <section className="card">
        <h2>Financial impact</h2>
        <HiddenCosts />
      </section>
    );
  const st = financeState(s, c, a),
    t = c.status === "Released" && c.finance ? c.finance.totals : a.totals,
    done = c.status === "Released",
    signer = can(s, user, "finance"),
    pendingSupply = c.status === "In Review" && c.approvals.some(a =>
      a.role === "Supply Chain" && !a.decision && s.users.some(u =>
        !u.disabled && u.approvalRole === a.role &&
        (!a.assignee || a.assignee === u.id) && canSignImpact(s, u))),
    planner = s.users.find((u) => u.approvalRole === "Supply Chain");
  const status = done
    ? ["ok", "Released"]
    : !st.required
      ? ["ok", "Clear · no money moves"]
      : st.valid
        ? ["ok", "Clear · signed"]
        : ["bad", "Blocked"];
  return (
    <section className="card finance" id="finance">
      <h2>
        Financial impact{" "}
        <span className="h-sub">
          what this change does to stock, open orders and purchases
        </span>
      </h2>
      <p className="muted">
        Cutover {a.date} · {c.disposition || "No disposition set"}. Each dollar
        is counted in one line only, so the lines add up.
      </p>
      <HiddenCosts />
      <div tabIndex={0} role="group" aria-label="Scrollable table" className="gridscroll">
        <table className="edge-money">
          <tbody>
            <tr>
              <th>Stranded inventory</th>
              <td className="num">{money(t.stranded)}</td>
              <td>Bought parts and built assemblies on the shelf that no planned build will use after the change.</td>
            </tr>
            <tr>
              <th>Non-cancellable purchase orders</th>
              <td className="num">{money(t.committed)}</td>
              <td>Open orders that will arrive with no demand left for them.</td>
            </tr>
            <tr className="sub">
              <th>Of which scrap</th>
              <td className="num">{money(t.scrap)}</td>
              <td>
                Part of stranded inventory, not added again. Counted only when the
                disposition is Scrap existing stock.
              </td>
            </tr>
            <tr>
              <th>Rework cost entered</th>
              <td className="num">{money(t.rework)}</td>
              <td>Labour and material to rework stock, typed in below.</td>
            </tr>
            <tr className="total">
              <th>Total exposure</th>
              <td className="num">{money(t.exposure)}</td>
              <td>Stranded + non-cancellable + rework. This is what the gate protects.</td>
            </tr>
            <tr>
              <th>New component purchases</th>
              <td className="num">{money(t.newBuys)}</td>
              <td>Extra buying the new design needs for the build plan.</td>
            </tr>
            <tr>
              <th>Purchases no longer needed</th>
              <td className="num">{money(t.avoided)}</td>
              <td>Planned buys of the old parts that fall away.</td>
            </tr>
            <tr>
              <th>Supply Chain approval</th>
              <td colSpan="2">
                {!st.required ? (
                  <Tag tone="ok">Not needed</Tag>
                ) : st.signed && st.valid ? (
                  <>
                    <Tag tone="ok">Signed</Tag> {st.signed.by} ·{" "}
                    {localTime(st.signed.at)}
                    {st.signed.note && <> · “{st.signed.note}”</>}
                  </>
                ) : (
                  <>
                    <Tag tone="warn">Pending</Tag> {st.reason}
                  </>
                )}
              </td>
            </tr>
            <tr>
              <th>Release status</th>
              <td colSpan="2">
                <Tag tone={status[0]}>{status[1]}</Tag>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className="note quiet">
        <b>Beside the gate, for information:</b> recurring savings over the
        build plan are <b>{money(t.savings)}</b> across {fmt(t.savingsUnits)}{" "}
        planned units ({t.savings < 0 ? "the new design costs more per unit" : "lower unit cost"}).
        Savings never unblock a release. Supply Chain signs whenever the change
        moves money: stranded stock, open orders, rework, new purchases or
        purchases no longer needed.
      </div>
      {a.lines.length > 0 && (
        <details>
          <summary>Show the {a.lines.length} parts behind these numbers</summary>
          <Grid
            heads={["Part", "Kind", "Demand before → after", "On hand", "Open orders", "Stranded", "Non-cancellable", "New buys", "Avoided"]}
            rows={a.lines.map((x) => [
              <Part id={x.id} />,
              x.made ? "Built here" : "Bought",
              fmt(x.demandBefore) + " → " + fmt(x.demandAfter),
              x.onHand,
              x.onOrder,
              { money: x.stranded },
              { money: x.committed },
              { money: x.newBuy },
              { money: x.avoided },
            ])}
          />
        </details>
      )}
      {!done && (
        <div className="lab">
          <form
            className="labform"
            onSubmit={(e) => {
              e.preventDefault();
              run("operation", { kind: "financeInputs", id: c.id, fields: { rework: rework || 0 } }, "Rework cost saved. Any earlier sign-off no longer counts.");
            }}
          >
            <label>
              Rework cost (USD)
              <Input type="number" min="0" step="1" value={rework} onChange={(e) => setRework(e.target.value)} disabled={user.role === "Viewer"} />
            </label>
            <Button variant="outline" className="ghost" disabled={user.role === "Viewer"}>Save rework cost</Button>
          </form>
          {st.required && !st.valid && (pendingSupply || c.status==="Draft") && <p className="muted">Review these amounts now. Supply Chain can sign them with the approval checklist when the change is in review.</p>}
          {st.required && !st.valid && !pendingSupply && c.status!=="Draft" && (
            <form
              className="labform"
              onSubmit={(e) => {
                e.preventDefault();
                if (run("operation", { kind: "financeSign", id: c.id, fields: { note } }, "Financial impact signed. The gate is clear.") !== undefined) setNote("");
              }}
            >
              <label className="span2">
                How will the exposed stock and orders be handled?
                <textarea value={note} onChange={(e) => setNote(e.target.value)} disabled={!signer} placeholder="For example: use up 300 on hand before cutover, cancel the open order with the supplier." />
              </label>
              {signer ? (
                <Button className="go">Sign financial impact</Button>
              ) : (
                <p className="wide">
                  {planner?.name || "Supply Chain"} or an Admin signs this. You are {user.name} ({roleOf(user)}).{" "}
                  {!window.team && planner && (
                    <Button variant="outline" size="sm" type="button" className="ghost small" onClick={() => run("setUser", { userId: planner.id }, "Now acting as " + planner.name + ".")}>
                      Act as {planner.name}
                    </Button>
                  )}
                </p>
              )}
            </form>
          )}
        </div>
      )}
    </section>
  );
}

// ---------- 2. Price history ----------

function Spark({ points }) {
  if (points.length < 2) return <span className="muted">one point</span>;
  const ys = points.map((p) => p.price),
    lo = Math.min(...ys),
    hi = Math.max(...ys),
    w = 96,
    h = 24;
  const xy = ys.map((y, i) => [(i / (ys.length - 1)) * (w - 4) + 2, hi === lo ? h / 2 : h - 3 - ((y - lo) / (hi - lo)) * (h - 6)]);
  return (
    <svg className="spark" width={w} height={h} role="img" aria-label={"Price went from " + ys[0] + " to " + ys.at(-1)}>
      <polyline fill="none" strokeWidth="1.75" points={xy.map((p) => p.join(",")).join(" ")} />
      <circle r="2.5" cx={xy.at(-1)[0]} cy={xy.at(-1)[1]} />
    </svg>
  );
}
const pct = (n) => (n > 0 ? "+" : "") + n + "%";

function Prices({ arg }) {
  const { s, user, run } = useStore();
  const ids = bought(s);
  const [id, pick] = useState(ids.includes(arg) ? arg : "320-00310");
  const st = useMemo(() => priceStats(s, id), [s, id]);
  const movers = useMemo(() => priceMovers(s).slice(0, 10), [s]);
  const hidden = s.hidden && s.hidden.costs !== "full";
  const mpns = amlOf(s, id).map((a) => a.part.mpn);
  return (
    <>
      {heading("Price history", "Every quote and approved price, by source, over time", !hidden && (
        <Csv name={"prices-" + id} rows={[["Part", "MPN", "Source", "Date", "Unit price", "Lead weeks", "Available", "Origin"], ...st.series.flatMap((x) => x.points.map((p) => [id, p.mpn, p.source, p.asOf, p.price, p.lead ?? "", p.available ?? "", p.origin]))]} />
      ))}
      <PageIntro id="prices" purpose={<>See what a part has cost from each source over time, and how far today's best price is from the standard cost used in the BOM.</>} can={["Pick a part and compare all of its sources side by side.", "Spot parts whose price is climbing before they hit the budget.", "Record a new quote so the history stays current."]}>
        <p><b>How the numbers work.</b> Trend is the latest price against the oldest one on record for that source. Cost variance is the best current price minus the standard unit cost on the part's revision. A positive variance means the BOM cost is too low.</p>
        <p>Importing supplier quotes under Supply imports adds points here automatically. A newer quote never erases an older one.</p>
      </PageIntro>
      <HiddenCosts />
      {!hidden && (
        <>
          <section className="pane lab">
            <div className="labform">
              <PartSelect value={id} onChange={pick} ids={ids} />
            </div>
            <Kpis items={[
              ["Standard cost", money(st.standard), "On the current revision"],
              ["Best current price", st.best ? money(st.best.latest) : "No price", st.best ? st.best.source : ""],
              ["Cost variance", st.best ? money(st.best.variance) : "n/a", st.variancePct == null ? "" : pct(st.variancePct) + " against standard", st.best && st.best.variance > 0 ? "warn" : ""],
              ["Sources", st.sources, st.sources > 1 ? "Spread " + money(st.spread) : "Single source"],
            ]} />
            <Grid
              heads={["Source", "Manufacturer part", "First price", "Latest price", "Trend", "Low to high", "Lead", "History", "Against standard"]}
              rows={st.series.map((x) => [
                x.source,
                x.mpn,
                money(x.first) + " · " + x.points[0].asOf,
                money(x.latest) + " · " + x.asOf,
                <Tag tone={x.changePct > 5 ? "bad" : x.changePct < -1 ? "ok" : "neutral"}>{pct(x.changePct)}</Tag>,
                money(x.min) + " to " + money(x.max),
                x.lead == null ? "n/a" : x.lead + " wk",
                <Spark points={x.points} />,
                x.variance == null ? "n/a" : money(x.variance),
              ])}
              empty="No price on record for this part."
            />
          </section>
          {can(s, user, "prices") && (
            <section className="pane lab">
              <h2>Record a quote</h2>
              <form
                className="labform"
                key={id}
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = Object.fromEntries(new FormData(e.currentTarget));
                  if (run("operation", { kind: "price", fields: { ...f, item: id } }, "Quote added to the history.") !== undefined) e.currentTarget.reset();
                }}
              >
                <label>Manufacturer part<select name="mpn" required>{mpns.map((m) => <option key={m}>{m}</option>)}</select></label>
                <label>Supplier or source<Input name="source" required list="edge-suppliers" /><datalist id="edge-suppliers">{s.suppliers.map((x) => <option key={x.id} value={x.name} />)}</datalist></label>
                <label>Unit price (USD)<Input name="price" type="number" min="0" step="any" required /></label>
                <label>Lead time (weeks)<Input name="lead" type="number" min="0" /></label>
                <label>Quantity available<Input name="available" type="number" min="0" /></label>
                <label>Quote date<Input name="asOf" type="date" max={today()} defaultValue={today()} required /></label>
                <Button>Add quote</Button>
              </form>
            </section>
          )}
          <section className="pane">
            <h2>Biggest price moves</h2>
            <p className="muted">Across every part you buy, on the source now selected for buying. Effect on plan is the price change times the quantity you still plan to buy.</p>
            <Grid
              heads={["Part", "Description", "Source", "First", "Latest", "Trend", "Planned buy", "Effect on plan"]}
              rows={movers.map((m) => [
                <a href={"#prices/" + m.id} onClick={() => pick(m.id)}>{m.id}</a>,
                m.description,
                m.line.source,
                { money: m.line.first },
                { money: m.line.latest },
                <Tag tone={m.line.changePct > 5 ? "bad" : m.line.changePct < -1 ? "ok" : "neutral"}>{pct(m.line.changePct)}</Tag>,
                m.buy,
                { money: m.effect },
              ])}
            />
          </section>
        </>
      )}
    </>
  );
}

// ---------- 3. Last-time buy ----------

function Ltb({ arg }) {
  const { s, user, run } = useStore();
  const eol = useMemo(() => ltbParts(s), [s]);
  const ids = bought(s);
  const [id, pick] = useState(ids.includes(arg) ? arg : eol.find((x) => !x.ltb.passed)?.id || eol[0]?.id || ids[0]);
  const [input, setInput] = useState(() => s.ltb?.[id]?.inputs || {});
  const [note, setNote] = useState("");
  const plan = useMemo(() => ltbPlan(s, id, input), [s, id, input]);
  const planner = user.role === "Admin" || user.approvalRole === "Supply Chain";
  const set = (k) => (e) => setInput({ ...input, [k]: e.target.value });
  const choose = (v) => {
    pick(v);
    setInput(s.ltb?.[v]?.inputs || {});
  };
  const line = (label, key, help) => [<><b>{label}</b><div className="muted">{help}</div></>, ...plan.scenarios.map((x) => (typeof x[key] === "number" ? fmt(x[key]) : x[key]))];
  return (
    <>
      {heading("Last-time buy", "How much to buy before a part goes away", <Csv name={"last-time-buy-" + id} rows={[["Line", ...plan.scenarios.map((x) => x.name)], ...["plan", "tail", "serviceQty", "yieldQty", "need", "safety", "onHand", "onOrder", "net", "buy", "cash", "excess", "excessValue"].map((k) => [k, ...plan.scenarios.map((x) => x[k])])]} />)}
      <PageIntro id="ltb" purpose={<>When a manufacturer stops making a part, you get one last chance to buy. Buy too little and you cannot build. Buy too much and the money sits on a shelf.</>} can={["Enter how long you still need the part and how fast you use it.", "Compare a cautious, an expected and a high demand case.", "Record the decision so the next planner sees why."]}>
        <p><b>How the numbers work.</b> Total need is the build plan, plus demand after the plan, plus service stock (the percentage or the part's service reserve, whichever is larger), plus yield loss, plus safety stock. Take away stock on hand and open orders. Round the rest up to the supplier's minimum and pack size.</p>
        <p><b>Excess risk</b> is what would be left over if you buy that amount and demand comes in at the conservative level.</p>
      </PageIntro>
      <HiddenCosts />
      <section className="pane">
        <h2>Parts with an end-of-life notice</h2>
        <Grid
          heads={["Part", "Description", "Manufacturer part", "Last buy date", "Days left", "Decision"]}
          rows={eol.map((x) => [
            <a href={"#ltb/" + x.id} onClick={() => choose(x.id)}>{x.id}</a>,
            x.rev?.description,
            x.ltb.mpn,
            x.ltb.date,
            x.ltb.passed ? <Tag tone="bad">Passed</Tag> : <Tag tone={x.ltb.days < 90 ? "warn" : "neutral"}>{x.ltb.days} days</Tag>,
            s.ltb?.[x.id] ? "Buy " + fmt(s.ltb[x.id].buy) + " · " + s.ltb[x.id].scenario + " · " + s.ltb[x.id].by : "Not decided",
          ])}
          empty="No manufacturer has announced an end of life."
        />
      </section>
      <section className="pane lab">
        <h2>Calculator</h2>
        <div className="labform">
          <PartSelect value={id} onChange={choose} ids={ids} />
          <label>Months of demand after the build plan<Input type="number" min="0" max="240" value={input.months ?? plan.inputs.months} onChange={set("months")} /></label>
          <label>Units used per month after the plan<Input type="number" min="0" value={input.monthly ?? plan.inputs.monthly} onChange={set("monthly")} /></label>
          <label>Service and warranty stock (%)<Input type="number" min="0" max="100" value={input.service ?? plan.inputs.service} onChange={set("service")} /></label>
          <label>Manufacturing yield loss (%)<Input type="number" min="0" max="50" value={input.yield ?? plan.inputs.yield} onChange={set("yield")} /></label>
          <label>Conservative demand (× baseline)<Input type="number" min="0" max="10" step="0.05" value={input.low ?? plan.inputs.low} onChange={set("low")} /></label>
          <label>Aggressive demand (× baseline)<Input type="number" min="0" max="10" step="0.05" value={input.high ?? plan.inputs.high} onChange={set("high")} /></label>
        </div>
        <p>
          {plan.deadline ? (
            <><Tag tone={plan.deadline.passed ? "bad" : "warn"}>{plan.deadline.passed ? "Last buy date passed" : "Last buy by " + plan.deadline.date}</Tag>{" "}{plan.deadline.mpn} · </>
          ) : (
            <><Tag>No end-of-life notice</Tag>{" "}</>
          )}
          Unit price {money(plan.price)} · minimum {fmt(plan.moq)} · pack {fmt(plan.pack)} · lead {plan.lead} wk
        </p>
        {plan.faulty && (
          <div className="note bad" role="status">
            <b>{plan.faulty} scraps this part as faulty{plan.scrapDate && " on " + plan.scrapDate}.</b> Units left on the shelf by then are not counted as stock below. Buy more only if the supplier has fixed the fault.
          </div>
        )}
        <Grid
          heads={["", ...plan.scenarios.map((x) => x.name + " (× " + x.mult + ")")]}
          rows={[
            line("Build plan demand", "plan", "What the current build plan needs."),
            line("Demand after the plan", "tail", "Months × units per month × the scenario factor."),
            line("Service and warranty", "serviceQty", plan.serviceReserve ? `Spares kept for repairs: the percentage above or the fixed reserve of ${fmt(plan.serviceReserve)}, whichever is larger.` : "Spares kept for repairs."),
            line("Yield loss", "yieldQty", "Parts lost in manufacturing."),
            line("Safety stock", "safety", "The reserve you never plan to use."),
            line("Usable stock on hand", "onHand", "Already in the warehouse."),
            line("Confirmed incoming", "onOrder", "Open purchase orders."),
            line("Still to buy", "net", "Need + safety − on hand − incoming."),
            [<b>Recommended purchase</b>, ...plan.scenarios.map((x) => <b>{fmt(x.buy)}</b>)],
            [<b>Cash commitment</b>, ...plan.scenarios.map((x) => money(x.cash))],
            [<><b>Excess risk</b><div className="muted">Left over if demand is conservative.</div></>, ...plan.scenarios.map((x) => fmt(x.excess) + " · " + money(x.excessValue))],
          ]}
        />
        {plan.saved && (
          <div className="note quiet">
            <b>Recorded decision:</b> buy {fmt(plan.saved.buy)} ({plan.saved.scenario}, {money(plan.saved.cash)}) by {plan.saved.by} on {localTime(plan.saved.at)}.{plan.saved.note && " “" + plan.saved.note + "”"}
          </div>
        )}
        {planner ? (
          <div className="labform">
            <label className="span2">Why this scenario<Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: baseline, service contract runs to 2029" /></label>
            {plan.scenarios.map((x) => (
              <Button key={x.name} className={x.name === "Baseline" ? "" : "ghost"} onClick={() => run("operation", { kind: "ltbSave", fields: { item: id, inputs: input, scenario: x.name, note } }, "Decision recorded: buy " + fmt(x.buy) + ".")}>
                Record {x.name.toLowerCase()} · {fmt(x.buy)}
              </Button>
            ))}
          </div>
        ) : (
          <p className="muted">Supply Chain or an Admin records the decision. You can still try the numbers.</p>
        )}
      </section>
    </>
  );
}

// ---------- 4. Alternates ----------

const QTONE = { Approved: "ok", Conditional: "warn", Unqualified: "bad" };
const WLABEL = { qualification: "Qualification", availability: "Availability", lead: "Lead time", price: "Price" };

function Alternates({ arg }) {
  const { s, user, run } = useStore();
  const ids = bought(s);
  const short = useMemo(() => steady(() => ids.map((id) => ({ id, p: supplyPosition(s, id) })).filter((x) => x.p.net > 0)), [s]);
  const [id, pick] = useState(ids.includes(arg) ? arg : short.find((x) => x.id === "320-00310")?.id || short[0]?.id || ids[0]);
  const saved = weightsOf(s);
  const [w, setW] = useState(saved);
  const rows = useMemo(() => alternates(s, id, w), [s, id, w]);
  const base = supplyPosition(s, id);
  const total = Object.values(w).reduce((a, b) => a + Number(b || 0), 0) || 1;
  const planner = user.role === "Admin" || user.approvalRole === "Supply Chain";
  const engineer = ["Engineer", "Admin"].includes(user.role);
  const links = (s.alternates || []).filter((x) => x.itemId === id);
  return (
    <>
      {heading("Alternates", "Ranked substitutes for a short or risky part", <Csv name={"alternates-" + id} rows={[["Alternate", "Qualification", "Available", "Unit price", "Lead weeks", "Score", "Qualification pts", "Availability pts", "Lead pts", "Price pts"], ...rows.map((r) => [r.label, r.qualification, r.available ?? "", r.price ?? "", r.lead, r.score, r.parts.qualification, r.parts.availability, r.parts.lead, r.parts.price])]} />)}
      <PageIntro id="alternates" purpose={<>When a part is short or going away, this page ranks what you could use instead, and shows exactly why each option got its score.</>} can={["Pick a short part and read the ranked options.", "Change the weights to match what matters today, for example speed over price.", "Send a conditional option to engineering as a change request."]}>
        <p><b>Two kinds of alternate.</b> Another approved source is the same part number from a different supplier or manufacturer, so no design change is needed. Another part is a different part number that engineering has listed as a possible substitute.</p>
        <p><b>How the score works.</b> Each option gets 0 to 100 points for qualification, availability, lead time and price. The score is the weighted average. The four numbers are shown next to every score.</p>
      </PageIntro>
      <HiddenCosts />
      <section className="pane lab">
        <div className="labform">
          <PartSelect value={id} onChange={pick} ids={ids} label="Part to replace" />
        </div>
        <p>
          Now buying from <b>{base.offer?.supplier?.name || "no listed source"}</b> at {money(base.offer?.unitPrice ?? currentRev(s, id)?.cost)} · lead {base.lead} wk ·{" "}
          {base.net > 0 ? <Tag tone="bad">Short {fmt(base.net)}</Tag> : <Tag tone="ok">Not short</Tag>}
        </p>
        <Grid
          heads={["Rank", "Alternate", "Qualification", "Available", "Unit price", "Lead time", "Score", "Why this score", "Saving on plan", "Next step"]}
          rows={rows.map((r, i) => [
            i + 1,
            <>{r.kind === "part" ? <Part id={r.itemId} /> : r.mpn}<div className="muted">{r.kind === "part" ? currentRev(s, r.itemId)?.description : r.supplier} · {r.kind === "part" ? "another part" : "another approved source"}</div></>,
            <><Tag tone={QTONE[r.qualification]}>{r.qualification}</Tag><div className="muted">{r.why}</div></>,
            r.available == null ? "Unknown" : fmt(r.available),
            money(r.price),
            r.lead + " wk",
            <b className="edge-score">{r.score}</b>,
            <div className="edge-parts">{Object.keys(WLABEL).map((k) => (
              <div key={k} title={WLABEL[k] + ": " + r.parts[k] + " points × weight " + w[k]}>
                <span>{WLABEL[k]}</span><i><b style={{ width: r.parts[k] + "%" }} /></i><em>{r.parts[k]}</em>
              </div>
            ))}</div>,
            r.saving == null ? "n/a" : money(r.saving),
            r.needsApproval ? (
              <a className="btn ghost small" href="#new-ecr" onClick={() => sessionStorage.setItem("plm-new-affected", id)}>Needs engineering approval · raise ECR</a>
            ) : (
              <a href={"#scenario/" + id}>Compare in What-if</a>
            ),
          ])}
          empty="No alternate is listed for this part. An engineer can add one below."
        />
      </section>
      <section className="pane lab">
        <h2>Scoring weights</h2>
        <p className="muted">Score = (qualification × {w.qualification} + availability × {w.availability} + lead time × {w.lead} + price × {w.price}) ÷ {total}. Change a weight to see the ranking move. Saving makes it the default for everyone.</p>
        <div className="labform">
          {Object.keys(WLABEL).map((k) => (
            <label key={k}>{WLABEL[k]} · {Math.round((100 * Number(w[k] || 0)) / total)}%<Input type="number" min="0" max="100" value={w[k]} onChange={(e) => setW({ ...w, [k]: Number(e.target.value) })} /></label>
          ))}
          <Button variant="outline" className="ghost" onClick={() => setW({ ...ALT_WEIGHTS })}>Reset to standard</Button>
          {planner && <Button onClick={() => run("operation", { kind: "altWeights", fields: w }, "Weights saved for everyone.")}>Save weights</Button>}
        </div>
        <ul className="muted">
          <li>Qualification: Approved 100, Conditional 60, Unqualified 20.</li>
          <li>Availability: free stock or quoted stock against the shortage. Unknown stock scores 50.</li>
          <li>Lead time: 0 weeks scores 100 and 26 weeks or more scores 0.</li>
          <li>Price: the same price or cheaper scores 100. A price 25% higher scores 80.</li>
        </ul>
      </section>
      <section className="pane lab">
        <h2>Substitute parts listed by engineering</h2>
        <Grid
          heads={["Substitute", "Status", "Note", ""]}
          rows={links.map((x) => [<Part id={x.altItemId} />, <Tag tone={QTONE[x.status]}>{x.status}</Tag>, x.note, engineer ? <Button variant="outline" size="sm" className="ghost small" onClick={() => run("operation", { kind: "alternate", fields: { remove: x.id } }, "Substitute removed.")}>Remove</Button> : ""])}
          empty="None listed for this part."
        />
        {engineer ? (
          <form className="labform" key={id} onSubmit={(e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.currentTarget)); if (run("operation", { kind: "alternate", fields: { ...f, item: id } }, "Substitute listed.") !== undefined) e.currentTarget.reset(); }}>
            <label>Substitute part<select name="alt" required>{ids.filter((x) => x !== id).map((x) => <option key={x} value={x}>{x} · {currentRev(s, x)?.description}</option>)}</select></label>
            <label>Qualification<select name="status"><option>Conditional</option><option>Approved</option><option>Unqualified</option></select></label>
            <label className="span2">Note<Input name="note" placeholder="What still has to be checked" /></label>
            <Button>List substitute</Button>
          </form>
        ) : (
          <p className="muted">An Engineer or Admin decides which parts may substitute for another.</p>
        )}
      </section>
    </>
  );
}

// ---------- 6. Bulk edit ----------

function Bulk() {
  const { s, user, run } = useStore();
  const [dataset, setDataset] = useState("parts");
  const [edits, setEdits] = useState({});
  const [filter, setFilter] = useState("");
  const [paste, setPaste] = useState("");
  const [read, setRead] = useState(null);
  const spec = DATASETS[dataset];
  const rows = useMemo(() => bulkRows(s, dataset), [s, dataset]);
  const shown = rows.filter((r) => !filter || (r.id + " " + r.description).toLowerCase().includes(filter.toLowerCase())).slice(0, 60);
  const preview = useMemo(() => previewBulk(s, dataset, edits), [s, dataset, edits]);
  const allowed = can(s, user, "bulk") && (dataset === "parts" ? ["Engineer", "Admin"].includes(user.role) : user.role === "Admin" || user.approvalRole === "Supply Chain");
  const change = (id, field, value) => setEdits({ ...edits, [id]: { ...(edits[id] || {}), [field]: value } });
  const swap = (d) => { setDataset(d); setEdits({}); setRead(null); setPaste(""); };
  const last = s.bulkUndo;
  return (
    <>
      {heading("Bulk edit", "Change many rows in one step, with a preview and an undo", <Csv name={"bulk-" + dataset} label="↓ Export these rows" rows={[["Part number", ...spec.fields.map((f) => f[1])], ...rows.map((r) => [r.id, ...spec.fields.map((f) => r.values[f[0]])])]} />)}
      <PageIntro id="bulk" purpose={<>Edit a whole list at once, the way you would in a spreadsheet. Nothing is saved until you have seen the list of changes.</>} can={["Type straight into the grid, or paste rows copied from a spreadsheet.", "Read the preview: every cell that will change, with its old and new value.", "Apply all of it in one step, and undo it in one step if it was wrong."]}>
        <p><b>Pasting.</b> Keep the heading line. Column names do not have to match exactly: “Part No”, “PN” and “Item” are all read as the part number, and “Std Cost” as unit cost. Unknown columns are ignored and listed.</p>
        <p><b>Safety.</b> If one row is wrong, nothing is saved. A released part stays locked: add it to a Draft ECO first.</p>
      </PageIntro>
      {last && (
        <div className="note">
          <b>Last bulk edit:</b> {last.changes.length} cells in {DATASETS[last.dataset].label.toLowerCase()} by {last.by} on {localTime(last.at)}.{" "}
          <Button variant="outline" size="sm" className="ghost small" onClick={() => run("operation", { kind: "bulkUndo" }, "Bulk edit undone.")}>Undo it</Button>
        </div>
      )}
      <section className="pane lab">
        <div className="inline">
          {Object.entries(DATASETS).map(([k, d]) => (
            <Button key={k} className={k === dataset ? "" : "ghost"} onClick={() => swap(k)}>{d.label}</Button>
          ))}
          <Input aria-label="Filter rows" placeholder="Filter by number or description" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        <p className="muted">{spec.help} {rows.length} rows{rows.length > shown.length ? ", showing " + shown.length + ". Filter to see others." : "."}</p>
        {!allowed && <p className="note quiet">{dataset === "parts" ? "An Engineer or Admin edits part details." : "Supply Chain or an Admin edits inventory."} You can look, but not save.</p>}
        <div tabIndex={0} role="group" aria-label="Scrollable table" className="gridscroll">
          <table className="edge-sheet">
            <thead><tr><th>Part number</th><th>Description</th>{spec.fields.filter((f) => !(dataset === "parts" && f[0] === "description")).map((f) => <th key={f[0]}>{f[1]}</th>)}</tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id}>
                  <td><Part id={r.id} /><div className="muted">{r.note}</div></td>
                  <td>
                    {dataset === "parts" ? (
                      <Input aria-label={"Description of " + r.id} className={edits[r.id]?.description !== undefined && edits[r.id].description !== r.values.description ? "changed" : ""} value={edits[r.id]?.description ?? r.values.description} onChange={(e) => change(r.id, "description", e.target.value)} />
                    ) : r.description}
                  </td>
                  {spec.fields.filter((f) => !(dataset === "parts" && f[0] === "description")).map(([field, label, kind]) => {
                    const v = edits[r.id]?.[field] ?? r.values[field];
                    const dirty = edits[r.id]?.[field] !== undefined && String(edits[r.id][field]) !== String(r.values[field]);
                    return (
                      <td key={field}>
                        {kind === "lifecycle" ? (
                          <select aria-label={label + " of " + r.id} className={dirty ? "changed" : ""} value={v} onChange={(e) => change(r.id, field, e.target.value)}>{LIFECYCLES.map((l) => <option key={l}>{l}</option>)}</select>
                        ) : (
                          <Input aria-label={label + " of " + r.id} className={dirty ? "changed" : ""} inputMode="decimal" value={v ?? ""} onChange={(e) => change(r.id, field, e.target.value)} />
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {!shown.length && <p className="blank">{dataset === "parts" ? "No part is editable right now. Create a part, or add one to a Draft ECO." : "No rows match."}</p>}
        </div>
      </section>
      <section className="pane lab">
        <h2>Or paste rows from a spreadsheet</h2>
        <textarea aria-label="Pasted rows" rows="5" style={{ width: "100%" }} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={"Part No\t" + spec.fields.map((f) => f[1]).join("\t") + "\n" + (rows[0]?.id || "340-00501") + "\t…"} />
        <div className="inline">
          <Button variant="outline" className="ghost" disabled={!paste.trim()} onClick={() => { const r = parsePaste(s, dataset, paste); setRead(r); if (!r.errors.length) setEdits({ ...edits, ...r.edits }); }}>Read pasted rows</Button>
        </div>
        {read && (
          <div className={"note " + (read.errors.length ? "bad" : "quiet")}>
            {read.errors.length ? <><b>Nothing was read.</b> {read.errors.join(" ")}</> : <><b>{Object.keys(read.edits).length} rows read.</b> Check the preview below.</>}
            {read.notes.length > 0 && <div>Columns: {read.notes.join(" · ")}</div>}
          </div>
        )}
      </section>
      <section className="pane">
        <h2>Preview <span className="h-sub">{preview.changes.length} cells will change</span></h2>
        {preview.errors.length > 0 && <div className="note bad"><b>Fix these first. Nothing can be saved while a row is wrong.</b><ul>{preview.errors.map((e) => <li key={e}>{e}</li>)}</ul></div>}
        <Grid heads={["Part", "Field", "Now", "Becomes"]} rows={preview.changes.slice(0, 200).map((c) => [<Part id={c.id} />, c.label, String(c.before), <b>{String(c.after)}</b>])} empty="No change yet. Edit a cell or paste rows." />
        <div className="inline">
          <Button className="go" disabled={!allowed || !preview.changes.length || preview.errors.length > 0} onClick={() => { if (run("operation", { kind: "bulk", fields: { dataset, edits } }, preview.changes.length + " cells saved. You can undo this bulk edit.") !== undefined) { setEdits({}); setRead(null); setPaste(""); } }}>
            Apply {preview.changes.length} changes
          </Button>
          <Button variant="outline" className="ghost" disabled={!Object.keys(edits).length} onClick={() => { setEdits({}); setRead(null); }}>Discard edits</Button>
        </div>
      </section>
    </>
  );
}

// ---------- 5. Permissions ----------

function Access() {
  const [account,selectAccount]=useState("")
  const { s, user, run } = useStore();
  const admin = user.role === "Admin";
  const products = s.items.filter((i) => !isPurchased(s, i.id) && i.category !== "Document" && i.category !== "Software");
  const [item, setItem] = useState(products[0]?.id);
  const [people, setPeople] = useState([]);
  useEffect(() => setPeople(s.access?.restricted?.[item] || []), [item, s]);
  const restricted = Object.entries(s.access?.restricted || {});
  return (
    <>
      {heading("Permissions", "Who can see and do what")}<Sessions/>
      <PageIntro id="access" purpose={<>One table decides what each role may see and do. The same rules apply on screen, in exports, in the API and for AI assistants.</>} can={["Read what your own role allows.", "As an Admin, change a level with one click.", "Restrict a product so only named people can open its BOM, files and cost."]}>
        <p><b>Cost levels.</b> Full shows supplier prices and quotes. Limited shows only the standard unit cost. None hides all cost.</p>
        <p><b>Where it is enforced.</b> In team mode the server removes hidden data before it leaves the server, so it never reaches the browser. In this standalone demo the same filter runs in the browser, which shows the behaviour but is not a security boundary.</p>
      </PageIntro>
      <div className="note quiet">
        You are <b>{user.name}</b>, role <b>{roleOf(user)}</b>. Costs: <b>{level(s, user, "costs")}</b>.{" "}
        {CAPS.filter(c=>c[0]!=="costs").filter((c) => can(s, user, c[0])).map((c) => c[1].toLowerCase()).join(" · ") || "No extra capabilities."}
      </div>
      <section className="pane">
        {admin&&<><h2>Individual access limits</h2>
        <p className="muted">A personal limit can reduce access. The role always sets the maximum.</p>
        <select aria-label="Account for access limits" value={account} onChange={e=>selectAccount(e.target.value)}><option value="">Select a person</option>{s.users.filter(u=>u.role!=="Admin").map(u=><option key={u.id} value={u.id}>{u.name} · {roleOf(u)}</option>)}</select>
        {account&&<table><thead><tr><th>Capability</th><th>Limit</th><th>Effective</th></tr></thead><tbody>{CAPS.map(([cap,label,levels])=><tr key={cap}><td>{label}</td><td><select aria-label={"Personal limit "+label} value={s.access?.limits?.[account]?.[cap]||"inherit"} onChange={e=>run("operation",{kind:"access",fields:{userId:account,cap,level:e.target.value}},"Access limit updated.")}>{["inherit",...levels].map(v=><option key={v}>{v}</option>)}</select></td><td>{level(s,s.users.find(u=>u.id===account),cap)}</td></tr>)}</tbody></table>}</>}
        <h2>Role matrix</h2>
        <div tabIndex={0} role="group" aria-label="Scrollable table" className="gridscroll">
          <table className="edge-matrix">
            <thead><tr><th>Capability</th>{ROLES.map((r) => <th key={r}>{r}</th>)}</tr></thead>
            <tbody>
              {CAPS.map(([cap, label, levels, help]) => (
                <tr key={cap}>
                  <th>{label}<div className="muted">{help}</div></th>
                  {ROLES.map((role) => {
                    const v = level(s, { role: ROLES.slice(1, 4).includes(role) ? "Approver" : role, approvalRole: role }, cap);
                    return (
                      <td key={role}>
                        {admin && role !== "Admin" ? (
                          <select aria-label={label + " for " + role} value={v} onChange={(e) => run("operation", { kind: "access", fields: { role, cap, level: e.target.value } }, role + ": " + label.toLowerCase() + " is now " + e.target.value + ".")}>{levels.map((l) => <option key={l}>{l}</option>)}</select>
                        ) : (
                          <Tag tone={["full", "yes"].includes(v) ? "ok" : v === "limited" ? "warn" : "neutral"}>{v}</Tag>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
              {FIXED.map(([label, roles]) => (
                <tr key={label} className="fixed">
                  <th>{label}<div className="muted">Built into the workflow. Not changeable here.</div></th>
                  {ROLES.map((r) => <td key={r}>{roles.includes(r) ? <Tag tone="ok">yes</Tag> : <span className="muted">no</span>}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!admin && <p className="muted">Only an Admin can change the matrix.</p>}
      </section>
      <section className="pane lab">
        <h2>Restricted products</h2>
        <p className="muted">A restricted product hides its BOM, files, attributes and cost from everyone not on its list. Admins always have access.</p>
        <Grid heads={["Product", "Who can open it", ""]} rows={restricted.map(([id, list]) => [<Part id={id} />, list.map((u) => s.users.find((x) => x.id === u)?.name).join(", ") || "Admin only", admin ? <Button variant="outline" size="sm" className="ghost small" onClick={() => run("operation", { kind: "restrict", fields: { item: id, open: true } }, id + " is open to all staff again.")}>Open to all</Button> : ""])} empty="No product is restricted. Everyone on staff can open every product." />
        {admin && (
          <div className="labform">
            <label>Product<select value={item} onChange={(e) => setItem(e.target.value)}>{products.map((i) => <option key={i.id} value={i.id}>{i.id} · {currentRev(s, i.id)?.description}</option>)}</select></label>
            <fieldset className="span2"><legend>People who may open it</legend>
              {s.users.filter((u) => u.role !== "Admin").map((u) => (
                <label key={u.id} className="check"><input type="checkbox" checked={people.includes(u.id)} onChange={(e) => setPeople(e.target.checked ? [...people, u.id] : people.filter((x) => x !== u.id))} /> {u.name} · {roleOf(u)}</label>
              ))}
            </fieldset>
            <Button onClick={() => run("operation", { kind: "restrict", fields: { item, users: people } }, item + " is restricted.")}>Restrict this product</Button>
          </div>
        )}
      </section>
      <People />
      <section className="pane">
        <h2>Separate accounts</h2>
        <p>In team mode every person signs in with their own account, and suppliers see only requests assigned to their company. Admins add people and issue or disable access under <a href="#audit">Activity &amp; backup</a>. The hosted option uses company sign-in with a second factor. This standalone demo has no sign-in: the person switch in the top bar stands in for it.</p>
      </section>
    </>
  );
}

function People() {
  const { s, user, run } = useStore();
  const admin = user.role === "Admin";
  const [edit, setEdit] = useState(null);
  const localTeam = !!window.team && !window.team.iap && !window.team.directory;
  const save = (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    if (run("operation", { kind: "person", fields: { ...f, id: edit?.id, disabled: f.disabled === "on" } }, edit?.id ? "Person updated." : "Person added.") !== undefined) setEdit(null);
  };
  return (
    <section className="pane lab">
      <h2>People</h2>
      <p className="muted">
        Each person has one role. {window.team?.directory ? <>When someone signs in, Boxy matches the id from your company directory to this list. Someone who is not listed here, or is disabled, cannot get in.</> : <>With Google sign-in, Boxy matches the email of the signed-in Google account to this list.
        Someone who can sign in to Google but is not listed here, or is disabled, sees a “no role yet” page and nothing else.</>}
      </p>
      <Grid
        heads={["Name", "Email", "Role", "Status", ""]}
        rows={s.users.map((u) => [u.name, u.email || <span className="muted">not set</span>, roleOf(u), u.disabled ? <Tag tone="bad">Disabled</Tag> : <Tag tone="ok">Active</Tag>, u.scim ? <span className="muted">Company directory</span> : admin && !localTeam ? <Button variant="outline" size="sm" className="ghost small" onClick={() => setEdit(u)}>Edit</Button> : ""])}
      />
      {window.team?.directory && <Directory />}
      {localTeam ? (
        <p className="muted">In local team mode, people and access codes are managed under <a href="#audit">Activity &amp; backup</a>.</p>
      ) : admin ? (
        <form className="labform" key={edit?.id || "new"} onSubmit={save}>
          <label>Name<Input name="name" required defaultValue={edit?.name || ""} /></label>
          <label>Work email (the Google account)<Input name="email" type="email" defaultValue={edit?.email || ""} placeholder="person@example.com" /></label>
          <label>Role<select name="role" defaultValue={edit ? roleOf(edit) : "Viewer"}>{[...ROLES, ...(s.departments || []).map((d) => d.name)].map((r) => <option key={r}>{r}</option>)}</select></label>
          <label>Job title<Input name="title" defaultValue={edit?.title || ""} /></label>
          {window.team?.directory && <label>Directory id (how they sign in)<Input name="externalId" defaultValue={edit?.externalId || ""} placeholder="Copy it from the company sign-in system" /></label>}
          {edit?.id && <label className="check"><input type="checkbox" name="disabled" defaultChecked={!!edit.disabled} /> Disabled (cannot sign in)</label>}
          <Button>{edit?.id ? "Save " + edit.name : "Add person"}</Button>
          {edit && <Button variant="outline" type="button" className="ghost" onClick={() => setEdit(null)}>Cancel</Button>}
        </form>
      ) : (
        <p className="muted">Only an Admin adds people or changes roles.</p>
      )}
    </section>
  );
}

// ---------- 8. API, MCP, webhooks, integration monitor ----------

async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function Connect() {
  const { s, user, run, notify } = useStore();
  const admin = can(s, user, "api");
  const [path, setPath] = useState("/api/v1/inventory?short=1");
  const [out, setOut] = useState(null);
  const [fresh, setFresh] = useState(null);
  const [live, setLive] = useState(null);
  const team = !!window.team;
  const origin = team ? location.origin : "http://127.0.0.1:4179";
  const load = (body = {}) =>
    fetch("/integrations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then((r) => r.json())
      .then(setLive)
      .catch(() => setLive({ error: "Could not reach the team server." }));
  useEffect(() => { if (team) load(); }, []);
  const history = useMemo(() => syncHistory(s), [s]);
  const flag = (on, label) => (on ? <Tag tone="ok">{label || "Connected"}</Tag> : <Tag>Off</Tag>);
  const makeToken = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    const raw = "lat_" + [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const hash = await sha256(raw);
    if (run("operation", { kind: "apiToken", fields: { name: f.name, userId: f.userId, access: f.access, hash } }, "Token created. Copy it now.") !== undefined) setFresh(raw);
  };
  return (
    <>
      {heading("API & integrations", "Let other systems and AI assistants work with Boxy, under the same permissions as people")}
      <PageIntro id="connect" purpose={<>Other tools can read Boxy and prepare changes through a web API, AI assistants can ask it questions through MCP, and Boxy can tell other systems when something changes.</>} can={["Try any API address and read the answer.", "Check a write request without saving it.", "As an Admin, create an access token that acts with one person's permissions.", "Add a webhook, and watch the status of every connection."]}>
        <p><b>Read or write.</b> A token can only look, unless an Admin lets it write. A write follows the same rules as the screens, and no token can approve or release. AI assistants connected through MCP can only look. Every answer passes the same permission filter as the screen, so a token for a Quality user cannot read supplier prices.</p>
        <p><b>Needs team mode.</b> Tokens, webhooks and live status work when the team server is running. The explorer below works anywhere, because it runs the same code in your browser.</p>
      </PageIntro>
      {!team && <div className="note quiet"><b>Standalone demo.</b> There is no server here, so nothing outside this browser can call the API. Start team mode (Start Team.command) to use tokens, MCP and webhooks.</div>}
      <section className="pane lab">
        <h2>REST API explorer</h2>
        <form className="inline" onSubmit={(e) => { e.preventDefault(); setOut(api(s, user, "GET", path)); }}>
          <span className="muted">GET</span>
          <Input aria-label="API address" style={{ flex: 1 }} value={path} onChange={(e) => setPath(e.target.value)} />
          <Button>Send as {user.name}</Button>
        </form>
        <div className="inline">
          {["/api/v1/items?q=VRM", "/api/v1/items/200-00021/bom?flat=1", "/api/v1/inventory?short=1", "/api/v1/items/320-00310/alternates", "/api/v1/items/320-00310/last-time-buy", "/api/v1/changes?type=ECO", "/api/v1/items/320-00310/price-history"].map((p) => (
            <Button variant="outline" size="sm" key={p} className="ghost small" onClick={() => { setPath(p); setOut(api(s, user, "GET", p)); }}>{p.replace("/api/v1", "")}</Button>
          ))}
        </div>
        {out && <><p><Tag tone={out.status === 200 ? "ok" : "bad"}>{out.status}</Tag> {Array.isArray(out.body.data) ? out.body.data.length + " rows" : ""}</p><pre className="edge-json">{JSON.stringify(out.body, null, 1).slice(0, 6000)}</pre></>}
        <details>
          <summary>All {ROUTES.length} addresses</summary>
          <Grid heads={["Address", "What it returns"]} rows={ROUTES.map(([r, about]) => [<code>{r}</code>, about])} />
          <p className="muted">From another tool: <code>curl -H "Authorization: Bearer YOUR_TOKEN" {origin}/api/v1/inventory?short=1</code></p>
        </details>
      </section>
      <WriteApi origin={origin} />
      <section className="pane lab">
        <h2>Access tokens</h2>
        <p className="muted">A token lets a program sign in. It sees exactly what the chosen person may see. The token is shown once and only its fingerprint is stored. It stops working after 90 days.</p>
        <Grid heads={["Name", "May", "Acts as", "Created", "Expires", "Last used", ""]} rows={(s.apiTokens || []).map((t) => [t.name, t.access === "write" ? <Tag tone="warn">Read and write</Tag> : "Read", (() => { const u = s.users.find((x) => x.id === t.userId); return u ? u.name + " · " + roleOf(u) : t.userId; })(), localTime(t.created), t.expires ? (Date.parse(t.expires) < Date.now() ? <Tag tone="bad">Expired</Tag> : t.expires.slice(0, 10)) : "Never", live?.tokens?.[t.id] ? localTime(live.tokens[t.id]) : team ? "Never" : "n/a", admin ? <Button variant="outline" size="sm" className="ghost small" onClick={() => run("operation", { kind: "apiToken", fields: { revoke: t.id } }, "Token revoked.")}>Revoke</Button> : ""])} empty="No token yet." />
        {fresh && <div className="note"><b>Copy this token now. It will not be shown again.</b><pre className="edge-json">{fresh}</pre><Button variant="outline" size="sm" className="ghost small" onClick={() => { navigator.clipboard?.writeText(fresh); notify("Token copied."); }}>Copy</Button> <Button variant="outline" size="sm" className="ghost small" onClick={() => setFresh(null)}>Done</Button></div>}
        {admin ? (
          <form className="labform" onSubmit={makeToken}>
            <label>Name<Input name="name" required placeholder="For example: planning dashboard" /></label>
            <label>Acts with the permissions of<select name="userId">{s.users.map((u) => <option key={u.id} value={u.id}>{u.name} · {roleOf(u)}</option>)}</select></label>
            <label>May<select name="access"><option value="read">Read only</option><option value="write">Read and write</option></select></label>
            <Button>Create token</Button>
          </form>
        ) : <p className="muted">Only an Admin creates tokens.</p>}
      </section>
      <section className="pane">
        <h2>AI assistants (MCP)</h2>
        <p>MCP is a standard way for an AI assistant to use a tool. Point an assistant at <code>{origin}/mcp</code> with a token, and it can answer questions from live Boxy data.</p>
        <Grid heads={["Tool", "What the assistant can do with it"]} rows={TOOLS.map((t) => [<code>{t.name}</code>, t.description])} />
        <p className="muted">Example for Claude Code: <code>claude mcp add --transport http boxy {origin}/mcp --header "Authorization: Bearer YOUR_TOKEN"</code></p>
      </section>
      <section className="pane lab">
        <h2>Webhooks</h2>
        <p className="muted">A webhook sends a short message to another system when something happens here. Deliveries are signed when BOXY_WEBHOOK_SECRET is set on the server.</p>
        <Grid heads={["Address", "Events", "Added", ""]} rows={(s.webhooks || []).map((w) => [w.url, w.events.join(", "), localTime(w.created) + " · " + w.by, admin ? <Button variant="outline" size="sm" className="ghost small" onClick={() => run("operation", { kind: "webhook", fields: { remove: w.id } }, "Webhook removed.")}>Remove</Button> : ""])} empty="No webhook yet." />
        {admin && (
          <form className="labform" onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); if (run("operation", { kind: "webhook", fields: { url: fd.get("url"), events: fd.getAll("event") } }, "Webhook added.") !== undefined) e.currentTarget.reset(); }}>
            <label className="span2">Address<Input name="url" type="url" required placeholder="https://example.com/boxy-events" /></label>
            <fieldset className="span2"><legend>Send when</legend>{EVENTS.map((ev) => <label key={ev} className="check"><input type="checkbox" name="event" value={ev} /> {ev}</label>)}</fieldset>
            <Button>Add webhook</Button>
          </form>
        )}
      </section>
      <section className="pane">
        <h2>Integration monitor</h2>
        <Grid
          heads={["Connection", "Status", "Notes"]}
          rows={[
            ["REST API and MCP", flag(team && (s.apiTokens || []).length > 0, (s.apiTokens || []).length + " tokens"), team ? "Served by the team server" : "Needs team mode"],
            ["Webhooks", flag(team && (s.webhooks || []).length > 0, (s.webhooks || []).length + " active"), live?.signed ? "Deliveries are signed" : "Unsigned until a secret is set"],
            ["ERP", flag(window.team?.erp, window.team?.sandbox ? "Sandbox" : "Gateway"), <a href="#erp">Open the ERP page to send or retry a release</a>],
            ["DigiKey", flag(window.team?.digikey, "Every " + (window.team?.marketHours || "?") + " h"), "Lifecycle and stock by manufacturer part"],
            ["Market gateway", flag(window.team?.market), "Quote refresh"],
            ["AI summary gateway", flag(window.team?.ai), "Optional model summaries in Ask Boxy"],
            ["AI change agent", flag((window.team?.agent?.mode || "off") !== "off", window.team?.agent?.mode === "claude" ? "Claude" : "Practice"), <a href="#agent">Draft an ECR from a supplier notice</a>],
            ["Company sign-in", flag(window.team?.sso, "SSO with MFA"), team ? "" : "Hosted option"],
          ]}
        />
        <h3>Synchronisation history</h3>
        <Grid heads={["When", "System", "What", "By", "Result", ""]} rows={history.slice(0, 40).map((h) => [localTime(h.at), h.system, h.what, h.by, <><Tag tone={h.ok ? "ok" : "bad"}>{h.ok ? "OK" : "Check"}</Tag> {h.result}</>, h.retry ? <a href={h.retry}>Retry</a> : ""])} empty="No import or transfer has run yet." />
        {team && (
          <>
            <h3>Webhook deliveries <Button variant="outline" size="sm" className="ghost small" onClick={() => load()}>Refresh</Button></h3>
            {live?.error ? <p className="note bad">{live.error}</p> : (
              <Grid heads={["When", "Event", "Address", "Result", "Attempts", ""]} rows={(live?.deliveries || []).map((d) => [localTime(d.at), d.event, d.url, <Tag tone={d.ok ? "ok" : "bad"}>{d.status}</Tag>, d.attempts, !d.ok && admin ? <Button variant="outline" size="sm" className="ghost small" onClick={() => load({ retry: d.id })}>Retry</Button> : ""])} empty="No delivery since the server started." />
            )}
          </>
        )}
      </section>
    </>
  );
}

// ---------- 7. Audit trail ----------

const show = (v) => (v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v)).slice(0, 160);

function Trail() {
  const { s, user } = useStore();
  const [q, setQ] = useState("");
  const [who, setWho] = useState("");
  const [from, setFrom] = useState("");
  const allowed = can(s, user, "audit");
  const rows = useMemo(() => s.audit.flatMap((e) => {
    const base = [localTime(e.at), e.user, e.action, e.target || ""];
    return (e.delta?.length ? e.delta : [{}]).map((d) => ({ e, cells: [...base, d.table ? d.table + " " + d.id : "", d.field || "", show(d.before), show(d.after)] }));
  }), [s]);
  const shown = rows.filter(({ e, cells }) => (!who || e.user === who) && (!from || String(e.at).slice(0, 10) >= from) && (!q || cells.join(" ").toLowerCase().includes(q.toLowerCase())));
  const approvals = useMemo(() => s.changes.flatMap((c) => [
    ...(c.approvals || []).filter((a) => a.decision).map((a) => [c.id, c.title, a.role + " approval", a.decision, a.by, localTime(a.at), a.comment || ""]),
    ...(c.finance ? [[c.id, c.title, "Financial sign-off", "Signed", c.finance.by, localTime(c.finance.at), (c.finance.note || "") + (c.finance.totals ? " · exposure " + money(c.finance.totals.exposure) : "")]] : []),
  ]), [s]);
  const heads = ["When", "Person", "Action", "Record", "Row changed", "Field", "Before", "After"];
  const aHeads = ["Change", "Title", "Step", "Decision", "By", "When", "Comment"];
  return (
    <>
      {heading("Audit trail", "Every change with its before and after value, and every approval", allowed && <Csv name="audit-trail" rows={[heads, ...shown.map((r) => r.cells)]} />)}
      <PageIntro id="trail" purpose={<>A searchable record of who changed what, when, and what the value was before. Use it to answer “why is this number different from last week?”</>} can={["Search by part, change number, person or field.", "Read the old and the new value side by side.", "Export the result, or the full approval history, as a spreadsheet."]}>
        <p>One action can change several fields, so it can fill several rows. Uploaded file contents are never copied into the trail.</p>
      </PageIntro>
      <section className="pane lab">
        <div className="labform">
          <label>Search<Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="For example 320-00310, ECO-0006, cost" /></label>
          <label>Person<select value={who} onChange={(e) => setWho(e.target.value)}><option value="">Everyone</option>{[...new Set(s.audit.map((e) => e.user))].map((u) => <option key={u}>{u}</option>)}</select></label>
          <label>From date<Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        </div>
        <p className="muted">{shown.length} rows{shown.length > 300 ? ", showing the newest 300. Export for all." : "."}</p>
        <Grid heads={heads} rows={shown.slice(0, 300).map((r) => r.cells)} empty="No activity matches." />
      </section>
      <section className="pane">
        <div className="heading"><h2>Approval history</h2>{allowed && <Csv name="approval-history" rows={[aHeads, ...approvals]} />}</div>
        <Grid heads={aHeads} rows={approvals} empty="No decision recorded yet." />
        {!allowed && <p className="muted">Your role can read the trail but not export it.</p>}
      </section>
    </>
  );
}

// ---------- 9. Ask Boxy: cross-module answers ----------

export function InsightAnswer({ data }) {
  return (
    <>
      <h2>{data.title}</h2>
      <p><b>{data.summary}</b></p>
      <Grid heads={data.heads} rows={data.rows} empty="No matching records." />
      <div className="note quiet"><b>How this was worked out.</b> {data.note}</div>
    </>
  );
}

// ---------- 10. Follow-through: triage, fast-track, kept approvals ----------

export function ChangeExtras({ c }) {
  const { s, user, run } = useStore();
  const [reason, setReason] = useState("");
  const [dup, setDup] = useState("");
  const eng = canEdit(user);
  const kept = (c.approvals || []).filter((a) => a.carried);
  const triage = c.type === "ECR" && c.status === "Submitted" && !c.triage;
  const send = (fields, ok) => run("operation", { kind: "triage", id: c.id, fields }, ok);
  return (
    <>
      {c.triage && (
        <div className="note quiet"><b>Triage:</b> {c.triage.decision} by {c.triage.by} on {localTime(c.triage.at)}.{c.triage.reason && " “" + c.triage.reason + "”"}</div>
      )}
      {triage && (
        <section className="card lab">
          <h2>Triage this request <span className="h-sub">decide before it joins the engineering queue</span></h2>
          <p className="muted">Accept it to take ownership, reject it with a reason, or close it as a repeat of another change. The requester sees the outcome here.</p>
          {eng ? (
            <div className="labform">
              <Button onClick={() => send({ decision: "accept" }, "Accepted. You own this request.")}>Accept and own it</Button>
              <label>Reason for rejecting<Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: already fixed in Rev C" /></label>
              <Button variant="outline" className="ghost" onClick={() => send({ decision: "reject", reason }, "Request rejected and closed.")}>Reject</Button>
              <label>Repeats this change<select value={dup} onChange={(e) => setDup(e.target.value)}><option value="">Choose…</option>{s.changes.filter((x) => x.id !== c.id && !["Cancelled"].includes(x.status)).map((x) => <option key={x.id} value={x.id}>{x.id} · {x.title}</option>)}</select></label>
              <Button variant="outline" className="ghost" onClick={() => send({ decision: "duplicate", duplicateOf: dup }, "Closed as a duplicate.")}>Close as duplicate</Button>
            </div>
          ) : (
            <p className="muted">An Engineer or Admin triages requests.</p>
          )}
        </section>
      )}
      {c.type === "ECO" && (c.status === "Draft" || c.urgent) && (
        <section className="card lab">
          <h2>Fast-track {c.urgent && <Tag tone="warn">Urgent</Tag>} <span className="h-sub">for a safety or line-down fix</span></h2>
          <p className="muted">A fast-track ECO is approved by Engineering and Supply Chain only. Quality reviews it within five days after release, through a task Boxy creates. The financial sign-off still applies.</p>
          {c.urgent && <p><b>Reason on record:</b> {c.urgentReason}</p>}
          {c.status === "Draft" && eng && (
            <div className="labform">
              {!c.urgent && <label className="span2">Why can this not wait for the normal route?<Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="At least 10 characters" /></label>}
              <Button className={c.urgent ? "ghost" : ""} onClick={() => run("operation", { kind: "urgent", id: c.id, fields: { on: !c.urgent, reason } }, c.urgent ? "Back on the normal route." : "Marked urgent. Quality will review after release.")}>{c.urgent ? "Return to the normal route" : "Use the fast-track route"}</Button>
            </div>
          )}
        </section>
      )}
      {kept.length > 0 && (
        <div className="note quiet"><b>Approvals kept from the earlier review:</b> {kept.map((a) => a.role + " (" + a.by + ")").join(", ")}. The part of the change they signed for did not change, so they did not need to sign again.</div>
      )}
    </>
  );
}

/** ERP pre-flight: is this release complete enough to send? */
export function Preflight({ c }) {
  const { s } = useStore();
  const r = useMemo(() => preflight(s, c), [s, c]);
  const ok = !r.errors.length;
  return (
    <div className={"note " + (ok ? "quiet" : "bad")}>
      <b><Term k="Pre-flight check">Pre-flight check</Term>: {ok ? "ready to send" : "do not send yet"}.</b>{" "}
      {ok ? r.parts.length + " part numbers must exist in the ERP with the same number and unit." : "Fix these first."}
      {(r.errors.length > 0 || r.warnings.length > 0) && (
        <ul>{r.errors.map((e) => <li key={e}><Tag tone="bad">Stop</Tag> {e}</li>)}{r.warnings.map((e) => <li key={e}><Tag tone="warn">Check</Tag> {e}</li>)}</ul>
      )}
      {ok && <details><summary>Part numbers the ERP must already know</summary><p>{r.parts.join(", ")}</p></details>}
    </div>
  );
}

// ---------- 11. Deadlines and requests ----------

function PlanWatch() {
  const { s, user, run } = useStore();
  const w = useMemo(() => planWatch(s), [s]);
  const planner = user.role === "Admin" || user.approvalRole === "Supply Chain";
  return (
    <section className="pane lab">
      <h2>Supply plan watch <span className="h-sub">what changed since the plan was last reviewed</span></h2>
      {w.firstRun ? (
        <p className="muted">Nobody has marked the plan as reviewed yet. Do it once to set the starting point. After that, this panel and the daily alert show only what is new.</p>
      ) : (
        <p className="muted">Last reviewed by {w.by} on {localTime(w.since)}. In team mode the same summary goes to chat once a day, only when something changed.</p>
      )}
      {!w.firstRun && (
        <Grid
          heads={["What changed", "Part", "Detail", "Act by"]}
          rows={[
            ...w.fresh.map((x) => [<Tag tone="bad">{x.was ? "Shortage grew" : "New shortage"}</Tag>, <Part id={x.id} />, "Short " + fmt(x.net) + (x.was ? ", was " + fmt(x.was) : "") + " · suggested buy " + fmt(x.buy), x.orderBy || "Check lead time"]),
            ...w.jumps.map((x) => [<Tag tone={x.pct > 0 ? "warn" : "ok"}>Price {x.pct > 0 ? "up" : "down"}</Tag>, { href: "#prices/" + x.id, text: x.id }, money(x.from) + " to " + money(x.to) + " (" + (x.pct > 0 ? "+" : "") + x.pct + "%)", ""]),
          ]}
          empty="Nothing new since the last review."
        />
      )}
      <p>{w.late.length > 0 && <><Tag tone="warn">{w.late.length} parts past their order date</Tag>{" "}</>}{planner && <Button variant="outline" size="sm" className="ghost small" onClick={() => run("operation", { kind: "planReviewed" }, "Plan marked as reviewed. New changes will show from now.")}>Mark the plan as reviewed</Button>}</p>
    </section>
  );
}

function Due() {
  const { s, user, run } = useStore();
  const rows = useMemo(() => deadlines(s), [s]);
  const policy = policyOf(s);
  const planner = user.role === "Admin" || user.approvalRole === "Supply Chain";
  const prs = s.requisitions || [];
  const asks = (s.records || []).filter((r) => r.type === "Request" && r.state !== "Closed");
  const ids = bought(s);
  const late = rows.filter((r) => r.overdue).length;
  const name = (id) => s.suppliers.find((x) => x.id === id)?.name || id;
  return (
    <>
      {heading("Deadlines & requests", "Everything waiting on someone, with a date and an owner", <Csv name="deadlines" rows={[["Record", "Kind", "Title", "Owner", "Due", "Days left"], ...rows.map((r) => [r.id, r.kind, r.title, r.owner, r.due, r.days])]} />)}
      <PageIntro id="due" purpose={<>Work gets dropped when nobody is chasing it. This page lists every open step that has a date, who owns it, and what is late.</>} can={["See what is due and what is overdue, soonest first.", "Turn a buying decision into a purchase request and track it until the order number is entered.", "Record a supplier's quote as numbers, so it lands in the price history."]}>
        <p><b>Dates.</b> A change gets a due date when it is submitted. The financial sign-off shares that date. An Admin sets how many days people get.</p>
        <p><b>Alerts.</b> Overdue items show for the Admin under Notifications. In team mode Boxy also sends “due soon” and “overdue” messages to any webhook that listens for them, in a form that chat tools can show directly.</p>
        <p><b>Purchase requests.</b> Boxy does not place orders. A request stays open until someone enters the purchase order number from the ERP, or cancels it. From then on the units count as on order, arriving on the date you give, until the ERP reports the order itself.</p>
      </PageIntro>
      <Kpis items={[["Open with a date", rows.length, ""], ["Overdue", late, late ? rows.filter(r=>r.overdue&&-r.days>=policy.escalate).length+" escalated to Admin" : "Nothing late", late ? "warn" : ""], ["Open purchase requests", prs.filter((r) => r.status === "Open").length, money(prs.filter((r) => r.status === "Open").reduce((t, r) => t + r.amount, 0))], ["Days to decide", policy.days, "Reminder " + policy.remind + " days before"]]} />
      <PlanWatch />
      <section className="pane">
        <h2>Deadlines</h2>
        <Grid heads={["Record", "What is waiting", "Title", "Owner", "Due", "Status"]} rows={rows.map((r) => [r.page ? { href: "#" + r.page, text: r.id } : r.id, r.kind, r.title, r.owner || <Tag tone="bad">No owner</Tag>, r.due, r.overdue ? <Tag tone="bad">{-r.days} days late</Tag> : <Tag tone={r.days <= policy.remind ? "warn" : "ok"}>{r.days} days left</Tag>])} empty="Nothing is waiting with a date." />
      </section>
      <section className="pane lab">
        <h2>Purchase requests</h2>
        <p className="muted">Raised automatically when a last-time-buy decision is recorded, or by hand below. Export the open ones for the buyer.</p>
        <Grid
          heads={["Request", "Part", ...(multiPlant(s) ? ["Plant"] : []), "Quantity", "Estimated cost", "Supplier", "Need by", "Why", "Status", ""]}
          rows={prs.map((r) => [r.id, <Part id={r.item} />, ...(multiPlant(s) ? [plantName(s, r.plant || mainPlant(s).id)] : []), r.qty, { money: r.amount }, r.supplier, r.needBy || "Not set", r.reason, <Tag tone={r.status === "Open" ? "warn" : r.status === "Ordered" ? "ok" : "neutral"}>{r.status}{r.po ? " · " + r.po : ""}{r.arrival && !r.confirmedAt ? " · due " + r.arrival : ""}</Tag>,
            r.status === "Open" && planner ? (
              <form className="inline" onSubmit={(e) => { e.preventDefault(); run("operation", { kind: "requisition", id: r.id, fields: { status: "Ordered", ...Object.fromEntries(new FormData(e.currentTarget)) } }, r.id + " marked as ordered."); }}>
                <Input name="po" aria-label={"Purchase order number for " + r.id} placeholder="PO number" style={{ width: 110 }} />
                <Input name="arrival" type="date" aria-label={"Expected arrival for " + r.id} title="Expected arrival" defaultValue={expectedArrival(s, r.item)} style={{ width: 150 }} />
                <Button size="sm" className="small">Ordered</Button>
                <Button variant="outline" size="sm" type="button" className="ghost small" onClick={() => run("operation", { kind: "requisition", id: r.id, fields: { status: "Cancelled" } }, r.id + " cancelled.")}>Cancel</Button>
              </form>
            ) : ""])}
          empty="No purchase request yet. Record a last-time-buy decision, or raise one below."
        />
        {prs.some((r) => r.status === "Open") && (
          <Button variant="outline" className="ghost" onClick={() => download("purchase-requests-erp-" + today() + ".csv", erpCsv(s))}>↓ ERP import file (open requests)</Button>
        )}
        {prs.length > 0 && <Csv name="purchase-requests" label="↓ Export for the buyer" rows={[["Request", "Part", "Quantity", "Unit price", "Amount", "Supplier", "Need by", "Reason", "Status", "PO"], ...prs.map((r) => [r.id, r.item, r.qty, r.price, r.amount, r.supplier, r.needBy, r.reason, r.status, r.po || ""])]} />}
        {planner && (
          <form className="labform" onSubmit={(e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.currentTarget)); if (run("operation", { kind: "requisition", fields: { ...f, qty: Number(f.qty) } }, "Purchase request raised.") !== undefined) e.currentTarget.reset(); }}>
            <label>Part<select name="item">{ids.map((id) => { const p = supplyPosition(s, id); return <option key={id} value={id}>{id} · {currentRev(s, id)?.description}{p.buy ? " · suggested " + p.buy : ""}{shortAtText(s, p) && " (short at " + shortAtText(s, p) + ")"}</option>; })}</select></label>
            <label>Quantity<Input name="qty" type="number" min="1" required /></label>
            {multiPlant(s) && <label>For plant<select name="plant">{plantsOf(s).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
            <label>Need by<Input name="needBy" type="date" /></label>
            <label>Why<select name="reason"><option>Shortage</option><option>Last-time buy</option><option>Safety stock</option></select></label>
            <Button>Raise purchase request</Button>
          </form>
        )}
      </section>
      <section className="pane lab">
        <h2>Supplier quotes awaiting numbers</h2>
        <p className="muted">Open requests from the supplier desk. Enter the reply as numbers and it joins the price history. In team mode the supplier can type the numbers on their own reply page.</p>
        <Grid
          heads={["Request", "Part", "Supplier", "Reply so far", "Quote", ""]}
          rows={asks.map((r) => [r.id, r.item ? <Part id={r.item} /> : "No part", name(r.supplier), r.response || "No reply yet", r.quote ? money(r.quote.price) + (r.quote.lead != null ? " · " + r.quote.lead + " wk" : "") + (r.quote.available != null ? " · " + fmt(r.quote.available) + " available" : "") : "None",
            planner && r.item ? (
              <form className="inline" onSubmit={(e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.currentTarget)); run("operation", { kind: "quoteReply", id: r.id, fields: f }, "Quote saved to the price history."); }}>
                <Input name="price" type="number" step="any" min="0" required placeholder="Price" aria-label={"Unit price for " + r.id} style={{ width: 90 }} />
                <Input name="lead" type="number" min="0" placeholder="Weeks" aria-label={"Lead weeks for " + r.id} style={{ width: 80 }} />
                <Input name="available" type="number" min="0" placeholder="Stock" aria-label={"Available for " + r.id} style={{ width: 90 }} />
                <Button size="sm" className="small">Save quote</Button>
              </form>
            ) : ""])}
          empty="No open supplier request. Create one under Supplier desk."
        />
      </section>
      {user.role === "Admin" && (
        <section className="pane lab">
          <h2>Deadline policy</h2>
          <form className="labform" onSubmit={(e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.currentTarget)); run("operation", { kind: "alertPolicy", fields: { days: Number(f.days), remind: Number(f.remind),escalate:Number(f.escalate) } }, "Deadline policy saved."); }}>
            <label>Days to decide a change<Input name="days" type="number" min="1" max="60" defaultValue={policy.days} /></label>
            <label>Escalate to Admin after overdue days<Input name="escalate" type="number" min="1" max="30" defaultValue={policy.escalate} /></label>
            <label>Remind this many days before<Input name="remind" type="number" min="0" max="30" defaultValue={policy.remind} /></label>
            <Button>Save policy</Button>
          </form>
          <p className="muted">To get alerts in chat or email, add a webhook under <a href="#connect">API &amp; integrations</a> and tick deadline.soon and deadline.overdue.</p>
        </section>
      )}
    </>
  );
}

export const EDGE_PAGES = { import: ImportParts, prices: Prices, ltb: Ltb, alternates: Alternates, bulk: Bulk, access: Access, connect: Connect, trail: Trail, due: Due, partsdata: PartsData, materials: Materials, agent: ChangeAgent, cad: CadImport, trace: Traceability };
export { Grid, Tag, Part, heading, fmt };

export function EdgePage({ page, arg }) {
  const View = EDGE_PAGES[page];
  return (
    <div className="lab edge">
      <View arg={arg} />
    </div>
  );
}
