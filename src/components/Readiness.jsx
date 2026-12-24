import { useState } from "react";
import { useStore } from "../lib/store.jsx";
import {
  blockers,
  capaStage,
  executive,
  today,
  stress,
} from "../lib/readiness.js";
import { Button } from "./kit/button";
import { Card } from "./kit/card";
import { Badge } from "./kit/badge";
import { DataTable } from "./DataTable.jsx";
import "./readiness.css";

export function Gate({ page, edit }) {
  const { s, user, run } = useStore();

  if (page === "quality") {
    const rows = (s.records || []).filter(
      (x) => x.type === "CAPA" && x.state !== "Closed",
    );
    if (!rows.length) return null;
    return (
      <Card className="reviewPanel">
        <h2>Corrective actions · {rows.length} open</h2>
        {rows.map((x) => (
          <div className="reviewLine" key={x.id}>
            <Badge variant="secondary">{capaStage(x)}</Badge>
            <strong>{x.title}</strong>
            <span>
              {x.owner} · {x.checkDue || x.due || "No date"}
            </span>
            <Button size="sm" variant="outline" onClick={() => edit(x)}>
              Review {x.id}
            </Button>
          </div>
        ))}
      </Card>
    );
  }
  const standards = s.releaseStandards || [];
  const gaps = s.changes
    .filter(
      (c) =>
        c.type === "ECO" &&
        ["Draft", "In Review", "Approved"].includes(c.status),
    )
    .flatMap((c) => blockers(s, c));
  const records = (s.records || [])
    .filter(
      (x) =>
        x.type === "Evidence" &&
        x.due &&
        Date.parse(x.due) - Date.parse(today()) <= 30 * 86400000,
    )
    .sort((a, b) => a.due.localeCompare(b.due));
  return (
    <Card className="reviewPanel">
      <h2>Release requirements</h2>
      <p>
        {standards.length
          ? "Required at release and effective date · " + standards.join(" + ")
          : "Advisory only. Missing evidence does not prevent release."}
      </p>
      {user.role === "Admin" && (
        <form
          className="reviewLine"
          key={standards.join()}
          onSubmit={(e) => {
            e.preventDefault();
            run(
              "operation",
              {
                kind: "releaseStandards",
                fields: {
                  standards: new FormData(e.currentTarget).getAll("standard"),
                },
              },
              "Release policy saved.",
            );
          }}
        >
          {["RoHS", "REACH"].map((k) => (
            <label key={k}>
              <input
                type="checkbox"
                name="standard"
                value={k}
                defaultChecked={standards.includes(k)}
              />{" "}
              {k}
            </label>
          ))}
          <Button size="sm">Save release requirements</Button>
        </form>
      )}
      {gaps.length > 0 && (
        <details open>
          <summary>{gaps.length} declaration gaps across open ECOs</summary>
          <DataTable
            label="Release blockers"
            viewKey="release-gaps"
            data={gaps}
            columns={["Order", "Standard", "Part", "Supplier", "Issue"].map(
              (header, i) => ({ header, id: header, accessorFn: (r) => r[i] }),
            )}
          />
        </details>
      )}
      <details>
        <summary>{records.length} expired or due within 30 days</summary>
        {records.map((r) => (
          <div className="reviewLine" key={r.id}>
            <Badge variant="outline">{r.due}</Badge>
            {r.item} · {r.standard} · {r.supplier}
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                edit({
                  type: "Evidence",
                  state: "Open",
                  owner: user.name,
                  item: r.item,
                  mp: r.mp,
                  standard: r.standard,
                  supplier: r.supplier,
                  title: "Renew " + r.id,
                })
              }
            >
              Start renewal
            </Button>
          </div>
        ))}
      </details>
    </Card>
  );
}

export function Executive({ rows }) {
  const { s, run, user } = useStore();
  const [delay, delayBy] = useState(14),
    [growth, grow] = useState(10);
  const [show, expand] = useState(false);
  const stressed = show ? stress(rows, delay, growth) : [];
  const x = executive(s, rows);
  const history = (s.snapshots || []).slice(0, 12);
  const max = Math.max(1, ...history.map((r) => r.short));
  return (
    <Card className="reviewPanel">
      <div className="reviewLine">
        <h2>Executive outlook</h2>
        <span>
          {x.open} open ECOs ·{" "}
          {x.cycle === null
            ? "No completed cycles"
            : x.cycle + " days mean release time"}
        </span>
        {user.role !== "Viewer" && (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              run("operation", { kind: "snapshot" }, "Saved to plan history.")
            }
          >
            Capture outlook
          </Button>
        )}
      </div>
      <p>
        Short parts to order by each horizon, including overdue orders.{" "}
        {x.undated} have no order date.
      </p>
      <div className="horizons">
        {x.windows.map((w) => (
          <a key={w.days} href="#calendar">
            <b>{w.count}</b> within {w.days} days
            <progress max={Math.max(1, x.windows[2].count)} value={w.count} />
          </a>
        ))}
      </div>
      <details onToggle={(e) => expand(e.currentTarget.open)}>
        <summary>Test supply disruptions</summary>
        <div className="reviewLine">
          <label>
            Delay dated receipts{" "}
            <select value={delay} onChange={(e) => delayBy(+e.target.value)}>
              {[0, 7, 14, 30, 60].map((n) => (
                <option key={n} value={n}>
                  {n} days
                </option>
              ))}
            </select>
          </label>
          <label>
            Increase demand{" "}
            <select value={growth} onChange={(e) => grow(+e.target.value)}>
              {[0, 5, 10, 15, 25, 50].map((n) => (
                <option key={n} value={n}>
                  {n}%
                </option>
              ))}
            </select>
          </label>
        </div>
        <p>
          {stressed.length} parts with larger shortages. Demand rounds up per
          build. This scenario leaves your plan unchanged.
        </p>
        {show && !!stressed.length && (
          <DataTable
            label="Projected shortages"
            viewKey="stress-preview"
            getRowId={(x) => x.id}
            data={stressed}
            columns={Object.entries({
              id: "Part",
              baseline: "Current gap",
              projected: "Projected gap",
              extra: "Extra units",
              gap: "First shortage",
              order: "Order by",
            }).map(([accessorKey, header]) => ({ accessorKey, header }))}
          />
        )}
      </details>
      {history.length > 0 && (
        <details>
          <summary>Shortage history · last {history.length} snapshots</summary>
          {history.map((r, i) => (
            <div className="reviewLine" key={i}>
              <span>{new Date(r.at).toLocaleString()}</span>
              <progress max={max} value={r.short} />
              {r.short} short · {r.executive?.open ?? "-"} open ECOs ·{" "}
              {r.executive?.cycle ?? "-"} days
            </div>
          ))}
        </details>
      )}
    </Card>
  );
}

export function WorkspaceLinks() {
  const { user } = useStore();
  const key = "lp-links-" + user.id;
  const choices = {
    inbox: "Inbox",
    quality: "Quality",
    changes: "Changes",
    compliance: "Compliance",
    portal: "Suppliers",
    erp: "ERP",
    reports: "Reports",
    calendar: "Order calendar",
    due: "Deadlines",
    bom: "BOM",
  };
  const [ids, set] = useState(() => {
    try {
      const a = JSON.parse(localStorage.getItem(key));
      if (Array.isArray(a))
        return a.filter((id) => Object.hasOwn(choices, id)).slice(0, 5);
    } catch {}
    return [
      "inbox",
      user.approvalRole === "Quality"
        ? "quality"
        : user.approvalRole === "Supply Chain"
          ? "calendar"
          : "changes",
      "reports",
    ];
  });
  return (
    <div className="reviewLine quickLinks">
      {ids.map((id) => (
        <Button asChild variant="outline" size="sm" key={id}>
          <a href={"#" + id}>{choices[id]}</a>
        </Button>
      ))}
      <details>
        <summary>Customize shortcuts</summary>
        <div className="reviewLine">
          {Object.entries(choices).map(([id, name]) => (
            <label key={id}>
              <input
                type="checkbox"
                disabled={!ids.includes(id) && ids.length >= 5}
                checked={ids.includes(id)}
                onChange={() => {
                  const next = ids.includes(id)
                    ? ids.filter((x) => x !== id)
                    : [...ids, id];
                  localStorage.setItem(key, JSON.stringify(next));
                  set(next);
                }}
              />{" "}
              {name}
            </label>
          ))}
        </div>
        <small>
          Up to five in this browser. Press G then E for ERP, D for deadlines, I
          for inbox or V for supplier desk.
        </small>
      </details>
    </div>
  );
}
