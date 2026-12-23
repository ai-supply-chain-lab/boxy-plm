import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../lib/store.jsx";
import { ChangeLink, Empty, GLOSSARY, ItemLink, PageIntro, PartPicker, Select, Term } from "../components/ui.jsx";
import { DataTable } from "../components/DataTable.jsx";
import { UnsavedGuard } from "../components/UnsavedGuard.jsx";
import { Button } from "../components/kit/button";
import { Input } from "../components/kit/input";
import { can } from "../lib/access.js";
import { SOURCES, csvRows, kicadRows, planCadImport, rowLabel } from "../lib/cad.js";
import { MAX_CAD_BYTES, readKicad } from "../lib/kicad.js";
import { CATEGORIES, canEdit, currentRev } from "../lib/rules.js";
import { localTime } from "../lib/work.js";
import { EXAMPLE_ASSEMBLY, EXAMPLE_CSV, exampleKicad } from "../data/cadExample.js";
import "./trace.css";

Object.assign(GLOSSARY, {
  "Not fitted": "Drawn in the schematic but left off the board on purpose. KiCad calls it DNP, do not populate. It is not bought for this BOM.",
  "Reference designator": "The name of one position on the board, such as R12 or U3. Twelve resistors of the same part have twelve designators.",
  "CAD project": "The design file or Onshape assembly a BOM came from. Boxy remembers which assembly it belongs to.",
});

const STATUS = { added: ["ok", "Added"], changed: ["info", "Changed"], same: ["neutral", "No change"] };
const kinds = CATEGORIES.map((c) => c.name);
const plural = (n, word) => n.toLocaleString("en-US") + " " + word + (n === 1 ? "" : "s");

async function askServer(body) {
  const r = await fetch("/cad/onshape", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(out.error || "The Boxy server did not answer. Try again.");
  return out;
}

export function CadImport({ arg = "" }) {
  const { s, user, run } = useStore();
  const [source, setSource] = useState("kicad");
  const [cad, setCad] = useState(null); // what was read: { source, rows, notFitted, notes, project }
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState("");
  const [onshape, setOnshape] = useState(null);
  const [itemId, setItemId] = useState(arg);
  const [changeId, setChangeId] = useState("");
  const [choices, setChoices] = useState({});
  const [remove, setRemove] = useState(null); // null: the suggested ticks
  const [done, setDone] = useState("");
  const allowed = canEdit(user) && can(s, user, "cad");
  const turn = useRef(0); // a slow file or reply must not replace a newer one

  useEffect(() => {
    if (arg) setItemId(arg);
  }, [arg]);
  useEffect(() => {
    if (source !== "onshape" || !window.team || !allowed || onshape) return;
    askServer({ status: true }).then(setOnshape, (e) => setOnshape({ enabled: false, problem: e.message }));
  }, [source, allowed, onshape]);

  const assemblies = useMemo(
    () => s.items.filter((i) => CATEGORIES.find((c) => c.name === i.category)?.make && !["Software", "Document"].includes(i.category)).map((i) => ({ value: i.id, label: i.id + " · " + (currentRev(s, i.id)?.description || "") })),
    [s],
  );
  const drafts = s.changes.filter((c) => c.type === "ECO" && c.status === "Draft");
  const projectKey = cad && (cad.source === "csv" ? "csv:" + itemId : cad.project.key);
  const ask = { source: cad?.source, project: projectKey, itemId, changeId, rows: cad?.rows || [], choices };
  const first = useMemo(() => (cad && itemId ? planCadImport(s, ask) : null), [s, cad, itemId, changeId, choices]);
  const removing = remove ?? (first ? first.absent.filter((a) => a.cameFromCad).map((a) => a.itemId) : []);
  const plan = useMemo(() => (first ? planCadImport(s, { ...ask, remove: removing }) : null), [first, removing.join()]);

  const choose = (key, value) => setChoices((old) => ({ ...old, [key]: value }));
  function clear() {
    turn.current++;
    setCad(null);
    setChoices({});
    setRemove(null);
    setError("");
    setDone("");
    setBusy(false);
  }
  /** Take in what a reader returned, and point it at the assembly it went to last time. */
  function take(from, out, known) {
    clear();
    setCad({ notes: [], ...out, source: from });
    const before = (s.cadLinks || []).find((l) => l.id === out.project.key);
    if (known || before) setItemId(known || before.itemId);
  }
  function attempt(fn) {
    clear();
    try {
      fn();
    } catch (e) {
      setError(e.message);
    }
  }
  const useKicad = (files, known) =>
    attempt(() => {
      const read = readKicad(files);
      take("kicad", { ...kicadRows(read.parts), notes: read.notes, project: read.project }, known);
    });
  const useCsv = (text, name, known) => attempt(() => take("csv", { ...csvRows(text), project: { key: "", title: name, label: "" } }, known));
  async function pickFiles(list) {
    const files = [...(list || [])];
    if (!files.length) return;
    clear();
    if (files.reduce((n, f) => n + f.size, 0) > MAX_CAD_BYTES) return setError("The files are over 40 MB together.");
    const mine = turn.current;
    let texts;
    try {
      texts = await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() })));
    } catch {
      return setError("The browser could not read the file. Choose it again.");
    }
    if (mine !== turn.current) return;
    if (source === "kicad") useKicad(texts);
    else useCsv(texts[0].text, texts[0].name);
  }
  async function pull(url) {
    clear();
    setBusy(true);
    const mine = turn.current;
    try {
      const out = await askServer({ link: url });
      if (mine === turn.current) take("onshape", out);
    } catch (e) {
      if (mine === turn.current) setError(e.message);
    } finally {
      if (mine === turn.current) setBusy(false);
    }
  }
  function save() {
    const id = run(
      "operation",
      { kind: "cadImport", fields: { source: cad.source, project: projectKey, title: cad.project.title, label: cad.project.label, url: cad.project.url || "", item: itemId, changeId, rows: cad.rows, choices, remove: removing } },
      "BOM changes put on a change order.",
    );
    if (id === undefined) return;
    clear();
    setDone(id);
  }

  const pulls = (s.cadLinks || []).filter((l) => l.source === "onshape" && l.url);
  const history = [
    { id: "at", header: "When", size: 150, accessorFn: (r) => r.at, cell: ({ row }) => localTime(row.original.at) },
    { id: "item", header: "Assembly", size: 120, accessorFn: (r) => r.itemId, cell: ({ row }) => <ItemLink id={row.original.itemId} /> },
    { id: "source", header: "From", size: 260, accessorFn: (r) => SOURCES[r.source] + " " + r.title, cell: ({ row: { original: r } }) => SOURCES[r.source] + ": " + r.title + (r.label ? " (" + r.label + ")" : "") },
    { id: "result", header: "Result", size: 240, accessorFn: (r) => r.added + " added, " + r.changed + " changed, " + r.removed + " removed" },
    { id: "eco", header: "Change order", size: 130, accessorFn: (r) => r.changeId, cell: ({ row }) => <ChangeLink id={row.original.changeId} /> },
    { id: "by", header: "By", size: 130, accessorFn: (r) => r.by },
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>CAD import</h1>
          <p className="muted">Bring the BOM of a design into Boxy as a change order. Nothing is saved until step 4.</p>
        </div>
      </div>
      <PageIntro
        id="cad"
        purpose="Compare the parts in a CAD design with the BOM in Boxy, and put the differences on a change order for approval."
        can={["Read a KiCad project, an Onshape assembly, or a BOM exported to CSV.", "Match each CAD part to a Boxy part once. Boxy remembers it.", "See what will be added, changed or removed before anything is saved."]}
      >
        <p>
          A CAD import never changes a released BOM. It writes to a Draft change order (ECO), which goes through the same review and approval as an edit made by hand.
        </p>
      </PageIntro>
      <UnsavedGuard dirty={!!cad && Object.keys(choices).length > 0} what="this CAD import" />
      {!allowed && <div className="note quiet">You can look at past imports here. An Engineer or an Admin with CAD permission runs an import.</div>}
      {done && (
        <div className="note" role="status">
          <b>Done.</b> The changes are on <a href={"#change-" + done}>{done}</a>, which is still a draft. Next: open it, set the effective date and what happens to old stock, then submit it for approval.
        </div>
      )}

      {allowed && (
        <section className="card" aria-label="Step 1: the design">
          <h2>1. Choose the design</h2>
          <div className="fields">
            <label>
              Where the BOM comes from
              <Select label="Where the BOM comes from" value={source} onChange={(v) => { clear(); setSource(v); }} options={[{ value: "kicad", label: "KiCad schematic" }, { value: "onshape", label: "Onshape assembly" }, { value: "csv", label: "CSV file (any CAD tool)" }]} />
            </label>
          </div>
          {source === "kicad" && (
            <>
              <p className="muted">Choose every .kicad_sch file in the project folder, including the sub-sheets. KiCad 7 or newer. The files stay in your browser.</p>
              <div className="inline">
                <label className="filebtn">
                  <span className="sr">Choose KiCad schematic files</span>
                  <input type="file" multiple accept=".kicad_sch" onClick={(e) => { e.currentTarget.value = ""; }} onChange={(e) => pickFiles(e.target.files)} />
                </label>
                <Button variant="outline" className="ghost" size="sm" onClick={() => useKicad(exampleKicad(), EXAMPLE_ASSEMBLY.kicad)}>Use an example</Button>
              </div>
            </>
          )}
          {source === "csv" && (
            <>
              <p className="muted">Export the BOM from Altium, SOLIDWORKS, Onshape or another tool. The first line must be headings, with a quantity or reference column and a part number, MPN or value.</p>
              <div className="inline">
                <label className="filebtn">
                  <span className="sr">Choose a CSV file</span>
                  <input type="file" accept=".csv,.tsv,.txt,text/csv" onClick={(e) => { e.currentTarget.value = ""; }} onChange={(e) => pickFiles(e.target.files)} />
                </label>
                <Button variant="outline" className="ghost" size="sm" onClick={() => useCsv(EXAMPLE_CSV, "example", EXAMPLE_ASSEMBLY.csv)}>Use an example</Button>
              </div>
            </>
          )}
          {source === "onshape" && !window.team && (
            <div className="note quiet">
              A live Onshape link needs the Boxy team server, because the server keeps the API key. In this standalone copy, export the BOM table from Onshape as CSV and choose "CSV file" above.
            </div>
          )}
          {source === "onshape" && window.team && onshape && !onshape.enabled && (
            <div className="note quiet">
              {onshape.problem || "Onshape is not connected on this server yet. An Admin sets ONSHAPE_ACCESS_KEY and ONSHAPE_SECRET_KEY on the server, using a key with read access only."} Until then, export the BOM table as CSV.
            </div>
          )}
          {source === "onshape" && window.team && onshape?.enabled && (
            <>
              <form className="inline" onSubmit={(e) => { e.preventDefault(); pull(link); }}>
                <label className="grow">
                  Address of the assembly tab, copied from your browser
                  <Input value={link} onChange={(e) => setLink(e.target.value)} placeholder={"https://" + onshape.host + "/documents/..."} required />
                </label>
                <Button disabled={busy}>{busy ? "Reading..." : "Read the BOM"}</Button>
              </form>
              {pulls.length > 0 && (
                <div className="inline">
                  <span className="muted">Used before:</span>
                  {pulls.map((l) => (
                    <Button key={l.id} variant="outline" className="ghost" size="sm" disabled={busy} onClick={() => setLink(l.url)}>
                      {l.itemId}: {l.title}
                    </Button>
                  ))}
                </div>
              )}
            </>
          )}
          {error && <div className="note bad" role="alert">{error}</div>}
          {cad && (
            <p role="status">
              <b>{cad.project.title}</b>{cad.project.label ? " (" + cad.project.label + ")" : ""}: {plural(cad.rows.length, "different part")}
              {cad.notFitted.length > 0 && <>, and {cad.notFitted.length} <Term k="Not fitted">not fitted</Term> ({cad.notFitted.map((r) => rowLabel(r) + (r.refDes ? " at " + r.refDes : "")).join(", ")})</>}.{" "}
              <Button variant="ghost" className="ghost" size="sm" onClick={clear}>Start over</Button>
            </p>
          )}
          {cad?.notes.map((n) => <p key={n} className="muted">{n}</p>)}
        </section>
      )}

      {cad && allowed && (
        <section className="card" aria-label="Step 2: the assembly">
          <h2>2. Choose the assembly it belongs to</h2>
          <div className="fields">
            <label>
              Assembly in Boxy
              <Select label="Assembly in Boxy" value={itemId} onChange={(v) => { setItemId(v); setChangeId(""); setRemove(null); }} options={[{ value: "", label: "Choose an assembly" }, ...assemblies]} />
            </label>
            <label>
              Change order
              <Select label="Change order" value={plan?.target.changeId || changeId} disabled={!!plan?.target.changeId && !changeId} onChange={setChangeId} options={[{ value: "", label: "Create a new one" }, ...drafts.map((c) => ({ value: c.id, label: c.id + " · " + c.title }))]} />
            </label>
          </div>
          {plan?.target.changeId && !changeId && <p className="muted">{itemId} already has a draft on {plan.target.changeId}, so the changes go there.</p>}
          {plan?.target.problem && <div className="note bad" role="alert">{plan.target.problem}</div>}
        </section>
      )}

      {plan && !plan.target.problem && (
        <Match {...{ plan, choices, choose, cad }} />
      )}
      {plan && !plan.target.problem && (
        <Preview {...{ plan, itemId, removing, setRemove, choose, choices, save }} />
      )}

      <section className="card" aria-label="Past imports">
        <h2>Past imports</h2>
        {s.cadImports?.length ? (
          <DataTable inline label="Past imports" viewKey="cad-imports" data={s.cadImports} getRowId={(r) => r.id} columns={history} />
        ) : (
          <Empty>No CAD BOM has been imported yet.</Empty>
        )}
      </section>
    </>
  );
}

// ---------- step 3 ----------
function Match({ plan, choices, choose, cad }) {
  const { s } = useStore();
  const [open, setOpen] = useState(null); // the row a part is being searched for
  const rows = [
    ...plan.waiting.map((w) => ({ row: w.row, options: w.options, why: w.why, state: "waiting" })),
    ...plan.create.map((c) => ({ row: c.row, state: "create", create: c })),
    ...plan.skipped.map((row) => ({ row, state: "skip" })),
    ...cad.rows.filter((r) => choices[r.key]?.itemId).map((row) => ({ row, state: "chosen", itemId: choices[row.key].itemId })),
  ].filter((x, i, list) => list.findIndex((y) => y.row.key === x.row.key) === i);
  const auto = cad.rows.length - rows.length;
  return (
    <section className="card" aria-label="Step 3: match parts">
      <h2>3. Match the parts</h2>
      <p role="status">
        {plural(auto, "part")} matched by part number, manufacturer part number, or an earlier import.{" "}
        {plan.waiting.length ? <b>{plural(plan.waiting.length, "part")} {plan.waiting.length === 1 ? "needs" : "need"} your answer.</b> : "Nothing is waiting for you."}
      </p>
      <ul className="match-list">
        {rows.map(({ row, state, options = [], why, itemId, create }) => (
          <li key={row.key}>
            <div>
              <b>{rowLabel(row)}</b> <span className="muted">x {row.qty.toLocaleString("en-US")}{row.refDes ? " at " + row.refDes : ""}</span>
              <div className="muted">{[row.manufacturer, row.description !== rowLabel(row) && row.description, row.footprint].filter(Boolean).join(" · ")}</div>
            </div>
            <div>
              {state === "waiting" && (
                <>
                  <p>{why} What is it?</p>
                  <div className="inline">
                    {options.map((id) => <Button key={id} variant="outline" className="ghost" size="sm" onClick={() => choose(row.key, { itemId: id })}>{id} · {currentRev(s, id)?.description}</Button>)}
                    <Button variant="outline" className="ghost" size="sm" aria-expanded={open === row.key} onClick={() => setOpen(open === row.key ? null : row.key)}>Find it in Boxy</Button>
                    <Button variant="outline" className="ghost" size="sm" onClick={() => choose(row.key, { create: { category: "", description: row.description || [row.value, row.footprint.split(":").pop()].filter(Boolean).join(" ") || row.mpn } })}>Create a new part</Button>
                    <Button variant="ghost" className="ghost" size="sm" onClick={() => choose(row.key, { skip: true })}>Leave it out</Button>
                  </div>
                  {open === row.key && <PartPicker onPick={(id) => { choose(row.key, { itemId: id }); setOpen(null); }} />}
                </>
              )}
              {state === "chosen" && <p><ItemLink id={itemId} /> {currentRev(s, itemId)?.description}. Boxy will remember this match.</p>}
              {state === "skip" && <p>Left out of the Boxy BOM.</p>}
              {state === "create" && (
                <div className="fields">
                  <label>
                    Description of the new part
                    <Input value={create.description} onChange={(e) => choose(row.key, { create: { ...choices[row.key].create, description: e.target.value } })} />
                  </label>
                  <label>
                    Category
                    <Select label="Category" value={create.category} onChange={(v) => choose(row.key, { create: { ...choices[row.key].create, category: v } })} options={[{ value: "", label: "Choose a category" }, ...kinds]} />
                  </label>
                  {create.similar.length > 0 && (
                    <label className="tick">
                      <input type="checkbox" checked={!!create.allowDuplicate} onChange={(e) => choose(row.key, { create: { ...choices[row.key].create, allowDuplicate: e.target.checked } })} />
                      <span>Create anyway. It looks like {create.similar.map((x) => x.id).join(", ")}.</span>
                    </label>
                  )}
                </div>
              )}
              {state !== "waiting" && <Button variant="ghost" className="ghost" size="sm" onClick={() => choose(row.key, undefined)}>Change this answer</Button>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------- step 4 ----------
function Preview({ plan, itemId, removing, setRemove, choose, choices, save }) {
  const { s } = useStore();
  const rows = [
    ...plan.lines.map((l) => ({ id: l.itemId, itemId: l.itemId, text: currentRev(s, l.itemId)?.description, status: l.status, before: l.now?.qty, after: l.qty, refDes: l.refDes, how: l.how })),
    ...plan.create.map((c) => ({ id: "new:" + c.row.key, itemId: "", text: c.description, status: "added", after: c.row.qty, refDes: c.row.refDes, how: "New part" })),
  ].sort((a, b) => Object.keys(STATUS).indexOf(a.status) - Object.keys(STATUS).indexOf(b.status));
  const columns = [
    { id: "status", header: "What happens", size: 130, accessorFn: (r) => r.status, cell: ({ row }) => <span className={"stamp " + STATUS[row.original.status][0]}>{STATUS[row.original.status][1]}</span> },
    { id: "part", header: "Part", size: 120, accessorFn: (r) => r.itemId, cell: ({ row }) => (row.original.itemId ? <ItemLink id={row.original.itemId} /> : "New part") },
    { id: "text", header: "Description", size: 280, accessorFn: (r) => r.text },
    { id: "before", header: "Quantity now", size: 120, accessorFn: (r) => r.before ?? 0, cell: ({ row }) => row.original.before?.toLocaleString("en-US") ?? "Not on the BOM" },
    { id: "after", header: "Quantity after", size: 125, accessorFn: (r) => r.after, cell: ({ row }) => row.original.after.toLocaleString("en-US") },
    { id: "refs", header: "Designators after", size: 190, accessorFn: (r) => r.refDes, meta: { truncate: true } },
    { id: "how", header: "Matched by", size: 200, accessorFn: (r) => r.how },
  ];
  const c = plan.counts;
  return (
    <section className="card" aria-label="Step 4: check and save">
      <h2>4. Check and save</h2>
      <p role="status">
        Against {itemId} Rev {plan.target.rev.rev || "(new)"}: <b>{c.added}</b> added, <b>{c.changed}</b> changed, <b>{c.removed}</b> removed, {c.same} the same.
      </p>
      <DataTable inline label="Preview of the BOM" viewKey="cad-preview" data={rows} getRowId={(r) => r.id} columns={columns} />
      {plan.lines.some((l) => l.revision) && (
        <fieldset className="ticks">
          <legend>The CAD file names a different revision</legend>
          <p className="muted">Boxy BOMs always use the revision in force. Tick each part once you have checked that it is the right one for this design.</p>
          {plan.lines.filter((l) => l.revision).map((l) => (
            <label key={l.itemId} className="tick">
              <input type="checkbox" checked={l.revision.settled} onChange={(e) => l.rows.forEach((r) => choose(r.key, { ...choices[r.key], useRevision: e.target.checked ? l.revision.boxy : undefined }))} />
              <span><b>{l.itemId}</b>: CAD has Rev {l.revision.cad}, Boxy has Rev {l.revision.boxy}. Use Rev {l.revision.boxy}.</span>
            </label>
          ))}
        </fieldset>
      )}
      {plan.absent.length > 0 && (
        <fieldset className="ticks">
          <legend>On the Boxy BOM, but not in the CAD file</legend>
          <p className="muted">A design file often leaves out screws, labels or firmware, so these stay on the BOM. Tick the ones to take off. Parts that came from this CAD project before are ticked already.</p>
          {plan.absent.map((a) => (
            <label key={a.itemId} className="tick">
              <input type="checkbox" checked={a.remove} onChange={(e) => setRemove(e.target.checked ? [...removing, a.itemId] : removing.filter((x) => x !== a.itemId))} />
              <span>Remove <b>{a.itemId}</b> x {a.line.qty}, {currentRev(s, a.itemId)?.description}{a.cameFromCad ? " (it came from this CAD project)" : ""}</span>
            </label>
          ))}
        </fieldset>
      )}
      {plan.problems.length > 0 && (
        <div className="note quiet" id="cad-problems" role="status">
          <b>Before you can save:</b> {plan.problems.join(" ")}
        </div>
      )}
      <div className="actions">
        <Button disabled={plan.problems.length > 0} aria-describedby={plan.problems.length ? "cad-problems" : undefined} onClick={save}>
          {plan.target.changeId ? "Add to " + plan.target.changeId : "Create the change order"}
        </Button>
      </div>
    </section>
  );
}
