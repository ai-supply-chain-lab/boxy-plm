// Plant cutover: one change order, each plant's own start date, what it costs there,
// and what the selected plant is short of. BOXY design, built from live store data.
import { useMemo, useState } from "react";
import { useStore } from "../lib/store.jsx";
import { canEdit, money, qtyPer, todayIso } from "../lib/rules.js";
import { multiPlant, plantBuilds, plantName, plantsOf } from "../lib/plants.js";
import { assessSites, plantPlan } from "../lib/plantplan.js";
import { mbomFollowUps } from "../lib/mbom.js";
import { apply } from "../lib/actions.js";
import { shortDate } from "./Home.jsx";
import "./home.css";
import "./cutover.css";

const DAY = 864e5;
const ms = (d) => Date.parse(d + "T00:00:00Z");
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Change orders a cutover can be read for: ECOs that are not cancelled, open ones first. */
export function cutoverChanges(s) {
  return s.changes
    .filter((c) => c.type === "ECO" && c.status !== "Cancelled" && c.affected?.length)
    .sort((a, b) => Number(a.status === "Released") - Number(b.status === "Released") || String(b.id).localeCompare(String(a.id)));
}

/** "South plant switches 5 weeks after North plant." or "All plants switch on Jun 1." */
export function finding(s, plants) {
  const dated = plants.filter((p) => p.cutover.date).sort((a, b) => a.cutover.date.localeCompare(b.cutover.date));
  if (!dated.length) return "No plant has a start date yet";
  const first = dated[0], last = dated[dated.length - 1];
  if (first.cutover.date === last.cutover.date)
    return (plants.length > 2 ? "All plants switch on " : "Both plants switch on ") + shortDate(first.cutover.date);
  const days = Math.round((ms(last.cutover.date) - ms(first.cutover.date)) / DAY);
  const gap = days % 7 === 0 || days > 20 ? `${Math.round(days / 7)} ${Math.round(days / 7) === 1 ? "week" : "weeks"}` : `${days} ${days === 1 ? "day" : "days"}`;
  return `${plantName(s, last.plant)} switches ${gap} after ${plantName(s, first.plant)}`;
}

function Tag({ tone, children }) {
  return <span className={"bx-tag " + tone}>{children}</span>;
}

function Timeline({ s, c, plants }) {
  const affected = new Set(c.affected.map((a) => a.itemId));
  const uses = (itemId) => affected.has(itemId) || c.affected.some((a) => qtyPer(s, itemId, a.itemId) > 0);
  const lanes = plants.map((p) => ({
    ...p,
    builds: plantBuilds(s, p.plant).filter((b) => uses(b.itemId)),
  }));
  const dates = [todayIso(), ...lanes.flatMap((l) => [l.cutover.date, ...l.builds.map((b) => b.date)])].filter(Boolean).sort();
  // Start at the first of the month of the earliest date that matters, end a month after the last.
  const firstDate = lanes.flatMap((l) => [l.cutover.date, ...l.builds.map((b) => b.date)]).filter(Boolean).sort()[0] || dates[0];
  const f = new Date(ms(firstDate) - 20 * DAY);
  const start = Date.UTC(f.getUTCFullYear(), f.getUTCMonth(), 1);
  const l = new Date(ms(dates[dates.length - 1]) + 20 * DAY);
  const end = Date.UTC(l.getUTCFullYear(), l.getUTCMonth() + 1, 1);
  const W = 640, L = 104, R = 8, laneH = 72, top = 28;
  const H = top + lanes.length * laneH + 4;
  const x = (d) => L + ((ms(d) - start) / (end - start)) * (W - L - R);
  const months = [];
  for (let t = start; t < end; ) {
    const d = new Date(t);
    months.push({ t, label: MONTHS[d.getUTCMonth()] + (d.getUTCMonth() === 0 ? " " + d.getUTCFullYear() : "") });
    t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  }
  const a0 = c.affected.find((a) => a.fromRev || a.toRev) || {};
  const from = a0.fromRev ? "Rev " + a0.fromRev : "Old revision";
  const to = a0.toRev ? "Rev " + a0.toRev : "New revision";
  const tx = (d) => Math.min(W - R, Math.max(L, x(d)));
  return (
    <>
      <div className="cx-tl-wrap">
      <svg className="cx-timeline" viewBox={`0 0 ${W} ${H + 22}`} role="img"
        aria-label={lanes.map((p) => `${plantName(s, p.plant)} switches ${shortDate(p.cutover.date) || "with no date"}, ${p.builds.length} planned ${p.builds.length === 1 ? "build" : "builds"}`).join(". ")}>
        {months.map((m) => (
          <g key={m.t}>
            <line className="grid" x1={x(iso(m.t))} x2={x(iso(m.t))} y1={top - 8} y2={H} />
            <text x={x(iso(m.t)) + 4} y={12}>{m.label}</text>
          </g>
        ))}
        {lanes.map((p, i) => {
          const y = top + i * laneH;
          const cx = p.cutover.date ? tx(p.cutover.date) : W - R;
          return (
            <g key={p.plant}>
              <text className="lane" x={0} y={y + 20}>{plantName(s, p.plant)}</text>
              {cx > L + 2 && <rect className="old" x={L} y={y + 6} width={cx - L - 2} height={24} rx="6" />}
              {cx < W - R - 2 && <rect className="new" x={cx + 2} y={y + 6} width={W - R - cx - 2} height={24} rx="6" />}
              {cx > L + 60 && <text className="rev" x={L + 10} y={y + 22}>{from}</text>}
              {cx < W - R - 60 && <text className="rev new-rev" x={W - R - 10} y={y + 22} textAnchor="end">{to}</text>}
              {p.cutover.date && (
                <>
                  <rect className="cut" x={cx - 1} y={y - 2} width={2} height={40} rx="1" />
                  <text className="cut-label" x={Math.min(Math.max(cx, L + 60), W - 60)} y={y + 50} textAnchor="middle">Switches {shortDate(p.cutover.date)}</text>
                </>
              )}
              {p.builds.map((b, j) => (
                <circle key={j} className="build" cx={tx(b.date)} cy={y + 18} r="5">
                  <title>{`${b.itemId}: ${b.qty} on ${shortDate(b.date)}${b.lot ? ", lot " + b.lot : ""}`}</title>
                </circle>
              ))}
            </g>
          );
        })}
      </svg>
      </div>
      <div className="bx-legend" aria-hidden="true">
        <span><i className="k-old" />{from} in use</span>
        <span><i className="k-new" />{to}</span>
        <span><i className="k-build" />Planned build</span>
      </div>
    </>
  );
}

function PlantShort({ s, c, plantId }) {
  const plan = useMemo(() => plantPlan(s, plantId), [s, plantId]);
  const short = plan.short.slice().sort((a, b) => String(a.orderBy || a.firstGap || "9").localeCompare(String(b.orderBy || b.firstGap || "9")));
  const today = todayIso();
  const late = short.filter((x) => x.orderBy && x.orderBy < today).length;
  const builds = plantBuilds(s, plantId).reduce((n, b) => n + b.qty, 0);
  const follow = mbomFollowUps(s, c).filter((f) => f.plant === plantId && !f.ready);
  return (
    <>
      {follow.length > 0 ? <Tag tone="attn">Plant BOM missing</Tag> : short.length ? <Tag tone="short">{short.length} short</Tag> : <Tag tone="good">Covered</Tag>}
      <h2 className="cx-insp-title">
        {short.length
          ? `${plantName(s, plantId)} is short of ${short.length} ${short.length === 1 ? "part" : "parts"} for ${builds.toLocaleString("en-US")} builds`
          : `${plantName(s, plantId)} has what its ${builds.toLocaleString("en-US")} builds need`}
      </h2>
      {short.length > 0 && (
        <table className="cx-short">
          <caption className="sr-only">Short parts at {plantName(s, plantId)}</caption>
          <thead><tr><th scope="col">Part</th><th scope="col">Short</th><th scope="col">Order by</th></tr></thead>
          <tbody>
            {short.slice(0, 6).map((x) => (
              <tr key={x.id}>
                <th scope="row"><a className="mono" href={"#item-" + x.id}>{x.id}</a><span>{x.description}</span></th>
                <td className="short">{x.net.toLocaleString("en-US")}</td>
                <td className={x.orderBy && x.orderBy < today ? "short" : ""}>{shortDate(x.orderBy) || "\u2013"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {short.length > 6 && <p className="bx-note">{short.length - 6} more on the plant page.</p>}
      {late > 0 && <p className="soft cx-p">{late === 1 ? "One order date has" : `${late} order dates have`} passed. Rush them, or move stock from another plant.</p>}
      {follow.map((f) => (
        <p key={f.item} className="soft cx-p">{plantName(s, plantId)} still plans {f.item} Rev {f.rev} from the engineering BOM.</p>
      ))}
      <div className="cx-actions">
        {follow[0] && <a className="bx-btn primary" href={follow[0].draft ? "#mbom/" + follow[0].draft : "#mbom"}>{follow[0].draft ? "Open the plant BOM draft" : "Create plant BOM"}</a>}
        <a className={"bx-btn" + (follow[0] ? "" : " primary")} href={"#plants/" + plantId}>Open {plantName(s, plantId)}</a>
      </div>
    </>
  );
}

// Practice change: the VRM controller swap from ECR-0012, worked out in memory and never saved.
const PRACTICE = { card: "200-00022", from: "320-00310", to: "320-00315", ecoDate: "2027-06-01", plant: "SOUTH", plantDate: "2027-07-05" };

/** Builds the practice change on a copy of the workspace. Returns null when the workspace has no such parts or plants. */
export function practiceState(saved) {
  const P = PRACTICE;
  if (!saved.plants?.some((p) => p.id === P.plant) || !saved.items?.some((i) => i.id === P.to)) return null;
  // Once someone raises the real change, the practice one steps aside.
  if (saved.changes.some((c) => c.type === "ECO" && c.status !== "Cancelled" && c.affected?.some((a) => a.itemId === P.card) && c.status !== "Released")) return null;
  try {
    const as = (s, u) => ({ ...s, currentUserId: u });
    const eng = (saved.users?.find((u) => u.role === "Engineer") || saved.users?.find((u) => u.approvalRole === "Engineering"))?.id || "u1";
    const planner = saved.users?.find((u) => u.approvalRole === "Supply Chain")?.id || "u3";
    let r = apply(as(saved, eng), "createChange", { type: "ECO", title: "Swap the VRM controller on the H2 card", reason: "Supplier end of life", priority: "High", description: "Practice change built from ECR-0012.", disposition: "Use up existing stock", effectiveDate: P.ecoDate, affectedItemIds: [P.card] });
    if (r.error) return null;
    let s = r.state;
    const id = r.result;
    const pend = s.revisions.find((x) => x.ecoId === id);
    const old = s.bomLines.find((l) => l.parentRevId === pend?.id && l.childItemId === P.from);
    if (!old) return null;
    for (const [name, payload] of [
      ["addBomLine", { revId: pend.id, childItemId: P.to, qty: old.qty, refDes: old.refDes }],
      ["removeBomLine", { lineId: old.id }],
    ]) {
      r = apply(as(s, eng), name, payload);
      if (r.error) return null;
      s = r.state;
    }
    r = apply(as(s, planner), "operation", { kind: "plantTerms", id, fields: { plant: P.plant, date: P.plantDate, fromLot: "" } });
    if (r.error) return null;
    return { s: { ...r.state, currentUserId: saved.currentUserId }, id };
  } catch {
    return null;
  }
}

/** The state with trial start dates put on one change, so the page can show a what-if without saving it. */
export function withTrial(s, id, trial) {
  if (!Object.keys(trial).length) return s;
  return {
    ...s,
    changes: s.changes.map((x) => {
      if (x.id !== id) return x;
      const kept = (x.sites || []).filter((site) => !(site.plant in trial));
      const tried = Object.entries(trial).filter(([, date]) => date).map(([plant, date]) => ({ plant, date, fromLot: "" }));
      return { ...x, sites: [...kept, ...tried] };
    }),
  };
}

function TryDates({ s, c, plants, trial, setTrial, practice }) {
  const { user, run } = useStore();
  const tried = Object.keys(trial).length > 0;
  const planner = user?.role === "Admin" || user?.approvalRole === "Supply Chain";
  const canSave = !practice && c.status === "Draft" && (planner || canEdit(user));
  const save = () => {
    for (const [plant, date] of Object.entries(trial))
      run("operation", { kind: "plantTerms", id: c.id, fields: { plant, date, fromLot: "" } }, plantName(s, plant) + " start date saved. Any financial sign-off must be signed again.");
    setTrial({});
  };
  return (
    <div className="cx-try">
      <div className="cx-try-head">
        <h3>Try another start date</h3>
        {tried && <span className="bx-tag attn">What-if, not saved</span>}
      </div>
      <div className="cx-try-row">
        {plants.map((p) => (
          <label key={p.plant}>
            <span>{plantName(s, p.plant)}</span>
            <input type="date" value={trial[p.plant] ?? p.cutover.date ?? ""} onChange={(e) => setTrial({ ...trial, [p.plant]: e.target.value })} />
          </label>
        ))}
        {tried && <button type="button" className="bx-btn" onClick={() => setTrial({})}>Back to saved dates</button>}
        {tried && canSave && <button type="button" className="bx-btn primary" onClick={save}>Save these dates</button>}
      </div>
      {tried && !canSave && <p className="bx-note">{practice ? "This is a practice change, so dates can be tried but not saved." : c.status === "Draft" ? "You can try dates here but not save them." : `${c.id} is ${c.status.toLowerCase()}, so its dates are fixed. Use this to see what another date would have cost.`}</p>}
    </div>
  );
}

export function CutoverPage({ arg }) {
  const { s: saved } = useStore();
  const list = cutoverChanges(saved);
  const prac = useMemo(() => (multiPlant(saved) ? practiceState(saved) : null), [saved]);
  const [pick, setPick] = useState(arg || "");
  const practice = !!prac && (pick === "practice" || (!pick && !list.some((x) => x.sites?.length)));
  const base = practice ? prac.s : saved;
  const c0 = practice ? base.changes.find((x) => x.id === prac.id) : list.find((x) => x.id === pick) || list.find((x) => x.sites?.length) || list[0];
  const [trial, setTrial] = useState({});
  const s = useMemo(() => (c0 ? withTrial(base, c0.id, trial) : base), [base, c0, trial]);
  const c = c0 && s.changes.find((x) => x.id === c0.id);
  const a = useMemo(() => (c && multiPlant(s) ? assessSites(s, c.id) : null), [s, c]);
  const [plant, setPlant] = useState("");
  if (!multiPlant(s) || !c || !a) {
    return (
      <div className="bx">
        <header className="bx-head"><div><h1>Plant cutover<span className="dot">.</span></h1>
          <p>{multiPlant(s) ? "No change order to show yet. Raise an ECO and give each plant its start date." : "Add a second plant to plan a change plant by plant."}</p></div></header>
        <div className="bx-actions cx-empty"><a className="bx-btn primary" href={multiPlant(s) ? "#new-eco" : "#plants"}>{multiPlant(s) ? "New change order" : "Set up plants"}</a></div>
      </div>
    );
  }
  const plants = a.plants;
  const dated = plants.filter((p) => p.cutover.date).sort((x, y) => y.cutover.date.localeCompare(x.cutover.date));
  const sel = plants.find((p) => p.plant === plant) || dated[0] || plants[0];
  // Access controls can hide costs from this person; say so instead of showing them.
  const cash = (n) => (s.hidden?.costs === "none" ? "Hidden" : money(n));
  const leftovers = a.lines.filter((x) => x.stranded > 0).sort((x, y) => y.stranded - x.stranded);
  const phased = new Set(plants.map((p) => p.cutover.date)).size > 1;
  const late = a.replacements.filter((x) => x.late);
  // The parts the change uses more of, by the first day a plant must have them on hand.
  const firstNeed = (p) => p.replacements.slice().sort((x, y) => x.neededOn.localeCompare(y.neededOn))[0];
  const signed = c.status === "Released" && !Object.keys(trial).length ? c.finance : null;
  const shortCount = (p) => plantPlan(s, p).short.length;
  return (
    <div className="bx cx">
      <header className="bx-head">
        <div>
          <h1>{finding(s, plants)}<span className="dot">.</span></h1>
          <p>{phased ? "One change order, different start dates." : "One change order, one start date."} Each plant is planned on its own stock, so leftover stock and new buys differ.</p>
        </div>
        <div className="bx-actions">
          <a className="bx-btn" href="#mbom">Plant BOMs</a>
          {practice
            ? <a className="bx-btn primary" href="#change-ECR-0012">Open ECR-0012</a>
            : <a className="bx-btn primary" href={"#change-" + c.id}>Review {c.id}</a>}
        </div>
      </header>
      <div className="bx-bench cx-bench">
        <section className="bx-card" aria-labelledby="cx-list">
          <h2 id="cx-list">Change orders</h2>
          <ul className="bx-list">
            {prac && (
              <li>
                <button type="button" className="bx-row" aria-current={practice ? "true" : undefined} onClick={() => { setPick("practice"); setPlant(""); setTrial({}); }}>
                  <span className="id">Practice change</span>
                  <Tag tone="plain">Practice data</Tag>
                  <span className="what">VRM controller swap from ECR-0012, worked out but not saved</span>
                </button>
              </li>
            )}
            {list.slice(0, 6).map((x) => (
              <li key={x.id}>
                <button type="button" className="bx-row" aria-current={!practice && x.id === c.id ? "true" : undefined} onClick={() => { setPick(x.id); setPlant(""); setTrial({}); }}>
                  <span className="id mono">{x.id}</span>
                  <Tag tone={x.status === "Released" ? "good" : "plain"}>{x.sites?.length ? "Own dates" : x.status}</Tag>
                  <span className="what">{x.title}</span>
                </button>
              </li>
            ))}
          </ul>
          <h3>Plants</h3>
          <ul className="bx-list">
            {plantsOf(s).map((p) => {
              const n = shortCount(p.id);
              return (
                <li key={p.id}>
                  <button type="button" className="bx-row" aria-current={p.id === sel.plant ? "true" : undefined} onClick={() => setPlant(p.id)}>
                    <span className="id">{p.name}</span>
                    <Tag tone={n ? "short" : "good"}>{n ? n + " short" : "Covered"}</Tag>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
        <section className="bx-card" aria-labelledby="cx-canvas">
          <div className="bx-canvas-head">
            <h2 id="cx-canvas">{practice ? "Practice:" : <span className="mono">{c.id}</span>} {c.title}</h2>
            {c.effectiveDate && <Tag tone="attn">ECO effective {shortDate(c.effectiveDate)}</Tag>}
          </div>
          <Timeline s={s} c={c} plants={plants} />
          {practice && <p className="bx-note">Practice data: this change is not in the workspace. It swaps {PRACTICE.from} for {PRACTICE.to} on {PRACTICE.card}, starts {shortDate(PRACTICE.ecoDate)} and gives South its own date. Figures come from your real stock and build plan.</p>}
          <TryDates s={s} c={c} plants={plants} trial={trial} setTrial={setTrial} practice={practice} />
          {plants.filter((p) => p.cutover.warning).map((p) => <p key={p.plant} className="bx-note">{p.cutover.warning}</p>)}
          <h3>What each date costs</h3>
          <div className="bx-grid-wrap">
            <table className="bx-grid cx-money">
              <caption className="sr-only">Cost by plant</caption>
              <thead><tr><th scope="col">Measure</th>{plants.map((p) => <th scope="col" key={p.plant}>{plantName(s, p.plant)}</th>)}</tr></thead>
              <tbody>
                <tr>
                  <th scope="row">New parts needed on hand</th>
                  {plants.map((p) => {
                    const x = firstNeed(p);
                    return <td key={p.plant} className={p.replacements.some((r) => r.late) ? "low" : ""}>{x ? shortDate(x.neededOn) : "None"}</td>;
                  })}
                </tr>
                <tr><th scope="row">Leftover stock at risk</th>{plants.map((p) => <td key={p.plant} className={p.totals.exposure > 0 ? "low" : ""}>{cash(p.totals.exposure)}</td>)}</tr>
                <tr><th scope="row">New buys</th>{plants.map((p) => <td key={p.plant}>{cash(p.totals.newBuys)}</td>)}</tr>
                <tr><th scope="row">Buys avoided</th>{plants.map((p) => <td key={p.plant} className="good">{cash(p.totals.avoided)}</td>)}</tr>
              </tbody>
            </table>
          </div>
          {signed && (
            <p className="bx-note">
              Worked out from today's stock and build plan. Supply Chain signed for {cash(signed.totals.exposure)} at risk and {cash(signed.totals.newBuys)} of new buys on {shortDate(signed.at.slice(0, 10))}.
            </p>
          )}
          {late.length > 0 && (
            <>
              <h3>New parts that cannot be there in time</h3>
              <ul className="cx-chips">
                {late.map((x) => (
                  <li key={x.plant + x.id}>
                    <a className="mono" href={"#item-" + x.id}>{x.id}</a>
                    <span>{plantName(s, x.plant)} needs it by {shortDate(x.shortOn)}. The last day to order was {shortDate(x.orderBy)}. Ordered today, it arrives {shortDate(x.arrives)}.</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {leftovers.length > 0 ? (
            <>
              <h3>Left over when each plant switches</h3>
              <ul className="cx-chips">
                {leftovers.slice(0, 9).map((x) => (
                  <li key={x.plant + x.id}>
                    <a className="mono" href={"#item-" + x.id}>{x.id}</a>
                    <span>{plantName(s, x.plant)}, {x.strandedUnits.toLocaleString("en-US")} units, {cash(x.stranded)}{x.action ? ", " + x.action.toLowerCase() : ""}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="bx-note">No plant is left with stock its planned builds will not use.</p>
          )}
        </section>
        <aside className="bx-card bx-insp" aria-label="Inspector">
          <PlantShort s={s} c={c} plantId={sel.plant} />
        </aside>
      </div>
    </div>
  );
}
