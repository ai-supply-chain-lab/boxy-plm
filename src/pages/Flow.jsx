import { Input } from "../components/kit/input";
import { Button } from "../components/kit/button";
import { ageDays as age } from "../lib/calendar.js";
import { useState } from "react";
import { useStore } from "../lib/store.jsx";
import {
  PRIORITIES,
  REASONS,
  bomOf,
  currentRev,
  canEdit,
  avlOf,
  amlOf,
  rolledCost,
  money,
  diffBom,
  toCsv,
  changeById,
} from "../lib/rules.js";
import { route, valuation, eligible, readySteps } from "../lib/flow.js";
import { stagesOf } from "../lib/workflows.js";
import { FlowStrip } from "../components/FlowStrip.jsx";
import "./flow.css";
const today = () => new Date().toLocaleDateString("sv-SE");
function Table({ heads, rows }) {
  return (
    <div tabIndex={0} role="group" aria-label="Scrollable table" className="gridscroll flowtable">
      <table>
        <thead>
          <tr>
            {heads.map((h, i) => (
              <th key={i}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((v, k) => (
                <td key={k}>{v}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p>No matching entries.</p>}
    </div>
  );
}
function Export({ rows, name }) {
  return (
    <a
      className="ghost small"
      download={name + ".csv"}
      href={
        "data:text/csv;charset=utf-8," +
        encodeURIComponent(
          toCsv(
            rows.map((r) =>
              r.map((x) =>
                typeof x === "string" && /^\s*[=+@-]/.test(x) ? "'" + x : x,
              ),
            ),
          ),
        )
      }
    >
      Export CSV
    </a>
  );
}
const nameOf = (s, id) => s.users.find((x) => x.id === id)?.name || id;
function signers(s, r) {
  return r.steps
    .map((a) => nameOf(s, a.assignee))
    .join(r.mode === "Parallel" ? " + " : " → ");
}
/** Who will be asked, in one sentence, for the route this draft would take. */
export function RouteSentence({ c }) {
  const { s } = useStore();
  const { rule } = route(s, c);
  if (rule?.mode !== "Staged")
    return rule
      ? <>These people will be asked to approve: {signers(s, rule)}.</>
      : c.urgent
        ? "Fast-track: Engineering and Supply Chain will each be asked to approve. Quality reviews after release."
        : "Engineering, Supply Chain and Quality will each be asked to approve.";
  return <>This follows the workflow “{rule.name}”: {stagesOf(rule.steps).map((st) => st.steps.map((x) => x.role).join(" and ")).join(", then ")}.</>;
}
export function Routing() {
  const { s, user, run } = useStore();
  const admin = user.role === "Admin";
  const select = (label, name, values) => (
    <label>
      {label}
      <select name={name}>
        {values.map((v) => (
          <option key={v}>{v}</option>
        ))}
      </select>
    </label>
  );
  return (
    <div className="flow">
      <p>
        <a href="#workflows">Build an approval workflow</a> to add stages, more departments or conditions. Workflows are checked before the older rules below, which can leave out a department.
      </p>
      <p>
        First matching rule wins. New rules appear first. Submitted reviews keep
        their assigned signers.
      </p>
      {s.routes?.length>1&&<p className="muted">The first matching rule wins. Reordering applies to future submissions.</p>}
      {(s.routes || []).map((r,index) => (
        <div className="flowrow" key={r.id}>
          <div>
            <b>
              {r.type} · {r.reason} · {r.priority} priority · from{" "}
              {money(r.min)}
            </b>
            <br />
            {signers(s, r)} · {r.mode} · {r.days} days
            {admin&&s.routes.length>1&&<div>{[-1,1].map(direction=><Button key={direction} size="sm" variant="ghost" disabled={!s.routes[index+direction]} onClick={()=>run("operation",{kind:"moveRoute",id:r.id,fields:{direction}},"Approval order updated.")}>{direction<0?"Move up":"Move down"}</Button>)}</div>}
          </div>
          {admin && (
            <Button variant="outline"
              className="ghost"
              onClick={() =>
                run(
                  "operation",
                  { kind: "deleteRoute", id: r.id },
                  "Rule removed.",
                )
              }
            >
              Remove rule
            </Button>
          )}
        </div>
      ))}
      {admin && (
        <details>
          <summary>Add approval rule</summary>
          <form
            className="flowform"
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              const fields = Object.fromEntries(data);
              fields.steps = data.getAll("signer").filter(Boolean);
              fields.min = Number(fields.min);
              fields.days = Number(fields.days);
              delete fields.signer;
              if (
                run("operation", { kind: "saveRoute", fields }, "Rule added.")
              )
                e.currentTarget.reset();
            }}
          >
            {select("Change type", "type", ["ECO", "ECR"])}
            {select("Reason", "reason", ["All", ...REASONS])}
            {select("Priority", "priority", ["All", ...PRIORITIES])}
            <label>
              Minimum impact (USD)
              <Input
                name="min"
                type="number"
                step=".01"
                min="0"
                defaultValue="0"
                required
              />
            </label>
            {select("Review order", "mode", ["Sequential", "Parallel"])}
            <label>
              Days to decide
              <Input
                type="number"
                name="days"
                defaultValue="5"
                min="1"
                max="90"
                required
              />
            </label>
            {[1, 2, 3].map((i) => (
              <label key={i}>
                Signer {i}
                <select name="signer" required={i === 1}>
                  <option value="">
                    {i === 1 ? "Choose approver" : "Optional"}
                  </option>
                  {s.users
                    .filter((u) => u.role === "Approver")
                    .map((u) => (
                      <option value={u.id} key={u.id}>
                        {u.name} · {u.approvalRole}
                      </option>
                    ))}
                </select>
              </label>
            ))}
            <Button>Save approval rule</Button>
          </form>
        </details>
      )}
    </div>
  );
}
/** True while a draft would follow a configured workflow, which replaces the per-change route settings. */
export const followsWorkflow = (s, c) => c.status === "Draft" && route(s, c).rule?.mode === "Staged";
export function RouteSummary({ c }) {
  const { s, user, run, askConfirm } = useStore(),
    draft = c.status === "Draft";
  const { rule, cost } = draft
    ? route(s, c)
    : { rule: c.routing, cost: c.routing?.cost };
  return (
    <div className="flow">
      {(draft || rule) && (
        <p>
          <b>
            {rule
              ? rule.mode === "Staged"
                ? "Workflow: " + rule.name + " · version " + rule.version
                : rule.mode + " · " + signers(s, rule)
              : c.type === "ECO"
                ? "Default ECO approval"
                : "Engineering intake"}
          </b>{" "}
          · {money(cost)} routing impact{rule && " · " + rule.days + " days"}
          {c.due && !draft && " · due " + c.due}
        </p>
      )}
      {rule?.mode === "Staged" && <FlowStrip s={s} steps={rule.steps} type={c.type} approvals={draft ? [] : c.approvals} />}
      {rule?.mode === "Staged" && c.urgent && <p className="note quiet">Fast-track does not shorten a workflow. Quality signs before release here.</p>}
      {c.routing && canEdit(user) && ["In Review", "Approved"].includes(c.status) && (
        <Button variant="outline" className="ghost" onClick={() => askConfirm({ title: "Recall change to Draft?", body: "This clears the signatures and reopens the parts for editing. Someone whose part of the change stays the same does not need to sign again.", confirmLabel: "Clear signatures", tone: "danger", onConfirm: () => run("operation", { kind: "recall", id: c.id }, "Back to Draft.") })}>Recall for edits</Button>
      )}
      {draft && canEdit(user) && (
        <details>
          <summary>Estimate implementation cost</summary>
          <p>
            Uses the larger of this estimate and the sum of absolute unit cost
            changes. ECRs use current affected unit costs.
          </p>
          <form
            className="inline"
            onSubmit={(e) => {
              e.preventDefault();
              run(
                "operation",
                {
                  kind: "estimate",
                  id: c.id,
                  fields: { amount: Number(e.currentTarget.amount.value) },
                },
                "Estimate updated.",
              );
            }}
          >
            <label>
              Estimated USD{" "}
              <Input
                required
                name="amount"
                type="number"
                step=".01"
                min="0"
                defaultValue={c.estimate || 0}
              />
            </label>
            <Button>Save estimate</Button>
          </form>
        </details>
      )}
      {readySteps(c)
        .filter((a) => user.role === "Admin" || eligible(c, a, user))
        .map((a) => {
          const choices = s.users.filter(
            (u) =>
              u.approvalRole === a.role &&
              u.id !== user.id &&
              u.id !== a.assignee,
          );
          return choices.length ? (
            <details key={a.role}>
              <summary>Delegate {a.role}</summary>
              <form
                className="inline"
                onSubmit={(e) => {
                  e.preventDefault();
                  run(
                    "operation",
                    {
                      kind: "delegate",
                      id: c.id,
                      fields: {
                        role: a.role,
                        ...Object.fromEntries(new FormData(e.currentTarget)),
                      },
                    },
                    "Reviewer updated.",
                  );
                }}
              >
                <select name="to" aria-label="New reviewer">
                  {choices.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </select>
                <Input name="note" placeholder="Delegation reason" required />
                <Button>Delegate</Button>
              </form>
            </details>
          ) : null;
        })}
    </div>
  );
}
export function Compare({ a, b }) {
  const { s } = useStore(),
    [only, toggle] = useState(false);
  if (!a || !b || a.id === b.id) return <p>Choose two different revisions.</p>;
  const cost = (r) =>
    r.costSnapshot ||
    valuation(s, r, r.status === "Pending" ? changeById(s, r.ecoId) : null);
  const metadata=["description","lifecycle","uom","leadTimeWeeks",...new Set([...Object.keys(a.attrs||{}),...Object.keys(b.attrs||{})].map(k=>"Attribute · "+k))]
  const value=(r,k)=>String((k.startsWith("Attribute · ")?r.attrs?.[k.slice(12)]:r[k])??"-")
  const differences=metadata.filter(k=>value(a,k)!==value(b,k))
  const left = cost(a),
    right = cost(b);
  const heads = [
    "Part",
    "Change",
    "Rev " + a.rev + " · qty",
    "Refs",
    "Extended USD",
    "Rev " + b.rev + " · qty",
    "Refs",
    "Extended USD",
    "Δ USD",
  ];
  const rows = diffBom(s, a.id, b.id)
    .map((d) => {
      const x = left.lines.find((l) => l.part === d.childItemId),
        y = right.lines.find((l) => l.part === d.childItemId);
      const change = d.type === "same" && x?.unit !== y?.unit ? "cost" : d.type;
      return [
        d.childItemId,
        change,
        d.fromQty ?? "-",
        d.fromRef || "-",
        x?.total ?? null,
        d.toQty ?? "-",
        d.toRef || "-",
        y?.total ?? null,
        x || y ? (y?.total || 0) - (x?.total || 0) : null,
      ];
    })
    .filter((r) => !only || r[1] !== "same");
  return (
    <div className="flow">
      <div className="flowrow">
        <b>
          {money(left.total)} → {money(right.total)} · Δ{" "}
          {money(right.total - left.total)}
        </b>
        <label>
          <input
            type="checkbox"
            checked={only}
            onChange={(e) => toggle(e.target.checked)}
          />{" "}
          Differences only
        </label>
        <Export
          name={a.itemId + "-" + a.rev + "-" + b.rev}
          rows={[heads, ...rows]}
        />
      </div>
      {differences.length>0&&<details open><summary>{differences.length} changed revision fields</summary><table><thead><tr><th>Field</th><th>Rev {a.rev}</th><th>Rev {b.rev}</th></tr></thead><tbody>{differences.map(k=><tr key={k}><td>{k}</td><td>{value(a,k)}</td><td>{value(b,k)}</td></tr>)}</tbody></table></details>}
      <small>
        {[a, b]
          .map(
            (r) =>
              "Rev " +
              r.rev +
              " · " +
              (r.costSnapshot?.basis ||
                "Reconstructed with current component costs"),
          )
          .join(" / ")}
        . Totals include assembly cost. Purchased kits use their own price.
      </small>
      <Table
        heads={heads}
        rows={rows.map((r) =>
          r.map((v, i) =>
            i === 0 ? (
              <a href={"#item-" + v}>{v}</a>
            ) : i === 1 ? (
              <span className={"flowmark " + v}>{v}</span>
            ) : [4, 7, 8].includes(i) ? (
              v == null ? (
                "-"
              ) : (
                money(v)
              )
            ) : (
              v
            ),
          ),
        )}
      />
    </div>
  );
}
export function QualityFields({ f, field }) {
  const { s } = useStore();
  if (f.type === "Evidence")
    return (
      <>
        {field(
          "supplier",
          "Declaring supplier",
          s.suppliers.filter((x) =>
            avlOf(s, f.mp).some((o) => o.supplierId === x.id),
          ),
        )}
        {field("issued", "Declaration date", "date")}
      </>
    );
  if (!["CAPA", "Audit", "Complaint", "NCR", "SCAR", "8D"].includes(f.type))
    return null;
  return (
    <>
      {f.type === "Audit" && (
        <>
          {field("auditDate", "Audit date", "date")}
          {field("scope", "Scope and standard")}
          {field("findings", "Findings", "area")}
        </>
      )}
      {f.type === "Complaint" && (
        <>
          {field("customer", "Customer")}
          {field("received", "Date received", "date")}
          {field("lot", "Lot or serial number")}
          {field("responseText", "Customer resolution", "area")}
        </>
      )}
      {f.type === "CAPA" ? (
        <>
          {field("containment","Immediate containment","area")}
          {field("analysisMethod","Root cause method",["5 Whys","Fishbone","Fault tree","Other"])}
          {field("implemented","Actions implemented","date")}
          {field("checkedOn","Effectiveness verified","date")}
          {field("checkDue", "Effectiveness review due", "date")}
          {field("effectiveness", "Effectiveness result", [
            "Pending",
            "Effective",
            "Ineffective",
          ])}
        </>
      ) : (
        field(
          "linkedCapa",
          "Related CAPA",
          (s.records || [])
            .filter((r) => r.type === "CAPA" && r.item === f.item)
            .map((x) => ({ id: x.id, name: x.id + " · " + x.title })),
        )
      )}
    </>
  );
}
export function Insights({ all }) {
  const { s, user } = useStore(),
    key = "boxy-report-" + user.id;
  const [tab, set] = useState(() => localStorage.getItem(key) || "Overview"),
    [filter, search] = useState("");
  const orders = s.changes.filter((c) => c.type === "ECO");
  const open = orders.filter(
    (c) => !["Cancelled", "Released"].includes(c.status),
  );
  const released = orders.filter(
    (c) => c.releasedAt && c.status === "Released",
  );
  const cycle = released.map((x) => age(x.createdAt, x.releasedAt));
  const risk = all.filter(
    (x) => x.net || x.flags.some((f) => f.level !== "info"),
  );
  const issues = (s.records || []).filter(
    (r) =>
      [
        "Audit",
        "Training",
        "Complaint",
        "CAPA",
        "NCR",
        "8D",
        "SCAR",
        "Evidence",
      ].includes(r.type) &&
      (!["Closed", "Ready"].includes(r.state) ||
        (r.type === "Evidence" && r.due < today())),
  );
  const suppliers = s.suppliers.map((v) => {
    const parts = all.filter((x) => x.offer?.supplierId === v.id);
    const records = (s.records || []).filter((x) => x.supplier === v.id);
    return [
      v.name,
      parts.length,
      parts.filter((x) => x.net).length,
      money(parts.reduce((n, x) => n + x.cost, 0)),
      records.filter((x) => x.type === "SCAR" && x.state !== "Closed").length,
      records
        .filter((x) => x.type === "Qualification")
        .sort((a, b) => b.at.localeCompare(a.at))[0]?.rating ?? "-",
    ];
  });
  const costs = s.revisions
    .filter((r) => r.releasedAt)
    .map((r) => [
      r.itemId,
      r.rev,
      new Date(r.releasedAt).toLocaleDateString(),
      money(r.costSnapshot?.total ?? valuation(s, r).total),
      r.costSnapshot?.basis || "Reconstructed",
    ]);
  const reports = {
    Overview: [
      open.length + " open",
      ["ECO", "Status", "Age (days)", "Due", "Waiting for"],
      open.map((x) => [
        x.id,
        x.status,
        age(x.createdAt, new Date().toISOString()),
        x.due || "-",
        readySteps(x)
          .map((a) => (a.assignee ? nameOf(s, a.assignee) : a.role))
          .join(", ") || "-",
      ]),
      "change-",
    ],
    "Release cycle": [
      cycle.length
        ? (cycle.reduce((n, x) => n + x, 0) / cycle.length).toFixed(1) + " days"
        : "-",
      ["ECO", "Created", "Released", "Days to release"],
      released.map((x, i) => [
        x.id,
        new Date(x.createdAt).toLocaleDateString(),
        new Date(x.releasedAt).toLocaleDateString(),
        cycle[i],
      ]),
      "change-",
    ],
    "Parts at risk": [
      risk.length,
      [
        "Part",
        "Short",
        "Suggested buy",
        "Order by",
        "Risk",
        "Alternate approved source",
      ],
      risk.map((x) => [
        x.id,
        x.net,
        x.buy,
        x.orderBy || "-",
        x.flags
          .filter((f) => f.level !== "info")
          .map((f) => f.text)
          .join(", ") || (x.net ? "Shortage" : "-"),
        amlOf(s, x.id)
          .filter((a) => a.part.lifecycle === "Active")
          .flatMap((a) =>
            avlOf(s, a.part.id)
              .filter((o) => o.supplierId !== x.offer?.supplierId)
              .map((o) => o.supplier?.name + " · " + a.part.mpn),
          )
          .join(", ") || "Review sourcing",
      ]),
      "item-",
    ],
    "Quality follow-up": [
      issues.length,
      ["Record", "Title", "Owner", "State", "Due", "Effectiveness"],
      issues.map((x) => [
        x.id,
        x.title,
        x.owner,
        x.due < today() ? "Overdue" : x.state,
        x.due,
        x.effectiveness || "-",
      ]),
    ],
    Suppliers: [
      suppliers.length,
      [
        "Supplier",
        "Selected parts",
        "Short parts",
        "Planned spend",
        "Open SCAR",
        "Latest rating",
      ],
      suppliers,
    ],
    "BOM costs": [
      costs.length + " revisions",
      ["Part", "Rev", "Released", "Unit cost", "Basis"],
      costs,
      "item-",
    ],
  };
  const active = Object.hasOwn(reports, tab) ? tab : "Overview";
  const [, heads, source, link] = reports[active];
  const rows = source.filter((r) =>
    r.join(" ").toLowerCase().includes(filter.toLowerCase()),
  );
  return (
    <section className="pane flow">
      <h2>Operations review</h2>
      <div className="flowtabs">
        {Object.entries(reports).map(([k, [value]]) => (
          <Button
            key={k}
            aria-pressed={active === k}
            onClick={() => {
              set(k);
              search("");
              localStorage.setItem(key, k);
            }}
          >
            {k}
            <strong>{value}</strong>
          </Button>
        ))}
      </div>
      <div className="flowrow">
        <Input
          type="search"
          value={filter}
          aria-label="Filter report"
          placeholder="Filter report"
          onChange={(e) => search(e.target.value)}
        />
        <Export name={active} rows={[heads, ...rows]} />
      </div>
      <Table
        heads={heads}
        rows={rows.map((row) =>
          row.map((v, i) =>
            i === 0 && link ? <a href={"#" + link + v}>{v}</a> : v,
          ),
        )}
      />
      <small>
        Cycle time averages released ECOs. Risk includes shortages and sourcing
        warnings for planned parts. Supplier spend uses the selected offer.
        Reconstructed costs use current child revisions.
      </small>
    </section>
  );
}
