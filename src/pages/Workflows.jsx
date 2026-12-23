import { useState } from "react";
import { useStore } from "../lib/store.jsx";
import { APPROVAL_ROUTE, CATEGORIES, PRIORITIES, REASONS, money } from "../lib/rules.js";
import { route } from "../lib/flow.js";
import { changeFields, optionsOf } from "../lib/fields.js";
import {
  LOCKED_CONTROLS, WORKFLOW_EXAMPLES, compile, departments, signersOf, whenText, whyNot, workflowProblems,
} from "../lib/workflows.js";
import { FlowStrip } from "../components/FlowStrip.jsx";
import { Icon, PageIntro, Empty } from "../components/ui.jsx";
import { UnsavedGuard } from "../components/UnsavedGuard.jsx";
import { Input } from "../components/kit/input";
import { Button } from "../components/kit/button";
import "../components/builder.css";

const DEFAULT_STEPS = APPROVAL_ROUTE.map((role) => ({ role, assignee: null, stage: 1, stageName: "Review" }));
const ANY = { priority: "All", reason: "All", minCost: 0, category: "All", field: "", value: "" };
const EMPTY = {
  name: "", type: "ECO", days: 5, when: ANY,
  stages: [{ name: "Review", steps: APPROVAL_ROUTE.map((role) => ({ role, assignee: null })) }],
};
/** Steps as drawn: exactly what is on the form, without the safety net compile() adds. */
const draw = (w) => w.stages.flatMap((st, i) => st.steps.map((x) => ({ ...x, stage: i + 1, stageName: st.name })));

export default function Workflows() {
  const { s, user, run, askConfirm } = useStore();
  const admin = user.role === "Admin";
  const [form, setForm] = useState(null);
  const list = s.workflows || [];
  const op = (kind, id, fields, ok) => run("operation", { kind, id, fields }, ok);
  return (
    <>
      <div className="page-head"><div><h1>Approval workflows</h1><p className="muted">Who signs a change, in what order, and when.</p></div></div>
      <PageIntro id="workflows" purpose="A workflow sends some changes down a different approval path. Without one, every ECO goes to Engineering, Supply Chain and Quality at the same time." can={["Read which path a change will follow, and why.", "Try any change in the tester below.", "As an Admin, build a workflow, then switch it on when it is complete."]}>
        <p><b>First match wins.</b> Boxy reads the list from top to bottom and uses the first workflow that is on and fits. If none fits, the default applies.</p>
        <p><b>Reviews in progress do not change.</b> A change keeps the path it had when it was submitted, even if you edit the workflow afterwards.</p>
      </PageIntro>
      <div className="wb">
        <section className="pane">
          <h2>Workflows <span className="h-sub">checked from top to bottom</span></h2>
          {!list.length && <Empty>No workflow yet. Every change follows the default below.</Empty>}
          {list.map((w, i) => {
            const problems = workflowProblems(s, w);
            return (
              <article className="wb-row" key={w.id} aria-label={w.name}>
                <div className="wb-head">
                  <h3>{i + 1}. {w.name} <span className={"wb-tag " + (w.on ? "on" : "")}>{w.on ? "On" : "Off"}</span><span className="wb-tag">Version {w.version}</span></h3>
                  {admin && (
                    <div className="wb-btns">
                      <Button size="sm" variant={w.on ? "outline" : "default"} className={w.on ? "ghost" : ""} aria-label={(w.on ? "Switch off " : "Switch on ") + w.name} disabled={!w.on && problems.length > 0} onClick={() => op("flowState", w.id, { on: !w.on }, w.on ? "Workflow is off." : "Workflow is on for new submissions.")}>{w.on ? "Switch off" : "Switch on"}</Button>
                      <Button size="sm" variant="outline" className="ghost" aria-label={"Edit " + w.name} onClick={() => setForm(w)}>Edit</Button>
                      {i > 0 && <Button size="sm" variant="ghost" className="ghost" aria-label={"Move " + w.name + " up"} onClick={() => op("flowMove", w.id, { direction: -1 }, "Order updated.")}>Move up</Button>}
                      {!w.on && <Button size="sm" variant="ghost" className="ghost" aria-label={"Delete " + w.name} onClick={() => askConfirm({ title: `Delete "${w.name}"?`, body: "Changes already submitted with it keep their path.", confirmLabel: "Delete workflow", tone: "danger", onConfirm: () => op("flowDelete", w.id, {}, "Workflow deleted.") })}>Delete</Button>}
                    </div>
                  )}
                </div>
                <p>{whenText(w)} {w.days} day{w.days > 1 ? "s" : ""} to decide.</p>
                <FlowStrip s={s} steps={w.on ? compile(s, w) : draw(w)} type={w.type} />
                {problems.length > 0 && <div className="note bad"><b>{w.on ? "Needs attention." : "Not ready to switch on."}</b><ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul></div>}
              </article>
            );
          })}
          <article className="wb-row" aria-label="Default ECO approval">
            <div className="wb-head"><h3>Default ECO approval <span className="wb-tag on">Always there</span></h3></div>
            <p>Used for every ECO that no workflow above fits. A request (ECR) has no approval by default: it goes straight to the engineering queue.</p>
            <FlowStrip s={s} steps={DEFAULT_STEPS} />
          </article>
          {(s.routes || []).length > 0 && (
            <div className="note"><b>Older approval rules are still in use.</b> {s.routes.length} rule{s.routes.length > 1 ? "s" : ""} set under <a href="#controls">Release gates</a> apply when no workflow fits. They can leave out a department, which a workflow cannot. Rebuild them here, then remove them there.</div>
          )}
        </section>

        {admin ? (
          form ? <Editor key={form.id || form.name || "new"} start={form} close={() => setForm(null)} /> : (
            <section className="pane">
              <h2>Build a workflow</h2>
              <div className="wb-btns">
                <Button onClick={() => setForm(EMPTY)}>New workflow</Button>
                {WORKFLOW_EXAMPLES.filter((x) => !list.some((w) => w.name === x.name)).map((x) => <Button key={x.name} variant="outline" className="ghost" onClick={() => setForm(x)}>Example: {x.label}</Button>)}
              </div>
              <p className="muted">An example fills in the editor for you. A saved workflow stays off until you switch it on.</p>
            </section>
          )
        ) : <p className="note quiet">Only an Admin builds workflows. You can read them and use the tester.</p>}

        <Tester />

        <section className="pane">
          <h2>Always on <span className="h-sub">no workflow can switch these off</span></h2>
          <ul className="wb-controls">{LOCKED_CONTROLS.map(([t, d]) => <li key={t}><Icon name="lock" /><div><b>{t}.</b> <span>{d}</span></div></li>)}</ul>
        </section>

        <Departments />
      </div>
    </>
  );
}

function Editor({ start, close }) {
  const { s, run } = useStore();
  const [f, setF] = useState(() => structuredClone({ id: start.id, on: start.on, name: start.name, type: start.type, days: start.days, when: start.when, stages: start.stages }));
  const [touched, touch] = useState(false);
  const set = (patch) => { touch(true); setF({ ...f, ...patch }); };
  const when = (patch) => set({ when: { ...f.when, ...patch } });
  const stage = (i, patch) => set({ stages: f.stages.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const swap = (i) => { const a = [...f.stages]; [a[i - 1], a[i]] = [a[i], a[i - 1]]; set({ stages: a }); };
  const used = f.stages.flatMap((x) => x.steps.map((y) => y.role));
  const free = departments(s).filter((r) => !used.includes(r));
  const asks = changeFields(s, f.type).filter((x) => ["choice", "yesno"].includes(x.type));
  const ask = asks.find((x) => x.name === f.when.field);
  const problems = workflowProblems(s, f);
  const save = (e) => {
    e.preventDefault();
    const { id, on, ...fields } = f;
    if (run("operation", { kind: "flowSave", id, fields: { ...fields, days: Number(f.days) } }, on ? "Saved. New submissions use this version." : "Saved. Switch it on when you are ready.") !== undefined) close();
  };
  return (
    <form className="pane" onSubmit={save} aria-label="Workflow editor">
      <h2>{start.id ? "Edit " + start.name : "New workflow"}</h2>
      <h3>1. Which changes use it</h3>
      <div className="wb-form">
        <label>Name<Input required minLength={3} maxLength={60} value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. High cost changes" /></label>
        <label>Kind of change<select value={f.type} onChange={(e) => set({ type: e.target.value, when: { ...f.when, field: "", value: "" } })}><option value="ECO">Change order (ECO)</option><option value="ECR">Change request (ECR)</option></select></label>
        <label>Priority<select value={f.when.priority} onChange={(e) => when({ priority: e.target.value })}><option value="All">Any priority</option>{PRIORITIES.map((x) => <option key={x}>{x}</option>)}</select></label>
        <label>Reason<select value={f.when.reason} onChange={(e) => when({ reason: e.target.value })}><option value="All">Any reason</option>{REASONS.map((x) => <option key={x}>{x}</option>)}</select></label>
        <label>Cost impact from (USD)<Input type="number" min="0" step="any" value={f.when.minCost} onChange={(e) => when({ minCost: e.target.value })} /><small>0 means any cost.</small></label>
        <label>Touches a part in<select value={f.when.category} onChange={(e) => when({ category: e.target.value })}><option value="All">Any category</option>{CATEGORIES.map((x) => <option key={x.name}>{x.name}</option>)}</select></label>
        {asks.length > 0 && <label>Answer to a custom field<select value={f.when.field} onChange={(e) => { const d = asks.find((x) => x.name === e.target.value); when({ field: e.target.value, value: d ? optionsOf(d)[0] : "" }); }}><option value="">Not used</option>{asks.map((x) => <option key={x.id}>{x.name}</option>)}</select></label>}
        {ask && <label>is<select aria-label={"Answer to " + ask.name} value={f.when.value} onChange={(e) => when({ value: e.target.value })}>{optionsOf(ask).map((x) => <option key={x}>{x}</option>)}</select></label>}
        <label>Days to decide<Input type="number" min="1" max="90" required value={f.days} onChange={(e) => set({ days: e.target.value })} /></label>
      </div>
      <h3>2. Who signs, in what order</h3>
      <p className="muted">A stage starts when the one before it is fully signed. Everyone inside a stage can sign at the same time.</p>
      <div className="wb-stages">
        {f.stages.map((st, i) => (
          <fieldset key={i}>
            <legend>Stage {i + 1}</legend>
            <div className="wb-head">
              <label>Stage name<Input maxLength={40} value={st.name} aria-label={"Stage " + (i + 1) + " name"} onChange={(e) => stage(i, { name: e.target.value })} /></label>
              <div className="wb-btns">
                {i > 0 && <Button type="button" size="sm" variant="ghost" className="ghost" aria-label={"Move stage " + (i + 1) + " earlier"} onClick={() => swap(i)}>Move earlier</Button>}
                {f.stages.length > 1 && <Button type="button" size="sm" variant="ghost" className="ghost" aria-label={"Remove stage " + (i + 1)} onClick={() => set({ stages: f.stages.filter((_, j) => j !== i) })}>Remove stage</Button>}
              </div>
            </div>
            {st.steps.map((x) => (
              <div className="wb-sign" key={x.role}>
                <b>{x.role}</b>
                <select aria-label={"Who signs for " + x.role} value={x.assignee || ""} onChange={(e) => stage(i, { steps: st.steps.map((y) => (y.role === x.role ? { ...y, assignee: e.target.value || null } : y)) })}>
                  <option value="">Anyone in {x.role}</option>
                  {signersOf(s, x.role).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
                <Button type="button" size="sm" variant="ghost" className="ghost" aria-label={"Remove " + x.role} onClick={() => stage(i, { steps: st.steps.filter((y) => y.role !== x.role) })}>Remove</Button>
              </div>
            ))}
            {free.length > 0 && (
              <select aria-label={"Add a signature to stage " + (i + 1)} value="" onChange={(e) => e.target.value && stage(i, { steps: [...st.steps, { role: e.target.value, assignee: null }] })}>
                <option value="">Add a signature…</option>
                {free.map((r) => <option key={r}>{r}</option>)}
              </select>
            )}
          </fieldset>
        ))}
        {f.stages.length < 6 && <div><Button type="button" variant="outline" className="ghost" onClick={() => set({ stages: [...f.stages, { name: "Stage " + (f.stages.length + 1), steps: [] }] })}>Add a stage</Button></div>}
      </div>
      <h3>3. Check the path</h3>
      <FlowStrip s={s} steps={draw(f)} type={f.type} />
      {problems.length ? <div className="note"><b>{f.on ? "Fix these before you save. This workflow is on." : "You can save now and finish later. Before it can be switched on:"}</b><ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul></div> : <p className="okline">Complete. It can be switched on after you save.</p>}
      <div className="actions"><Button type="submit" disabled={f.on && problems.length > 0}>Save workflow</Button><Button type="button" variant="outline" className="ghost" onClick={close}>Cancel</Button></div>
      <UnsavedGuard dirty={touched} what="this workflow" />
    </form>
  );
}

/** Pick a real change and see which path it takes. Reads only. */
function Tester() {
  const { s } = useStore();
  const changes = s.changes.filter((c) => c.affected.length);
  const [id, pick] = useState("");
  const c = changes.find((x) => x.id === id);
  const result = c && route(s, c);
  const eco = c?.type === "ECO";
  return (
    <section className="pane">
      <h2>Try it <span className="h-sub">see which path a change would take if submitted now</span></h2>
      <select aria-label="Change to test" value={id} onChange={(e) => pick(e.target.value)}><option value="">Choose a change…</option>{changes.map((x) => <option key={x.id} value={x.id}>{x.id} · {x.title}</option>)}</select>
      {c && (
        <div role="status">
          <p><b>{result.rule ? (result.rule.name || "Older approval rule " + result.rule.id) : eco ? "Default ECO approval" : "No approval. It goes to the engineering queue."}</b> · {c.priority} priority · reason {c.reason} · {money(result.cost)} cost impact</p>
          {(result.rule || eco) && <FlowStrip s={s} type={c.type} steps={result.rule?.steps?.map((x, i) => ({ stage: result.rule.mode === "Sequential" ? i + 1 : 1, ...x })) || DEFAULT_STEPS} />}
          {(s.workflows || []).length > 0 && (
            <ul>
              {s.workflows.map((w) => {
                const no = w.on ? whyNot(s, w, c, result.cost) : "It is off.";
                return <li key={w.id}><b>{w.name}:</b> {no ? "skipped. " + no : result.rule?.id === w.id ? "used. It is the first that fits." : "fits, but one above it came first."}</li>;
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

function Departments() {
  const { s, user, run } = useStore();
  const admin = user.role === "Admin";
  const extra = s.departments || [];
  const free = s.users.filter((u) => u.role === "Viewer" && !u.disabled && u.id !== user.id);
  const op = (kind, id, fields, ok) => run("operation", { kind, id, fields }, ok);
  return (
    <section className="pane">
      <h2>Departments that can sign</h2>
      <p className="muted">Add one, such as Regulatory or Manufacturing, when somebody outside the three standard departments has to approve. Its members can sign their own step and read everything else, with costs hidden.</p>
      <div className="wb-scroll" tabIndex={0} role="group" aria-label="Departments">
        <table className="wb-table">
          <thead><tr><th>Department</th><th>People who can sign</th>{admin && <th>Manage</th>}</tr></thead>
          <tbody>
            {APPROVAL_ROUTE.map((r) => <tr key={r}><td><b>{r}</b> <span className="wb-tag">Standard</span></td><td>{signersOf(s, r).map((u) => u.name).join(", ") || "Nobody yet"}</td>{admin && <td><a href="#access">Permissions</a></td>}</tr>)}
            {extra.map((d) => (
              <tr key={d.id}>
                <td><b>{d.name}</b></td>
                <td>{signersOf(s, d.name).map((u) => <div key={u.id}>{u.name} {admin && <Button size="sm" variant="ghost" className="ghost" aria-label={`Take ${u.name} out of ${d.name}`} onClick={() => op("deptMember", u.id, { department: "" }, u.name + " is read-only again.")}>Take out</Button>}</div>)}{!signersOf(s, d.name).length && "Nobody yet"}</td>
                {admin && (
                  <td>
                    <div className="wb-btns">
                      {free.length > 0 && <select aria-label={"Add a person to " + d.name} value="" onChange={(e) => e.target.value && op("deptMember", e.target.value, { department: d.name }, "Added to " + d.name + ".")}><option value="">Add a person…</option>{free.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>}
                      <Button size="sm" variant="ghost" className="ghost" aria-label={"Remove " + d.name} onClick={() => op("deptDelete", d.id, {}, d.name + " removed.")}>Remove</Button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {admin && (
        <>
          <form className="wb-sign" onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget; if (run("operation", { kind: "deptAdd", fields: { name: form.dept.value } }, "Department added.") !== undefined) form.reset(); }}>
            <Input name="dept" required maxLength={30} aria-label="New department name" placeholder="e.g. Regulatory" />
            <Button variant="outline" className="ghost">Add department</Button>
          </form>
          {extra.length > 0 && !free.length && <p className="muted">Only read-only people can join, so nobody loses a role they already have. Add a Viewer under <a href="#access">Permissions</a> first.</p>}
        </>
      )}
    </section>
  );
}
