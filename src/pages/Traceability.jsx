import { useMemo, useState } from "react";
import { useStore } from "../lib/store.jsx";
import { Empty, Field, GLOSSARY, ItemLink, NextStep, PageIntro, Select, Term } from "../components/ui.jsx";
import { DataTable } from "../components/DataTable.jsx";
import { Button } from "../components/kit/button";
import { Input } from "../components/kit/input";
import { today } from "../lib/controls.js";
import { canEdit, currentRev } from "../lib/rules.js";
import { localTime } from "../lib/work.js";
import { TRACKING, activeParts, claimPatterns, contentsOf, coverage, lotById, lotUse, openRecallFor, parentsOf, recallScope, trackingOf, unitById } from "../lib/traceability.js";
import { RecordBuild, TraceImport } from "./TraceRecord.jsx";
import { Recalls, Warranty } from "./TraceRecalls.jsx";
import "./trace.css";

Object.assign(GLOSSARY, {
  "Serial number": "A number that belongs to one single unit, like the number on the label of one card.",
  Lot: "A group of the same part that was made or delivered together. If one part of a lot is bad, the others may be too.",
  "As-built record": "The list of what really went into one unit, with the lot or serial of each part. The BOM says what should go in. The as-built record says what did.",
  Recall: "A decision to find every unit that has a problem part, tell the customers, and fix or replace the units.",
  Quarantine: "A hold on a lot. Nothing from it may go into a unit, and no unit that contains it may ship.",
  "Possible unit": "A unit whose BOM uses the part, but nobody recorded which lot went in. It cannot be ruled out, so someone has to look.",
});

export const UNIT_TONE = { "In stock": "neutral", Installed: "info", Shipped: "ok", Returned: "warn", Scrapped: "bad" };
export const Stamp = ({ tone = "neutral", children }) => <span className={"stamp " + tone}>{children}</span>;
export const UnitLink = ({ unit }) => <a className="pn" href={"#trace/unit-" + unit.id}>{unit.serial}</a>;
export const LotLink = ({ lot }) => <a className="pn" href={"#trace/lot-" + lot.id}>{lot.lotNo}</a>;
export const named = (s, id) => id + " · " + (currentRev(s, id)?.description || "");
export const isQuality = (u) => u.role === "Admin" || u.approvalRole === "Quality";

export function Log({ rows }) {
  return (
    <section className="card" aria-label="History">
      <h2>History</h2>
      <ul className="trace-log">
        {rows.map((r, i) => <li key={i}>{r.text} <span className="muted">· {r.by} · {localTime(r.at)}</span></li>)}
      </ul>
    </section>
  );
}

const SECTIONS = [["", "Find"], ["units", "Units"], ["lots", "Lots"], ["build", "Record a build"], ["recalls", "Recalls"], ["warranty", "Warranty"], ["import", "Import"]];

export function Traceability({ arg = "" }) {
  const { s, user } = useStore();
  const [kind, id] = arg.includes("-") ? [arg.slice(0, arg.indexOf("-")), arg.slice(arg.indexOf("-") + 1)] : [arg, ""];
  const section = { unit: "units", lot: "lots", scope: "recalls", RCL: "recalls", claim: "warranty" }[kind] ?? kind;
  const writer = user.role !== "Viewer";
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Traceability</h1>
          <p className="muted">What went into each unit, where the unit is now, and which units a bad lot reached.</p>
        </div>
      </div>
      <PageIntro
        id="trace"
        purpose={<>Keep an <Term k="As-built record">as-built record</Term> of every unit, so a bad part can be traced to the customers who have it.</>}
        can={["Look up any serial or lot number.", "Record a build: which lots and serials went into which units.", "Check a suspect lot, open a recall, and handle warranty claims."]}
      >
        <p>Stock quantities stay in your ERP. Recording a lot or a build here does not change stock on hand.</p>
      </PageIntro>
      {s.hidden?.items?.length > 0 && (
        <div className="note bad" role="note">
          Some products are hidden from you, so the lists here may be incomplete. Ask an Admin before you decide who to contact in a recall.
        </div>
      )}
      <nav className="trace-nav" aria-label="Traceability sections">
        {SECTIONS.map(([key, label]) => (
          <a key={key} href={"#trace" + (key && "/" + key)} aria-current={section === key ? "page" : undefined}>{label}</a>
        ))}
      </nav>
      {kind === "" && <Find />}
      {kind === "units" && <Units />}
      {kind === "unit" && <Unit key={id} id={id} writer={writer} />}
      {kind === "lots" && <Lots writer={writer} />}
      {kind === "lot" && <LotPage key={id} id={id} />}
      {kind === "build" && <RecordBuild writer={writer} />}
      {["recalls", "scope", "RCL"].includes(kind) && <Recalls key={arg} scopeLot={kind === "scope" ? id : ""} recallId={kind === "RCL" ? arg : ""} writer={writer} />}
      {["warranty", "claim"].includes(kind) && <Warranty key={arg} unitId={kind === "claim" ? id : ""} writer={writer} />}
      {kind === "import" && <TraceImport writer={writer} />}
    </>
  );
}

function Find() {
  const { s } = useStore();
  const [q, setQ] = useState("");
  const units = s.builtUnits || [], lots = s.traceLots || [];
  const text = q.trim().toUpperCase();
  const hits = useMemo(() => {
    if (text.length < 2) return null;
    const near = (x) => String(x || "").toUpperCase().includes(text);
    return {
      units: units.filter((u) => near(u.serial) || near(u.customer) || near(u.workOrder)).slice(0, 25),
      lots: lots.filter((l) => near(l.lotNo) || near(l.dateCode)).slice(0, 25),
    };
  }, [text, units, lots]);
  const open = (s.recalls || []).filter((r) => r.state !== "Closed");
  const claims = (s.warrantyClaims || []).filter((c) => c.state === "Open");
  const worst = claimPatterns(s).rows.filter((r) => lotById(s, r.lotId)?.state === "Available")[0];
  const lot = worst && lotById(s, worst.lotId);
  if (!units.length && !lots.length)
    return <Empty action={{ label: "Record a build", to: "trace/build" }}>No lots or units are on record yet. Receive a lot first, then record a build. You can also import both from CSV.</Empty>;
  return (
    <>
      {lot && (
        <NextStep tone="fix" title={worst.failed + " of the " + worst.units + " shipped units with lot " + lot.lotNo + " have a warranty claim"} action={<a className="btn" href={"#trace/scope-" + lot.id}>See every unit with this lot</a>}>
          <p>The lot is {named(s, lot.itemId)}. This does not prove the lot is the cause, but it is the first place to look.</p>
        </NextStep>
      )}
      <section className="card" aria-label="Find a serial or lot">
        <h2>Find a serial or lot</h2>
        <Field label="Serial, lot, customer or work order">
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="For example EMB-26-0007" />
        </Field>
        {hits && (
          <div role="status">
            {!hits.units.length && !hits.lots.length && <p>Nothing on record matches "{q.trim()}".</p>}
            <ul className="trace-log">
              {hits.lots.map((l) => <li key={l.id}>Lot <LotLink lot={l} /> · {named(s, l.itemId)} <Stamp tone={l.state === "Available" ? "ok" : "bad"}>{l.state}</Stamp></li>)}
              {hits.units.map((u) => <li key={u.id}>Unit <UnitLink unit={u} /> · {named(s, u.itemId)} Rev {u.rev} <Stamp tone={UNIT_TONE[u.state]}>{u.state}</Stamp> {u.customer && <span className="muted">{u.customer}</span>}</li>)}
            </ul>
          </div>
        )}
      </section>
      <div className="edge-kpis">
        {[
          ["Units on record", units.length, "units"],
          ["With customers", units.filter((u) => u.state === "Shipped").length, "units"],
          ["Lots in quarantine", lots.filter((l) => l.state === "Quarantined").length, "lots"],
          ["Open recalls", open.length, "recalls"],
          ["Open warranty claims", claims.length, "warranty"],
        ].map(([label, n, to]) => (
          <div key={label} className="edge-kpi"><span>{label}</span><strong>{n}</strong><small><a href={"#trace/" + to}>Open the list</a></small></div>
        ))}
      </div>
    </>
  );
}

function Units() {
  const { s } = useStore();
  const [state, setState] = useState("");
  const parents = useMemo(() => parentsOf(s), [s]);
  const all = s.builtUnits || [];
  const rows = all.filter((u) => !state || u.state === state);
  const columns = [
    { id: "serial", header: "Serial", size: 140, accessorFn: (u) => u.serial, cell: ({ row }) => <UnitLink unit={row.original} /> },
    { id: "item", header: "Product", size: 120, accessorFn: (u) => u.itemId, cell: ({ row }) => <ItemLink id={row.original.itemId} /> },
    { id: "rev", header: "Rev", size: 70, accessorFn: (u) => u.rev },
    { id: "built", header: "Built on", size: 110, accessorFn: (u) => u.builtOn },
    { id: "wo", header: "Work order", size: 120, accessorFn: (u) => u.workOrder },
    { id: "state", header: "Where it is", size: 130, accessorFn: (u) => u.state, cell: ({ row }) => <Stamp tone={UNIT_TONE[row.original.state]}>{row.original.state}</Stamp> },
    { id: "customer", header: "Customer or parent unit", size: 220, accessorFn: (u) => parents.get(u.id)?.serial || u.customer, cell: ({ row: { original: u } }) => (parents.has(u.id) ? <>In <UnitLink unit={parents.get(u.id)} /></> : u.customer) },
    { id: "warranty", header: "Warranty until", size: 130, accessorFn: (u) => u.warrantyEnd },
  ];
  return (
    <section className="card" aria-label="Units">
      <h2>Units we built</h2>
      <div className="fields">
        <label>Show<Select label="Show units" value={state} onChange={setState} options={[{ value: "", label: "All units" }, ...Object.keys(UNIT_TONE)]} /></label>
      </div>
      <DataTable label="Units" viewKey="trace-units" data={rows} getRowId={(u) => u.id} columns={columns} empty={<Empty action={{ label: "Record a build", to: "trace/build" }}>No unit matches.</Empty>} />
      <ShipForm units={all.filter((u) => u.state === "In stock")} />
    </section>
  );
}

function ShipForm({ units }) {
  const { s, user, run } = useStore();
  const products = [...new Set(units.map((u) => u.itemId))];
  const [item, setItem] = useState("");
  const [picked, setPicked] = useState([]);
  if (user.role === "Viewer" || !units.length) return null;
  const product = products.includes(item) ? item : products[0];
  const list = units.filter((u) => u.itemId === product);
  return (
    <details className="trace-more">
      <summary>Record a shipment</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = Object.fromEntries(new FormData(e.currentTarget));
          if (run("operation", { kind: "unitShip", fields: { unitIds: list.filter((u) => picked.includes(u.id)).map((u) => u.id), customer: f.customer, date: f.date, months: f.months } }, "Shipment recorded. The warranty starts on the ship date.") !== undefined) setPicked([]);
        }}
      >
        <div className="fields">
          <label>Product<Select label="Product to ship" value={product} onChange={(v) => { setItem(v); setPicked([]); }} options={products.map((id) => ({ value: id, label: named(s, id) }))} /></label>
          <label>Customer<Input name="customer" required maxLength={80} /></label>
          <label>Ship date<Input name="date" type="date" max={today()} defaultValue={today()} required /></label>
          <label>Warranty in months<Input name="months" type="number" min="0" max="240" step="1" defaultValue="24" required /></label>
        </div>
        <fieldset className="ticks">
          <legend>Units in stock</legend>
          {list.map((u) => <label key={u.id} className="tick"><input type="checkbox" checked={picked.includes(u.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, u.id] : picked.filter((x) => x !== u.id))} /><span>{u.serial}, Rev {u.rev}</span></label>)}
        </fieldset>
        <Button disabled={!list.some((u) => picked.includes(u.id))}>Record shipment</Button>
      </form>
    </details>
  );
}

function Unit({ id, writer }) {
  const { s, run } = useStore();
  const unit = unitById(s, id);
  const [part, setPart] = useState("");
  if (!unit) return <Empty action={{ label: "All units", to: "trace/units" }}>This unit is not on record, or it belongs to a product you may not see.</Empty>;
  const parent = parentsOf(s).get(unit.id);
  const inside = contentsOf(s, unit);
  const missing = coverage(s, unit).filter((c) => c.missing);
  const untracked = coverage(s, unit).filter((c) => c.track === "none").length;
  const recall = openRecallFor(s, [unit.id]);
  const moves = { "In stock": [["Scrapped", "Scrap it"]], Shipped: [["Returned", "Record a return"]], Returned: [...(unit.customer ? [["Shipped", "Send it back to " + unit.customer]] : []), ["In stock", "Put it back in stock"], ["Scrapped", "Scrap it"]] }[unit.state] || [];
  const columns = [
    { id: "part", header: "Part", size: 170, accessorFn: (r) => r.part.itemId, cell: ({ row: { original: r } }) => <>{r.depth > 0 && <span className="trace-depth">{"· ".repeat(r.depth)}</span>}<ItemLink id={r.part.itemId} /></> },
    { id: "text", header: "Description", size: 240, accessorFn: (r) => currentRev(s, r.part.itemId)?.description },
    { id: "qty", header: "Quantity", size: 90, accessorFn: (r) => r.part.qty },
    { id: "id", header: "Lot or serial", size: 160, accessorFn: (r) => r.child?.serial || lotById(s, r.part.lotId)?.lotNo || "", cell: ({ row: { original: r } }) => (r.child ? <UnitLink unit={r.child} /> : lotById(s, r.part.lotId) ? <LotLink lot={lotById(s, r.part.lotId)} /> : "Hidden") },
    { id: "in", header: "Inside", size: 140, accessorFn: (r) => r.unit.serial },
    { id: "state", header: "Status", size: 220, accessorFn: (r) => (r.part.off ? "Removed" : "Fitted"), cell: ({ row: { original: r } }) => (r.part.off ? <><Stamp tone="warn">Removed</Stamp> {r.part.off}</> : <><Stamp tone="ok">Fitted</Stamp> {r.part.on}</>) },
    { id: "note", header: "Note", size: 240, accessorFn: (r) => [r.part.insteadOf && "Used instead of " + r.part.insteadOf, r.part.why || r.part.note].filter(Boolean).join(". ") },
  ];
  return (
    <>
      <section className="card" aria-label="Unit">
        <h2>{unit.serial} <Stamp tone={UNIT_TONE[unit.state]}>{unit.state}</Stamp></h2>
        <p><ItemLink id={unit.itemId} /> {currentRev(s, unit.itemId)?.description}, built as Rev {unit.rev} on {unit.builtOn}{unit.workOrder && " on work order " + unit.workOrder}.{unit.note && " Note: " + unit.note}</p>
        {parent && <p>Fitted in <UnitLink unit={parent} />{parent.customer && ", which is with " + parent.customer}.</p>}
        {unit.customer && <p>Shipped to <b>{unit.customer}</b> on {unit.shippedOn}. Warranty until {unit.warrantyEnd}{unit.warrantyEnd < today() && " (ended)"}.</p>}
        {recall && <div className="note bad">This unit is on open recall <a href={"#trace/" + recall.id}>{recall.id}</a>: {recall.title}.</div>}
        {unit.shippedOn && writer && unit.state !== "Scrapped" && <p><a href={"#trace/claim-" + unit.id}>Open a warranty claim</a></p>}
      </section>
      <section className="card" aria-label="What is inside">
        <h2>What is inside</h2>
        {missing.length > 0 && (
          <div className="note bad">
            <b>The record is incomplete.</b> No lot or serial was written down for {missing.map((m) => m.missing + " x " + m.itemId).join(", ")}. In a recall of {missing.length === 1 ? "this part" : "these parts"} the unit counts as <Term k="Possible unit">possible</Term>.
          </div>
        )}
        {inside.length ? <DataTable inline label="Parts inside" viewKey="trace-inside" data={inside} getRowId={(r) => r.part.id} columns={columns} /> : <Empty>No parts were recorded for this unit.</Empty>}
        {untracked > 0 && <p className="muted">{untracked} other BOM lines are not tracked. See <a href="#trace/lots">Lots</a> for what is tracked.</p>}
      </section>
      {writer && unit.state !== "Scrapped" && (
        <section className="card" aria-label="Update this unit">
          <h2>Update this unit</h2>
          {activeParts(unit).length > 0 && (
            <details className="trace-more">
              <summary>Record a replaced part</summary>
              <div className="fields">
                <label>Part taken out<Select label="Part taken out" value={part} onChange={setPart} options={[{ value: "", label: "Choose a part" }, ...activeParts(unit).map((p) => ({ value: p.id, label: p.qty + " x " + p.itemId + " · " + (unitById(s, p.unitId)?.serial || lotById(s, p.lotId)?.lotNo || "") }))]} /></label>
              </div>
              {part && <SwapForm key={part} unit={unit} partId={part} done={() => setPart("")} />}
            </details>
          )}
          {moves.map(([state, label]) => (
            <details key={state} className="trace-more">
              <summary>{label}</summary>
              <form className="inline" onSubmit={(e) => { e.preventDefault(); run("operation", { kind: "unitStatus", id: unit.id, fields: { state, reason: new FormData(e.currentTarget).get("reason") } }, unit.serial + " updated."); }}>
                <label className="grow">Reason<Input name="reason" required maxLength={300} /></label>
                <Button variant="outline" className="ghost">{label}</Button>
              </form>
            </details>
          ))}
          {!moves.length && !activeParts(unit).length && <p className="muted">Nothing to update while the unit is {unit.state.toLowerCase()}.</p>}
        </section>
      )}
      <Log rows={unit.log} />
    </>
  );
}

function SwapForm({ unit, partId, done }) {
  const { s, run } = useStore();
  const old = unit.parts.find((p) => p.id === partId);
  const slot = old.insteadOf || old.itemId;
  const options = [slot, ...(s.alternates || []).filter((a) => a.itemId === slot && a.status === "Approved").map((a) => a.altItemId)];
  const [item, setItem] = useState(slot);
  const bySerial = trackingOf(s, item) === "serial";
  const used = useMemo(() => lotUse(s), [s]);
  const lots = (s.traceLots || []).filter((l) => l.itemId === item && l.state === "Available" && l.qty > (used.get(l.id) || 0));
  const spare = (s.builtUnits || []).filter((u) => u.itemId === item && ["In stock", "Returned"].includes(u.state));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.currentTarget));
        if (run("operation", { kind: "unitSwap", id: unit.id, fields: { ...f, partId, item, qty: Number(f.qty || 1) } }, "Replacement recorded.") !== undefined) done();
      }}
    >
      <div className="fields">
        {options.length > 1 && <label>Part put in<Select label="Part put in" value={item} onChange={setItem} options={options.map((x) => ({ value: x, label: named(s, x) }))} /></label>}
        {!old.unitId && <label>How many were replaced<Input name="qty" type="number" min="1" max={old.qty} step="1" defaultValue={old.qty} required /></label>}
        {bySerial ? (
          <label>Serial of the new part<select name="serial" required><option value="">Choose a unit in stock</option>{spare.map((u) => <option key={u.id}>{u.serial}</option>)}</select></label>
        ) : (
          <label>Lot of the new part<select name="lotId" required><option value="">Choose a lot</option>{lots.map((l) => <option key={l.id} value={l.id}>{l.lotNo} · {l.qty - (used.get(l.id) || 0)} left</option>)}</select></label>
        )}
        <label>Repair date<Input name="date" type="date" min={old.on} max={today()} defaultValue={today()} required /></label>
        <label>Why it was replaced<Input name="reason" required maxLength={300} /></label>
      </div>
      <Button>Record the replacement</Button>
    </form>
  );
}

function Lots({ writer }) {
  const { s, user, run } = useStore();
  const used = useMemo(() => lotUse(s), [s]);
  const [item, setItem] = useState("");
  const [rule, setRule] = useState("");
  const lotParts = s.items.filter((i) => trackingOf(s, i.id) === "lot").map((i) => ({ value: i.id, label: named(s, i.id) }));
  const columns = [
    { id: "lot", header: "Lot", size: 140, accessorFn: (l) => l.lotNo, cell: ({ row }) => <LotLink lot={row.original} /> },
    { id: "item", header: "Part", size: 120, accessorFn: (l) => l.itemId, cell: ({ row }) => <ItemLink id={row.original.itemId} /> },
    { id: "text", header: "Description", size: 230, accessorFn: (l) => currentRev(s, l.itemId)?.description },
    { id: "received", header: "Received", size: 110, accessorFn: (l) => l.received },
    { id: "supplier", header: "Supplier", size: 180, accessorFn: (l) => s.suppliers.find((x) => x.id === l.supplierId)?.name || "" },
    { id: "qty", header: "Received quantity", size: 140, accessorFn: (l) => l.qty },
    { id: "used", header: "Built in", size: 90, accessorFn: (l) => used.get(l.id) || 0 },
    { id: "state", header: "Status", size: 130, accessorFn: (l) => l.state, cell: ({ row }) => <Stamp tone={row.original.state === "Available" ? "ok" : "bad"}>{row.original.state}</Stamp> },
  ];
  return (
    <>
      <section className="card" aria-label="Lots">
        <h2>Lots received</h2>
        <DataTable label="Lots" viewKey="trace-lots" data={s.traceLots || []} getRowId={(l) => l.id} columns={columns} empty={<Empty>No lot is on record yet. Add the first one below.</Empty>} />
        {writer && (
          <details className="trace-more">
            <summary>Add a lot</summary>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget, f = Object.fromEntries(new FormData(form));
                if (run("operation", { kind: "lotReceive", fields: { ...f, item, qty: Number(f.qty) } }, "Lot " + f.lotNo + " is on record. Stock in the ERP was not changed.") !== undefined) form.reset();
              }}
            >
              <div className="fields">
                <label>Part<Select label="Part of the lot" value={item} onChange={setItem} options={[{ value: "", label: "Choose a part" }, ...lotParts]} /></label>
                <label>Lot number<Input name="lotNo" required maxLength={60} /></label>
                <label>Quantity received<Input name="qty" type="number" min="1" step="1" required /></label>
                <label>Received on<Input name="received" type="date" max={today()} defaultValue={today()} required /></label>
                <label>Supplier<select name="supplierId"><option value="">Not known</option>{s.suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
                <label>Date code (optional)<Input name="dateCode" maxLength={30} /></label>
              </div>
              <Button disabled={!item}>Add the lot</Button>
            </form>
          </details>
        )}
      </section>
      <section className="card" aria-label="What is tracked">
        <h2>What is tracked</h2>
        <p className="muted">Products and cards carry a serial number. Chips and other bought parts are tracked by lot. Passives and screws are not tracked. You can change this for any part that has no records yet.</p>
        <div className="fields">
          <label>Part<Select label="Part to check" value={rule} onChange={setRule} options={[{ value: "", label: "Choose a part" }, ...s.items.map((i) => ({ value: i.id, label: named(s, i.id) }))]} /></label>
          {rule && (
            <label>How it is tracked<Select label="How it is tracked" disabled={!canEdit(user) && !isQuality(user)} value={trackingOf(s, rule)} onChange={(track) => run("operation", { kind: "traceRule", fields: { item: rule, track } }, "Tracking changed for " + rule + ".")} options={Object.entries(TRACKING).map(([value, label]) => ({ value, label }))} /></label>
          )}
        </div>
        {!canEdit(user) && !isQuality(user) && <p className="muted">An Engineer, Quality or an Admin can change this.</p>}
      </section>
    </>
  );
}

function LotPage({ id }) {
  const { s, user, run } = useStore();
  const lot = lotById(s, id);
  const scope = useMemo(() => lot && recallScope(s, { itemId: lot.itemId, lotIds: [lot.id] }), [s, lot]);
  if (!lot) return <Empty action={{ label: "All lots", to: "trace/lots" }}>This lot is not on record, or it belongs to a product you may not see.</Empty>;
  const next = lot.state === "Available" ? "Quarantined" : "Available";
  const label = next === "Quarantined" ? "Quarantine the lot" : "Release the lot";
  return (
    <>
      <section className="card" aria-label="Lot">
        <h2>Lot {lot.lotNo} <Stamp tone={lot.state === "Available" ? "ok" : "bad"}>{lot.state}</Stamp></h2>
        <p><ItemLink id={lot.itemId} /> {currentRev(s, lot.itemId)?.description}. {lot.qty} received on {lot.received}{lot.supplierId && " from " + s.suppliers.find((x) => x.id === lot.supplierId)?.name}{lot.mpn && ", manufacturer part " + lot.mpn}{lot.dateCode && ", date code " + lot.dateCode}. {lotUse(s).get(lot.id) || 0} built into units.</p>
        <p><b>{scope.confirmed}</b> units contain this lot{scope.possible > 0 && <>, and <b>{scope.possible}</b> more <Term k="Possible unit">possibly</Term> do</>}. <a href={"#trace/scope-" + lot.id}>See the units and who has them</a></p>
        {isQuality(user) ? (
          <form className="inline" onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget; if (run("operation", { kind: "lotStatus", id: lot.id, fields: { state: next, reason: new FormData(form).get("reason") } }, "Lot " + lot.lotNo + " is now " + next.toLowerCase() + ".") !== undefined) form.reset(); }}>
            <label className="grow">Reason<Input name="reason" required maxLength={300} /></label>
            <Button variant="outline" className="ghost">{label}</Button>
          </form>
        ) : (
          <p className="muted">Quality or an Admin can put a lot in <Term k="Quarantine">quarantine</Term>.</p>
        )}
      </section>
      <Log rows={lot.log} />
    </>
  );
}
