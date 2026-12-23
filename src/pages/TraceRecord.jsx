import { useMemo, useState } from "react";
import { useStore } from "../lib/store.jsx";
import { Empty, Select, Term } from "../components/ui.jsx";
import { UnsavedGuard } from "../components/UnsavedGuard.jsx";
import { Button } from "../components/kit/button";
import { Input } from "../components/kit/input";
import { today } from "../lib/controls.js";
import { CATEGORIES, bomOf } from "../lib/rules.js";
import { buildableRevs, lotUse, readBuilds, readLots, revOn, trackingOf } from "../lib/traceability.js";
import { named } from "./Traceability.jsx";

const words = (text) => text.split(/[\s,;]+/).filter(Boolean);

export function RecordBuild({ writer }) {
  const { s, run } = useStore();
  const blank = { item: "", revId: "", builtOn: today(), workOrder: "", note: "", serials: "" };
  const [f, setF] = useState(blank);
  const [lots, setLots] = useState({}); // part -> [{ itemId, lotId, qty }]
  const [kids, setKids] = useState({}); // part -> text with serials
  const used = useMemo(() => lotUse(s), [s]);
  const set = (k) => (v) => setF((old) => ({ ...old, [k]: v?.target ? v.target.value : v }));
  if (!writer) return <Empty>Viewers cannot record a build.</Empty>;
  const products = s.items.filter((i) => trackingOf(s, i.id) === "serial" && CATEGORIES.find((c) => c.name === i.category)?.make && buildableRevs(s, i.id).length);
  const revs = f.item ? buildableRevs(s, f.item) : [];
  const live = f.item && revOn(s, f.item, f.builtOn);
  const rev = revs.find((r) => r.id === f.revId) || revs.find((r) => r.id === live?.id) || revs.at(-1);
  const lines = rev ? bomOf(s, rev.id).map((l) => ({ ...l, track: trackingOf(s, l.childItemId) })) : [];
  const tracked = lines.filter((l) => l.track !== "none");
  const serials = words(f.serials);
  const setLine = (id, i, patch) => setLots((old) => ({ ...old, [id]: (old[id] || [{}]).map((x, j) => (j === i ? { ...x, ...patch } : x)) }));
  const picked = (l) => (lots[l.childItemId] || []).filter((x) => x.lotId).map((x) => ({ ...x, qty: Number(x.qty ?? l.qty) }));
  const gaps = tracked.filter((l) => (l.track === "lot" ? picked(l).reduce((n, x) => n + x.qty, 0) : words(kids[l.childItemId] || "").length / (serials.length || 1)) < l.qty);
  function save(e) {
    e.preventDefault();
    const parts = tracked.filter((l) => l.track === "lot").flatMap((l) => picked(l).map((x) => {
      const itemId = s.traceLots.find((y) => y.id === x.lotId).itemId;
      return { itemId, lotId: x.lotId, qty: x.qty, insteadOf: itemId === l.childItemId ? "" : l.childItemId };
    }));
    const children = Object.fromEntries(tracked.filter((l) => l.track === "serial").map((l) => [l.childItemId, words(kids[l.childItemId] || "")]));
    const id = run("operation", { kind: "buildRecord", fields: { ...f, revId: rev.id, serials, parts, children } }, serials.length + " unit" + (serials.length === 1 ? "" : "s") + " recorded.");
    if (id === undefined) return;
    setF(blank);
    setLots({});
    setKids({});
  }
  return (
    <section className="card" aria-label="Record a build">
      <h2>Record a build</h2>
      <p className="muted">One entry can cover a whole work order, as long as every unit got the same lots. Units that differ get their own entry.</p>
      <UnsavedGuard dirty={!!f.serials} what="this build" />
      <form onSubmit={save}>
        <div className="fields">
          <label>Product<Select label="Product" value={f.item} onChange={(v) => { setF({ ...f, item: v, revId: "" }); setLots({}); setKids({}); }} options={[{ value: "", label: "Choose a product" }, ...products.map((i) => ({ value: i.id, label: named(s, i.id) }))]} /></label>
          <label>Built on<Input type="date" max={today()} value={f.builtOn} onChange={set("builtOn")} required /></label>
          {rev && <label>Revision<Select label="Revision" value={rev.id} onChange={set("revId")} options={revs.map((r) => ({ value: r.id, label: "Rev " + r.rev + (r.id === live?.id ? " (in force on that day)" : "") }))} /></label>}
          <label>Work order (optional)<Input value={f.workOrder} maxLength={60} onChange={set("workOrder")} /></label>
        </div>
        {rev && (
          <>
            {rev.id !== live?.id && <label className="field"><span>Why Rev {rev.rev} was built, although it was not in force that day</span><Input value={f.note} maxLength={300} onChange={set("note")} required /></label>}
            <label className="field">
              <span>Serial numbers of the new units, one per line</span>
              <textarea rows={4} value={f.serials} onChange={set("serials")} required />
              <small>{serials.length} entered</small>
            </label>
            <h3>What went into each unit</h3>
            {tracked.map((l) => {
              const id = l.childItemId;
              if (l.track === "serial")
                return (
                  <label key={id} className="field">
                    <span>{named(s, id)}: {l.qty} per unit. Serials in the same order as the units above</span>
                    <textarea rows={3} value={kids[id] || ""} onChange={(e) => setKids({ ...kids, [id]: e.target.value })} />
                    <small>{words(kids[id] || "").length} of {l.qty * serials.length} entered</small>
                  </label>
                );
              const ids = [id, ...(s.alternates || []).filter((a) => a.itemId === id && a.status === "Approved").map((a) => a.altItemId)];
              const options = (s.traceLots || []).filter((x) => ids.includes(x.itemId) && x.state === "Available" && x.received <= f.builtOn && x.qty > (used.get(x.id) || 0));
              const rows = lots[id] || [{}];
              return (
                <fieldset key={id} className="ticks">
                  <legend>{named(s, id)}: {l.qty} per unit</legend>
                  {rows.map((x, i) => (
                    <div key={i} className="inline">
                      <label>Lot<Select label={"Lot of " + id + (i ? " " + (i + 1) : "")} value={x.lotId} onChange={(v) => setLine(id, i, { lotId: v })} options={[{ value: "", label: options.length ? "Not recorded" : "No lot available" }, ...options.map((o) => ({ value: o.id, label: (o.itemId === id ? "" : o.itemId + " ") + o.lotNo + " · " + (o.qty - (used.get(o.id) || 0)) + " left" }))]} /></label>
                      {x.lotId && <label>Quantity per unit<Input type="number" min="1" max={l.qty} step="1" value={x.qty ?? l.qty} onChange={(e) => setLine(id, i, { qty: e.target.value })} /></label>}
                      {i === rows.length - 1 && x.lotId && rows.length < l.qty && options.length > 1 && <Button type="button" variant="ghost" className="ghost" size="sm" onClick={() => setLots({ ...lots, [id]: [...rows, { qty: Math.max(1, l.qty - picked(l).reduce((n, y) => n + y.qty, 0)) }] })}>Add a second lot</Button>}
                    </div>
                  ))}
                </fieldset>
              );
            })}
            {lines.length > tracked.length && <p className="muted">{lines.length - tracked.length} other BOM lines are not tracked.</p>}
            {gaps.length > 0 && serials.length > 0 && (
              <div className="note">You can save now, but the record will be incomplete for {gaps.map((l) => l.childItemId).join(", ")}. In a recall of those parts these units count as <Term k="Possible unit">possible</Term>.</div>
            )}
            <Button disabled={!serials.length}>Record {serials.length || ""} unit{serials.length === 1 ? "" : "s"}</Button>
          </>
        )}
      </form>
    </section>
  );
}

const LOT_EXAMPLE = `Part number,Lot,Quantity,Received,Supplier,Date code
310-00201,SG6-2640-C,200,2026-10-19,,2640
`;
const BUILD_EXAMPLE = `Part number,Serial,Revision,Built on,Work order,Component,Component lot,Component serial,Quantity
200-00031,EMB-26-0101,D,2026-11-02,WO-2620,310-00201,SG6-2640-C,,12
200-00031,EMB-26-0101,D,2026-11-02,WO-2620,300-00090,EM-C-0412,,2
200-00031,EMB-26-0102,D,2026-11-02,WO-2620,310-00201,SG6-2640-C,,12
`;

export function TraceImport({ writer }) {
  const { run } = useStore();
  const [lots, setLots] = useState("");
  const [builds, setBuilds] = useState("");
  const read = (text, fn) => {
    try {
      return { rows: text.trim() ? fn(text) : [] };
    } catch (e) {
      return { rows: [], problem: e.message };
    }
  };
  const a = useMemo(() => read(lots, readLots), [lots]), b = useMemo(() => read(builds, readBuilds), [builds]);
  if (!writer) return <Empty>Viewers cannot import records.</Empty>;
  const box = (label, hint, value, set, got) => (
    <div>
      <label className="field"><span>{label}</span><textarea rows={6} value={value} onChange={(e) => set(e.target.value)} /><small>{hint}</small></label>
      <div className="inline">
        <input type="file" aria-label={"Choose a file for " + label.toLowerCase()} accept=".csv,.tsv,.txt,text/csv" onChange={async (e) => { const file = e.target.files?.[0]; if (file) set(await file.text()); }} />
      </div>
      {got.problem && <div className="note bad" role="alert">{got.problem}</div>}
    </div>
  );
  return (
    <section className="card" aria-label="Import lots and builds">
      <h2>Import lots and builds</h2>
      <p className="muted">For records kept in a factory system or a spreadsheet. If one line is wrong, nothing is saved and Boxy names the line.</p>
      <Button size="sm" variant="outline" className="ghost" onClick={() => { setLots(LOT_EXAMPLE); setBuilds(BUILD_EXAMPLE); }}>Use an example</Button>
      {box("Lots (CSV)", "Columns: Part number, Lot, Quantity, Received. Optional: Supplier, MPN, Date code.", lots, setLots, a)}
      {box("Builds (CSV)", "One line per part inside a unit. Columns: Part number, Serial, Revision, Built on. Optional: Work order, Component, Component lot, Component serial, Quantity, Instead of, Note.", builds, setBuilds, b)}
      <p role="status">Ready to import: {a.rows.length} lots and {b.rows.length} units.</p>
      <Button
        disabled={!!a.problem || !!b.problem || !(a.rows.length + b.rows.length)}
        onClick={() => {
          if (run("operation", { kind: "traceImport", fields: { lots: a.rows, builds: b.rows } }, a.rows.length + " lots and " + b.rows.length + " units are on record.") === undefined) return;
          setLots("");
          setBuilds("");
        }}
      >
        Import
      </Button>
    </section>
  );
}
