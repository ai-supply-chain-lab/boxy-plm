import { Button } from "../components/kit/button";
import { useMemo } from "react";
import { useStore } from "../lib/store.jsx";
import {
  ChangeLink,
  ItemLink,
  Link,
  Status,
  Icon,
  Empty,
} from "../components/ui.jsx";
import {
  currentRev,
  canApproveAs,
  sourcingFlags,
  whereUsed,
  supplyPosition,
  lastTimeBuy,
  shortDate,
} from "../lib/rules.js";
import { StoryStart } from "../components/Story.jsx";
import {
  buildLessons,
  lessonStats,
  readProgress,
  demoState,
} from "../lib/lessons.js";

export default function Home() {
  const { s, user, reset } = useStore();
  const lessons = useMemo(() => buildLessons(s), [s]);
  const stats = lessonStats(lessons, readProgress());
  const d = demoState(s);
  const steps = lessons
    .find((l) => l.id === "l4")
    .tasks.filter((t) => t.type === "state");
  const doneCount = steps.filter((x) => x.done).length;
  const nextIdx = steps.findIndex((x) => !x.done);
  const complete = doneCount === steps.length;

  const myApprovals = s.changes.filter(
    (c) =>
      c.status === "In Review" &&
      c.approvals.some((a) => !a.decision && canApproveAs(user, a.role)),
  );
  const drafts = s.changes.filter((c) =>
    ["Draft", "Rejected"].includes(c.status),
  );
  const openChanges = s.changes.filter(
    (c) => !["Released", "Closed", "Cancelled"].includes(c.status),
  ).length;
  const flagged = s.items.map((i) => ({
    i,
    f: sourcingFlags(s, i.id),
    users: whereUsed(s, i.id),
  }));
  const eolLive = flagged.filter(
    (x) =>
      x.f.some((f) => f.text === "Manufacturer EOL") &&
      x.users.some((u) => u.rev.lifecycle === "Production"),
  );
  const single = flagged.filter((x) =>
    x.f.some((f) => f.text === "Single source"),
  );
  const stillUsing = whereUsed(s, "320-00310").filter(
    (u) => u.rev.lifecycle === "Production",
  );
  const l5 = stats.per.find((p) => p.id === "l5");

  return (
    <>
      <section className="hero">
        <div className="hero-text">
          <h1>
            {complete
              ? "The fix is released. Is the problem gone?"
              : "A part you buy is going end of life"}
          </h1>
          {complete ? (
            <p>
              {d.eco.id} fixed two cards.{" "}
              {stillUsing.length ? (
                <>
                  But {stillUsing.map((u) => u.item.number).join(" and ")} still{" "}
                  {stillUsing.length > 1 ? "use" : "uses"} the old controller in
                  Production. Releasing a change updates the record; it does not
                  make the risk disappear.
                </>
              ) : (
                "No Production card uses the old controller any more."
              )}
            </p>
          ) : (
            <p>
              You are <b>Marco, the supply planner</b>. The manufacturer is
              stopping VRM controller 320-00310. Your job: find every product
              exposed, decide when orders switch, and sign off the fix. Priya,
              the engineer, does the design edits.
            </p>
          )}
          <ul className="glance" aria-label="Today at a glance">
            <li>
              <a href="#changes">
                <b>{openChanges}</b> open changes
                <Icon name="right" />
              </a>
            </li>
            <li>
              <a href="#changes">
                <b>{myApprovals.length}</b> waiting for your approval
                <Icon name="right" />
              </a>
            </li>
            <li>
              <a
                href="#home"
                onClick={(e) => {
                  e.preventDefault();
                  document
                    .getElementById("eol")
                    ?.scrollIntoView({ behavior: "smooth" });
                }}
              >
                <b>{eolLive.length}</b> end-of-life parts still in Production
                products
                <Icon name="right" />
              </a>
            </li>
          </ul>
          <p className="fine">
            Practice data for an AI hardware product line. Part numbers, costs,
            suppliers and people are invented.
          </p>
        </div>
        <div className="walk">
          <div className="walk-head">
            <h2>Worked example: retire the part</h2>
            <span className="prog">
              {doneCount} of {steps.length}
            </span>
          </div>
          <div className="bar">
            <i style={{ width: `${(doneCount / steps.length) * 100}%` }} />
          </div>
          <ol>
            {steps.map((st, i) => (
              <li
                key={st.id}
                className={st.done ? "done" : i === nextIdx ? "next" : ""}
              >
                <span className="dot" aria-hidden="true">
                  {st.done ? <Icon name="check" size={16} /> : i + 1}
                </span>
                <div>
                  {st.prompt}
                  <small className={st.who.startsWith("You") ? "you" : ""}>
                    {st.who}
                  </small>
                </div>
              </li>
            ))}
          </ol>
          <div className="walk-foot">
            {complete ? (
              <Link to="learn" className="btn">
                {l5.done === l5.total
                  ? "Review the lessons"
                  : "Next: close the gap (lesson 5)"}
              </Link>
            ) : (
              <Link to={steps[nextIdx].go.to} className="btn">
                {doneCount ? "Continue" : "Start"}: {steps[nextIdx].go.label}
              </Link>
            )}
            <StoryStart />
            {!window.team && (
              <Button variant="outline" className="ghost on-dark" onClick={reset}>
                Reset demo data
              </Button>
            )}
          </div>
        </div>
      </section>

      <div className="grid three-up">
        <section className="card">
          <h2>Learning path</h2>
          <p className="muted">
            {stats.done} of {stats.total} tasks done. New here? Lessons 1 to 3
            take about 15 minutes and make the worked example much easier.
          </p>
          <ul className="list">
            {lessons.map((l, i) => (
              <li key={l.id}>
                <span
                  className={`mini-dot ${stats.per[i].done === stats.per[i].total ? "ok" : ""}`}
                >
                  {stats.per[i].done === stats.per[i].total ? (
                    <Icon name="check" size={16} />
                  ) : (
                    i + 1
                  )}
                </span>
                {l.title}
                <span className="muted push">
                  {stats.per[i].done}/{stats.per[i].total}
                </span>
              </li>
            ))}
          </ul>
          <Link to="learn" className="btn ghost btnlike">
            Open the lessons
          </Link>
        </section>

        <section className="card">
          <h2>Waiting for you</h2>
          {myApprovals.length ? (
            <ul className="list">
              {myApprovals.map((c) => (
                <li key={c.id}>
                  <ChangeLink id={c.id} /> {c.title} <Status value={c.status} />
                </li>
              ))}
            </ul>
          ) : (
            <Empty action={{ label: "Open all changes", to: "changes" }}>
              Nothing needs {user.name.split(" ")[0]}'s approval right now.
            </Empty>
          )}
          <h2>Drafts and rejected changes</h2>
          {drafts.length ? (
            <ul className="list">
              {drafts.map((c) => (
                <li key={c.id}>
                  <ChangeLink id={c.id} /> {c.title} <Status value={c.status} />
                </li>
              ))}
            </ul>
          ) : (
            <Empty action={{ label: "Start a change", to: "new-eco" }}>
              No drafts. Changes you start appear here until they are submitted.
            </Empty>
          )}
        </section>

        <section className="card">
          <h2 id="eol">Supply exposure</h2>
          <p className="muted">
            End-of-life parts that Production products still depend on. These
            need a last-time buy or a replacement.
          </p>
          {eolLive.length ? (
            <ul className="list">
              {eolLive.map(({ i, users }) => (
                <li key={i.id}>
                  <ItemLink id={i.id} /> {currentRev(s, i.id).description}
                  <span className="muted">
                    used in {users.length}{" "}
                    {users.length === 1 ? "card" : "cards"}
                    {(() => {
                      const l = lastTimeBuy(s, i.id);
                      const p = supplyPosition(s, i.id);
                      return (
                        <>
                          {l && !l.passed
                            ? `, last buy by ${shortDate(l.date + "T12:00:00")} (${l.days} days)`
                            : ""}
                          {p.net
                            ? `, short ${p.net.toLocaleString()}`
                            : ", covered"}
                        </>
                      );
                    })()}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty action={{ label: "Open the supply plan", to: "supply" }}>
              No Production product depends on an end-of-life part.
            </Empty>
          )}
          <p className="muted">
            {single.length} bought parts have one approved manufacturer where a
            second could be qualified. Custom parts such as ASICs and PCBs are
            sole source by design and are not counted. See{" "}
            <Link to="companies">Suppliers</Link> and the{" "}
            <Link to="supply">Supply plan</Link>.
          </p>
        </section>
      </div>
    </>
  );
}
