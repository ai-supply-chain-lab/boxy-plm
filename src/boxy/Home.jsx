// Boxy PLM Home: the landing page in the BOXY design system.
// Worst-first list on the left, the selected item drawn in the middle, and the
// change that settles it on the right. Every figure is read live from the store.
import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../lib/store.jsx";
import {
  approvalState,
  canApproveAs,
  currentRev,
  whereUsed,
} from "../lib/rules.js";
import { blockers } from "../lib/readiness.js";
import { shortAtText } from "../components/SupplyNotes.jsx";
import "./home.css";

const OPEN = (c) => !["Released", "Closed", "Cancelled", "Draft"].includes(c.status);
const TAB_KEY = "boxy-home-tab";
const num = (n) => Math.round(n || 0).toLocaleString("en-US");
/** What the plan never spends for this part, in words. */
const kept = (p) => (p.service ? (p.safety ? "safety stock and service reserve" : "service reserve") : "safety stock");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function shortDate(iso) {
  if (!iso) return "";
  const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return String(iso);
  return `${MONTHS[m - 1]} ${d}`;
}
const todayIso = () => new Date().toLocaleDateString("sv-SE");

/** Open changes that touch this part, directly or through an assembly that uses it. */
function changesFor(s, id) {
  const parents = new Set(whereUsed(s, id).map((w) => w.item.id));
  return s.changes
    .filter((c) => !["Released", "Closed", "Cancelled"].includes(c.status))
    .filter((c) => c.affected.some((a) => a.itemId === id || parents.has(a.itemId)))
    .sort((a, b) => (a.type === b.type ? 0 : a.type === "ECO" ? -1 : 1));
}

/** One row per thing that needs a person, worst first. Severity: 0 short, 1 waiting on you, 2 attention, 3 watch. */
export function needs(s, user, all) {
  const rows = [];
  for (const p of all) {
    const ltb = p.ltb;
    const ltbSoon = ltb && !ltb.passed && ltb.days <= 180;
    if (!(p.firstShort || p.net > 0 || ltbSoon || ltb?.passed)) continue;
    const desc = p.r?.description || "";
    let tag, rank, when;
    if (p.firstShort) {
      tag = { tone: "short", text: "Short " + shortDate(p.firstShort) };
      rank = 0;
      when = p.firstShort;
    } else if (ltb?.passed) {
      tag = { tone: "short", text: "Last-time buy closed" };
      rank = 0;
      when = ltb.date;
    } else if (ltbSoon) {
      tag = { tone: "attn", text: `Last-time buy in ${ltb.days} days` };
      rank = 2;
      when = ltb.date;
    } else {
      tag = { tone: "attn", text: (p.service ? "Below reserve " : "Below safety ") + shortDate(p.firstGap) };
      rank = 2;
      when = p.firstGap;
    }
    rows.push({ kind: "part", key: "p:" + p.id, id: p.id, what: desc, tag, rank, when, p });
  }
  for (const c of s.changes.filter(OPEN)) {
    const open = c.approvals.filter((a) => !a.decision);
    const mine = open.some((a) => canApproveAs(user, a.role));
    const gaps = blockers(s, c).length;
    let tag, rank;
    if (approvalState(c) === "rejected") {
      tag = { tone: "short", text: "Rejected" };
      rank = 1;
    } else if (mine) {
      tag = { tone: "attn", text: "Waiting on you" };
      rank = 1;
    } else if (gaps) {
      tag = { tone: "attn", text: `${gaps} release ${gaps === 1 ? "gap" : "gaps"}` };
      rank = 2;
    } else if (c.type === "ECR" && c.status === "Submitted") {
      tag = { tone: "attn", text: "Needs an ECO" };
      rank = 2;
    } else {
      tag = { tone: "plain", text: open.length ? `${c.approvals.length - open.length} of ${c.approvals.length} signed` : c.status };
      rank = 3;
    }
    rows.push({ kind: "change", key: "c:" + c.id, id: c.id, what: c.title, tag, rank, when: c.effectiveDate || c.due || "9999", c, mine });
  }
  rows.sort((a, b) => a.rank - b.rank || String(a.when).localeCompare(String(b.when)));
  // A sign-off only this person can give goes right under the single worst shortage.
  const mineRows = rows.filter((r) => r.mine);
  const rest = rows.filter((r) => !r.mine);
  const head = rest[0]?.rank === 0 ? 1 : 0;
  return [...rest.slice(0, head), ...mineRows, ...rest.slice(head)];
}

/** The five stops of a change's route, with honest state for each. */
export function route(c) {
  if (!c) return [];
  const signed = c.approvals.filter((a) => a.decision === "Approved");
  const lastSign = signed.map((a) => a.at).filter(Boolean).sort().pop();
  const released = c.status === "Released";
  const state = approvalState(c);
  const reviewed = ["In Review", "Approved", "Released"].includes(c.status);
  const stops = [
    { name: "Intake", done: c.status !== "Draft", note: "Opened " + shortDate(c.createdAt) },
    {
      name: "Impact review",
      done: reviewed,
      note: reviewed ? "Affected parts set" : c.type === "ECR" ? "Waiting for an ECO" : "Not started",
    },
    {
      name: "Approvals",
      done: state === "approved",
      note: !c.approvals.length
        ? "No approvers yet"
        : state === "approved"
          ? "Signed " + shortDate(lastSign)
          : state === "rejected"
            ? "Rejected"
            : `${signed.length} of ${c.approvals.length} signed`,
    },
    {
      name: "Release",
      done: released,
      note: released
        ? "Released " + shortDate(c.releasedAt)
        : c.effectiveDate
          ? (c.effectiveDate < todayIso() ? "Effective date passed " : "Effective ") + shortDate(c.effectiveDate)
          : "No effective date",
    },
    {
      name: "ERP sync",
      done: released && !!c.receipt,
      note: released ? (c.receipt ? "Sent to ERP" : "Waiting to send") : "After release",
    },
  ];
  const now = stops.findIndex((x) => !x.done);
  return stops.map((x, i) => ({ ...x, now: i === now }));
}

function Tag({ tone, children }) {
  return <span className={"bx-tag " + tone}>{children}</span>;
}

function Route({ c }) {
  if (!c) return null;
  const stops = route(c);
  return (
    <section className="bx-route" aria-label={"Route for " + c.id}>
      <div className="bx-route-name">
        <b className="mono">{c.id}</b>
        {stops.filter((x) => x.done).length} of {stops.length} stops done
      </div>
      <ol>
        {stops.map((x) => (
          <li key={x.name} className={x.done ? "done" : x.now ? "now" : ""} aria-current={x.now ? "step" : undefined}>
            <b>{x.name}</b>
            <span>{x.note}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Gross need, receipts and projected on hand at each dated event, on one scale. */
function Projection({ p, eco }) {
  const t = p.timeline.filter((d) => d.need || d.received);
  if (!t.length) return <p className="bx-note">No dated demand or receipts for this part yet.</p>;
  const W = 640, H = 230, L = 56, R = 12, T = 18, B = 34;
  const start = { date: "", balance: p.onHand };
  const vals = [p.onHand, ...t.flatMap((d) => [d.need, d.received, d.balance, -d.need]), p.reserve || 0];
  const hi = Math.max(...vals, 1), lo = Math.min(...t.map((d) => d.balance), 0);
  const step = niceStep((hi - lo) / 4);
  const top = Math.ceil(hi / step) * step, bottom = Math.floor(lo / step) * step;
  const y = (v) => T + ((top - v) / (top - bottom || 1)) * (H - T - B);
  const n = t.length + 1;
  const band = (W - L - R) / n;
  const x = (i) => L + band * (i + 0.5);
  const bw = Math.min(26, band * 0.32);
  const ticks = [];
  for (let v = bottom; v <= top + 1e-9; v += step) ticks.push(v);
  const pts = [start, ...t].map((d, i) => [x(i), y(d.balance)]);
  const line = pts.map((q, i) => (i ? "L" : "M") + q[0].toFixed(1) + " " + q[1].toFixed(1)).join(" ");
  const zero = y(0);
  const below = pts.map((q) => [q[0], Math.max(q[1], zero)]);
  const area = "M" + below[0][0] + " " + zero + " " + below.map((q) => "L" + q[0].toFixed(1) + " " + q[1].toFixed(1)).join(" ") + " L" + below[below.length - 1][0] + " " + zero + " Z";
  // the change applies to finished builds from its date on, and their parts are needed earlier
  const cut = eco?.effectiveDate
    ? p.byProduct.filter((b) => b.need > 0 && b.buildDate >= eco.effectiveDate).map((b) => b.date).sort()[0]
    : "";
  const ecoIndex = cut ? t.findIndex((d) => d.date >= cut) : -1;
  const ecoX = ecoIndex >= 0 ? x(ecoIndex + 1) - band / 2 : null;
  const labels = ["Today", ...t.map((d) => shortDate(d.date))];
  return (
    <>
      <div className="bx-chart-wrap">
      <svg className="bx-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Projected on hand for ${p.id}: starts at ${num(p.onHand)}, ends at ${num(p.balance)}${p.firstShort ? ", short from " + shortDate(p.firstShort) : ""}.`}>
        {ticks.map((v) => (
          <g key={v}>
            <line className={v === 0 ? "zero" : "grid"} x1={L} x2={W - R} y1={y(v)} y2={y(v)} />
            <text x={L - 8} y={y(v) + 4} textAnchor="end">{num(v)}</text>
          </g>
        ))}
        {lo < 0 && <path className="below" d={area} />}
        {!!p.reserve && <line className="safety" x1={L} x2={W - R} y1={y(p.reserve)} y2={y(p.reserve)} />}
        {t.map((d, i) => (
          <g key={d.date}>
            {d.need > 0 && <rect className="need" x={x(i + 1) - bw - 1} y={y(d.need)} width={bw} height={Math.max(1, zero - y(d.need))} rx="3" />}
            {d.received > 0 && <rect className="recv" x={x(i + 1) + 1} y={y(d.received)} width={bw} height={Math.max(1, zero - y(d.received))} rx="3" />}
          </g>
        ))}
        <path className="bal" d={line} />
        {pts.map((q, i) => (
          <circle key={i} className={"bal-dot" + ([start, ...t][i].balance < 0 ? " neg" : "")} cx={q[0]} cy={q[1]} r="4" />
        ))}
        {ecoX != null && (
          <g>
            <line className="eco" x1={ecoX} x2={ecoX} y1={T - 6} y2={H - B} />
            <text className="eco-label" x={ecoX + 6} y={T + 4}>{eco.id} applies</text>
          </g>
        )}
        {labels.map((l, i) => (
          <text key={i} x={x(i)} y={H - 12} textAnchor="middle">{l}</text>
        ))}
      </svg>
      </div>
      <div className="bx-legend" aria-hidden="true">
        <span><i style={{ background: "var(--bx-material)", opacity: 0.55 }} />Gross need</span>
        <span><i style={{ background: "var(--bx-primary)", opacity: 0.35 }} />Receipts</span>
        <span><i style={{ background: "var(--bx-primary)", height: 3 }} />Projected on hand</span>
        {lo < 0 && <span><i style={{ background: "var(--bx-short)", opacity: 0.4 }} />Below zero</span>}
        {ecoX != null && <span><i style={{ background: "var(--bx-attn)", height: 3 }} />Change takes effect</span>}
      </div>
      <div className="bx-grid-wrap">
        <table className="bx-grid">
          <caption className="sr-only">Projection by date for {p.id}</caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Today</th>
              {t.map((d) => <th scope="col" key={d.date}>{shortDate(d.date)}</th>)}
            </tr>
          </thead>
          <tbody>
            <tr><th scope="row">Gross need</th><td>{"\u2013"}</td>{t.map((d) => <td key={d.date}>{d.need ? num(d.need) : "\u2013"}</td>)}</tr>
            <tr><th scope="row">Receipts</th><td>{"\u2013"}</td>{t.map((d) => <td key={d.date}>{d.received ? num(d.received) : "\u2013"}</td>)}</tr>
            <tr>
              <th scope="row">Projected</th>
              <td>{num(p.onHand)}</td>
              {t.map((d) => (
                <td key={d.date} className={d.balance < 0 ? "neg" : d.gap ? "low" : ""}>{num(d.balance)}</td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );
}
function niceStep(raw) {
  if (raw <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

function PartCanvas({ s, p, eco }) {
  const builds = p.byProduct.reduce((a, b) => a + b.builds, 0);
  const products = [...new Set(p.byProduct.map((b) => b.item.id))];
  const sources = p.flags.find((f) => /source|EOL/i.test(f.text));
  return (
    <section className="bx-card" aria-labelledby="bx-canvas-title">
      <div className="bx-canvas-head">
        <div>
          <h2 id="bx-canvas-title">
            <a className="mono" href={"#item-" + p.id}>{p.id}</a> {p.r?.description}
          </h2>
          <p className="lede">
            {p.firstShort
              ? `Runs out on ${shortDate(p.firstShort)}. Needs ${num(p.net)} more to cover the build plan${p.reserve ? " and " + kept(p) : ""}.`
              : p.net
                ? `Dips below ${kept(p)} on ${shortDate(p.firstGap)}. Needs ${num(p.net)} more.`
                : "Covered through the build plan."}
            {shortAtText(s, p) && ` Short at ${shortAtText(s, p)}.`}
          </p>
        </div>
        {p.firstShort ? <Tag tone="short">Short</Tag> : p.net ? <Tag tone="attn">{p.service ? "Below reserve" : "Below safety"}</Tag> : <Tag tone="good">Covered</Tag>}
      </div>
      <Projection p={p} eco={eco} />
      <div className="bx-tiles">
        <div className={"bx-tile " + (p.buy ? "attn" : "good")}>
          <b>{num(p.buy)}</b>
          <span>Buy now, rounded to MOQ {num(p.moq)}</span>
        </div>
        <div className={"bx-tile " + (p.orderBy && p.orderBy < todayIso() ? "short" : "")}>
          <b>{p.orderBy ? shortDate(p.orderBy) : "\u2013"}</b>
          <span>Order by, {p.lead} wk lead time</span>
        </div>
        <div className="bx-tile">
          <b>{num(builds)}</b>
          <span>Builds across {products.length} {products.length === 1 ? "product" : "products"}</span>
        </div>
        <div className={"bx-tile " + (sources?.level === "error" ? "short" : sources?.level === "warn" ? "attn" : "")}>
          <b className="word">{sources ? sources.text : "Dual source"}</b>
          <span>Approved sources</span>
        </div>
      </div>
      <p className="bx-note">Dates are when the part must be on hand, before its assemblies are built. Uses today's stock, open orders with a confirmed date and the build plan.{p.unconfirmed ? ` ${num(p.unconfirmed)} units on order have no confirmed date and are left out.` : ""}{p.blocked ? ` ${num(p.uncovered)} units have no approved source.` : ""}</p>
    </section>
  );
}

function ChangeCanvas({ s, c, all }) {
  const byId = new Map(all.map((p) => [p.id, p]));
  return (
    <section className="bx-card" aria-labelledby="bx-canvas-title">
      <div className="bx-canvas-head">
        <div>
          <h2 id="bx-canvas-title">
            <a className="mono" href={"#change-" + c.id}>{c.id}</a> {c.title}
          </h2>
          <p className="lede">{c.description}</p>
        </div>
        <Tag tone={c.status === "Released" ? "good" : "plain"}>{c.status}</Tag>
      </div>
      <h3>Affected parts</h3>
      <ul className="bx-aff">
        {c.affected.map((a) => {
          const p = byId.get(a.itemId);
          const rev = currentRev(s, a.itemId);
          return (
            <li key={a.itemId}>
              <span>
                <a className="mono" href={"#item-" + a.itemId}>{a.itemId}</a>{" "}
                <span className="soft">{rev?.description}</span>
              </span>
              <span>
                {a.fromRev && a.toRev ? <span className="mono soft">{a.fromRev} to {a.toRev} </span> : null}
                {p?.firstShort ? <Tag tone="short">Short {shortDate(p.firstShort)}</Tag> : p?.net ? <Tag tone="attn">{p.service ? "Below reserve" : "Below safety"}</Tag> : null}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function SignOff({ s, c, user }) {
  const signed = c.approvals.filter((a) => a.decision === "Approved").length;
  const gaps = blockers(s, c);
  return (
    <>
      <h3>Sign-off {signed} of {c.approvals.length || 0}</h3>
      {c.approvals.length ? (
        <>
          <div className="bx-meter" role="img" aria-label={`${signed} of ${c.approvals.length} approvals signed`}>
            <i style={{ width: `${(100 * signed) / c.approvals.length}%` }} />
          </div>
          <ul className="bx-sign">
            {c.approvals.map((a) => (
              <li key={a.role}>
                <span>{a.role}{a.by ? <span className="muted">, {a.by}</span> : null}</span>
                {a.decision === "Approved" ? (
                  <Tag tone="good">Signed {shortDate(a.at)}</Tag>
                ) : a.decision === "Rejected" ? (
                  <Tag tone="short">Rejected</Tag>
                ) : canApproveAs(user, a.role) ? (
                  <Tag tone="attn">Yours</Tag>
                ) : (
                  <Tag tone="plain">Open</Tag>
                )}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="bx-note">No approvers yet. An ECR becomes an ECO before anyone signs.</p>
      )}
      {c.type === "ECO" && (
        <>
          <h3>Release check</h3>
          {gaps.length ? (
            <p className="bx-note"><Tag tone="attn">{gaps.length} compliance {gaps.length === 1 ? "gap" : "gaps"}</Tag> Release will be refused until they close.</p>
          ) : (
            <p className="bx-note"><Tag tone="good">No compliance gaps</Tag></p>
          )}
        </>
      )}
    </>
  );
}

function Inspector({ s, row, user }) {
  if (!row) return null;
  if (row.kind === "change") {
    const c = row.c;
    return (
      <aside className="bx-card bx-insp" aria-label="Inspector">
        <h2><span className="mono">{c.id}</span> at a glance</h2>
        <dl className="bx-kv">
          <dt>Type</dt><dd>{c.type}, {c.priority} priority</dd>
          <dt>Reason</dt><dd>{c.reason}</dd>
          {c.effectiveDate && (<><dt>Effective</dt><dd>{shortDate(c.effectiveDate)}</dd></>)}
          {c.disposition && (<><dt>Disposition</dt><dd>{c.disposition}</dd></>)}
          <dt>Opened by</dt><dd>{c.createdBy}</dd>
        </dl>
        <SignOff s={s} c={c} user={user} />
        <a className="bx-btn primary bx-open" href={"#change-" + c.id}>Open {c.id}</a>
        <Keys />
      </aside>
    );
  }
  const p = row.p;
  const related = changesFor(s, p.id);
  const c = related[0];
  return (
    <aside className="bx-card bx-insp" aria-label="Inspector">
      {c ? (
        <>
          <h2>
            <a className="mono" href={"#change-" + c.id}>{c.id}</a> settles this part
          </h2>
          <p className="lede">{c.title}</p>
          <SignOff s={s} c={c} user={user} />
        </>
      ) : (
        <>
          <h2>No open change covers this part</h2>
          <p className="lede">Raise a change request if the fix needs a new part or revision.</p>
          <a className="bx-btn" href="#new-eco">New change request</a>
        </>
      )}
      {p.ltb && (
        <>
          <h3>Last-time buy</h3>
          <dl className="bx-kv">
            <dt>Closes</dt>
            <dd>{shortDate(p.ltb.date)} {p.ltb.passed ? <Tag tone="short">Closed</Tag> : <span className="muted">in {p.ltb.days} days</span>}</dd>
            <dt>Manufacturer part</dt><dd className="mono">{p.ltb.mpn}</dd>
            <dt>Buy to cover the plan</dt><dd>{num(p.buy)}</dd>
          </dl>
        </>
      )}
      <h3>Used in</h3>
      <dl className="bx-kv">
        {p.byProduct.map((b) => (
          <FragmentKV key={b.item.id + b.buildDate + b.date} k={<><span className="mono">{b.item.id}</span> {shortDate(b.buildDate)}</>} v={`${num(b.builds)} x ${b.per}${b.covered ? ` less ${num(b.covered)} in stock` : ""} = ${num(b.need)}`} />
        ))}
      </dl>
      <a className="bx-btn primary bx-open" href={"#item-" + p.id}>Open {p.id}</a>
      <Keys />
    </aside>
  );
}
function FragmentKV({ k, v }) {
  return (<><dt>{k}</dt><dd>{v}</dd></>);
}
function Keys() {
  return (
    <p className="bx-keys">
      <span><kbd>J</kbd><kbd>K</kbd>next, previous</span>
      <span><kbd>Enter</kbd>open</span>
    </p>
  );
}

export function BoxyHome({ all, board }) {
  const { s, user } = useStore();
  const rows = useMemo(() => needs(s, user, all), [s, user, all]);
  const [tab, setTab] = useState(() => sessionStorage.getItem(TAB_KEY) || "needs");
  const [pick, setPick] = useState("");
  const [more, setMore] = useState(false);
  const list = useRef();
  useEffect(() => sessionStorage.setItem(TAB_KEY, tab), [tab]);
  const row = rows.find((r) => r.key === pick) || rows[0];
  const shown = more ? rows : rows.slice(0, 7);
  const focusChange =
    row?.kind === "change" ? row.c : row ? changesFor(s, row.id)[0] : s.changes.find(OPEN);
  const mine = rows.filter((r) => r.mine).length;
  const signTarget = rows.find((r) => r.mine);

  function onKey(e) {
    if (!["j", "k", "J", "K", "ArrowDown", "ArrowUp"].includes(e.key)) return;
    e.preventDefault();
    const i = shown.findIndex((r) => r.key === row?.key);
    const next = shown[Math.max(0, Math.min(shown.length - 1, i + (/[jJ]|Down/.test(e.key) ? 1 : -1)))];
    if (!next) return;
    setPick(next.key);
    list.current?.querySelector(`[data-key="${next.key}"]`)?.focus();
  }
  function open(r) {
    window.location.hash = r.kind === "change" ? "change-" + r.id : "item-" + r.id;
  }

  return (
    <div className="bx">
      <header className="bx-head">
        <div>
          <h1>Home<span className="dot">.</span></h1>
          <p>What blocks this week's release, and what it does to the build plan.</p>
        </div>
        <div className="bx-actions">
          <a className="bx-btn" href="#new-eco">New change request</a>
          <a className="bx-btn primary" href={signTarget ? "#change-" + signTarget.id : "#changes"}>
            {signTarget ? "Review sign-off" : "All changes"}
          </a>
        </div>
      </header>
      <Route c={focusChange} />
      <div className="bx-tabs" role="tablist" aria-label="Home views">
        <button type="button" role="tab" id="bx-tab-needs" aria-controls="bx-panel" className="bx-tab" aria-selected={tab === "needs"} onClick={() => setTab("needs")}>
          Needs you<span className="n">{rows.filter((r) => r.rank < 3).length}</span>
        </button>
        <button type="button" role="tab" id="bx-tab-board" aria-controls="bx-panel" className="bx-tab" aria-selected={tab === "board"} onClick={() => setTab("board")}>
          Planner board
        </button>
      </div>
      <div id="bx-panel" role="tabpanel" aria-labelledby={tab === "needs" ? "bx-tab-needs" : "bx-tab-board"}>
        {tab === "board" ? (
          <div className="bx-board">{board}</div>
        ) : !rows.length ? (
          <div className="bx-card bx-empty">Nothing needs you. Every part is covered and no change is waiting.</div>
        ) : (
          <div className="bx-bench">
            <section className="bx-card" aria-labelledby="bx-list-title">
              <h2 id="bx-list-title">Worst first</h2>
              <p className="lede">
                {rows.filter((r) => r.rank === 0).length} short, {mine} waiting on you
              </p>
              <ul className="bx-list" ref={list} onKeyDown={onKey}>
                {shown.map((r) => (
                  <li key={r.key}>
                    <button
                      type="button"
                      className="bx-row"
                      data-key={r.key}
                      aria-current={r.key === row?.key ? "true" : undefined}
                      onClick={() => setPick(r.key)}
                      onDoubleClick={() => open(r)}
                      onKeyDown={(e) => e.key === "Enter" && r.key === row?.key && (e.preventDefault(), open(r))}
                    >
                      <span className="id mono">{r.id}</span>
                      <Tag tone={r.tag.tone}>{r.tag.text}</Tag>
                      <span className="what">{r.what}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {rows.length > 7 && (
                <button type="button" className="bx-more" onClick={() => setMore(!more)}>
                  {more ? "Show fewer" : `Show all ${rows.length}`}
                </button>
              )}
            </section>
            {row.kind === "part" ? (
              <PartCanvas s={s} p={row.p} eco={changesFor(s, row.id).find((c) => c.effectiveDate)} />
            ) : (
              <ChangeCanvas s={s} c={row.c} all={all} />
            )}
            <Inspector s={s} row={row} user={user} />
          </div>
        )}
      </div>
    </div>
  );
}
