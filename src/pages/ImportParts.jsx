import { useMemo, useState } from "react";
import { useStore } from "../lib/store.jsx";
import { PageIntro, Select } from "../components/ui.jsx";
import { DataTable } from "../components/DataTable.jsx";
import { Button } from "../components/kit/button";
import { parseCsv, suggestMapping, previewItems, FIELDS } from "../lib/migrate.js";
import { CATEGORIES } from "../lib/rules.js";

const EXAMPLE = `Item Number,Name,Category,Revision,Lifecycle Phase,Unit Cost,UOM,Lead Time
900-00001,"Resistor, 10 k 1% 0402",Passive,B,Production,$0.003,ea,6
900-00002,Heat sink 40 mm,Mechanical,A,Prototype,1.20,ea,4
900-00003,Mystery part,Gadget,A,Production,2.50,ea,
320-00310,Already in the library,Power IC,A,Production,6.20,ea,20
`;

const LABEL = { new: "Will be added", exists: "Already there, skipped", error: "Needs fixing" };

export function ImportParts() {
  const { s, user, run } = useStore();
  const [text, setText] = useState("");
  const [source, setSource] = useState("pasted data");
  const [override, setOverride] = useState({});
  const [fallback, setFallback] = useState("");
  const [done, setDone] = useState(null);

  const table = useMemo(() => parseCsv(text), [text]);
  const mapping = { ...suggestMapping(table.headers), ...override };
  const hasData = table.rows.length > 0;
  const preview = useMemo(
    () => (hasData ? previewItems(s, table, mapping, { defaultCategory: fallback || undefined, fillUnknown: !!fallback }) : null),
    [s, table, JSON.stringify(mapping), fallback, hasData],
  );
  const ready = preview ? preview.rows.filter((r) => r.status === "new") : [];
  const isAdmin = user.role === "Admin";
  const columns = [
    { id: "line", header: "Line", size: 60, accessorFn: (r) => r.line },
    { id: "status", header: "What happens", size: 170, accessorFn: (r) => r.status, cell: ({ row: { original: r } }) => <span className={"stamp " + (r.status === "new" ? "ok" : r.status === "error" ? "bad" : "info")}>{LABEL[r.status]}</span> },
    { id: "number", header: "Part number", size: 130, accessorFn: (r) => r.item.number },
    { id: "description", header: "Description", size: 240, accessorFn: (r) => r.item.description },
    { id: "category", header: "Category", size: 130, accessorFn: (r) => r.item.category || "" },
    { id: "lifecycle", header: "Lifecycle", size: 130, accessorFn: (r) => r.item.lifecycle || "" },
    { id: "problems", header: "Problems", size: 280, accessorFn: (r) => r.problems.join("; "), cell: ({ getValue }) => <span className="muted">{getValue()}</span> },
  ];
  const options = [{ value: "-1", label: "(none)" }, ...table.headers.map((h, i) => ({ value: String(i), label: h || "Column " + (i + 1) }))];

  function readFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setText(String(reader.result || ""));
      setSource(file.name);
      setOverride({});
      setDone(null);
    };
    reader.readAsText(file);
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Import parts</h1>
          <p className="muted">Move parts in from a spreadsheet or another PLM. Nothing is saved until you press Import.</p>
        </div>
      </div>
      <PageIntro
        id="import"
        purpose="Bring a list of parts in from a CSV file, such as an export from Arena or an Excel sheet."
        can={[
          "Choose a CSV file or paste its text.",
          "Check that each of your columns is matched to the right field.",
          "Read the preview: it says what will happen to every row before anything is saved.",
        ]}
      >
        <p>
          Parts that already exist are left alone, so it is safe to run the same file twice. Imported parts arrive as released revisions, because they
          are already in use in your old system. Only an Admin can import.
        </p>
      </PageIntro>

      <section className="card" aria-label="Step 1: your data">
        <h2>1. Your data</h2>
        <div className="inline">
          <label className="filebtn">
            <span className="sr">Choose a CSV file</span>
            <input type="file" accept=".csv,.tsv,.txt,text/csv" onChange={(e) => readFile(e.target.files?.[0])} />
          </label>
          <Button variant="outline" size="sm" onClick={() => { setText(EXAMPLE); setSource("example"); setOverride({}); setDone(null); }}>
            Use an example
          </Button>
          {text && (
            <Button variant="ghost" size="sm" onClick={() => { setText(""); setDone(null); }}>
              Clear
            </Button>
          )}
        </div>
        <textarea
          aria-label="CSV text"
          rows={6}
          value={text}
          placeholder="Or paste CSV text here. The first line must be the column names."
          onChange={(e) => { setText(e.target.value); setSource("pasted data"); setDone(null); }}
        />
      </section>

      {hasData && (
        <section className="card" aria-label="Step 2: match columns">
          <h2>2. Match your columns</h2>
          <p className="muted">We matched what we could. Change any that look wrong.</p>
          <div className="fields">
            {FIELDS.map((f) => (
              <label key={f.key}>
                {f.label}
                {f.required ? " (required)" : ""}
                <Select label={f.label} value={String(mapping[f.key] ?? -1)} onChange={(v) => setOverride({ ...override, [f.key]: Number(v) })} options={options} />
              </label>
            ))}
            <label>
              If a row has no known category, use
              <Select label="Fallback category" value={fallback} onChange={setFallback} options={[{ value: "", label: "(report it as a problem)" }, ...CATEGORIES.map((c) => c.name)]} />
            </label>
          </div>
        </section>
      )}

      {preview && (
        <section aria-label="Step 3: preview">
          <h2>3. Check the preview</h2>
          <p role="status">
            <b>{preview.summary.new}</b> will be added · <b>{preview.summary.exists}</b> already in the library (skipped) ·{" "}
            <b>{preview.summary.error}</b> need fixing
          </p>
          <DataTable inline label="Import preview" data={preview.rows} getRowId={(r) => String(r.line)} columns={columns} />
          <div className="actions">
            <Button
              disabled={!isAdmin || preview.summary.error > 0 || !ready.length}
              onClick={() => {
                const out = run("importItems", { rows: ready.map((r) => r.item), source, defaultCategory: fallback || undefined, fillUnknown: !!fallback }, "Parts imported.");
                if (out) setDone(out);
              }}
            >
              Import {ready.length} part{ready.length === 1 ? "" : "s"}
            </Button>
            {!isAdmin && <span className="muted">Switch to an Admin to import.</span>}
            {isAdmin && preview.summary.error > 0 && <span className="muted">Fix the rows marked "Needs fixing" first. Nothing is imported until every row is clean.</span>}
          </div>
        </section>
      )}

      {done && (
        <div className="note quiet" role="status">
          <b>Done.</b> {done.created} part{done.created === 1 ? "" : "s"} added, {done.skipped} skipped. <a href="#items">Open the part library</a>.
        </div>
      )}
    </>
  );
}
