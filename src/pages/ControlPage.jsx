import { Input } from "../components/kit/input";
import { Button } from "../components/kit/button";
import { Routing } from "./Flow.jsx";
import { useState, useMemo, useEffect } from "react";
import { useStore } from "../lib/store.jsx";
import {
  currentRev,
  money,
  toCsv,
  canEdit,
  APPROVAL_ROUTE,
  REV_SCHEMES,
} from "../lib/rules.js";
import { today, inventory, status, types } from "../lib/controls.js";
import { STOCK_SERVICE_HEADER } from "../lib/exchange.js";
import { ArrowUpRight, Download, Plus, CheckCircle2 } from "lucide-react";
import "./controls.css";
function csv(name, header, rows) {
  const data = toCsv([
    header,
    ...rows.map((row) =>
      row.map((x) =>
        typeof x === "string" && /^\s*[=+@-]/.test(x) ? "'" + x : x,
      ),
    ),
  ]);
  const a = document.createElement("a");
  a.download = name + ".csv";
  a.href = URL.createObjectURL(new Blob([data], { type: "text/csv" }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const values = (e) => Object.fromEntries(new FormData(e.currentTarget));
const staff = (s) =>
  s.users
    .filter((x) => x.role !== "Viewer")
    .map((x) => (
      <option key={x.id} value={x.id}>
        {x.name}
      </option>
    ));
function Summary({ items }) {
  return (
    <div className="labstats pane">
      {items.map(([label, n, sub]) => (
        <div key={label}>
          <span>{label}</span>
          <strong>{n}</strong>
          <small>{sub}</small>
        </div>
      ))}
    </div>
  );
}
function Assign({ done }) {
  const { s, user, run } = useStore();
  const [type, set] = useState(types[0]);
  return (
    <form
      className="pane labform"
      onSubmit={(e) => {
        e.preventDefault();
        if (
          run(
            "control",
            { kind: "assign", fields: values(e) },
            "Assignment saved.",
          )
        )
          done();
      }}
    >
      <label>
        Work type
        <select name="type" value={type} onChange={(e) => set(e.target.value)}>
          {types.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </label>
      <label>
        Owner
        <select name="owner" required defaultValue="">
          <option value="">Choose owner</option>
          {staff(s)}
        </select>
      </label>
      <label>
        Part or product
        <select name="item">
          {s.items.map((x) => (
            <option key={x.id} value={x.id}>
              {x.id} · {currentRev(s, x.id).description}
            </option>
          ))}
        </select>
      </label>
      <label>
        Block release of
        <select name="change" disabled={!canEdit(user)}>
          <option value="">Independent work</option>
          {s.changes
            .filter((c) => c.type === "ECO" && c.status === "Draft")
            .map((c) => (
              <option key={c.id}>{c.id}</option>
            ))}
        </select>
      </label>
      <label className="span2">
        Title
        <Input name="title" required maxLength={160} />
      </label>
      <label className="span2">
        {type === "FMEA"
          ? "Failure effect and mitigation"
          : "Acceptance criteria"}
        <Input name="criteria" required />
      </label>
      <label>
        Start
        <Input type="date" required defaultValue={today()} name="start" />
      </label>
      <label>
        Due
        <Input type="date" required name="due" defaultValue={today()} />
      </label>
      <label>
        Expires
        <Input type="date" name="expires" />
      </label>
      <label>
        Repeat after completion
        <select name="repeat">
          {[0, 7, 30, 90, 365].map((n) => (
            <option key={n} value={n}>
              {n ? n + " days" : "Once"}
            </option>
          ))}
        </select>
      </label>
      <label className="span2">
        Predecessor
        <select name="parent">
          <option value="">None</option>
          {s.controls?.map((x) => (
            <option key={x.id} value={x.id}>
              {x.id} · {x.title}
            </option>
          ))}
        </select>
      </label>
      <label className="span2">
        Source document
        <select name="file" required={type === "Training"}>
          <option value="">Select uploaded file</option>
          {s.files
            .filter((f) => f.data)
            .map((f) => (
              <option key={f.id} value={f.id}>
                {f.name} · {f.id}
              </option>
            ))}
        </select>
      </label>
      {type === "FMEA" &&
        ["severity", "occurrence", "detection"].map((k) => (
          <label key={k}>
            {k} (1–10)
            <Input type="number" name={k} min={1} max={10} required />
          </label>
        ))}
      <p className="wide">
        {type === "Requirement"
          ? "Assign a different person to verify this requirement. "
          : ""}
        Engineers and admins can link work to a draft ECO. Only independent work
        without expiry can repeat.
      </p>
      <div className="inline wide">
        <Button>Assign work</Button>
        <Button variant="outline" className="ghost" type="button" onClick={done}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
function Work({ x }) {
  const { s, user, run } = useStore();
  const name = (id) => s.users.find((u) => u.id === id)?.name;
  const state = status(x),
    file = s.files.find((f) => f.id === x.file);
  const start = new Date(x.start),
    duration = Math.round((Date.parse(x.due) - start) / 86400000) + 1;
  function send(e, kind) {
    e.preventDefault();
    if (run("control", { kind, id: x.id, fields: values(e) }, "Saved " + x.id))
      e.currentTarget.reset();
  }
  return (
    <details className="workrow">
      <summary>
        <span
          className={
            "stamp " +
            (state === "Complete" ? "ok" : state === "Open" ? "info" : "bad")
          }
        >
          {state}
        </span>
        <b>{x.title}</b>
        <span>
          {x.type}
          {x.risk.length ? " · RPN " + x.risk.reduce((a, b) => a * b, 1) : ""}
        </span>
        <span>{name(x.owner)}</span>
        <span>{x.due}</span>
      </summary>
      <div>
        <p>
          <strong>{x.id}</strong> · <a href={"#item-" + x.item}>{x.item}</a> Rev{" "}
          {x.rev} · {x.start} to {x.due} ({duration} days){" "}
          {x.change && <a href={"#change-" + x.change}>{x.change}</a>}{" "}
          {x.parent && " · Requires " + x.parent}{" "}
          {x.expires && " · Expires " + x.expires}{" "}
          {x.repeat > 0 && " · Repeats in " + x.repeat + " days"}
        </p>
        <p>{x.criteria}</p>
        {x.risk.length > 0 && (
          <p>Severity × occurrence × detection · {x.risk.join(" × ")}</p>
        )}
        {file?.data && (
          <p>
            <a
              download={file.name}
              href={"data:application/octet-stream;base64," + file.data}
            >
              Download {file.name}
            </a>
          </p>
        )}
        {x.events.map((a, i) => (
          <p key={i}>
            {new Date(a.at).toLocaleDateString()} · {name(a.by)} · {a.kind} ·{" "}
            {a.note}
          </p>
        ))}
        {state !== "Complete" && (
          <>
            {user.id === x.owner && (
              <form
                className="inline"
                onSubmit={(e) =>
                  send(e, e.nativeEvent.submitter?.value || "complete")
                }
              >
                <Input
                  required
                  aria-label="Result evidence"
                  name="note"
                  placeholder="Result and evidence reference"
                />
                <Button value="complete">
                  {x.type === "Training" ? "Acknowledge training" : "Complete"}
                </Button>
                <Button variant="outline" className="ghost" value="fail">
                  Record failure
                </Button>
              </form>
            )}
            {(user.id === x.by || user.role === "Admin") && (
              <details>
                <summary>Reassign or renew</summary>
                <form className="inline" onSubmit={(e) => send(e, "delegate")}>
                  <label>
                    Owner
                    <select name="owner" defaultValue={x.owner}>
                      {staff(s)}
                    </select>
                  </label>
                  <label>
                    Due
                    <Input
                      type="date"
                      required
                      name="due"
                      defaultValue={x.due}
                    />
                  </label>
                  {x.expires && (
                    <label>
                      New expiration
                      <Input type="date" name="expires" />
                    </label>
                  )}
                  <Input
                    name="note"
                    placeholder="Reason"
                    required
                    aria-label="Reassignment reason"
                  />
                  <Button>Update owner or dates</Button>
                </form>
              </details>
            )}
          </>
        )}
      </div>
    </details>
  );
}
function reminders(rows) {
  const clean = (x) =>
    String(x)
      .replace(/[\\;,]/g, (c) => "\\" + c)
      .replace(/[\r\n]+/g, " ");
  const stamp =
    new Date().toISOString().split(".")[0].replace(/[-:]/g, "") + "Z";
  const result = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Boxy//Planner//EN",
    ...rows.flatMap((x) => [
      "BEGIN:VEVENT",
      "DTSTAMP:" + stamp,
      "UID:" + clean(x.id) + "@boxy.local",
      "DTSTART;VALUE=DATE:" + x.due.replaceAll("-", ""),
      "SUMMARY:" + clean(x.id + " " + x.title),
      "DESCRIPTION:" + clean(x.item + " " + x.criteria),
      "BEGIN:VALARM",
      "TRIGGER:-P1D",
      "ACTION:DISPLAY",
      "DESCRIPTION:Review due tomorrow",
      "END:VALARM",
      "END:VEVENT",
    ]),
    "END:VCALENDAR",
    "",
  ];
  const a = document.createElement("a");
  a.download = "Boxy-deadlines.ics";
  a.href = URL.createObjectURL(
    new Blob([result.join("\r\n")], { type: "text/calendar" }),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function Governance() {
  const { s, user, run } = useStore();
  const [newWork, open] = useState(false),
    [filter, set] = useState("All"),
    [query, search] = useState("");
  const all = s.controls || [],
    list = all.filter(
      (x) =>
        (filter === "All" ||
          (filter === "Mine" && x.owner === user.id) ||
          x.type === filter) &&
        [x.title, x.id, x.item, x.change, status(x)]
          .join(" ")
          .toLowerCase()
          .includes(query.toLowerCase()),
    );
  const policy = s.reviewPolicy,
    files = s.files.filter(
      (f) => !f.supersededBy && f.data && f.ownerType === "revision",
    );
  const pending = all.filter((x) => status(x) !== "Complete");
  const min = Math.min(...list.map((x) => Date.parse(x.start))),
    end = Math.max(...list.map((x) => Date.parse(x.due))) + 86400000;
  return (
    <>
      <div className="heading">
        <div>
          <h1>Release gates</h1>
          <p className="muted">
            Assign tests, training and milestones. Linked work must pass before
            approval and release.
          </p>
        </div>
        <div className="inline">
          <Button variant="outline"
            className="ghost"
            disabled={!list.some((x) => status(x) !== "Complete")}
            onClick={() =>
              reminders(list.filter((x) => status(x) !== "Complete"))
            }
          >
            Due dates (.ics)
          </Button>
          <Button variant="outline"
            className="ghost"
            disabled={!list.length}
            onClick={() =>
              csv(
                "traceability",
                [
                  "ID",
                  "Work",
                  "Title",
                  "Item",
                  "Revision",
                  "Change",
                  "Predecessor",
                  "Owner",
                  "Due",
                  "Status",
                  "Criteria",
                  "File",
                  "Risk factors",
                  "History",
                ],
                list.map((x) => [
                  x.id,
                  x.type,
                  x.title,
                  x.item,
                  x.rev,
                  x.change,
                  x.parent,
                  x.owner,
                  x.due,
                  status(x),
                  x.criteria,
                  x.file,
                  x.risk.join(" × "),
                  JSON.stringify(x.events),
                ]),
              )
            }
          >
            <Download size={16} />
            Traceability CSV
          </Button>
          <Button
            disabled={user.role === "Viewer"}
            onClick={() => open(!newWork)}
          >
            <Plus size={16} />
            New assignment
          </Button>
        </div>
      </div>
      {newWork && (
        <Assign
          done={() => {
            open(false);
            set("All");
            search("");
          }}
        />
      )}
      <Summary
        items={[
          ["Pending work", pending.length, "Across all owners"],
          [
            "Release blockers",
            pending.filter((x) => x.change).length,
            "Linked to ECOs",
          ],
          [
            "Needs attention",
            pending.filter((x) => status(x) !== "Open").length,
            "Late, expired or failed",
          ],
          [
            "Verified or complete",
            all.length - pending.length,
            "Current assignments",
          ],
        ]}
      />
      <section className="pane">
        <div className="panelhead">
          <h2>Work register</h2>
          <div className="inline">
            <Input
              type="search"
              placeholder="Find work, part or ECO"
              aria-label="Search assignments"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <select
              aria-label="Work filter"
              value={filter}
              onChange={(e) => set(e.target.value)}
            >
              {["All", "Mine", ...types].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </div>
        </div>
        {list.map((x) => (
          <Work key={x.id} x={x} />
        ))}
        {!list.length && (
          <p>
            {all.length
              ? "No matching assignments."
              : "No tasks yet. A task is something that must be done before a change can be approved or released, such as a test, a training sign-off or a review. Press + New assignment to add the first one."}
          </p>
        )}
      </section>
      {list.length > 0 && (
        <section className="pane">
          <h2>Project timeline</h2>
          <p className="muted">
            {new Date(min).toISOString().slice(0, 10)} to{" "}
            {new Date(end - 86400000).toISOString().slice(0, 10)}
          </p>
          {list.map((x) => (
            <div key={x.id} className="timelineRow">
              <span>
                {x.id} · {x.title}
              </span>
              <div title={x.start + " to " + x.due}>
                <i
                  style={{
                    marginLeft:
                      (100 * (Date.parse(x.start) - min)) / (end - min) + "%",
                    width:
                      (100 *
                        (Date.parse(x.due) + 86400000 - Date.parse(x.start))) /
                        (end - min) +
                      "%",
                    background:
                      status(x) === "Complete"
                        ? "var(--jade)"
                        : status(x) === "Open"
                          ? "var(--cyan)"
                          : "var(--tomato)",
                  }}
                />
              </div>
            </div>
          ))}
        </section>
      )}
      <section className="pane">
        <h2>Approval routing</h2>
        <Routing /> <h3>Default ECO route</h3>
        <p>
          {policy
            ? policy.priority +
              " priority · " +
              policy.first +
              " first · due in " +
              policy.days +
              " days"
            : "Draft settings apply. Admin can set the first reviewer and deadline by priority."}{" "}
          The default requires all three departments when no custom rule
          matches.
        </p>
        {user.role === "Admin" && (
          <form
            className="inline"
            onSubmit={(e) => {
              e.preventDefault();
              run(
                "control",
                { kind: "route", fields: values(e) },
                "Policy saved for future submissions.",
              );
            }}
          >
            <label>
              Priority
              <select name="priority" defaultValue={policy?.priority || "High"}>
                {["All", "High", "Medium", "Low"].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label>
              First approval
              <select name="first" defaultValue={policy?.first}>
                {APPROVAL_ROUTE.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label>
              Days to review
              <select name="days" defaultValue={policy?.days || 3}>
                {[1, 3, 5, 7, 14].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
            <Button>Save routing</Button>
          </form>
        )}
      </section>
      <section className="pane">
        <h2>Revision letters</h2>
        <p>
          Some companies skip letters that are easy to misread as numbers. This applies to the next
          revision of every part. Existing letters do not change.
        </p>
        <label>
          Letters to use
          <select
            value={s.revisionScheme || "all"}
            disabled={user.role !== "Admin"}
            onChange={(e) =>
              run(
                "operation",
                { kind: "revisionScheme", fields: { scheme: e.target.value } },
                "Revision letters updated.",
              )
            }
          >
            {Object.entries(REV_SCHEMES).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
      </section>
      <section className="pane">
        <h2>Document checkout</h2>
        <p>
          Reserve uploaded revision files during review. Check them in before
          submitting the ECO. <a href="#files">Documents</a>
        </p>
        {files.map((f) => (
          <form
            className="inline"
            key={f.id}
            onSubmit={(e) => {
              e.preventDefault();
              run(
                "control",
                {
                  kind: f.lock ? "checkin" : "checkout",
                  id: f.id,
                  fields: values(e),
                },
                "File status updated.",
              );
            }}
          >
            <a
              href={"data:application/octet-stream;base64," + f.data}
              download={f.name}
            >
              {f.name}
            </a>
            <span>
              {f.lock
                ? "Reserved by " + s.users.find((u) => u.id === f.lock.by)?.name
                : f.checkins?.at(-1)?.note || "Available"}
            </span>
            {f.lock && (
              <Input
                aria-label="Check-in note"
                required
                name="note"
                placeholder="Check-in note"
              />
            )}
            <Button variant="outline" disabled={!canEdit(user)} className="ghost">
              {f.lock ? "Check in" : "Check out"}
            </Button>
          </form>
        ))}
      </section>
    </>
  );
}
const safe = (n) => Number.isSafeInteger(+n) && +n >= 0 && n !== "";
function Inventory() {
  const { s, user, run, askConfirm, setDirty } = useStore();
  const [scale, setScale] = useState(100),
    [delay, shift] = useState(0),
    [blocked, block] = useState(""),
    [query, search] = useState(""),
    [draft, edit] = useState({}),
    [page, turn] = useState(0),
    [sort, order] = useState("amount"),
    [prices, price] = useState({});
  const baseline = useMemo(() => inventory(s), [s]);
  const data = useMemo(() => {
    const stock = { ...s.stock };
    for (const [id, patch] of Object.entries(draft))
      for (const [k, v] of Object.entries(patch))
        if (safe(v)) stock[id] = { ...stock[id], [k]: +v };
    return inventory({ ...s, stock }, scale, blocked, delay);
  }, [s, draft, scale, blocked, delay]);
  const total = (rows, k) => rows.reduce((sum, r) => sum + r[k], 0);
  const stable = useMemo(
    () => new Map(inventory(s, scale, blocked, delay).map((x) => [x.id, x])),
    [s, scale, blocked, delay],
  );
  const visible = data
    .filter((x) =>
      [x.id, x.description, x.supplier, x.risk]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
    )
    .sort((a, b) =>
      sort === "id"
        ? a.id.localeCompare(b.id)
        : stable.get(b.id)[sort] - stable.get(a.id)[sort],
    );
  const offset = Math.min(
    page,
    Math.max(0, Math.ceil(visible.length / 20) - 1),
  );
  const dirty = Object.keys(draft),
    bad = Object.values(draft).some((p) =>
      Object.values(p).some((v) => !safe(v)),
    );
  const hasUnsaved = dirty.length > 0 || scale !== 100 || delay !== 0 || !!blocked;
  useEffect(() => {
    setDirty?.(hasUnsaved);
    if (!hasUnsaved) return () => setDirty?.(false);
    const onUnload = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      setDirty?.(false);
    };
  }, [hasUnsaved, setDirty]);
  const allowed = user.role === "Admin" || user.approvalRole === "Supply Chain";
  function save() {
    const rows = dirty.map((id) => {
      const x = data.find((r) => r.id === id);
      return [id, x.onHand, x.safety, x.service];
    });
    askConfirm({
      title: "Apply edited inventory levels?",
      body: `Update on-hand, safety stock and service reserve for ${rows.length} edited parts (including filtered-out rows). Scenario volume, delay, and excluded-source assumptions remain local.`,
      confirmLabel: "Apply " + rows.length + " edits",
      onConfirm: () => {
        if (
          run(
            "operation",
            {
              kind: "feed",
              fields: {
                type: "stock",
                text: toCsv([STOCK_SERVICE_HEADER.split(","), ...rows]),
              },
            },
            "Inventory updated.",
          )
        )
          edit({});
      },
    });
  }
  const builds = s.buildPlan.map((b) => {
    const affected = data.filter(
      (x) =>
        x.coverGap > 0 &&
        x.byProduct.some((y) => y.item.id === b.itemId && y.need > 0),
    );
    const qty = Math.ceil((b.qty * scale) / 100);
    return { ...b, qty, affected };
  });
  const exposure = builds.filter((b) => b.affected.length);
  const revenue = exposure.every(
    (b) => prices[b.itemId] && +prices[b.itemId] >= 0,
  )
    ? money(exposure.reduce((a, b) => a + b.qty * prices[b.itemId], 0))
    : "Enter prices";
  return (
    <>
      <div className="heading">
        <div>
          <h1>Inventory lab</h1>
          <p className="muted">
            Stress-test builds and edit inventory. Scenario assumptions only
            affect this page.
          </p>
        </div>
        <div className="inline">
          <Button variant="outline"
            className="ghost"
            onClick={() => {
              setScale(100);
              shift(0);
              block("");
              price({});
            }}
          >
            Reset scenario
          </Button>
          <Button
            onClick={() =>
              csv(
                "inventory-scenario",
                [
                  "Part",
                  "Supplier",
                  "Demand",
                  "Stock",
                  "Safety stock",
                  "Service reserve",
                  "Open orders",
                  "Peak gap",
                  "Buy",
                  "USD",
                  "Excess USD",
                  "Order by",
                  "Risk",
                  "Build %",
                  "Delay weeks",
                  "Excluded receipts",
                ],
                visible.map((x) => [
                  x.id,
                  x.supplier,
                  x.gross,
                  x.onHand,
                  x.safety,
                  x.service,
                  x.onOrder,
                  x.net,
                  x.buy,
                  x.amount,
                  x.excess,
                  x.deadline,
                  x.risk,
                  scale,
                  delay,
                  blocked,
                ]),
              )
            }
          >
            <Download size={16} />
            Export scenario
          </Button>
        </div>
      </div>
      <section className="pane labform">
        <label>
          Build volume · {scale}%
          <input
            type="range"
            min="0"
            max="250"
            step="5"
            value={scale}
            onChange={(e) => setScale(+e.target.value)}
          />
        </label>
        <label>
          Lead time increase
          <select value={delay} onChange={(e) => shift(+e.target.value)}>
            {[0, 1, 2, 4, 8, 12, 26].map((x) => (
              <option key={x} value={x}>
                {x} weeks
              </option>
            ))}
          </select>
        </label>
        <label className="span2">
          Exclude scheduled receipts for
          <select value={blocked} onChange={(e) => block(e.target.value)}>
            <option value="">Keep all receipts</option>
            {Array.from(new Set(baseline.map((x) => x.supplier))).map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <small className="wide">
          Volume rounds up per build. Delays move purchase deadlines earlier.
          Receipt exclusions use each part’s selected supplier and keep its
          price for estimates. No purchase orders are placed.
        </small>
      </section>
      <Summary
        items={[
          [
            "Projected buy",
            money(total(data, "amount")),
            "All purchased items",
          ],
          [
            "Change vs plan",
            money(total(data, "amount") - total(baseline, "amount")),
            "Includes unsaved edits",
          ],
          [
            "Surplus value",
            money(total(data, "excess")),
            "Above ending reserve, before new buys",
          ],
          ["Exposed revenue", revenue, "Upper bound across affected builds"],
        ]}
      />
      <section className="pane">
        <div className="panelhead">
          <h2>Inventory worksheet</h2>
          <div className="inline">
            <Input
              type="search"
              value={query}
              onChange={(e) => {
                search(e.target.value);
                turn(0);
              }}
              placeholder="Part, supplier or risk"
              aria-label="Filter inventory"
            />
            <select
              aria-label="Sort worksheet"
              value={sort}
              onChange={(e) => order(e.target.value)}
            >
              <option value="amount">Spend before edits</option>
              <option value="excess">Surplus before edits</option>
              <option value="net">Gap before edits</option>
              <option value="id">Part number</option>
            </select>
          </div>
        </div>
        <div tabIndex={0} role="group" aria-label="Scrollable table" className="gridscroll worksheet">
          <table>
            <thead>
              <tr>
                {[
                  "Part",
                  "Supplier",
                  "On hand",
                  "Safety",
                  "Service",
                  "Demand",
                  "Open PO",
                  "Gap",
                  "Buy",
                  "Buy USD",
                  "Excess USD",
                  "Order by",
                  "Risk",
                ].map((x) => (
                  <th key={x}>{x}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.slice(offset * 20, offset * 20 + 20).map((x) => (
                <tr key={x.id}>
                  <td>
                    <a
                      className="pn"
                      href={"#scenario/" + x.id}
                      title={x.description}
                    >
                      {x.id}
                    </a>
                  </td>
                  <td>
                    {x.supplier}
                    {x.hit && " · excluded"}
                  </td>
                  {["onHand", "safety", "service"].map((k) => (
                    <td key={k}>
                      <Input
                        aria-label={x.id + " " + k}
                        type="number"
                        min="0"
                        step="1"
                        disabled={!allowed}
                        value={
                          draft[x.id]?.[k] ??
                          x[k] ??
                          0
                        }
                        onChange={(e) =>
                          edit({
                            ...draft,
                            [x.id]: { ...draft[x.id], [k]: e.target.value },
                          })
                        }
                      />
                    </td>
                  ))}
                  <td>{x.gross}</td>
                  <td>{x.onOrder}</td>
                  <td className={x.net ? "urgent" : ""}>{x.net}</td>
                  <td>{x.buy}</td>
                  <td>{money(x.amount)}</td>
                  <td>{money(x.excess)}</td>
                  <td>{x.net ? x.deadline || "Unknown" : "—"}</td>
                  <td>{x.risk || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="inline">
          <Button variant="outline"
            className="ghost"
            disabled={!offset}
            onClick={() => turn(offset - 1)}
          >
            Previous
          </Button>
          {visible.length} parts · Page {offset + 1}
          <Button variant="outline"
            className="ghost"
            disabled={(offset + 1) * 20 >= visible.length}
            onClick={() => turn(offset + 1)}
          >
            Next
          </Button>
          <Button disabled={!dirty.length || bad || !allowed} onClick={save}>
            Apply {dirty.length} edits
          </Button>
          <Button variant="outline"
            disabled={!dirty.length}
            className="ghost"
            onClick={() => edit({})}
          >
            Discard edits
          </Button>
          {bad && "Use nonnegative whole numbers."}
        </div>
        {dirty.length > 0 && (
          <div className="dirty-bar" role="status">
            <span>
              <b>{dirty.length}</b> unsaved inventory {dirty.length === 1 ? "edit" : "edits"}
            </span>
            <div className="inline">
              <Button variant="outline" size="sm" className="ghost small" onClick={() => edit({})}>
                Discard
              </Button>
              <Button size="sm"
                className="small go"
                disabled={bad || !allowed}
                onClick={save}
              >
                Apply {dirty.length} {dirty.length === 1 ? "edit" : "edits"}
              </Button>
            </div>
          </div>
        )}
      </section>
      <section className="pane">
        <h2>Build exposure</h2>
        <p>
          Counts each build once if any component has a physical shortage
          anywhere in the plan. This is a conservative screening estimate. Enter
          unit sale prices in USD.
        </p>
        {builds.map((b) => (
          <div className="inline" key={b.itemId}>
            <a href={"#bom-" + b.itemId}>{b.itemId}</a>
            {b.date} · {b.qty} units · {b.affected.length} constrained parts
            <Input
              type="number"
              min="0"
              step="0.01"
              placeholder="Unit sale price"
              aria-label={b.itemId + " unit sale price"}
              value={prices[b.itemId] || ""}
              onChange={(e) => price({ ...prices, [b.itemId]: e.target.value })}
            />
            {b.affected.slice(0, 3).map((x) => (
              <a key={x.id} href={"#scenario/" + x.id}>
                {x.id}
              </a>
            ))}
          </div>
        ))}
      </section>
      <section className="pane">
        <h2>Supplier comparison</h2>
        <p>
          Imported quotes for the filtered parts, sorted by extended cost.
          Confirm current terms before placing an order.{" "}
          <a href="#exchange">Import quotes</a> ·{" "}
          <a href="#portal">Request a quote</a>
        </p>
        {!visible.some(
          (x) => x.buy && s.quotes?.some((q) => q.itemId === x.id),
        ) && (
          <p className="muted">No imported quotes match current shortages.</p>
        )}
        {visible
          .filter((x) => x.buy && s.quotes?.some((q) => q.itemId === x.id))
          .map((x) => (
            <details key={x.id}>
              <summary>
                {x.id} · {x.buy} units
              </summary>
              {s.quotes
                .filter((q) => q.itemId === x.id)
                .sort((a, b) => a.price - b.price)
                .map((q) => (
                  <p key={q.id}>
                    {q.source} · {q.mpn} · {money(q.price * x.buy)} · {q.lead}{" "}
                    weeks ·{" "}
                    {q.available >= x.buy ? "Available" : "Insufficient stock"}{" "}
                    · {q.lifecycle} · {q.asOf}
                    {Date.parse(today()) - Date.parse(q.asOf) > 30 * 86400000
                      ? " · More than 30 days old"
                      : ""}
                  </p>
                ))}
            </details>
          ))}
      </section>
    </>
  );
}
export function ControlPage({ page }) {
  return (
    <div className="lab">
      {page === "controls" ? <Governance /> : <Inventory />}
    </div>
  );
}
import { impact } from "../lib/controls.js";
import { amlOf, avlOf } from "../lib/rules.js";
export function Impact({ change }) {
  const { s } = useStore();
  const [date, set] = useState(change.effectiveDate || today());
  const rows = useMemo(() => impact(s, change.id, date), [s, change.id, date]);
  return (
    <details className="pane">
      <summary>Purchasing impact · preview pending BOM</summary>
      <label>
        Simulated cutover{" "}
        <Input type="date" value={date} onChange={(e) => set(e.target.value)} />
      </label>
      <p>
        Current build dates and source terms · excludes qualification,
        cancellation and rework fees. Excess is valued at the selected price and
        is not a write-off.
      </p>
      {rows.length ? (
        <>
          <p>
            Change in planned purchases{" "}
            <b>{money(rows.reduce((t, x) => t + x.delta, 0))}</b> · Change in
            surplus <b>{money(rows.reduce((t, x) => t + x.extra, 0))}</b>
          </p>
          <div tabIndex={0} role="group" aria-label="Scrollable table" className="gridscroll">
            <table>
              <thead>
                <tr>
                  {[
                    "Part",
                    "Demand",
                    "On hand",
                    "Open PO",
                    "Buy before",
                    "Buy after",
                    "Spend change",
                    "Surplus change",
                  ].map((t) => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((x) => (
                  <tr key={x.id}>
                    <td>
                      <a href={"#scenario/" + x.id}>{x.id}</a>
                    </td>
                    <td>
                      {x.old.gross} → {x.gross}
                    </td>
                    <td>{x.onHand}</td>
                    <td>{x.onOrder}</td>
                    <td>{x.old.buy}</td>
                    <td>{x.buy}</td>
                    <td>{money(x.delta)}</td>
                    <td>{money(x.extra)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p>No projected quantity changes for this date.</p>
      )}
    </details>
  );
}
export function QuoteRequests() {
  const { s, user, run, askConfirm, notify } = useStore();
  const parts = useMemo(() => inventory(s).filter((x) => x.buy), [s]);
  const [item, select] = useState(parts[0]?.id || "");
  const part = parts.find((x) => x.id === item);
  if (!part || !(user.role === "Admin" || user.approvalRole === "Supply Chain"))
    return null;
  const vendors = Array.from(
    new Map(
      amlOf(s, item)
        .flatMap((x) => avlOf(s, x.part.id))
        .map((x) => [x.supplier.id, x.supplier]),
    ).values(),
  );
  return (
    <details className="pane">
      <summary>Request quotes from listed suppliers</summary>
      <form
        className="labform"
        key={item}
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget),
            suppliers = form.getAll("supplier");
          if (!suppliers.length) {
            notify("Choose at least one supplier.", "error");
            return;
          }
          const due = form.get("due");
          askConfirm({
            title: "Create supplier quote requests?",
            body: `Create ${suppliers.length} RFQ ${suppliers.length === 1 ? "request" : "requests"} for ${item} in the Supplier desk. Assigned supplier accounts will see them in team mode.`,
            confirmLabel: "Create " + suppliers.length + " requests",
            onConfirm: () =>
              run(
                "control",
                {
                  kind: "rfq",
                  fields: { item, suppliers, due },
                },
                "Requests added to the supplier desk.",
              ),
          });
        }}
      >
        <label className="span2">
          Short part
          <select value={item} onChange={(e) => select(e.target.value)}>
            {parts.map((x) => (
              <option key={x.id} value={x.id}>
                {x.id} · {x.description}
              </option>
            ))}
          </select>
        </label>
        <label>
          Reply due
          <Input type="date" name="due" required min={today()} />
        </label>
        <p className="wide">
          Request unit price, availability and lead time for {part.buy} units of{" "}
          {item}. No email will be sent.
        </p>
        {vendors.map((v) => (
          <label key={v.id}>
            <span>
              <input
                name="supplier"
                type="checkbox"
                value={v.id}
                style={{ width: 16, minHeight: 14 }}
              />{" "}
              {v.name}
            </span>
          </label>
        ))}
        <Button disabled={!vendors.length}>Create quote requests</Button>
      </form>
    </details>
  );
}
