import { useMemo, useState } from "react";
import { useStore } from "../lib/store.jsx";
import { CopyCsv, Empty, ItemLink, NextStep, Select, Term } from "../components/ui.jsx";
import { DataTable } from "../components/DataTable.jsx";
import { Button } from "../components/kit/button";
import { Input } from "../components/kit/input";
import { today } from "../lib/controls.js";
import { CLAIM_RESULTS, RECALL_RESULTS, claimPatterns, lotById, recallNew, recallScope, unitById } from "../lib/traceability.js";
import { Log, LotLink, Stamp, UNIT_TONE, UnitLink, isQuality, named } from "./Traceability.jsx";

const Level = ({ level }) => <Stamp tone={level === "confirmed" ? "bad" : "warn"}>{level === "confirmed" ? "Confirmed" : "Possible"}</Stamp>;
const whyOf = (x) => x.reasons.map((r) => (r.path.length ? "Inside " + r.path.join(" > ") + ": " : "") + r.why).join(". ");
// a spreadsheet would run text that starts like a formula
const plain = (x) => (/^[=+@\-]/.test(String(x)) ? "'" + x : x);

export function Recalls({ scopeLot, recallId, writer }) {
  const { s } = useStore();
  if (recallId) return <RecallPage id={recallId} writer={writer} />;
  const rows = s.recalls || [];
  const columns = [
    { id: "id", header: "Recall", size: 110, accessorFn: (r) => r.id, cell: ({ row }) => <a className="pn" href={"#trace/" + row.original.id}>{row.original.id}</a> },
    { id: "title", header: "What is wrong", size: 280, accessorFn: (r) => r.title },
    { id: "part", header: "Part", size: 120, accessorFn: (r) => r.itemId, cell: ({ row }) => <ItemLink id={row.original.itemId} /> },
    { id: "units", header: "Units settled", size: 130, accessorFn: (r) => r.units.filter((x) => x.result).length, cell: ({ row: { original: r } }) => r.units.filter((x) => x.result).length + " of " + r.units.length },
    { id: "state", header: "Status", size: 100, accessorFn: (r) => r.state, cell: ({ row }) => <Stamp tone={row.original.state === "Closed" ? "ok" : "bad"}>{row.original.state}</Stamp> },
    { id: "by", header: "Opened by", size: 140, accessorFn: (r) => r.openedBy },
  ];
  return (
    <>
      <Scope scopeLot={scopeLot} />
      <section className="card" aria-label="Recalls">
        <h2>Recalls</h2>
        {rows.length ? <DataTable inline label="Recalls" viewKey="trace-recalls" data={rows} getRowId={(r) => r.id} columns={columns} /> : <Empty>No recall has been opened.</Empty>}
      </section>
    </>
  );
}

/** Ask "who has this part?" first. Opening a recall is a second, separate step. */
function Scope({ scopeLot }) {
  const { s, user, run } = useStore();
  const start = lotById(s, scopeLot);
  const [itemId, setItemId] = useState(start?.itemId || "");
  const [lotIds, setLotIds] = useState(start ? [start.id] : []);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [withPossible, setWithPossible] = useState(true);
  const recorded = useMemo(() => {
    const ids = new Set([...(s.traceLots || []).map((l) => l.itemId), ...(s.builtUnits || []).flatMap((u) => [u.itemId, ...u.parts.map((p) => p.itemId)])]);
    return [...ids].sort().map((id) => ({ value: id, label: named(s, id) }));
  }, [s]);
  const lots = (s.traceLots || []).filter((l) => l.itemId === itemId);
  const scope = useMemo(() => (itemId ? recallScope(s, { itemId, lotIds, from, to }) : null), [s, itemId, lotIds, from, to]);
  const chosen = scope ? scope.rows.filter((r) => withPossible || r.level === "confirmed") : [];
  const customers = new Set(chosen.map((r) => r.unit.customer).filter(Boolean));
  const columns = [
    { id: "level", header: "Certainty", size: 115, accessorFn: (r) => r.level, cell: ({ row }) => <Level level={row.original.level} /> },
    { id: "unit", header: "Unit to find", size: 130, accessorFn: (r) => r.unit.serial, cell: ({ row }) => <UnitLink unit={row.original.unit} /> },
    { id: "item", header: "Product", size: 120, accessorFn: (r) => r.unit.itemId, cell: ({ row }) => <ItemLink id={row.original.unit.itemId} /> },
    { id: "state", header: "Where it is", size: 115, accessorFn: (r) => r.unit.state, cell: ({ row }) => <Stamp tone={UNIT_TONE[row.original.unit.state]}>{row.original.unit.state}</Stamp> },
    { id: "customer", header: "Customer", size: 160, accessorFn: (r) => r.unit.customer || "" },
    { id: "why", header: "Why it is on the list", size: 420, accessorFn: whyOf },
  ];
  return (
    <section className="card" aria-label="Check a suspect part">
      <h2>Check a suspect part</h2>
      <p className="muted">Looking changes nothing. Choose the part, and the lots if you know them, to see which units have it.</p>
      <div className="fields">
        <label>Part with the problem<Select label="Part with the problem" value={itemId} onChange={(v) => { setItemId(v); setLotIds([]); }} options={[{ value: "", label: "Choose a part" }, ...recorded]} /></label>
        <label>Built from (optional)<Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>Built until (optional)<Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {lots.length > 0 && (
        <fieldset className="ticks">
          <legend>Suspect lots</legend>
          <p className="muted">Tick none to look for the part in every lot.</p>
          {lots.map((l) => <label key={l.id} className="tick"><input type="checkbox" checked={lotIds.includes(l.id)} onChange={(e) => setLotIds(e.target.checked ? [...lotIds, l.id] : lotIds.filter((x) => x !== l.id))} /><span>{l.lotNo}, received {l.received}{l.state === "Quarantined" && " (quarantined)"}</span></label>)}
        </fieldset>
      )}
      {scope && (
        <>
          <p role="status">
            <b>{scope.confirmed}</b> confirmed and <b>{scope.possible}</b> <Term k="Possible unit">possible</Term>, out of {scope.total} units on record. A card fitted in a workstation counts as the workstation.
          </p>
          {scope.rows.length > 0 && (
            <>
              <DataTable inline label="Affected units" viewKey="trace-scope" data={scope.rows} getRowId={(r) => r.unit.id} columns={columns} />
              <div className="inline"><CopyCsv label="Copy the list" rows={[["Certainty", "Serial", "Product", "Status", "Customer", "Why"], ...scope.rows.map((r) => [r.level, r.unit.serial, r.unit.itemId, r.unit.state, r.unit.customer, whyOf(r)].map(plain))]} /></div>
              {isQuality(user) ? (
                <details className="trace-more">
                  <summary>Open a recall for these units</summary>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = Object.fromEntries(new FormData(e.currentTarget));
                      const id = run("operation", { kind: "recallOpen", fields: { ...f, item: itemId, lotIds, from, to, withPossible } }, "Recall opened.");
                      if (id !== undefined) window.location.hash = "trace/" + id;
                    }}
                  >
                    <div className="fields">
                      <label>What is wrong<Input name="title" required maxLength={120} /></label>
                      <label>What has to be done with each unit<Input name="action" required maxLength={500} /></label>
                    </div>
                    {scope.possible > 0 && <label className="tick"><input type="checkbox" checked={withPossible} onChange={(e) => setWithPossible(e.target.checked)} /><span>Include the {scope.possible} possible units (safer)</span></label>}
                    <p>
                      The recall will list {chosen.length} units at {customers.size} customers{lotIds.length > 0 && ", and put the ticked lots in quarantine"}. Boxy does not contact anyone. You record each notice yourself.
                    </p>
                    <Button disabled={!chosen.length}>Open the recall</Button>
                  </form>
                </details>
              ) : (
                <p className="muted">Quality or an Admin opens a recall.</p>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}

function RecallPage({ id, writer }) {
  const { s, user, run } = useStore();
  const r = (s.recalls || []).find((x) => x.id === id);
  const [picked, setPicked] = useState([]);
  if (!r) return <Empty action={{ label: "All recalls", to: "trace/recalls" }}>This recall is not on record, or it belongs to a product you may not see.</Empty>;
  const act = writer && r.state !== "Closed";
  const open = r.units.filter((x) => !x.result), silent = open.filter((x) => x.customer && !x.notified);
  const fresh = recallNew(s, r);
  const go = (kind, fields, text) => {
    const out = run("operation", { kind, id: r.id, fields }, text);
    if (out !== undefined) setPicked([]);
    return out;
  };
  const columns = [
    ...(act ? [{ id: "pick", header: () => <span className="sr">Choose</span>, size: 70, enableSorting: false, cell: ({ row: { original: x } }) => <input type="checkbox" aria-label={"Choose " + x.serial} checked={picked.includes(x.unitId)} onChange={(e) => setPicked(e.target.checked ? [...picked, x.unitId] : picked.filter((y) => y !== x.unitId))} /> }] : []),
    { id: "unit", header: "Unit", size: 130, accessorFn: (x) => x.serial, cell: ({ row: { original: x } }) => (unitById(s, x.unitId) ? <UnitLink unit={{ id: x.unitId, serial: x.serial }} /> : x.serial) },
    { id: "level", header: "Certainty", size: 115, accessorFn: (x) => x.level, cell: ({ row }) => <Level level={row.original.level} /> },
    { id: "customer", header: "Customer", size: 160, accessorFn: (x) => x.customer || "", cell: ({ row }) => row.original.customer || <span className="muted">Not shipped</span> },
    { id: "told", header: "Customer told", size: 130, accessorFn: (x) => x.notified || "", cell: ({ row: { original: x } }) => x.notified || (x.customer ? <Stamp tone="warn">Not yet</Stamp> : "") },
    { id: "result", header: "Result", size: 190, accessorFn: (x) => x.result, cell: ({ row: { original: x } }) => (x.result ? <Stamp tone="ok">{x.result}</Stamp> : <Stamp tone="warn">Open</Stamp>) },
    { id: "note", header: "Note", size: 200, accessorFn: (x) => x.note },
    { id: "why", header: "Why it is on the list", size: 340, accessorFn: (x) => x.why },
  ];
  return (
    <>
      <NextStep
        tone={r.state === "Closed" ? "done" : "do"}
        title={r.state === "Closed" ? r.id + " is closed" : silent.length ? "Tell the customers of " + silent.length + " units" : open.length ? "Settle " + open.length + " units" : "Close the recall"}
      >
        <p>{r.state === "Closed" ? r.summary + " Closed by " + r.closedBy + "." : silent.length ? "Contact them yourself, then tick the units and record the date." : open.length ? "Record what happened to each unit: repaired, replaced, returned, scrapped or inspected." : "Every unit is settled. Quality or an Admin other than " + r.openedBy + " closes it."}</p>
      </NextStep>
      <section className="card" aria-label="Recall">
        <h2>{r.id}: {r.title} <Stamp tone={r.state === "Closed" ? "ok" : "bad"}>{r.state}</Stamp></h2>
        <p>Part <ItemLink id={r.itemId} />{r.lotIds.length > 0 && <>, lots {r.lotIds.map((x, i) => <span key={x}>{i > 0 && ", "}{lotById(s, x) ? <LotLink lot={lotById(s, x)} /> : "hidden"}</span>)}</>}{(r.from || r.to) && ", built " + (r.from ? "from " + r.from : "") + (r.to ? " until " + r.to : "")}. What to do: {r.action}</p>
        {r.leftOut > 0 && <p className="muted">{r.leftOut} possible units were left out when the recall opened.</p>}
        {fresh.length > 0 && (
          <div className="note bad">
            <b>{fresh.length} more units now match:</b> {fresh.map((x) => x.unit.serial).join(", ")}. They were recorded or changed after the recall opened.{" "}
            {isQuality(user) && <Button size="sm" variant="outline" className="ghost" onClick={() => go("recallAdd", {}, "Units added to the recall.")}>Add them</Button>}
          </div>
        )}
        <DataTable inline label="Units on this recall" viewKey="trace-recall" data={r.units} getRowId={(x) => x.unitId} columns={columns} />
        <div className="inline">
          {act && <Button size="sm" variant="outline" className="ghost" onClick={() => setPicked(picked.length ? [] : open.map((x) => x.unitId))}>{picked.length ? "Untick all" : "Tick all open units"}</Button>}
          <CopyCsv label="Copy the list" rows={[["Serial", "Product", "Certainty", "Customer", "Customer told", "Result", "Note", "Why"], ...r.units.map((x) => [x.serial, x.itemId, x.level, x.customer, x.notified, x.result, x.note, x.why].map(plain))]} />
        </div>
        {act && (
          <>
            <p role="status">{picked.length} ticked.</p>
            <form className="inline" onSubmit={(e) => { e.preventDefault(); go("recallNotify", { unitIds: picked, date: new FormData(e.currentTarget).get("date") }, "Notice recorded."); }}>
              <label>Customer was told on<Input name="date" type="date" max={today()} defaultValue={today()} required /></label>
              <Button variant="outline" className="ghost" disabled={!picked.length}>Record the notice</Button>
            </form>
            <form className="inline" onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget; if (go("recallResolve", { unitIds: picked, ...Object.fromEntries(new FormData(form)) }, "Result recorded.") !== undefined) form.reset(); }}>
              <label>What happened to the unit<select name="result" required><option value="">Choose a result</option>{RECALL_RESULTS.map((x) => <option key={x}>{x}</option>)}</select></label>
              <label className="grow">Note<Input name="note" maxLength={300} /></label>
              <Button variant="outline" className="ghost" disabled={!picked.length}>Record the result</Button>
            </form>
            {!open.length && isQuality(user) && user.name !== r.openedBy && (
              <form className="inline" onSubmit={(e) => { e.preventDefault(); go("recallClose", { note: new FormData(e.currentTarget).get("note") }, "Recall closed."); }}>
                <label className="grow">Closing note<Input name="note" required maxLength={500} /></label>
                <Button>Close the recall</Button>
              </form>
            )}
          </>
        )}
      </section>
      <Log rows={r.log} />
    </>
  );
}

export function Warranty({ unitId, writer }) {
  const { s, user, run } = useStore();
  const [unit, setUnit] = useState(unitId);
  const [result, setResult] = useState("");
  const [closing, setClosing] = useState("");
  const pattern = useMemo(() => claimPatterns(s), [s]);
  const claims = s.warrantyClaims || [];
  const claim = claims.find((c) => c.id === closing && c.state === "Open");
  const busy = new Set(claims.filter((c) => c.state === "Open").map((c) => c.unitId));
  const shipped = (s.builtUnits || []).filter((u) => u.shippedOn && !busy.has(u.id));
  const chosen = shipped.find((u) => u.id === unit);
  const spare = claim ? (s.builtUnits || []).filter((u) => u.itemId === claim.itemId && u.state === "In stock") : [];
  const columns = [
    { id: "id", header: "Claim", size: 110, accessorFn: (c) => c.id },
    { id: "unit", header: "Unit", size: 130, accessorFn: (c) => c.serial, cell: ({ row: { original: c } }) => <UnitLink unit={{ id: c.unitId, serial: c.serial }} /> },
    { id: "customer", header: "Customer", size: 160, accessorFn: (c) => c.customer },
    { id: "date", header: "Reported", size: 110, accessorFn: (c) => c.reported },
    { id: "cover", header: "Warranty", size: 130, accessorFn: (c) => (c.covered ? "In warranty" : "Out of warranty"), cell: ({ row: { original: c } }) => <Stamp tone={c.covered ? "ok" : "warn"}>{c.covered ? "In warranty" : "Out of warranty"}</Stamp> },
    { id: "fault", header: "What went wrong", size: 300, accessorFn: (c) => c.fault },
    { id: "result", header: "Outcome", size: 260, accessorFn: (c) => c.result || "", cell: ({ row: { original: c } }) => (c.state === "Closed" ? c.result + ". " + c.finding : isQuality(user) ? <Button size="sm" variant="outline" className="ghost" onClick={() => { setClosing(c.id); setResult(""); }}>Decide {c.id}</Button> : <Stamp tone="warn">Open</Stamp>) },
  ];
  return (
    <>
      <section className="card" aria-label="Warranty claims">
        <h2>Warranty claims</h2>
        {claims.length ? <DataTable inline label="Warranty claims" viewKey="trace-claims" data={claims} getRowId={(c) => c.id} columns={columns} /> : <Empty>No warranty claim has been opened.</Empty>}
        {claim && (
          <form
            key={claim.id}
            aria-label={"Decide " + claim.id}
            onSubmit={(e) => {
              e.preventDefault();
              if (run("operation", { kind: "claimClose", id: claim.id, fields: Object.fromEntries(new FormData(e.currentTarget)) }, claim.id + " closed.") !== undefined) setClosing("");
            }}
          >
            <h3>Decide {claim.id} for {claim.serial}</h3>
            <div className="fields">
              <label>Outcome<select name="result" required value={result} onChange={(e) => setResult(e.target.value)}><option value="">Choose the outcome</option>{CLAIM_RESULTS.map((x) => <option key={x}>{x}</option>)}</select></label>
              <label>What was found<Input name="note" required maxLength={500} /></label>
              {result === "Replaced" && <label>Serial of the replacement<select name="serial" required><option value="">Choose a unit in stock</option>{spare.map((u) => <option key={u.id}>{u.serial}</option>)}</select></label>}
              {result === "Replaced" && <label>Replacement shipped on<Input name="date" type="date" max={today()} defaultValue={today()} required /></label>}
            </div>
            <div className="actions"><Button>Close the claim</Button><Button type="button" variant="ghost" className="ghost" onClick={() => setClosing("")}>Cancel</Button></div>
          </form>
        )}
      </section>
      <section className="card" aria-label="What failed units have in common">
        <h2>What failed units have in common</h2>
        <p className="muted">{pattern.failed} of {pattern.fielded} shipped units have a claim. These lots show up in failed units more often than average. That is a lead to check, not proof.</p>
        {pattern.rows.length ? (
          <ul className="trace-log">
            {pattern.rows.map((r) => <li key={r.lotId}>{lotById(s, r.lotId) ? <><LotLink lot={lotById(s, r.lotId)} /> · {named(s, lotById(s, r.lotId).itemId)}</> : "A hidden lot"}: <b>{r.failed} of {r.units}</b> units failed. <a href={"#trace/scope-" + r.lotId}>See every unit with this lot</a></li>)}
          </ul>
        ) : <Empty>No lot stands out yet.</Empty>}
      </section>
      {writer && (
        <section className="card" aria-label="Open a claim">
          <h2>Open a claim</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              if (run("operation", { kind: "claimOpen", fields: { ...Object.fromEntries(new FormData(form)), unitId: unit } }, "Warranty claim opened.") !== undefined) { form.reset(); setUnit(""); }
            }}
          >
            <div className="fields">
              <label>Unit<Select label="Unit with the fault" value={chosen ? unit : ""} onChange={setUnit} options={[{ value: "", label: "Choose a shipped unit" }, ...shipped.map((u) => ({ value: u.id, label: u.serial + " · " + u.customer }))]} /></label>
              <label>Fault reported on<Input name="date" type="date" max={today()} defaultValue={today()} required /></label>
              <label>What went wrong<Input name="fault" required maxLength={500} /></label>
            </div>
            {chosen && <p className="muted">Warranty until {chosen.warrantyEnd}. Boxy checks the date you enter against it.</p>}
            <Button disabled={!chosen}>Open the claim</Button>
          </form>
        </section>
      )}
    </>
  );
}
