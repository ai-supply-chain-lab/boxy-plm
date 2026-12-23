// Parts data: supplier notices, tariffs and origin, and the materials view (PFAS, SCIP, carbon).
import { useMemo, useState, isValidElement } from "react";
import { Input } from "../components/kit/input";
import { Button } from "../components/kit/button";
import { useStore } from "../lib/store.jsx";
import { PageIntro, Term } from "../components/ui.jsx";
import { DataTable } from "../components/DataTable.jsx";
import { money, toCsv, currentRev, categoryOf } from "../lib/rules.js";
import { localTime } from "../lib/work.js";
import { parseFile, readFeed, countryName, NOTICE_TYPES, NOTICE_HEADER, FACT_HEADER } from "../lib/partsFeed.js";
import { noticesOf, factsOf, rulesOf, tradeRows, dutyEffect, materials, liveLines, unsure, OPEN } from "../lib/partsData.js";
import { sampleReply, SAMPLE_SOURCE } from "../data/partsSample.js";
import "./partsdata.css";

const fmt = (n) => Number(n ?? 0).toLocaleString("en-US");
const Tag = ({ tone = "neutral", children }) => <span className={"stamp " + tone}>{children}</span>;
const Part = ({ id }) => <a className="pn" href={"#item-" + id}>{id}</a>;
const plain = (c) => (c == null || typeof c === "boolean" ? "" : isValidElement(c) ? [].concat(c.props.children ?? c.props.id ?? "").map(plain).join(" ") : Array.isArray(c) ? c.map(plain).join(" ") : c);
function Grid({ heads, rows, empty }) {
  const columns = useMemo(() => heads.map((h, j) => ({
    id: "c" + j, header: h || (() => <span className="sr">Actions</span>), size: 150, enableSorting: !!h,
    accessorFn: (r) => { const v = plain(r[j]); return typeof v === "number" ? v : String(v).toLowerCase(); },
    cell: ({ row }) => (typeof row.original[j] === "number" ? fmt(row.original[j]) : row.original[j]),
  })), [heads]);
  return <DataTable inline columns={columns} data={rows} getRowId={(_, i) => String(i)} empty={empty} />;
}
const Heading = ({ name, sub, children }) => (
  <div className="heading"><div><h1>{name}</h1><div className="muted">{sub}</div></div><div className="inline">{children}</div></div>
);
const Kpis = ({ items }) => (
  <div className="edge-kpis">{items.map(([label, value, sub, tone]) => (
    <div key={label} className={"edge-kpi " + (tone || "")}><span>{label}</span><strong>{value}</strong>{sub && <small>{sub}</small>}</div>
  ))}</div>
);
function download(name, rows) {
  const safe = (x) => (typeof x === "string" && /^[=+@-]/.test(x) ? "'" + x : x);
  const url = URL.createObjectURL(new Blob([toCsv(rows.map((r) => r.map(safe)))], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
const planner = (u) => u.role === "Admin" || u.approvalRole === "Supply Chain";
const mayApply = (u) => planner(u) || u.role === "Engineer";
const hiddenCosts = (s) => !!s.hidden && s.hidden.costs !== "full";
const SampleNote = ({ show }) => show ? <div className="note"><b>Sample data.</b> The notices, tariff rates and material answers from this source are invented for practice. Do not use them for a real decision.</div> : null;
const isSample = (s) => (s.partsData?.syncs || []).some((x) => x.source === SAMPLE_SOURCE);

const STATE = { New: "warn", "ECR drafted": "ok", "No action": "neutral", "Not used": "neutral", Withdrawn: "neutral" };

// ---------- 1. Notices, tariffs, import ----------

function Notices() {
  const { s, user, run, askPrompt } = useStore();
  // work that needs a person first, end of life before the rest
  const rank = (n) => ["New", "ECR drafted"].indexOf(n.state) + 1 || 9;
  const list = [...noticesOf(s)].sort((a, b) => rank(a) - rank(b) || (b.type === "EOL") - (a.type === "EOL"));
  const close = (n) => askPrompt({
    title: "No change needed for " + n.id + "?", body: "Say why, so the next person knows.", promptLabel: "Reason", confirmLabel: "Close notice",
    onConfirm: (reason) => run("operation", { kind: "partsDismiss", id: n.id, fields: { reason } }, "Notice closed."),
  });
  return (
    <section className="pane">
      <h2>Supplier notices</h2>
      <p className="muted">An <Term k="EOL">end-of-life</Term> notice for a part you use becomes a draft change request, with the last-time-buy quantity and cost filled in. {rulesOf(s).EOL ? "Boxy writes it by itself. Other notices wait here for a decision." : "Press Draft ECR to write it."}</p>
      <Grid
        heads={["Notice", "What it is", "Manufacturer part", "Our part", "Key date", "Supplier says", "Status", ""]}
        rows={list.map((n) => {
          const ours = n.parts.flatMap((p) => p.mfrPartIds || []);
          const items = [...new Set(s.aml.filter((a) => ours.includes(a.mfrPartId)).map((a) => a.itemId))];
          const maybe = n.state === "New" ? unsure(s, n) : [];
          const last = n.parts.map((p) => p.lastOrder).filter(Boolean).sort()[0];
          const c = s.changes.find((x) => x.id === n.ecr), effect = n.type === "TRADE" && !hiddenCosts(s) ? dutyEffect(s, n) : null;
          const open = n.state === "New" && !n.withdrawn && !(c && OPEN.includes(c.status));
          return [
            <span><b>{n.id}</b><br /><small className="muted">{n.source}{n.number ? " · " + n.number : ""}</small></span>,
            NOTICE_TYPES[n.type],
            n.parts.slice(0, 3).map((p) => p.mpn).join(", ") + (n.parts.length > 3 ? " +" + (n.parts.length - 3) : ""),
            items.length ? <span>{items.map((id) => <span key={id}><Part id={id} /> </span>)}</span> : maybe.length ? <span><b>Please confirm.</b> {maybe[0].why}</span> : "None",
            n.type === "EOL" ? (last ? "Last order " + last : "No date given") : n.effective ? "From " + n.effective : n.issued || "Not given",
            <span>{n.summary}{effect ? <><br /><b>{(effect > 0 ? "Adds " : "Saves ") + money(Math.abs(effect))} on planned buys</b></> : null}{n.url && <> <a href={n.url} target="_blank" rel="noreferrer noopener">Open notice</a></>}</span>,
            <span><Tag tone={STATE[n.state]}>{n.state}</Tag>{c && <> <a href={"#change-" + c.id}>{c.id}</a></>}{n.reason && <><br /><small className="muted">{n.reason}</small></>}</span>,
            open && (items.length > 0 || maybe.length > 0) && mayApply(user) ? (
              <span className="inline">
                {maybe.map((x) => <Button key={x.mfrPartId} size="sm" className="small" onClick={() => run("operation", { kind: "partsMatch", id: n.id, fields: { mfrPartId: x.mfrPartId } }, "Matched. Boxy will remember this name.")}>It is our {x.items.join(", ")} ({x.maker})</Button>)}
                {items.length > 0 && <Button size="sm" className="small" onClick={() => { const id = run("operation", { kind: "partsDraft", id: n.id }, "Draft change request written."); if (typeof id === "string") location.hash = "change-" + id; }}>Draft ECR</Button>}
                <Button size="sm" variant="outline" className="ghost small" onClick={() => close(n)}>No change needed</Button>
              </span>
            ) : "",
          ];
        })}
        empty="No supplier notice yet. Import one below."
      />
    </section>
  );
}

function Trade() {
  const { s } = useStore();
  const rows = useMemo(() => tradeRows(s), [s]);
  const hidden = hiddenCosts(s), have = rows.filter((r) => r.facts), buying = rows.filter((r) => r.buy > 0);
  const noRate = buying.filter((r) => r.facts?.dutyPct == null).length;
  const duty = rows.reduce((t, r) => t + (r.duty || 0), 0);
  const into = [...new Set(have.map((r) => r.facts.dutyCountry).filter(Boolean))].map(countryName).join(", ");
  if (!have.length) return null;
  return (
    <section className="pane">
      <h2>Tariffs and origin</h2>
      <p className="muted">For each part you buy: its <Term k="Tariff code">tariff code</Term>, its <Term k="Country of origin">country of origin</Term>, and the duty the provider reports{into ? " for import into " + into : ""}. Duty applies to what the plan still has to buy.</p>
      <Kpis items={[
        ["Duty on planned buys", hidden ? "Hidden" : money(duty), hidden ? "Your role cannot see supplier prices" : "At the reported rates"],
        ["Planned buys with no duty rate", noRate, noRate ? "Not counted in the duty figure" : "Every planned buy has a rate", noRate ? "warn" : ""],
        ["Parts with a tariff code", have.filter((r) => r.facts.hts).length + " of " + rows.length],
        ["Countries of origin", new Set(have.map((r) => r.facts.origin).filter(Boolean)).size],
      ]} />
      <Grid
        heads={["Part", "Description", "Manufacturer part", "Tariff code", "Made in", "Duty rate", "Planned buy", "Duty cost", "Reported"]}
        rows={rows.map((r) => [<Part id={r.itemId} />, r.description, r.mpn || "None", r.facts?.hts || "Unknown", r.facts?.origin ? countryName(r.facts.origin) : "Unknown", r.facts?.dutyPct == null ? "Unknown" : r.facts.dutyPct + "%", r.buy, hidden ? "Hidden" : r.duty == null ? "Unknown" : money(r.duty), r.facts ? r.facts.source + " · " + r.facts.asOf : "No data"])}
        empty="No bought parts."
      />
      <p className="muted">Duty rates come from the data source and change often. Confirm the code and rate with your customs broker before you rely on them.</p>
    </section>
  );
}

function Import() {
  const { s, user, run, notify } = useStore();
  const [body, setBody] = useState(""), [source, setSource] = useState("");
  const check = useMemo(() => {
    if (!body.trim()) return null;
    try {
      const feed = parseFile(body);
      return { feed, ...readFeed(feed, source) };
    } catch (e) {
      return { problems: [e.message], facts: [], notices: [] };
    }
  }, [body, source]);
  const count = (check?.facts.length || 0) + (check?.notices.length || 0);
  const apply = (feed, name) => {
    const r = run("operation", { kind: "partsFeed", fields: { feed, source: name } });
    if (r === undefined) return;
    notify(r.facts + " parts updated, " + r.received + " new notices, " + r.drafted.length + " draft change requests.");
    setBody("");
  };
  const syncs = s.partsData?.syncs || [];
  const rounds = syncs.filter((x) => x.source === SAMPLE_SOURCE).length;
  if (!mayApply(user)) return null;
  return (
    <section className="pane lab" id="parts-import">
      <h2>Import a notice or parts data</h2>
      <p className="muted">Use this when a supplier or data provider sends a file. Boxy reads JSON or CSV, matches each manufacturer part number to your parts, and shows the result before you apply it.</p>
      {!window.team && (
        <p className="inline">
          <Button variant="outline" className="ghost" onClick={() => apply(sampleReply(s, rounds ? 2 : 1), SAMPLE_SOURCE)}>{rounds ? "Load the next sample update" : "Load sample data"}</Button>
          <span className="muted">Invented notices and facts, for practice.</span>
        </p>
      )}
      <form className="labform" onSubmit={(e) => { e.preventDefault(); if (count) apply(check.feed, source || undefined); }}>
        <label>Who sent it<Input value={source} onChange={(e) => setSource(e.target.value)} placeholder="Supplier or data provider" /></label>
        <label>File (CSV or JSON)<Input type="file" accept=".csv,.json,.txt" onChange={async (e) => { const f = e.target.files[0]; if (!f) return; if (f.size > 5e6) return notify("The file is larger than 5 MB.", "error"); setBody(await f.text()); }} /></label>
        <label className="span2">Or paste the rows, with the column names first
          <textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder={NOTICE_HEADER} />
        </label>
        {check && (
          <div className="wide" role="status">
            <b>{count === 1 ? "1 row" : count + " rows"} can be read: {check.notices.length} supplier notices, {check.facts.length} part facts.</b>
            {check.problems.length > 0 && <> {check.problems.length} rows will be skipped:<ul>{check.problems.slice(0, 5).map((p, i) => <li key={i}>{p}</li>)}</ul></>}
          </div>
        )}
        <Button disabled={!count}>Apply {count || ""}</Button>
      </form>
      <details>
        <summary>Column names</summary>
        <p>For notices: <code>{NOTICE_HEADER}</code>. Rows with the same notice number become one notice. Type is EOL (also PDN) or PCN.</p>
        <p>For part facts: <code>{FACT_HEADER}</code>. Leave a cell empty when the answer is not known. Dates are YYYY-MM-DD.</p>
      </details>
    </section>
  );
}

function Provider() {
  const { s, user, run, liveStatus, triggerLiveSync } = useStore();
  const live = liveStatus?.parts, syncs = s.partsData?.syncs || [], rules = rulesOf(s), edit = planner(user);
  return (
    <section className="pane lab">
      <h2>Automatic updates</h2>
      <p>
        {live?.enabled ? <><Tag tone={live.ok === false ? "bad" : live.ok ? "ok" : "neutral"}>{live.ok === false ? "Last refresh failed" : live.ok ? "Connected" : "Ready"}</Tag> {live.name}. {live.detail}{live.lastSync && " · " + localTime(live.lastSync)}. {live.hours ? "Runs every " + live.hours + " hours." : "Runs when you press refresh."}</> : <><Tag>Not connected</Tag> No parts data provider is set up, so data arrives only when someone imports a file. An administrator connects one on the server.</>}
      </p>
      {live?.enabled && edit && <Button variant="outline" className="ghost" onClick={() => triggerLiveSync("parts")}>Refresh now</Button>}
      <form className="labform" key={JSON.stringify(rules)} onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); run("operation", { kind: "partsRules", fields: { EOL: f.has("EOL"), PCN: f.has("PCN"), TRADE: f.has("TRADE"), months: Number(f.get("months")) } }, "Rules saved."); }}>
        <fieldset className="span2" disabled={!edit}>
          <legend>Write a draft change request by itself for</legend>
          {Object.entries(NOTICE_TYPES).map(([k, name]) => <label key={k} className="check"><input type="checkbox" name={k} defaultChecked={rules[k]} /> {name}</label>)}
        </fieldset>
        <label>Months of demand to cover after the build plan<Input name="months" type="number" min="1" max="120" defaultValue={rules.months} disabled={!edit} /></label>
        {edit && <Button variant="outline">Save rules</Button>}
      </form>
      <h3>Recent updates</h3>
      <Grid
        heads={["When", "Source", "By", "Parts updated", "New notices", "Draft requests", "Not in library", "Rows skipped"]}
        rows={syncs.slice(0, 8).map((x) => [localTime(x.at), x.source, x.by, x.facts, x.received, x.drafted.join(", ") || "None", x.unknown, x.problemCount ? <span title={x.problems.join("\n")}>{x.problemCount}: {x.problems[0]}</span> : 0])}
        empty="Nothing imported yet."
      />
    </section>
  );
}

export function PartsData() {
  const { s } = useStore();
  return (
    <>
      <Heading name="Parts data & notices" sub="What manufacturers say about the parts you buy" />
      <PageIntro id="partsdata" purpose={<>Manufacturers announce when a part will stop, change or cost more to import. This page collects those notices, matches them to your parts and starts the change request for you.</>} can={["See which notices touch parts you use, and which still need a decision.", "Open the draft change request that an end-of-life notice created.", "Check tariff codes, origin and duty on what you still have to buy."]}>
        <p><b>How the last-time buy is worked out.</b> Boxy takes the build plan, adds demand after the plan, service stock and yield loss, then takes away stock and open orders. It rounds up to the supplier's minimum and pack size. You can change every assumption on the <a href="#ltb">Last-time buy</a> page.</p>
        <p><b>Nothing is bought or changed by itself.</b> The request stays a draft until a person checks and submits it.</p>
      </PageIntro>
      <SampleNote show={isSample(s)} />
      <Notices />
      <Trade />
      <Import />
      <Provider />
    </>
  );
}

// ---------- 2. Materials ----------

const TONE = { Contains: "warn", "Above 0.1%": "warn", "None declared": "ok", "Below 0.1%": "ok", Unknown: "neutral" };
const kg = (n) => (n == null ? "Unknown" : (n >= 100 ? Math.round(n).toLocaleString("en-US") : n >= 1 ? n.toFixed(1) : String(Number(n.toPrecision(2)))) + " kg");

export function Materials({ arg }) {
  const { s } = useStore();
  const products = s.items.filter((i) => categoryOf(i.category).make && !["Software", "Document"].includes(i.category));
  const [id, pick] = useState(products.some((p) => p.id === arg) ? arg : products[0]?.id);
  const m = useMemo(() => (id ? materials(s, id) : null), [s, id]);
  const [only, setOnly] = useState("all");
  if (!m) return <Heading name="PFAS, SCIP & carbon" sub="Add a product first" />;
  const rows = m.rows.filter((r) => only === "all" || (only === "flag" ? r.pfas === "Contains" || r.svhc === "Above 0.1%" : r.pfas === "Unknown" || r.svhc === "Unknown" || r.carbon == null));
  const table = [["Product", "Part", "Description", "Manufacturer parts", "Quantity", "PFAS", "PFAS substances", "SVHC", "SVHC substances", "SCIP number", "Carbon each (kg CO2e)", "Carbon total (kg CO2e)"], ...m.rows.map((r) => [id, r.itemId, r.description, r.sources.join("; "), r.qty, r.pfas, r.pfasNames.join("; "), r.svhc, r.svhcNames.join("; "), r.scip, r.carbonEach ?? "Unknown", r.carbon ?? "Unknown"])];
  return (
    <>
      <Heading name="PFAS, SCIP & carbon" sub="What is inside each product, part by part"><Button variant="outline" className="ghost" onClick={() => download("materials-" + id + ".csv", table)}>↓ Export CSV</Button></Heading>
      <PageIntro id="materials" purpose={<>Customers and regulators ask what your product contains and what it cost the climate to make. This page adds up the answers from the parts data feed, and shows where an answer is missing.</>} can={["Pick a product and see which parts contain PFAS or a listed substance.", "See which suppliers still owe you an answer.", "Export the list to send to your compliance team."]}>
        <p><b>Unknown is not a pass.</b> A part counts as clear only when every approved source has said so. If one approved source contains the substance, the part is flagged, because purchasing may buy from it.</p>
        <p><b>Carbon</b> covers the parts only. It leaves out assembly energy, transport and use, and any part marked unknown.</p>
        <p><b>These are data provider answers, not signed certificates.</b> Certificates that can hold a release are on the <a href="#compliance">Certificates</a> page.</p>
      </PageIntro>
      <SampleNote show={isSample(s)} />
      <section className="pane lab">
        <div className="labform">
          <label className="span2">Product<select value={id} onChange={(e) => pick(e.target.value)}>{products.map((p) => <option key={p.id} value={p.id}>{p.id} · {currentRev(s, p.id)?.description}</option>)}</select></label>
          <label>Show<select value={only} onChange={(e) => setOnly(e.target.value)}><option value="all">All parts</option><option value="flag">Flagged parts</option><option value="gap">Parts with a missing answer</option></select></label>
        </div>
        <Kpis items={[
          ["Parts containing PFAS", m.pfas.contains, m.pfas.unknown + " of " + m.parts + " parts unknown", m.pfas.contains ? "warn" : ""],
          ["Parts to report in SCIP", m.svhc.above, m.svhc.unknown + " of " + m.parts + " parts unknown", m.svhc.above ? "warn" : ""],
          ["Carbon from parts (CO2e)", m.carbon.known ? kg(m.carbon.kg) : "Unknown", m.carbon.missing ? "At least. " + m.carbon.missing + " of " + m.parts + " parts have no figure" : "All " + m.parts + " parts have a figure", m.carbon.missing ? "warn" : ""],
        ]} />
        <Grid
          heads={["Part", "Description", "Quantity", "PFAS", "SVHC above 0.1%", "Carbon each", "Carbon total"]}
          rows={rows.map((r) => [
            <Part id={r.itemId} />, r.description, r.qty,
            <span><Tag tone={TONE[r.pfas]}>{r.pfas}</Tag>{r.pfasNames.length > 0 && <><br /><small>{r.pfasNames.join(", ")}</small></>}</span>,
            <span><Tag tone={TONE[r.svhc]}>{r.svhc}</Tag>{r.svhcNames.length > 0 && <><br /><small>{r.svhcNames.join(", ")}{r.svhc === "Above 0.1%" ? r.scip ? " · SCIP " + r.scip : " · no SCIP number yet" : ""}</small></>}</span>,
            kg(r.carbonEach), kg(r.carbon),
          ])}
          empty={only === "flag" ? "No part is flagged. Check the unknown count above before you call the product clear." : "No parts to show."}
        />
      </section>
      <section className="pane">
        <h2>What the words mean</h2>
        <p><b><Term k="PFAS">PFAS</Term></b> are long-lasting chemicals used in coatings, seals and cables. <b><Term k="SCIP">SCIP</Term></b> is the EU database where sellers list articles with more than 0.1% by weight of a <Term k="SVHC">substance of very high concern</Term>.</p>
        <p className="muted">Checked December 2026: the SCIP duty still applies while an EU proposal to remove the database is under negotiation, and the US PFAS reporting rule was still being revised. Ask your compliance team which rules apply to you before you report.</p>
      </section>
    </>
  );
}

// ---------- 3. Pieces shown on other pages ----------

/** On a change request that came from a notice: the last-time buy, its cost and how it was worked out. */
export function NoticeBox({ c }) {
  const { s, user, run } = useStore();
  const n = noticesOf(s).find((x) => x.id === c.notice?.id), hidden = hiddenCosts(s);
  const live = useMemo(() => (!hidden && n && c.status === "Draft" ? liveLines(s, c) : null), [s, c, n, hidden]);
  if (!c.notice) return null;
  const b = c.notice;
  const moved = live && (live.length !== b.lines.length || live.some((l) => { const o = b.lines.find((x) => x.itemId === l.itemId && x.mpn === l.mpn); return !o || o.buy !== l.buy || o.cash !== l.cash; }));
  const single = b.lines.length === 1 && b.lines[0];
  return (
    <section className="card noticebox" aria-label="Supplier notice">
      <h2>Supplier notice {b.id} <span className="h-sub">{NOTICE_TYPES[b.type]}{n ? " · " + n.source + (n.number ? " · " + n.number : "") : ""}</span></h2>
      {n?.source === SAMPLE_SOURCE && <SampleNote show />}
      {b.type !== "EOL" ? <p>{n?.summary || "Open the notice for details."} <a href="#partsdata">See all notices</a></p> : (
        <>
          <Kpis items={[
            ["Last-time buy", single ? fmt(single.buy) + " units" : b.lines.length + " parts", single ? "Between " + fmt(single.low) + " and " + fmt(single.high) + " if demand is lower or higher" : "See each part below"],
            ["Cost", hidden ? "Hidden" : b.lines.some((l) => l.buy && !l.price) ? "Price missing" : money(b.cash), hidden ? "Your role cannot see supplier prices" : single ? money(single.price) + " each" + (single.supplier ? " from " + single.supplier : ", standard cost") : "All parts together"],
            ["Order by", [...new Set(b.lines.map((l) => l.lastOrder))].filter(Boolean).sort()[0] || "Ask supplier", "Last order date in the notice"],
          ]} />
          {b.lines.map((l) => (
            <details key={l.itemId + l.mpn} open={b.lines.length === 1}>
              <summary>How {l.itemId} was worked out ({l.mpn}, buy {fmt(l.buy)})</summary>
              <div tabIndex={0} role="group" aria-label={"Working for " + l.itemId} className="gridscroll">
                <table className="edge-money"><tbody>
                  <tr><th>Build plan</th><td className="num">{fmt(l.planned)}</td><td>Units the planned builds use.</td></tr>
                  <tr><th>Demand after the plan</th><td className="num">+ {fmt(l.after)}</td><td>{l.months} months at {fmt(l.monthly)} a month.</td></tr>
                  <tr><th>Service and warranty</th><td className="num">+ {fmt(l.service)}</td><td>Spare units for repairs.</td></tr>
                  <tr><th>Yield loss</th><td className="num">+ {fmt(l.loss)}</td><td>Units lost in manufacturing.</td></tr>
                  <tr><th>Safety stock</th><td className="num">+ {fmt(l.safety)}</td><td>The reserve you always keep.</td></tr>
                  <tr><th>On hand and on order</th><td className="num">- {fmt(l.onHand + l.onOrder)}</td><td>{fmt(l.onHand)} on the shelf, {fmt(l.onOrder)} already ordered.</td></tr>
                  <tr className="total"><th>Buy</th><td className="num">{fmt(l.buy)}</td><td>Rounded up from {fmt(l.net)} to the minimum of {fmt(l.moq)} and packs of {fmt(l.pack)}.</td></tr>
                </tbody></table>
              </div>
              <p>{l.replacement ? "The manufacturer suggests " + l.replacement + " as a replacement. It is not approved until engineering says so. " : ""}{l.otherSources.length ? "Another approved source is still active: " + l.otherSources.join(", ") + ". Moving to it may cost less than a large final buy." : ""} <a href={"#ltb/" + l.itemId}>Change the assumptions or record the decision</a></p>
            </details>
          ))}
          {moved && (
            <div className="note" role="status"><b>The plan or stock has changed since {localTime(b.at)}.</b> Today it gives {live.map((l) => l.itemId + ": " + fmt(l.buy) + " units, " + money(l.cash)).join("; ")}.{" "}
              {mayApply(user) && <Button size="sm" variant="outline" className="ghost small" onClick={() => run("operation", { kind: "partsRefresh", id: c.id }, "Numbers updated.")}>Use today's numbers</Button>}
            </div>
          )}
          <p className="muted">Worked out by rule on {localTime(b.at)}. This is a proposal, not an order.</p>
        </>
      )}
    </section>
  );
}

/** One line of feed facts under a manufacturer part, on the item's Sourcing tab. */
export function PartFacts({ mfrPartId }) {
  const { s } = useStore();
  const f = factsOf(s, mfrPartId);
  if (!f) return null;
  const cells = [
    ["Tariff code", f.hts], ["Made in", f.origin && countryName(f.origin)], ["Duty", f.dutyPct == null ? null : f.dutyPct + "%" + (f.dutyCountry ? " into " + countryName(f.dutyCountry) : "")],
    ["PFAS", f.pfas?.status], ["SVHC", f.svhc?.status], ["Carbon", f.carbon ? kg(f.carbon.kg) + " CO2e" : null],
  ];
  return (
    <dl className="partfacts" aria-label="Parts data">
      {cells.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || "Unknown"}</dd></div>)}
      <div><dt>Source</dt><dd>{f.source} · {f.asOf}</dd></div>
    </dl>
  );
}
