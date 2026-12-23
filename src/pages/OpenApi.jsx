// Help for people who connect other systems: what can be written, and the planning feed.
import { useState } from "react";
import { Input } from "../components/kit/input";
import { Button } from "../components/kit/button";
import { useStore } from "../lib/store.jsx";
import { apiWrite, WRITE_ROUTES } from "../lib/apiWrite.js";
import { PLANNING_TABLES_V2 } from "../lib/planningV2.js";
import { Grid, Tag } from "./Edge.jsx";

const EXAMPLES = [
  ["Create an ECR", "POST", "/api/v1/changes", { type: "ECR", title: "Second source for the VRM controller", reason: "Supply", items: ["320-00315"] }],
  ["Update stock", "PUT", "/api/v1/planning/inventory", { rows: [{ item: "320-00310", onHand: 280, onOrder: 0 }] }],
  ["Try to release", "POST", "/api/v1/changes/ECO-0006/release", {}],
];
const pretty = (x) => JSON.stringify(x, null, 1);

export function WriteApi({ origin }) {
  const { s, user } = useStore();
  const [f, setF] = useState({ method: "POST", path: EXAMPLES[0][2], body: pretty(EXAMPLES[0][3]) });
  const [out, setOut] = useState(null);
  const check = (e) => {
    e.preventDefault();
    let body;
    try {
      body = f.body.trim() ? JSON.parse(f.body) : undefined;
    } catch {
      return setOut({ status: 400, body: { error: "The body is not valid JSON. Look for a missing quote or comma." } });
    }
    // The same code the server runs, always as a dry run, so this page never saves anything.
    const path = f.path.split("?")[0] + "?dryRun=1";
    const { status, body: reply } = apiWrite(s, user, { id: "screen", name: "this screen", access: "write" }, f.method, path, body);
    setOut({ status, body: reply });
  };
  return (
    <>
      <section className="pane lab">
        <h2>Write through the API</h2>
        <p>A program with a write token can prepare work: create and submit changes, edit draft items and BOMs, update stock and build quantities, and ask for a buy. It follows the same rules as the screens, and the audit trail shows which token did it.</p>
        <p><b>Only people approve.</b> No token can approve, sign a cost or release a change.</p>
        <h3>Check a request without saving</h3>
        <form onSubmit={check}>
          <div className="inline">
            <select aria-label="Method" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>{["POST", "PATCH", "PUT", "DELETE"].map((m) => <option key={m}>{m}</option>)}</select>
            <Input aria-label="Write address" style={{ flex: 1 }} value={f.path} onChange={(e) => setF({ ...f, path: e.target.value })} />
            <Button>Check as {user.name}</Button>
          </div>
          <label>Body (JSON)<textarea className="agent-notice" rows={6} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></label>
        </form>
        <div className="inline">
          {EXAMPLES.map(([name, method, path, body]) => (
            <Button key={name} variant="outline" size="sm" className="ghost small" onClick={() => { setF({ method, path, body: pretty(body) }); setOut(null); }}>{name}</Button>
          ))}
        </div>
        {out && (
          <div role="status">
            <p><Tag tone={out.status < 300 ? "ok" : "bad"}>{out.status}</Tag> {out.status < 300 ? "This request would work. Nothing was saved." : "This request would be refused."}</p>
            <pre className="edge-json">{pretty(out.body).slice(0, 6000)}</pre>
          </div>
        )}
        <details>
          <summary>All {WRITE_ROUTES.length} write addresses</summary>
          <Grid heads={["Address", "What it does"]} rows={WRITE_ROUTES.map(([r, about]) => [<code>{r}</code>, about])} />
          <p className="muted">Add <code>?dryRun=1</code> to check without saving. Send an <code>Idempotency-Key</code> header so a retry never does the work twice. Send <code>If-Match</code> with the serial you last read, and Boxy refuses the write if anything changed since.</p>
        </details>
      </section>
      <section className="pane">
        <h2>Feed for planning systems</h2>
        <p>Any planning system can load these tables on a schedule. Each one is a flat list, as JSON or as a CSV file. The feed is not tied to one product. Version 2 says which plant each row belongs to, so a planning system finds the same shortages as the Plants page.</p>
        <Grid heads={["Table", "What it holds"]} rows={Object.entries(PLANNING_TABLES_V2).map(([name, [about]]) => [<code>/api/v2/planning/{name}</code>, about])} />
        <p className="muted">First load everything and keep the <code>position</code> from <code>/api/v2/planning</code>. After that, ask <code>/api/v2/planning/events?after=POSITION</code> for what changed. CSV example: <code>curl -H "Authorization: Bearer YOUR_TOKEN" "{origin}/api/v2/planning/bom?format=csv"</code></p>
        <p className="muted">Version 1, at <code>/api/v1/planning</code>, still works and gives company totals without plants. Add those up with care: a total can look covered while one plant is short.</p>
      </section>
    </>
  );
}
