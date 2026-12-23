// Draft with AI: paste a supplier notice, get a change request to review.
// The agent only ever writes a draft. Creating the ECR takes a person's click on this page,
// and approving or releasing happens on the change page, exactly as for any other change.
import { useMemo, useState } from "react";
import { Input } from "../components/kit/input";
import { Button } from "../components/kit/button";
import { PageIntro, Term } from "../components/ui.jsx";
import { useStore } from "../lib/store.jsx";
import { can, redact } from "../lib/access.js";
import { ACTIONS, COVER_DEFAULT, NOTICE_MAX, runAgent, supplyImpact } from "../lib/changeAgent.js";
import { SAMPLE_NOTICE, standIn } from "../lib/agentStandIn.js";
import { PRIORITIES, REASONS, itemById, money } from "../lib/rules.js";
import { localTime } from "../lib/work.js";
import { Grid, Part, Tag, fmt, heading } from "./Edge.jsx";

const tone = { Waiting: "warn", Accepted: "ok", Discarded: "neutral" };
const lines = (t) => t.split("\n").map((x) => x.replace(/^[-*]\s*/, "").trim()).filter(Boolean);
const maker = (d) => (d.source.kind === "claude" ? "AI agent (Claude)" : "Practice drafter (no AI)");

export function ChangeAgent({ arg }) {
  const { s, user, run, replaceState } = useStore();
  const mode = window.team ? window.team.agent?.mode || "off" : "practice";
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [picked, pick] = useState(arg || "");
  const allowed = can(s, user, "gateways");
  const drafts = s.agentDrafts || [];
  const waiting = drafts.filter((d) => d.status === "Waiting");
  const open = drafts.find((d) => d.id === picked);

  const draft = async (e) => {
    e.preventDefault();
    setBusy(true);
    setProblem("");
    try {
      if (window.team) {
        const r = await fetch("/agent/draft", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ notice }) });
        const out = await r.json();
        if (!r.ok) return setProblem(out.error || "The draft could not be made. Try again.");
        replaceState(out.state, "Draft ready. Review it below.");
        pick(out.id);
      } else {
        const out = await runAgent({ client: standIn(), state: redact(s, user), notice, model: "practice" });
        if (!out.ok) return setProblem(out.message);
        const id = run("operation", { kind: "agentPropose", fields: { proposal: out.proposal, notice, source: { kind: "practice" }, steps: out.steps, flags: out.flags } }, "Draft ready. Review it below.");
        if (id) pick(id);
      }
      setNotice("");
    } catch {
      setProblem("The server did not answer. Your notice is still here, so you can try again.");
    } finally {
      setBusy(false);
    }
  };

  const row = (d) => [
    <Button variant="link" size="sm" aria-label={"Open draft " + d.id} onClick={() => pick(d.id)}>{d.id}</Button>,
    (d.accepted || d.proposal).title,
    <Tag tone={tone[d.status]}>{d.status === "Waiting" ? "Waiting for review" : d.status}</Tag>,
    d.requestedBy + " · " + localTime(d.at),
    d.change ? <a href={"#change-" + d.change}>{d.change}</a> : d.decidedBy ? "By " + d.decidedBy : "",
  ];
  const heads = ["Draft", "Title", "Status", "Asked by", "Result"];

  return (
    <>
      {heading("Draft with AI", "Turn a supplier notice into a change request you can review")}
      <PageIntro id="agent" purpose={<>A supplier tells you a part is ending or changing. Paste the notice here. Boxy finds the part, works out the supply impact and writes a draft <Term k="ECR">ECR</Term>. You decide whether to use it.</>} can={["Paste a notice and get a draft request, without retyping part numbers or dates.", "Check the supply impact, including the last-time-buy quantity and cost.", "Correct the draft, then create the ECR or discard it."]}>
        <p><b>Who does what.</b> The agent reads and writes a suggestion. Boxy works out every quantity and cost with the same rules as the Supply plan page. A person creates the ECR.</p>
        <p><b>What it cannot do.</b> It cannot create, submit, approve or release a change.</p>
      </PageIntro>
      {mode === "practice" && <div className="note quiet"><b>Practice drafter.</b> No AI is used here. A simple script reads the notice, so you can learn the steps. {window.team ? "Ask the person who runs this server to connect Claude." : "The AI agent works in team mode, once Claude is connected on the server."}</div>}
      {mode === "off" && <div className="note quiet"><b>The AI agent is off on this server.</b> You can still raise a request by hand on the <a href="#new-ecr">new ECR page</a>. The person who runs the server can turn the agent on.</div>}
      {mode === "claude" && <div className="note quiet"><b>What is sent to Claude:</b> the text you paste, and part numbers, descriptions, stock and demand for the parts it names. Prices stored in Boxy are not sent. Remove anything you do not want to share before you start.</div>}

      {mode !== "off" && (
        <section className="pane lab">
          <h2>1. Paste the notice</h2>
          {allowed ? (
            <form onSubmit={draft}>
              <label htmlFor="agent-notice">Supplier notice text</label>
              <textarea id="agent-notice" className="agent-notice" rows={9} maxLength={NOTICE_MAX} required value={notice} onChange={(e) => setNotice(e.target.value)} placeholder="Copy the text of the email or PDF and paste it here." />
              <div className="inline">
                <Button disabled={busy || !notice.trim()}>{busy ? "Reading the notice…" : "Draft the request"}</Button>
                <Button type="button" variant="outline" className="ghost" disabled={busy} onClick={() => setNotice(SAMPLE_NOTICE)}>Use a sample notice</Button>
              </div>
              <p className="muted" role="status">{busy ? (mode === "claude" ? "This can take a minute or two. You can keep working in another tab." : "Working…") : ""}</p>
              {problem && <p className="note bad" role="alert">{problem}</p>}
            </form>
          ) : (
            <p className="muted">Your role can read drafts but not ask for one. An Admin can allow it under Permissions, “Use the AI and market gateways”.</p>
          )}
        </section>
      )}

      <section className="pane">
        <h2>2. Drafts waiting for a person <span className="h-sub">{waiting.length}</span></h2>
        <Grid heads={heads} rows={waiting.map(row)} empty="Nothing is waiting. Paste a notice above to start." />
      </section>
      {open && <Review key={open.id + open.status} d={open} />}
      {drafts.length > waiting.length && (
        <section className="pane">
          <h2>Decided drafts</h2>
          <Grid heads={heads} rows={drafts.filter((d) => d.status !== "Waiting").map(row)} />
        </section>
      )}
    </>
  );
}

function Review({ d }) {
  const { s, user, run } = useStore();
  const p = d.accepted || d.proposal;
  const live = d.status === "Waiting";
  const [f, setF] = useState({ title: p.title, problem: p.problem, rationale: p.rationale, recommendedAction: p.recommendedAction, reason: p.reason, priority: p.priority, items: p.affectedItems.join(", "), questions: p.openQuestions.join("\n"), months: COVER_DEFAULT, monthly: "", note: "" });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const items = useMemo(() => [...new Set(f.items.split(/[\s,;]+/).filter(Boolean))], [f.items]);
  const cover = useMemo(() => ({ months: f.months, monthly: f.monthly }), [f.months, f.monthly]);
  // A waiting draft shows today's plan, which is also what goes into the ECR. A decided one shows what was used.
  // Someone who cannot see every product cannot work out the whole demand here, so they get the server's figures.
  const partial = !!s.hidden?.items?.length;
  const touched = f.items !== p.affectedItems.join(", ") || String(f.months) !== String(COVER_DEFAULT) || f.monthly !== "";
  const impact = useMemo(() => (live && !(partial && !touched) ? supplyImpact(s, items, cover) : d.impact), [live, partial, touched, s, items, cover, d]);
  const showCost = !s.hidden || s.hidden.costs === "full";
  const editable = live && user.role !== "Viewer";
  const unknown = items.filter((id) => !itemById(s, id));

  const accept = (e) => {
    e.preventDefault();
    const id = run("operation", { kind: "agentAccept", id: d.id, fields: { title: f.title, problem: f.problem, rationale: f.rationale, recommendedAction: f.recommendedAction, reason: f.reason, priority: f.priority, affectedItems: items, openQuestions: lines(f.questions), cover } }, "Draft ECR created. Check it, then submit it.");
    if (id) location.hash = "change-" + id;
  };
  const pickOne = (label, key, list) => (
    <label>{label}<select value={f[key]} onChange={set(key)}>{list.map((x) => <option key={x}>{x}</option>)}</select></label>
  );

  return (
    <section className="pane lab agent-review" aria-label={"Review " + d.id}>
      <h2>{live ? "3. Review " + d.id : d.id} <Tag tone={tone[d.status]}>{live ? "Waiting for review" : d.status}</Tag></h2>
      <p className="muted">
        Written by: {maker(d)}, asked by {d.requestedBy} on {localTime(d.at)}.
        {d.decidedBy && " " + d.status + " by " + d.decidedBy + " on " + localTime(d.decidedAt) + "."}
        {d.change && <> It became <a href={"#change-" + d.change}>{d.change}</a>.</>}
        {d.note && " Reason: " + d.note}
      </p>
      {live && d.flags.length > 0 && (
        <div className="note" role="note"><b>Check these before you create the ECR</b><ul>{d.flags.map((x) => <li key={x}>{x}</li>)}</ul></div>
      )}
      <h3>Supply impact <span className="h-sub">worked out by Boxy, not by the agent</span></h3>
      <Grid
        heads={["Part", "Demand", "On hand", "On order", "Short", "Order by", "Last-time buy", ...(showCost ? ["Last-time-buy cost"] : [])]}
        rows={impact.rows.map((r) => [<Part id={r.item} />, r.demand, r.onHand, r.onOrder, r.short, r.short > 0 ? r.orderBy || "No date" : "Covered", r.lastTimeBuy?.qty ?? "", ...(showCost ? [money(r.lastTimeBuy?.cost)] : [])])}
        empty="None of the affected items is a purchased part, so there is no supply impact to show."
      />
      {live && partial && touched && <p className="note">Some products are restricted and not counted in this preview. The ECR will use the full demand.</p>}
      {impact.rows.map((r) => (
        <p className="muted" key={r.item}>
          <b>{r.item}</b> {r.description}. {r.products.length ? "Needed for " + r.products.map((x) => x.item + " (" + fmt(x.need) + ")").join(", ") + ". " : "Not needed by the build plan today. "}
          {r.lastTimeBuy && <>The <Term k="Last-time buy">last-time buy</Term> covers the build plan plus {fmt(r.lastTimeBuy.months)} months at {fmt(r.lastTimeBuy.monthly)} a month, with {r.lastTimeBuy.service}% service stock and {r.lastTimeBuy.yieldLoss}% yield loss, rounded up to the supplier's pack.</>}
        </p>
      ))}
      <h3>From the notice</h3>
      <Grid
        heads={["Notice number", "Last order date", "Last shipment date", "Suggested substitute"]}
        rows={[[p.noticeReference || "Not given", p.lastOrderDate || "Not given", p.lastShipDate || "Not given", p.replacementItem ? <Part id={p.replacementItem} /> : "None"]]}
      />
      {editable ? (
        <form onSubmit={accept}>
          <h3>The draft request <span className="h-sub">change anything that is wrong</span></h3>
          <div className="labform">
            <label className="span2">Title<Input required maxLength={200} value={f.title} onChange={set("title")} /></label>
            {pickOne("Recommended action", "recommendedAction", ACTIONS)}
            {pickOne("Priority", "priority", PRIORITIES)}
            <label className="span2">Affected items, separated by commas<Input required value={f.items} onChange={set("items")} /></label>
            {pickOne("Reason", "reason", REASONS)}
            <span />
            <label>Months to cover after the build plan<Input type="number" min="0" max="240" value={f.months} onChange={set("months")} /></label>
            <label>Demand per month<Input type="number" min="0" value={f.monthly} onChange={set("monthly")} placeholder={"Now " + fmt(impact.rows[0]?.lastTimeBuy?.monthly)} /></label>
          </div>
          {unknown.length > 0 && <p className="note bad" role="alert">Not in Boxy: {unknown.join(", ")}.</p>}
          <label>What is happening<textarea required rows={4} value={f.problem} onChange={set("problem")} /></label>
          <label>Why this action<textarea required rows={4} value={f.rationale} onChange={set("rationale")} /></label>
          <label>Still to confirm, one per line<textarea rows={4} value={f.questions} onChange={set("questions")} /></label>
          <p className="muted">Creating the ECR makes a Draft in your name. Nothing is sent for approval until someone submits it.</p>
          <div className="inline">
            <Button disabled={unknown.length > 0 || !items.length}>Create draft ECR</Button>
            <Input aria-label="Reason for discarding" value={f.note} onChange={set("note")} placeholder="Reason for discarding (optional)" />
            <Button type="button" variant="outline" className="ghost" onClick={() => run("operation", { kind: "agentDiscard", id: d.id, fields: { note: f.note } }, "Draft discarded.")}>Discard</Button>
          </div>
        </form>
      ) : (
        <>
          <h3>{p.title}</h3>
          <p>{p.problem}</p>
          <p><b>{p.recommendedAction}.</b> {p.rationale}</p>
        </>
      )}
      <details>
        <summary>How the agent got there ({d.steps.length} steps)</summary>
        <ol>{d.steps.map((x, i) => <li key={i}>{x}</li>)}</ol>
      </details>
      <details>
        <summary>The notice as it was pasted</summary>
        <pre className="edge-json">{d.notice || "Hidden, because your role cannot see costs and the notice may quote prices."}</pre>
      </details>
    </section>
  );
}

/** On a change page: where this request came from. */
export function AgentOrigin({ c }) {
  const { s } = useStore();
  if (!c.agentDraft) return null;
  const d = (s.agentDrafts || []).find((x) => x.id === c.agentDraft);
  return (
    <div className="note quiet">
      <b>Started from a supplier notice.</b> {d ? maker(d) : "The drafting agent"} wrote the first version, and {c.createdBy} reviewed it and created this request. {d && <a href={"#agent/" + d.id}>See draft {d.id}</a>}
    </div>
  );
}
