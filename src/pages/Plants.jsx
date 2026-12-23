// Plants, manufacturing BOMs, and deviations. Rules live in lib/plants.js, lib/mbom.js, lib/deviations.js.
import { useMemo, useState } from "react";
import { Button } from "../components/kit/button";
import { Input } from "../components/kit/input";
import { DataTable } from "../components/DataTable.jsx";
import { ChaseList, PlanGaps } from "../components/SupplyNotes.jsx";
import { UnsavedGuard } from "../components/UnsavedGuard.jsx";
import { ChangeLink, EditText, Empty, ItemLink, NotFound, PageIntro, PartPicker, Select, Term, go } from "../components/ui.jsx";
import { useStore } from "../lib/store.jsx";

import { bomOf, canApproveAs, canEdit, currentRev, dated, placedOrders, revById, shortDate } from "../lib/rules.js";
import { mainPlant, multiPlant, plantBuilds, plantById, plantName, plantRev, plantsOf, receiptPlant, splitProblems } from "../lib/plants.js";
import { plantPlan } from "../lib/plantplan.js";
import { mbomById, mbomFor, mbomProblems, mbomState, reconcile } from "../lib/mbom.js";
import { DEVIATION_TYPES, deviationState, remainingOf, usedOf } from "../lib/deviations.js";
import "./controls.css";
import "./plants.css";

const n = (v) => Number(v || 0).toLocaleString("en-US");
const plural = (k, one, many) => `${n(k)} ${k === 1 ? one : many}`;
const day = () => new Date().toLocaleDateString("sv-SE");
const Tag = ({ tone = "neutral", children }) => <span className={"stamp " + tone}>{children}</span>;
const describe = (s, id) => currentRev(s, id)?.description || "";
const formOf = (e) => Object.fromEntries(new FormData(e.currentTarget));

function Head({ eyebrow, finding, sub, children }) {
  return (
    <div className="page-head finding-head">
      <div>
        <h1>
          <span className="eyebrow">{eyebrow}</span>
          <span className="sr">: </span>
          <span className="finding">{finding}</span>
        </h1>
        <p className="muted asof">{sub}</p>
      </div>
      <div className="actions">{children}</div>
    </div>
  );
}

// ---------- plants ----------
function ManagePlants({ canPlan }) {
  const { s, run, askConfirm } = useStore();
  return (
    <details className="pl-manage" open={!multiPlant(s) || undefined}>
      <summary>Set up plants</summary>
      <DataTable
        inline
        label="Plants"
        data={plantsOf(s)}
        getRowId={(p) => p.id}
        columns={[
          { id: "code", header: "Code", size: 110, accessorFn: (p) => p.id },
          { id: "name", header: "Name", size: 220, accessorFn: (p) => p.name, cell: ({ row: { original: p } }) => <EditText ariaLabel={"Name of " + p.id} value={p.name} disabled={!canPlan} onSave={(name) => run("operation", { kind: "plantSave", id: p.id, fields: { name, country: p.country } }, "Plant renamed.")} /> },
          { id: "country", header: "Country", size: 140, accessorFn: (p) => p.country || "" },
          { id: "role", header: "Holds", size: 240, accessorFn: (p) => (p.id === mainPlant(s).id ? "Whatever the other plants do not" : "Its own share") },
          { id: "act", header: "Actions", size: 120, enableSorting: false, accessorFn: () => "", cell: ({ row: { original: p } }) => canPlan && p.id !== mainPlant(s).id && (
            <Button variant="outline" size="sm" className="ghost small" onClick={() => askConfirm({ title: `Remove ${p.name}?`, body: "Only a plant with no stock, builds, changes, BOMs or deviations can be removed.", confirmLabel: "Remove plant", tone: "danger", onConfirm: () => run("operation", { kind: "plantRemove", id: p.id }, "Plant removed.") })}>Remove</Button>
          ) },
        ]}
      />
      {canPlan ? (
        <form className="labform pl-form" onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget; if (run("operation", { kind: "plantSave", fields: formOf(e) }, "Plant added. Give it stock and builds next.")) form.reset(); }}>
          <label>Plant code<Input name="code" required maxLength={12} placeholder="EAST" /></label>
          <label>Plant name<Input name="name" required maxLength={60} placeholder="East plant" /></label>
          <label>Country<Input name="country" maxLength={60} /></label>
          <Button>Add plant</Button>
        </form>
      ) : (
        <p className="muted">Supply Chain or an Admin sets up plants.</p>
      )}
    </details>
  );
}

export function PlantsPage({ arg }) {
  const { s, user, run } = useStore();
  const canPlan = user.role === "Admin" || user.approvalRole === "Supply Chain";
  const main = mainPlant(s);
  const plant = plantById(s, arg) || main;
  const isMain = plant.id === main.id;
  const [show, setShow] = useState("short");
  const plans = useMemo(() => plantsOf(s).map((p) => plantPlan(s, p.id)), [s]);
  const plan = plans.find((p) => p.plant === plant.id);
  const warnings = splitProblems(s);
  const builds = plantBuilds(s, plant.id);
  const lines = Object.entries(s.stock).flatMap(([id, st]) => (st.deliveries || []).map((d) => ({ ...d, item: id })));
  // Ordered requests the ERP has not reported yet already count as supply, so they need a plant too.
  for (const id of new Set((s.requisitions || []).map((r) => r.item))) lines.push(...placedOrders(s, id).map((d) => ({ ...d, item: id })));
  const edit = (kind, id, fields, text) => run("operation", { kind, id, fields: { plant: plant.id, ...fields } }, text);
  const num = (id, header, get, size = 95) => ({ id, header, size, meta: { num: true }, accessorFn: get, cell: ({ getValue }) => n(getValue()) });
  const share = (id, header, key) => ({
    id, header, size: 105, meta: { num: true }, accessorFn: (x) => x[key],
    cell: ({ row: { original: x } }) =>
      isMain || !canPlan || (key === "onOrder" && (s.stock[x.id]?.deliveries || placedOrders(s, x.id).length)) ? <>{n(x[key])}{key === "onOrder" && x.unconfirmed > 0 && <small className="muted"> {x.unconfirmed === x.onOrder ? "" : n(x.unconfirmed) + " "}not confirmed</small>}</> : (
        <EditText type="number" ariaLabel={`${{ onHand: "On hand", onOrder: "On order", service: "Service reserve" }[key]} at ${plant.name}, ${x.id}`} value={x[key]} onSave={(v) => edit("plantStock", x.id, { [key]: v }, `${plant.name} updated. The main plant holds the rest.`)} />
      ),
  });
  const columns = [
    { id: "part", header: "Part number", size: 120, accessorFn: (x) => x.id, cell: ({ row }) => <ItemLink id={row.original.id} /> },
    { id: "desc", header: "Description", size: 230, accessorFn: (x) => x.description },
    num("gross", () => <Term k="Gross requirement">Needed</Term>, (x) => x.gross),
    share("hand", () => <Term k="On hand">On hand</Term>, "onHand"),
    share("order", () => <Term k="On order">On order</Term>, "onOrder"),
    share("service", "Service reserve", "service"),
    { id: "net", header: () => <Term k="Net shortage">Short</Term>, size: 95, meta: { num: true }, accessorFn: (x) => x.net, cell: ({ getValue }) => (getValue() ? <b className="short">{n(getValue())}</b> : <span className="muted">covered</span>) },
    { id: "buy", header: "Suggested buy", size: 115, meta: { num: true }, accessorFn: (x) => x.buy, cell: ({ getValue, row: { original: x } }) => x.blocked ? <span className="short" title={x.blocked}>No source for {n(x.uncovered)}</span> : (getValue() ? <b>{n(getValue())}</b> : "") },
    { id: "by", header: "Order by", size: 120, accessorFn: (x) => (x.net ? x.orderBy || "" : ""), cell: ({ getValue }) => (getValue() ? <span className={getValue() < day() ? "short" : ""}>{shortDate(getValue())}</span> : "") },
    { id: "dev", header: () => <Term k="Deviation">Deviation</Term>, size: 120, accessorFn: (x) => x.deviations.join(", "), cell: ({ row: { original: x } }) => x.deviations.map((d) => <a key={d} className="pn" href={"#deviations/" + d}>{d}</a>) },
  ];
  const rows = show === "short" ? plan.short : plan.rows;
  return (
    <div className="lab">
      <Head
        eyebrow="Plants"
        finding={plan.short.length ? `${plant.name} is short of ${plural(plan.short.length, "part", "parts")}.` : `${plant.name} is covered for its planned builds.`}
        sub={`${plural(builds.reduce((t, b) => t + b.qty, 0), "unit", "units")} still to build at ${plant.name}, counted against its own stock only.`}
      >
        <a className="btn ghost" href="#supply">Company plan</a>
        <a className="btn ghost" href="#mbom">Plant BOMs</a>
      </Head>
      {multiPlant(s) && (
        <div className="hz-tabs" role="group" aria-label="Choose a plant">
          {plans.map((p) => (
            <Button key={p.plant} variant="outline" className="pl-pick" aria-pressed={p.plant === plant.id} onClick={() => go("plants/" + p.plant)}>
              {plantName(s, p.plant)} · {p.short.length} short
            </Button>
          ))}
        </div>
      )}
      <PageIntro
        id="plants"
        purpose={<>What each <Term k="Plant">plant</Term> has, builds and is short of. Stock in one plant does not cover a shortage in another until someone moves it.</>}
        can={["Pick a plant to see its own shortages.", "Give a plant its share of stock and builds. The main plant keeps the rest.", "Send an open order line to the plant that will receive it."]}
      >
        <p>
          <b>How the numbers work.</b> The company totals on the Supply plan stay the one source. {main.name} holds whatever
          the other plants do not, so the shares always add up. Each plant builds its own subassemblies: a card made in one
          plant and shipped to another is not planned as a transfer.
        </p>
        <p>
          The company plan is these plants added up, so a shortage here always shows there too. Suggested buys can add up to
          more here, because each plant rounds up to the supplier minimum by itself. The company plan rounds once.
        </p>
      </PageIntro>
      {warnings.map((w) => <p className="note bad" key={w.text} role="status">{w.text} Planning counts the company total only. Lower the plant's share.</p>)}
      <PlanGaps s={plan.view} />

      <section className="sp-section" aria-labelledby="pl-builds">
        <h2 id="pl-builds">Builds <span className="h-sub">what {plant.name} makes, and which recipe it uses</span></h2>
        <DataTable
          inline
          label={"Builds at " + plant.name}
          data={s.buildPlan.map((b) => builds.find((x) => x.itemId === b.itemId) || { itemId: b.itemId, qty: 0, date: b.date, lot: null })}
          getRowId={(b) => b.itemId}
          columns={[
            { id: "p", header: "Product", size: 120, accessorFn: (b) => b.itemId, cell: ({ row }) => <ItemLink id={row.original.itemId} /> },
            { id: "d", header: "Description", size: 230, accessorFn: (b) => describe(s, b.itemId) },
            { id: "q", header: "To build", size: 105, meta: { num: true }, accessorFn: (b) => b.qty, cell: ({ row: { original: b } }) => isMain || !canPlan ? n(b.qty) : <EditText type="number" ariaLabel={`Builds of ${b.itemId} at ${plant.name}`} value={b.qty} onSave={(v) => edit("plantBuild", b.itemId, { qty: v }, "Builds moved. Both plants recalculated.")} /> },
            { id: "t", header: "Build date", size: 165, accessorFn: (b) => b.date, cell: ({ row: { original: b } }) => isMain || !b.qty || !canPlan ? shortDate(b.date) : <Input type="date" aria-label={`Build date of ${b.itemId} at ${plant.name}`} value={b.date} onChange={(e) => e.target.value && edit("plantBuild", b.itemId, { date: e.target.value })} /> },
            { id: "l", header: () => <Term k="Lot number">Lot</Term>, size: 90, accessorFn: (b) => b.lot || 0, cell: ({ row: { original: b } }) => b.qty ? <EditText type="number" ariaLabel={`Lot of ${b.itemId} at ${plant.name}`} disabled={!canPlan} value={b.lot ?? ""} onSave={(v) => edit("plantBuild", b.itemId, { lot: v })} /> : "" },
            { id: "r", header: "Rev", size: 70, accessorFn: (b) => currentRev(dated(plan.view, b.date), b.itemId)?.rev || "" },
            { id: "b", header: "Recipe used", size: 170, accessorFn: (b) => { const r = currentRev(dated(plan.view, b.date), b.itemId); return (r && mbomFor(s, b.itemId, plant.id, r.id)?.id) || ""; }, cell: ({ getValue }) => getValue() ? <a className="pn" href={"#mbom/" + getValue()}>{getValue()}</a> : <span className="muted">Engineering BOM</span> },
          ]}
        />
      </section>
      <section className="sp-section" aria-labelledby="pl-parts">
        <div className="row-between">
          <h2 id="pl-parts">Parts <span className="h-sub">{isMain ? "set the other plants' shares to change these" : "type a share of the company total"}</span></h2>
          <Select label="Show parts" value={show} onChange={setShow} options={[{ value: "short", label: `Short parts only (${plan.short.length})` }, { value: "all", label: `All bought parts (${plan.rows.length})` }]} />
        </div>
        <DataTable viewKey="plant-parts" label={"Parts at " + plant.name} data={rows} getRowId={(x) => x.id} columns={columns} empty="Nothing is short at this plant." />
      </section>
      {plan.assemblies.length > 0 && (
        <section className="sp-section" aria-labelledby="pl-asm">
          <h2 id="pl-asm">Subassemblies <span className="h-sub">stock is used first, then {plant.name} builds the rest</span></h2>
          <DataTable
            viewKey="plant-assemblies"
            label={"Subassemblies at " + plant.name}
            data={plan.assemblies}
            getRowId={(x) => x.id}
            columns={[
              columns[0],
              columns[1],
              columns[2],
              columns[3],
              columns[4],
              num("make", "Left to build", (x) => x.make, 115),
              { id: "start", header: "Start by", size: 120, accessorFn: (x) => x.start, cell: ({ getValue }) => (getValue() ? shortDate(getValue()) : "") },
            ]}
          />
        </section>
      )}
      <ChaseList rows={plan.rows.map((x) => ({ i: { id: x.id }, p: x }))} />
      {multiPlant(s) && lines.length > 0 && (
        <section className="sp-section" aria-labelledby="pl-lines">
          <h2 id="pl-lines">Open order lines <span className="h-sub">where each delivery goes</span></h2>
          <DataTable
            viewKey="plant-lines"
            label="Open order lines"
            data={lines}
            getRowId={(x) => x.item + x.line}
            columns={[
              { id: "l", header: "Order line", size: 140, accessorFn: (x) => x.line },
              { id: "i", header: "Part number", size: 120, accessorFn: (x) => x.item, cell: ({ row }) => <ItemLink id={row.original.item} /> },
              num("q", "Quantity", (x) => x.qty),
              { id: "d", header: "Arrives", size: 120, accessorFn: (x) => x.date, cell: ({ getValue }) => shortDate(getValue()) || "No date" },
              { id: "p", header: "Goes to", size: 180, accessorFn: (x) => receiptPlant(s, x.item, x), cell: ({ row: { original: x } }) => <Select label={"Plant for " + x.line} disabled={!canPlan} value={receiptPlant(s, x.item, x)} onChange={(v) => run("operation", { kind: "plantReceipt", id: x.request || x.line, fields: { plant: v } }, "Order line moved.")} options={plantsOf(s).map((p) => ({ value: p.id, label: p.name }))} /> },
            ]}
          />
        </section>
      )}
      <ManagePlants canPlan={canPlan} />
    </div>
  );
}

// ---------- manufacturing BOMs ----------
function MbomDetail({ m }) {
  const { s, user, run, askConfirm } = useStore();
  const [part, setPart] = useState("");
  const st = mbomState(s, m),
    rev = revById(s, m.revId),
    rows = reconcile(s, m),
    problems = m.status === "Draft" ? mbomProblems(s, m) : [],
    draft = m.status === "Draft" && canEdit(user),
    differs = rows.filter((r) => !["Same", "Reference only"].includes(r.kind)).length;
  const save = (kind, fields, text) => run("operation", { kind, id: m.id, fields }, text);
  return (
    <div className="lab">
      <p className="crumb"><a href="#mbom">Plant BOMs</a> / {m.id}</p>
      <Head
        eyebrow={m.id + " · version " + m.version}
        finding={`${plantName(s, m.plant)} builds ${m.itemId} with ${plural(differs, "difference", "differences")} from engineering.`}
        sub={<>{describe(s, m.itemId)}, Rev {rev?.rev || "removed"}. Written by {m.by}{m.releasedBy && `, released by ${m.releasedBy} on ${shortDate(m.releasedAt)}`}.</>}
      >
        <a className="btn ghost" href={"#bom-" + m.itemId}>Engineering BOM</a>
        {draft && <Button variant="outline" className="ghost" onClick={() => askConfirm({ title: `Delete draft ${m.id}?`, body: "The draft and its reasons are removed. Released versions stay.", confirmLabel: "Delete draft", tone: "danger", onConfirm: () => { if (save("mbomDelete", {}, "Draft deleted.")) go("mbom"); } })}>Delete draft</Button>}
        {m.status === "Released" && canEdit(user) && rev && (rev.status !== "Superseded" || plantRev(s, m.itemId, m.plant)?.id === rev.id) && <Button variant="outline" onClick={() => { const id = run("operation", { kind: "mbomCreate", fields: { item: m.itemId, plant: m.plant, revId: m.revId } }, "New version started."); if (id) go("mbom/" + id); }}>Start new version</Button>}
        {m.status === "Draft" && canApproveAs(user, "Engineering") && m.byId !== user.id && <Button disabled={problems.length > 0} onClick={() => save("mbomRelease", {}, "Released. Planning at this plant uses it now.")}>Release to {plantName(s, m.plant)}</Button>}
      </Head>
      <p className={"note " + (st.tone === "bad" ? "bad" : "quiet")} role="status"><b>{st.state}.</b> {st.text}</p>
      {m.status === "Draft" && (
        problems.length ? (
          <div className="note" role="status"><b>Before release:</b><ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul></div>
        ) : (
          <p className="note quiet">Every difference has a reason. The Engineering approver or an Admin, other than {m.by}, can release it.</p>
        )
      )}
      <section className="sp-section" aria-labelledby="mb-lines">
        <h2 id="mb-lines">Lines compared with engineering <span className="h-sub">differences first</span></h2>
        <DataTable
          viewKey="mbom-lines"
          label="Manufacturing BOM lines"
          data={rows}
          getRowId={(r) => r.id}
          columns={[
            { id: "p", header: "Part number", size: 120, accessorFn: (r) => r.id, cell: ({ row }) => <ItemLink id={row.original.id} /> },
            { id: "d", header: "Description", size: 210, accessorFn: (r) => describe(s, r.id) },
            { id: "k", header: "Compared", size: 145, accessorFn: (r) => r.kind, cell: ({ row: { original: r } }) => <Tag tone={r.missing ? "warn" : r.kind === "Same" ? "ok" : "neutral"}>{r.kind}</Tag> },
            { id: "e", header: "Engineering qty", size: 125, meta: { num: true }, accessorFn: (r) => r.engQty ?? -1, cell: ({ getValue }) => (getValue() < 0 ? "none" : n(getValue())) },
            { id: "q", header: "Plant qty", size: 100, meta: { num: true }, accessorFn: (r) => r.qty ?? -1, cell: ({ row: { original: r } }) => r.qty == null ? "none" : draft ? <EditText type="number" ariaLabel={"Plant quantity of " + r.id} value={r.qty} onSave={(v) => save("mbomLine", { part: r.id, qty: v })} /> : n(r.qty) },
            { id: "s", header: () => <Term k="Scrap allowance">Scrap %</Term>, size: 90, meta: { num: true }, accessorFn: (r) => r.line?.scrapPct || 0, cell: ({ row: { original: r } }) => r.line && draft ? <EditText type="number" ariaLabel={"Scrap percent of " + r.id} value={r.line.scrapPct} onSave={(v) => save("mbomLine", { part: r.id, scrapPct: v })} /> : r.line?.scrapPct || "" },
            { id: "o", header: "Used at step", size: 150, accessorFn: (r) => r.line?.step || "", cell: ({ row: { original: r } }) => r.line && draft ? <EditText ariaLabel={"Step for " + r.id} value={r.line.step} onSave={(v) => save("mbomLine", { part: r.id, step: v })} /> : r.line?.step || "" },
            { id: "w", header: "Reason for the difference", size: 280, accessorFn: (r) => r.reason, cell: ({ row: { original: r } }) => ["Same", "Reference only"].includes(r.kind) ? "" : draft ? <EditText ariaLabel={"Reason for " + r.id} placeholder="Say why" value={r.reason} onSave={(v) => save("mbomReason", { part: r.id, reason: v })} /> : r.reason },
            ...(draft ? [{ id: "a", header: "Actions", size: 120, enableSorting: false, accessorFn: () => "", cell: ({ row: { original: r } }) => r.line ? <Button variant="outline" size="sm" className="ghost small" onClick={() => save("mbomLeaveOut", { part: r.id }, r.kind === "Added at the plant" ? "Removed." : "Left out. Now say why.")}>{r.kind === "Added at the plant" ? "Remove" : "Leave out"}</Button> : r.engQty > 0 ? <Button variant="outline" size="sm" className="ghost small" onClick={() => save("mbomLine", { part: r.id, qty: r.engQty }, "Put back.")}>Put back</Button> : null }] : []),
          ]}
        />
      </section>
      {draft && (
        <section className="sp-section" aria-labelledby="mb-add">
          <h2 id="mb-add">Add a part only this plant uses</h2>
          {part ? (
            <form className="labform pl-form" onSubmit={(e) => { e.preventDefault(); if (save("mbomLine", { part, ...formOf(e) }, part + " added.")) setPart(""); }}>
              <label>Part<Input value={part} readOnly /></label>
              <label>Quantity per unit<Input name="qty" type="number" step="any" min="0" required /></label>
              <label>Used at step<Input name="step" maxLength={60} /></label>
              <label className="span2">Reason<Input name="reason" required maxLength={300} /></label>
              <Button>Add part</Button>
              <Button type="button" variant="outline" className="ghost" onClick={() => setPart("")}>Cancel</Button>
            </form>
          ) : (
            <PartPicker onPick={setPart} exclude={[m.itemId, ...m.lines.map((l) => l.childItemId)]} placeholder="Find a part to add" />
          )}
        </section>
      )}
    </div>
  );
}

export function MbomPage({ arg }) {
  const { s, user, run } = useStore();
  const [item, setItem] = useState("");
  if (arg) {
    const m = mbomById(s, arg);
    return m ? <MbomDetail key={m.id} m={m} /> : <NotFound what="Manufacturing BOM" id={arg} candidates={(s.mboms || []).map((x) => ({ id: x.id, label: x.itemId }))} backTo="mbom" backLabel="Back to changes" />;
  }
  const list = s.mboms || [];
  const stale = list.filter((m) => m.status === "Released" && mbomState(s, m).tone === "bad").length;
  const choices = s.items.filter((i) => ["Released", "Pending", "Superseded"].includes(currentRev(s, i.id)?.status) && bomOf(s, currentRev(s, i.id).id).length);
  const revs = s.revisions.filter((r) => r.itemId === item && ["Released", "Pending"].includes(r.status));
  return (
    <div className="lab">
      <Head
        eyebrow="Plant BOMs"
        finding={stale ? `${plural(stale, "plant BOM is", "plant BOMs are")} out of date with engineering.` : list.length ? "Every released plant BOM matches its engineering revision." : "No plant has its own BOM yet."}
        sub={`${plural(list.filter((m) => m.status === "Released").length, "released version", "released versions")}, ${plural(list.filter((m) => m.status === "Draft").length, "draft", "drafts")}.`}
      />
      <PageIntro
        id="mbom"
        purpose={<>The <Term k="Engineering BOM">engineering BOM</Term> says what the product is. A <Term k="Manufacturing BOM">manufacturing BOM</Term> says how one plant builds it. Planning at that plant uses it.</>}
        can={["Open a plant BOM to see every difference from engineering, and why.", "Start one from a released revision, or early from a revision still on an open ECO.", "After an ECO, start the next one: the plant's own choices carry over."]}
      >
        <p>A plant with no manufacturing BOM for a revision builds from the engineering BOM. If engineering changes the BOM under a released plant BOM, it is marked out of date and planning goes back to engineering's until it is redone.</p>
      </PageIntro>
      <DataTable
        viewKey="mbom-list"
        label="Manufacturing BOMs"
        data={list}
        getRowId={(m) => m.id}
        empty="No manufacturing BOMs yet. Plants build from the engineering BOM."
        columns={[
          { id: "id", header: "Plant BOM", size: 120, accessorFn: (m) => m.id, cell: ({ getValue }) => <a className="pn" href={"#mbom/" + getValue()}>{getValue()}</a> },
          { id: "i", header: "Assembly", size: 120, accessorFn: (m) => m.itemId, cell: ({ row }) => <ItemLink id={row.original.itemId} /> },
          { id: "d", header: "Description", size: 230, accessorFn: (m) => describe(s, m.itemId) },
          { id: "p", header: "Plant", size: 130, accessorFn: (m) => plantName(s, m.plant) },
          { id: "r", header: "Rev", size: 70, accessorFn: (m) => revById(s, m.revId)?.rev || "" },
          { id: "v", header: "Version", size: 90, meta: { num: true }, accessorFn: (m) => m.version },
          { id: "s", header: "State", size: 120, accessorFn: (m) => mbomState(s, m).state, cell: ({ row: { original: m } }) => { const x = mbomState(s, m); return <Tag tone={x.tone === "info" ? "neutral" : x.tone}>{x.state}</Tag>; } },
          { id: "w", header: "What it means", size: 330, accessorFn: (m) => mbomState(s, m).text },
        ]}
      />
      {canEdit(user) ? (
        <section className="sp-section" aria-labelledby="mb-new">
          <h2 id="mb-new">Start a plant BOM</h2>
          <form className="labform pl-form" onSubmit={(e) => { e.preventDefault(); const id = run("operation", { kind: "mbomCreate", fields: formOf(e) }, "Draft started from engineering."); if (id) go("mbom/" + id); }}>
            <label className="span2">Assembly
              <select name="item" required value={item} onChange={(e) => setItem(e.target.value)}>
                <option value="">Choose an assembly</option>
                {choices.map((i) => <option key={i.id} value={i.id}>{i.id} · {describe(s, i.id)}</option>)}
              </select>
            </label>
            <label>Plant<select name="plant">{plantsOf(s).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <label>Engineering revision<select name="revId" key={item} disabled={!item}>{revs.map((r) => <option key={r.id} value={r.id}>Rev {r.rev}{r.status === "Pending" ? ` (waiting on ${r.ecoId})` : ""}</option>)}</select></label>
            <Button disabled={!item}>Start draft</Button>
          </form>
        </section>
      ) : (
        <p className="muted">An Engineer or Admin writes plant BOMs. The Engineering approver releases them.</p>
      )}
    </div>
  );
}

// ---------- deviations and waivers ----------
const TONE = { Active: "ok", Scheduled: "ok", "In Review": "warn", Rejected: "bad", Expired: "bad" };

function DeviationForm({ d, done }) {
  const { s, run } = useStore();
  const [type, setType] = useState(d?.type || "Deviation");
  const [dirty, setDirty] = useState(false);
  const parts = s.items.filter((i) => currentRev(s, i.id));
  const options = parts.map((i) => <option key={i.id} value={i.id}>{i.id} · {describe(s, i.id)}</option>);
  return (
    <form
      className="labform pl-form"
      onChange={() => setDirty(true)}
      onSubmit={(e) => {
        e.preventDefault();
        const id = run("operation", { kind: "deviationSave", id: d?.id, fields: formOf(e) }, "Draft saved.");
        if (id) { setDirty(false); done(id); }
      }}
    >
      <UnsavedGuard dirty={dirty} what="this request" />
      <label>Type<select name="type" value={type} onChange={(e) => setType(e.target.value)}>{DEVIATION_TYPES.map((t) => <option key={t}>{t}</option>)}</select></label>
      <label className="span2">Title<Input name="title" required maxLength={160} defaultValue={d?.title} /></label>
      <p className="wide muted">{type === "Deviation" ? "Ask before building: allow something different from the released design for a limited number of units." : "Ask after building: accept units that already exist and miss a requirement."}</p>
      <label className="span2">Part<select name="item" required defaultValue={d?.item || ""}><option value="">Choose a part</option>{options}</select></label>
      <label>Plant<select name="plant" defaultValue={d?.plant}>{plantsOf(s).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      {type === "Deviation" && <label className="span2">Use this part instead (optional)<select name="substitute" defaultValue={d?.substitute || ""}><option value="">No substitute</option>{options}</select></label>}
      <label>Limit (units of the part)<Input name="qty" type="number" min="1" step="1" required defaultValue={d?.qty} /></label>
      <label>Valid from<Input name="from" type="date" required defaultValue={d?.from || day()} /></label>
      <label>Valid to<Input name="to" type="date" required defaultValue={d?.to} /></label>
      <label className="span2">{type === "Waiver" ? "Lots or serial numbers accepted" : "Lots or serial numbers (optional)"}<Input name="lots" required={type === "Waiver"} maxLength={200} defaultValue={d?.lots} /></label>
      <label className="wide">Reason<Input name="reason" required defaultValue={d?.reason} /></label>
      <label className="wide">What keeps the risk contained<Input name="containment" defaultValue={d?.containment} /></label>
      <label className="span2">Change that fixes it for good (optional)<select name="change" defaultValue={d?.change || ""}><option value="">None yet</option>{s.changes.filter((c) => !["Closed", "Cancelled"].includes(c.status)).map((c) => <option key={c.id} value={c.id}>{c.id} · {c.title}</option>)}</select></label>
      <div className="inline wide">
        <Button>Save draft</Button>
        <Button type="button" variant="outline" className="ghost" onClick={() => { setDirty(false); done(d?.id); }}>Cancel</Button>
      </div>
    </form>
  );
}

function DeviationDetail({ d }) {
  const { s, user, run, askPrompt } = useStore();
  const [editing, setEditing] = useState(false);
  const [comment, setComment] = useState("");
  const state = deviationState(d);
  const act = (kind, fields, text) => run("operation", { kind, id: d.id, fields }, text);
  const mine = d.status === "In Review" && d.byId !== user.id && !d.approvals.some((a) => a.signerId === user.id) ? d.approvals.find((a) => !a.decision && canApproveAs(user, a.role)) : null;
  const live = !["Closed", "Rejected"].includes(d.status);
  const word = d.type.toLowerCase();
  const next =
    d.status === "Draft" ? "Submit it for Engineering and Quality to sign."
    : d.status === "In Review" ? `Waiting for ${d.approvals.filter((a) => !a.decision).map((a) => a.role).join(" and ")}.`
    : state === "Active" ? `${plural(remainingOf(d), "unit", "units")} left. Record each use so the limit holds.`
    : state === "Scheduled" ? `Starts ${shortDate(d.from)}.`
    : state === "Expired" ? "The end date has passed. Do not build under it. Raise a new one if it is still needed."
    : state === "Used up" ? "The limit is reached. Do not build more under it."
    : state === "Closed" ? `Closed by ${d.closedBy}: ${d.closeNote}`
    : `Rejected: ${d.approvals.find((a) => a.decision === "Rejected")?.comment}`;
  if (editing) return <div className="lab"><Head eyebrow={d.id} finding={"Edit " + word} sub="Drafts can be edited until they are submitted." /><DeviationForm d={d} done={() => setEditing(false)} /></div>;
  return (
    <div className="lab">
      <p className="crumb"><a href="#deviations">Deviations</a> / {d.id}</p>
      <Head eyebrow={d.type + " " + d.id} finding={d.title} sub={<>Raised by {d.by} on {shortDate(d.at)} for {plantName(s, d.plant)}.</>}>
        {d.status === "Draft" && (d.byId === user.id || user.role === "Admin") && <Button variant="outline" className="ghost" onClick={() => setEditing(true)}>Edit</Button>}
        {live && user.role !== "Viewer" && (d.byId === user.id || user.role === "Admin" || user.approvalRole === "Quality") && (
          <Button variant="outline" className="ghost" onClick={() => askPrompt({ title: `Close ${d.id}?`, body: "No more units can be used under it.", promptLabel: "Why is it being closed?", promptPlaceholder: "Reason", confirmLabel: "Close " + word, onConfirm: (note) => act("deviationClose", { note }, "Closed.") })}>Close</Button>
        )}
        {d.status === "Draft" && (d.byId === user.id || canEdit(user)) && <Button onClick={() => act("deviationSubmit", {}, "Sent to Engineering and Quality.")}>Submit for approval</Button>}
      </Head>
      <p className={"note " + (TONE[state] === "bad" ? "bad" : "quiet")} role="status"><b>{state}.</b> {next}</p>
      <dl className="pl-facts">
        <div><dt>Part</dt><dd><ItemLink id={d.item} /> {describe(s, d.item)}</dd></div>
        {d.substitute && <div><dt>Use instead</dt><dd><ItemLink id={d.substitute} /> {describe(s, d.substitute)}</dd></div>}
        <div><dt>Limit</dt><dd>{n(usedOf(d))} of {n(d.qty)} units used</dd></div>
        <div><dt>Valid</dt><dd>{shortDate(d.from)} to {shortDate(d.to)}</dd></div>
        {d.lots && <div><dt>Lots or serials</dt><dd>{d.lots}</dd></div>}
        <div><dt>Reason</dt><dd>{d.reason}</dd></div>
        <div><dt>Containment</dt><dd>{d.containment || "Not stated"}</dd></div>
        <div><dt>Permanent fix</dt><dd>{d.change ? <ChangeLink id={d.change} /> : "None linked. An exception does not change the design."}</dd></div>
      </dl>
      {d.approvals.length > 0 && (
        <section className="sp-section" aria-labelledby="dv-sign">
          <h2 id="dv-sign">Approvals</h2>
          <ul className="pl-signs">
            {d.approvals.map((a) => <li key={a.role}><b>{a.role}</b> {a.decision ? <><Tag tone={a.decision === "Approved" ? "ok" : "bad"}>{a.decision}</Tag> {a.by}, {shortDate(a.at)}{a.comment && ". " + a.comment}</> : <Tag tone="warn">Waiting</Tag>}</li>)}
          </ul>
          {mine && (
            <div className="labform pl-form">
              <label className="span2">Comment (needed to reject)<Input value={comment} onChange={(e) => setComment(e.target.value)} /></label>
              <Button onClick={() => act("deviationDecide", { role: mine.role, decision: "Approved", comment }, "Approved.") && setComment("")}>Approve for {mine.role}</Button>
              <Button variant="outline" className="ghost" onClick={() => act("deviationDecide", { role: mine.role, decision: "Rejected", comment }, "Rejected.")}>Reject</Button>
            </div>
          )}
        </section>
      )}
      {d.status === "Approved" && (
        <section className="sp-section" aria-labelledby="dv-use">
          <h2 id="dv-use">Units used</h2>
          {d.uses.length ? (
            <DataTable inline label="Units used" data={d.uses} getRowId={(_, i) => String(i)} columns={[
              { id: "a", header: "Date", size: 130, accessorFn: (x) => x.at, cell: ({ getValue }) => shortDate(getValue()) },
              { id: "q", header: "Units", size: 90, meta: { num: true }, accessorFn: (x) => x.qty },
              { id: "l", header: "Lot built", size: 160, accessorFn: (x) => x.lot || "" },
              { id: "b", header: "Recorded by", size: 160, accessorFn: (x) => x.by },
            ]} />
          ) : <Empty>Nothing used yet.</Empty>}
          {state === "Active" && user.role !== "Viewer" && (
            <form className="labform pl-form" onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget; if (act("deviationUse", formOf(e), "Recorded.")) form.reset(); }}>
              <label>Units used now<Input name="qty" type="number" min="1" max={remainingOf(d)} step="1" required /></label>
              <label>Lot built<Input name="lot" maxLength={80} /></label>
              <Button>Record use</Button>
            </form>
          )}
        </section>
      )}
    </div>
  );
}

export function DeviationsPage({ arg }) {
  const { s, user } = useStore();
  const [adding, setAdding] = useState(false);
  if (arg) {
    const d = s.deviations?.find((x) => x.id === arg);
    return d ? <DeviationDetail key={d.id} d={d} /> : <NotFound what="Deviation" id={arg} candidates={(s.deviations || []).map((x) => ({ id: x.id, label: x.title }))} backTo="deviations" backLabel="Back to changes" />;
  }
  const list = s.deviations || [];
  const live = list.filter((d) => ["Active", "Scheduled"].includes(deviationState(d))).length,
    waiting = list.filter((d) => d.status === "In Review").length;
  return (
    <div className="lab">
      <Head
        eyebrow="Deviations and waivers"
        finding={list.length ? `${plural(live, "exception is", "exceptions are")} live and ${plural(waiting, "is", "are")} waiting for approval.` : "Nothing is being built outside the released design."}
        sub="Every exception has a quantity limit and an end date."
      >
        {user.role !== "Viewer" && !adding && <Button onClick={() => setAdding(true)}>New request</Button>}
      </Head>
      <PageIntro
        id="deviations"
        purpose={<>Short, approved exceptions that keep a line running. A <Term k="Deviation">deviation</Term> is agreed before building. A <Term k="Waiver">waiver</Term> accepts units already built.</>}
        can={["Ask to use another part for a limited number of units.", "Sign the Engineering or Quality step, if that is your role.", "Record units used, so nobody goes past the limit."]}
      >
        <p>An approved substitute shows up in the plant plan straight away. It covers only what would be short, up to the units left, and the substitute part gets the extra demand. A lasting fix still needs an ECO.</p>
      </PageIntro>
      {adding && <DeviationForm done={(id) => { setAdding(false); if (id) go("deviations/" + id); }} />}
      <DataTable
        viewKey="deviations"
        label="Deviations and waivers"
        data={list}
        getRowId={(d) => d.id}
        empty="No deviations or waivers."
        columns={[
          { id: "id", header: "Number", size: 110, accessorFn: (d) => d.id, cell: ({ getValue }) => <a className="pn" href={"#deviations/" + getValue()}>{getValue()}</a> },
          { id: "t", header: "Title", size: 280, accessorFn: (d) => d.title },
          { id: "k", header: "Type", size: 100, accessorFn: (d) => d.type },
          { id: "s", header: "State", size: 110, accessorFn: (d) => deviationState(d), cell: ({ getValue }) => <Tag tone={TONE[getValue()]}>{getValue()}</Tag> },
          { id: "i", header: "Part", size: 115, accessorFn: (d) => d.item, cell: ({ getValue }) => <ItemLink id={getValue()} /> },
          { id: "u", header: "Use instead", size: 115, accessorFn: (d) => d.substitute, cell: ({ getValue }) => (getValue() ? <ItemLink id={getValue()} /> : "") },
          { id: "p", header: "Plant", size: 120, accessorFn: (d) => plantName(s, d.plant) },
          { id: "q", header: "Used", size: 110, meta: { num: true }, accessorFn: (d) => usedOf(d), cell: ({ row: { original: d } }) => `${n(usedOf(d))} of ${n(d.qty)}` },
          { id: "e", header: "Ends", size: 120, accessorFn: (d) => d.to, cell: ({ getValue }) => shortDate(getValue()) },
        ]}
      />
    </div>
  );
}
