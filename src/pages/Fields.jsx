import { useState } from "react";
import { useStore } from "../lib/store.jsx";
import { CATEGORIES } from "../lib/rules.js";
import { FIELD_TYPES, FIELD_PLACES, FIELD_EXAMPLES, fieldDefs, fieldUse } from "../lib/fields.js";
import { PageIntro, Empty } from "../components/ui.jsx";
import { UnsavedGuard } from "../components/UnsavedGuard.jsx";
import { Input } from "../components/kit/input";
import { Button } from "../components/kit/button";
import "../components/builder.css";

const EMPTY = { name: "", on: "item", type: "text", required: false, help: "", categories: [], changeType: "All", options: [], min: "", max: "" };
const typeLabel = (t) => FIELD_TYPES.find((x) => x[0] === t)?.[1];

export default function Fields() {
  const { s, user, run, askConfirm } = useStore();
  const admin = user.role === "Admin";
  const [form, setForm] = useState(null);
  const op = (kind, id, fields, ok) => run("operation", { kind, id, fields }, ok);
  const defs = fieldDefs(s);
  return (
    <>
      <div className="page-head"><div><h1>Custom fields</h1><p className="muted">Extra questions your team wants answered on every part or change.</p></div></div>
      <PageIntro id="fields" purpose="Add a field here and it appears on the part or change page straight away. No code needed." can={["See every extra field, who fills it in and whether it is required.", "As an Admin, add a field, limit it to some part categories, or retire it."]}>
        <p><b>Values on parts follow the revision.</b> Once a revision is released its values are locked, and changing one takes an ECO like any other edit. The redlines show it.</p>
        <p><b>Required means required to submit.</b> People can save a draft with gaps. Boxy lists what is missing when they submit the change for approval. Changes already in review are not affected by a new field.</p>
      </PageIntro>
      <div className="wb">
        {FIELD_PLACES.map(([on, label]) => {
          const rows = defs.filter((f) => f.on === on);
          return (
            <section className="pane" key={on}>
              <h2>{label} <span className="h-sub">{on === "item" ? "shown under Specifications" : "shown in the Summary of an ECR or ECO"}</span></h2>
              {rows.length ? (
                <div className="wb-scroll" tabIndex={0} role="group" aria-label={label + " fields"}>
                  <table className="wb-table">
                    <thead><tr><th>Field</th><th>Answer</th><th>Where</th><th>Required</th><th>In use</th>{admin && <th>Manage</th>}</tr></thead>
                    <tbody>
                      {rows.map((f, i) => {
                        const n = fieldUse(s, f);
                        return (
                          <tr key={f.id}>
                            <td><b>{f.name}</b> {!f.active && <span className="wb-tag">Retired</span>}<small>{f.help}</small></td>
                            <td>{typeLabel(f.type)}{f.type === "choice" && <small>{f.options.join(", ")}</small>}</td>
                            <td>{on === "item" ? f.categories.join(", ") || "All parts" : f.changeType === "All" ? "ECR and ECO" : f.changeType}</td>
                            <td>{f.required ? "To submit" : "Optional"}</td>
                            <td>{n || "Not yet"}</td>
                            {admin && (
                              <td>
                                <div className="wb-btns">
                                  <Button size="sm" variant="outline" className="ghost" aria-label={"Edit " + f.name} onClick={() => setForm({ ...EMPTY, ...f, min: f.min ?? "", max: f.max ?? "" })}>Edit</Button>
                                  {i > 0 && <Button size="sm" variant="ghost" className="ghost" aria-label={"Move " + f.name + " up"} onClick={() => op("fieldMove", f.id, { direction: -1 }, "Order updated.")}>Move up</Button>}
                                  <Button size="sm" variant="ghost" className="ghost" aria-label={(f.active ? "Retire " : "Restore ") + f.name} onClick={() => op("fieldState", f.id, { active: !f.active }, f.active ? f.name + " is retired. Old values are kept." : f.name + " is back.")}>{f.active ? "Retire" : "Restore"}</Button>
                                  {!n && <Button size="sm" variant="ghost" className="ghost" aria-label={"Delete " + f.name} onClick={() => askConfirm({ title: `Delete "${f.name}"?`, body: "No part or change uses it, so nothing is lost.", confirmLabel: "Delete field", tone: "danger", onConfirm: () => op("fieldDelete", f.id, {}, "Field deleted.") })}>Delete</Button>}
                                </div>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : <Empty>No extra fields on {label.toLowerCase()} yet.</Empty>}
            </section>
          );
        })}
        {admin ? (
          form ? <FieldForm key={form.id || form.name || "new"} start={form} close={() => setForm(null)} /> : (
            <section className="pane">
              <h2>Add a field</h2>
              <div className="wb-btns">
                <Button onClick={() => setForm(EMPTY)}>New field</Button>
                {FIELD_EXAMPLES.filter((x) => !defs.some((f) => f.name === x.name)).map((x) => (
                  <Button key={x.name} variant="outline" className="ghost" onClick={() => setForm({ ...EMPTY, ...x })}>Example: {x.name}</Button>
                ))}
              </div>
              <p className="muted">An example fills in the form for you. Nothing is saved until you save it.</p>
            </section>
          )
        ) : <p className="note quiet">Only an Admin adds or changes fields. Anyone who can edit a part or change can fill them in.</p>}
      </div>
    </>
  );
}

function FieldForm({ start, close }) {
  const { s, run } = useStore();
  const [f, setF] = useState({ ...start, options: (start.options || []).join("\n") });
  const [touched, touch] = useState(false);
  const set = (patch) => { touch(true); setF({ ...f, ...patch }); };
  const used = start.id ? fieldUse(s, start) : 0;
  const save = (e) => {
    e.preventDefault();
    const { id, ...rest } = f;
    const fields = { ...rest, options: f.options.split("\n") };
    if (run("operation", { kind: "fieldSave", id, fields }, id ? "Field saved." : `"${f.name}" added.`) !== undefined) close();
  };
  return (
    <form className="pane" onSubmit={save} aria-label="Field details">
      <h2>{start.id ? "Edit " + start.name : "New field"}</h2>
      {used > 0 && <p className="note quiet">{used} record{used > 1 ? "s" : ""} already use this field, so its name and kind of answer are fixed. Everything else can change.</p>}
      <div className="wb-form">
        <label>Name<Input required maxLength={40} disabled={used > 0} value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Country of origin" /></label>
        <label>Appears on<select disabled={used > 0} value={f.on} onChange={(e) => set({ on: e.target.value })}>{FIELD_PLACES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label>Kind of answer<select disabled={used > 0} value={f.type} onChange={(e) => set({ type: e.target.value })}>{FIELD_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        {f.on === "change" && <label>Used on<select value={f.changeType} onChange={(e) => set({ changeType: e.target.value })}><option value="All">ECR and ECO</option><option>ECR</option><option>ECO</option></select></label>}
        {f.type === "number" && <><label>Lowest value (optional)<Input type="number" step="any" value={f.min} onChange={(e) => set({ min: e.target.value })} /></label><label>Highest value (optional)<Input type="number" step="any" value={f.max} onChange={(e) => set({ max: e.target.value })} /></label></>}
        {f.type === "choice" && <label>Choices, one per line<textarea rows="5" value={f.options} onChange={(e) => set({ options: e.target.value })} /></label>}
        <label className="wb-full">Help text<Input maxLength={200} value={f.help} onChange={(e) => set({ help: e.target.value })} placeholder="One sentence a new colleague would understand" /></label>
        {f.on === "item" && (
          <fieldset className="wb-full"><legend>Part categories (none ticked means all parts)</legend>
            <div className="wb-checks">
              {CATEGORIES.map((c) => <label key={c.name} className="wb-check"><input type="checkbox" checked={f.categories.includes(c.name)} onChange={(e) => set({ categories: e.target.checked ? [...f.categories, c.name] : f.categories.filter((x) => x !== c.name) })} /> {c.name}</label>)}
            </div>
          </fieldset>
        )}
        <label className="wb-check wb-full"><input type="checkbox" checked={f.required} onChange={(e) => set({ required: e.target.checked })} /> Must be filled in before a change can be submitted</label>
      </div>
      <div className="actions"><Button type="submit">Save field</Button><Button type="button" variant="outline" className="ghost" onClick={close}>Cancel</Button></div>
      <UnsavedGuard dirty={touched} what="this field" />
    </form>
  );
}
