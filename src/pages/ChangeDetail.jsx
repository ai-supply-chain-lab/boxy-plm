import { ChangeCustomFields } from "../components/CustomFields.jsx";
import { fieldProblems } from "../lib/fields.js";
import { RouteSentence } from "./Flow.jsx";
import { readySteps, eligible } from "../lib/flow.js";
import { Button } from "../components/kit/button";
import { ChangeTools } from "./Workspace.jsx";
import { useMemo, useRef, useState } from "react";
import { TitleBlock, RevBubble, Unbroken, ReleaseStamp } from "../components/TitleBlock.jsx";
import { UnsavedGuard } from "../components/UnsavedGuard.jsx";
import { DataTable } from "../components/DataTable.jsx";
import { ImpactCard, EscalationNote } from "../components/ImpactCard.jsx";
import { AgentOrigin } from "./ChangeAgent.jsx";
import { ComplianceGate, gapCount } from "../components/ComplianceGate.jsx";
import { complianceGate } from "../lib/readiness.js";
import { useStore } from "../lib/store.jsx";
import {
  ItemLink,
  ChangeLink,
  Lifecycle,
  Status,
  EditText,
  Select,
  PartPicker,
  Link,
  Empty,
  go,
  Term,
  PageIntro,
  NextStep,
  Icon,
  NotFound,
} from "../components/ui.jsx";
import { Redlines } from "./ItemDetail.jsx";
import { SourceEdits } from "../components/SourceEdits.jsx";
import {
  changeById,
  currentRev,
  releaseProblems,
  releaseWarnings,
  pastDates,
  dutyConflict,
  todayIso,
  diffBom,
  diffAttrs,
  whereUsed,
  topAssembliesUsing,
  canEdit,
  money,
  REASONS,
  PRIORITIES,
  DISPOSITIONS,
  shortDate,
} from "../lib/rules.js";

const ECO_STEPS = ["Draft", "In Review", "Approved", "Released"];
const ECR_STEPS = ["Draft", "Submitted", "In Work", "Closed"];
const STEP_HELP = {
  Draft: "Author writes it and picks the items",
  "In Review": "Assigned reviewers sign",
  Approved: "Ready to go live",
  Released: "New revisions locked and dated",
  Submitted: "Waiting for an engineer",
  "In Work": "An ECO is doing the change",
  Closed: "Finished",
};

import { Impact as PurchaseImpact } from "./ControlPage.jsx";
import { FinanceGate, ChangeExtras } from "./Edge.jsx";
import { NoticeBox } from "./PartsData.jsx";
import { plantName, plantsOf, siteProblems } from "../lib/plants.js";
import { PlantCutover } from "../components/PlantCutover.jsx";
import { FaultyParts } from "../components/FaultyParts.jsx";
import { faultyAt, faultyProblems } from "../lib/faulty.js";
import { missingUses, runout } from "../lib/review.js";
import { can, canSignImpact } from "../lib/access.js";
import { assess, financeState } from "../lib/finance.js";
import { outstanding } from "../lib/controls.js";
// id of the change the user has just released in this session: its stamp
// animates once, on that render only. Later visits show a static stamp.
let justReleased = null;

export default function ChangeDetail({ id }) {
  const { s, user, run } = useStore();
  const c = changeById(s, id);
  const stampFor = useRef(null);
  if (c && c.status === "Released" && justReleased === c.id) {
    stampFor.current = c.id;
    justReleased = null;
  }
  if (!c)
    return (
      <NotFound
        what="Change"
        id={id}
        backTo="change"
        backLabel="Back to changes"
        candidates={s.changes.map((x) => ({ id: x.id, label: x.title }))}
      />
    );
  const isEco = c.type === "ECO";
  const draft = c.status === "Draft";
  const edit = draft && user.role !== "Viewer";
  const steps = isEco
    ? ECO_STEPS
    : c.approvals.length
      ? ["Draft", "In Review", "Submitted", "In Work", "Closed"]
      : ECR_STEPS;
  const stepIdx = Math.max(
    0,
    steps.indexOf(c.status === "Rejected" ? "In Review" : c.status),
  );
  const problems =
    isEco && ["Draft", "In Review", "Approved"].includes(c.status)
      ? [
          ...releaseProblems(s, c),
          ...(draft ? [...fieldProblems(s, c), ...faultyProblems(s, c)] : []),
          ...siteProblems(s, c),
          ...outstanding(s, c.id).map(
            (r) => r.id + " · " + r.title + " · pending release gate",
          ),
        ]
      : [];
  const warnings =
    isEco && ["Draft", "In Review", "Approved"].includes(c.status) ? releaseWarnings(s, c) : [];
  const pendRev = (itemId) =>
    s.revisions.find((r) => r.itemId === itemId && r.ecoId === c.id);
  const fromRevObj = (a) =>
    a.fromRev
      ? s.revisions.find((r) => r.itemId === a.itemId && r.rev === a.fromRev)
      : null;
  const targets = [...new Set(c.affected.map((a) => a.toRev).filter(Boolean))];
  const save = (patch) => run("updateChange", { changeId: c.id, patch });
  const openRev = (itemId) => {
    const r = pendRev(itemId);
    if (r) sessionStorage.setItem("plm-view-rev", r.id);
    go(`item-${itemId}`);
  };

  return (
    <>
      <p className="crumb tb-crumb">
        <Link to="changes">Changes</Link> /{" "}
        {isEco ? "Change order" : "Change request"}
      </p>
      <TitleBlock
        label="Change title block"
        stamp={
          c.status === "Released" ? (
            <ReleaseStamp
              date={c.releasedAt ? shortDate(c.releasedAt) : null}
              animate={stampFor.current === c.id}
            />
          ) : null
        }
        revLabel={targets.length ? <>To <Term k="Rev">rev</Term></> : "Kind"}
        rev={
          targets.length ? (
            <span className="tb-revs">
              {targets.slice(0, 3).map((l) => (
                <RevBubble
                  key={l}
                  letter={l}
                  pending={!["Released", "Closed"].includes(c.status)}
                  size={targets.length > 1 ? "md" : "lg"}
                />
              ))}
              {targets.length > 3 && (
                <span className="tb-more">+{targets.length - 3}</span>
              )}
            </span>
          ) : (
            <span className="tb-kind">{c.type}</span>
          )
        }
        cells={[
          { key: "t", label: "Title", kind: "big", children: <h1><Unbroken text={c.title} /></h1> },
          {
            key: "id",
            label: "Change ID",
            kind: "code",
            children: <span className="pn-big">{c.id}</span>,
          },
          {
            key: "st",
            label: "Status",
            children: (
              <span className="tb-chips">
                <Status value={c.status} />
                <span className={`prio p-${c.priority}`}>{c.priority}</span>
              </span>
            ),
          },
          {
            key: "ty",
            label: "Type",
            children: isEco ? (
              <Term k="ECO">Change order (ECO)</Term>
            ) : (
              <Term k="ECR">Change request (ECR)</Term>
            ),
          },
          {
            key: "by",
            label: "Raised by",
            children: (
              <>
                {c.createdBy}
                <span className="tb-sub">{shortDate(c.createdAt)}</span>
              </>
            ),
          },
        ]}
        bar={
          <>
            <div className="tb-bar-left">
              {c.linked.map((l) => (
                <span key={l} className="muted">
                  Linked <ChangeLink id={l} />
                </span>
              ))}
            </div>
            <div className="tb-bar-actions">
              {isEco && (
                <a className="btn ghost tb-quiet" href="#controls">
                  Release gates ({outstanding(s, c.id).length} pending)
                </a>
              )}
              {isEco && !["Released", "Cancelled"].includes(c.status) && gapCount(s, c) > 0 && (
                <a className="btn ghost tb-quiet" href="#compliance">
                  Compliance gaps ({gapCount(s, c)})
                </a>
              )}
              {!["Released", "Closed", "Cancelled"].includes(c.status) &&
                canEdit(user) && <CancelButton c={c} />}
            </div>
          </>
        }
      >
        <ChangeNextStep c={c} problems={problems} />
      </TitleBlock>
      <section className="card glance" aria-label="Summary">
        <div>
          <small>Stage</small>
          <b>{c.status === "Rejected" ? "Rejected" : steps[stepIdx]}</b>
          <span className="muted">
            Step {stepIdx + 1} of {steps.length}
          </span>
        </div>
        <div>
          <small>Approvals</small>
          <b>
            {c.approvals.length
              ? `${c.approvals.filter((a) => a.decision === "Approved").length} of ${c.approvals.length}`
              : "Pending"}
          </b>
          <span className="muted">
            {c.approvals.length
              ? "reviewers have approved"
              : "Reviewers are added when submitted"}
          </span>
        </div>
        <div>
          <small>Parts affected</small>
          <b>{c.affected.length}</b>
          <span className="muted">
            in this {isEco ? "change order" : "request"}
          </span>
        </div>
        {isEco && (
          <div>
            <small>Money at stake</small>
            <MoneyAtStake c={c} />
          </div>
        )}
      </section>
      <ol className="stepper" aria-label="Progress">
        {steps.map((st, i) => (
          <li
            key={st}
            className={
              i < stepIdx || c.status === "Released" || c.status === "Closed"
                ? "done"
                : i === stepIdx
                  ? c.status === "Rejected"
                    ? "bad"
                    : "now"
                  : ""
            }
          >
            <span>
              {c.status === "Rejected" && i === stepIdx ? "Rejected" : st}
            </span>
            <small>{STEP_HELP[st]}</small>
          </li>
        ))}
      </ol>

      <nav className="eco-jumps" aria-label="Change sections">
        <a href="#affected-items" onClick={jump}>
          Affected items
        </a>
        {isEco && c.affected.length > 0 && (
          <a href="#redlines" onClick={jump}>
            Redlines
          </a>
        )}
        {(isEco || c.approvals.length > 0) && (
          <a href="#approvals" onClick={jump}>
            Approval route
          </a>
        )}
        {isEco && !["Released", "Cancelled"].includes(c.status) && complianceGate(s, c).enforced && (
          <a href="#eco-compliance" onClick={jump}>
            Compliance gate
          </a>
        )}
        {isEco && c.status !== "Cancelled" && (
          <a href="#eco-money" onClick={jump}>
            Financial impact
          </a>
        )}
      </nav>
      {c.status === "In Review" && <EscalationNote id={c.id} />}
      {c.notice && <NoticeBox c={c} />}
      <AgentOrigin c={c} />
      {!isEco && c.affected.length > 0 && <ImpactCard c={c} />}
      {isEco && ["Draft", "In Review", "Approved"].includes(c.status) && (
        <PurchaseImpact key={c.id + String(c.effectiveDate)} change={c} />
      )}
      <ChangeExtras c={c} />
      {isEco && !["Released", "Cancelled"].includes(c.status) && (
        <div id="eco-compliance" tabIndex={-1}>
          <ComplianceGate c={c} />
        </div>
      )}
      <PlantCutover c={c} />
      {isEco && c.status !== "Cancelled" && (
        <div id="eco-money" tabIndex={-1}>
          <FinanceGate key={"fin" + c.id + String(c.effectiveDate)} c={c} />
        </div>
      )}

      <PageIntro
        id={isEco ? "eco" : "ecr"}
        purpose={
          isEco ? (
            <>
              This is a <Term k="ECO">change order (ECO)</Term>. It changes real
              parts: each affected item gets a new{" "}
              <Term k="Pending">pending</Term> revision that you edit here, and
              nothing reaches production until it is released.
            </>
          ) : (
            <>
              This is a <Term k="ECR">change request (ECR)</Term>. It records a
              problem and the parts involved. It changes nothing by itself: an
              engineer turns it into an ECO.
            </>
          )
        }
        can={
          isEco
            ? [
                'Follow the "Your next step" box: it always says what to do now and who does it.',
                'Open a part with "Edit Rev" to change its specs or BOM, then come back here.',
                "Check the release check: it lists every rule the change breaks, in plain words.",
                "Read the redlines to see exactly what changes, before you approve.",
              ]
            : [
                'Follow the "Your next step" box.',
                "Add or remove the parts you think are involved.",
                "Comment to share information with the team.",
              ]
        }
      />

      <div className="grid">
        <section className="card wide" id="affected-items" tabIndex={-1}>
          <div className="row-between">
            <h2>
              Affected items{" "}
              <span className="h-sub">the parts this change touches</span>
            </h2>
            {edit && (
              <div className="addaff">
                <PartPicker
                  placeholder="Add an affected item"
                  exclude={c.affected.map((a) => a.itemId)}
                  onPick={(pid) =>
                    run(
                      "addAffected",
                      { changeId: c.id, itemId: pid },
                      `Added ${pid}${isEco ? " with a new pending revision" : ""}.`,
                    )
                  }
                />
              </div>
            )}
          </div>
          {isEco && draft && <SuggestedItems c={c} />}
          {c.affected.length ? (
            <DataTable
              inline
              label="Affected items"
              data={c.affected}
              getRowId={(a) => a.itemId}
              columns={[
                { id: "p", header: "Part number", size: 120, accessorFn: (a) => a.itemId, cell: ({ row }) => <ItemLink id={row.original.itemId} /> },
                { id: "d", header: "Description", size: 240, accessorFn: (a) => (isEco ? pendRev(a.itemId) || currentRev(s, a.itemId) : currentRev(s, a.itemId))?.description },
                ...(isEco
                  ? [
                      { id: "rev", header: () => <Term k="Revision">Revision</Term>, size: 120, accessorFn: (a) => (a.fromRev || "new") + ">" + a.toRev, cell: ({ row: { original: a } }) => (<span className="nowrap"><b>{a.fromRev || "new"}</b> to <b>{a.toRev}</b></span>) },
                      { id: "lc", header: () => <><Term k="Lifecycle">Lifecycle</Term> after release</>, size: 150, accessorFn: (a) => (pendRev(a.itemId) || currentRev(s, a.itemId))?.lifecycle, cell: ({ getValue }) => <Lifecycle value={getValue()} /> },
                      {
                        id: "chg",
                        header: "Changes",
                        size: 110,
                        accessorFn: (a) => {
                          const r = pendRev(a.itemId) || currentRev(s, a.itemId);
                          const fr = fromRevObj(a);
                          return !a.fromRev || !r ? -1 : diffAttrs(fr, r).length + diffBom(s, fr?.id, r.id).filter((d) => d.type !== "same").length;
                        },
                        cell: ({ getValue, row: { original: a } }) => !a.fromRev ? "new part" : getValue() ? `${getValue()} edit${getValue() > 1 ? "s" : ""}` : <span className="muted">none yet</span>,
                      },
                    ]
                  : []),
                { id: "used", header: "Used in", size: 100, accessorFn: (a) => whereUsed(s, a.itemId).length, cell: ({ getValue }) => <span className="muted nowrap">{getValue()} parents</span> },
                {
                  id: "act",
                  header: "Actions",
                  size: 190,
                  enableSorting: false,
                  accessorFn: () => 0,
                  cell: ({ row: { original: a } }) => (
                    <span className="nowrap">
                      {isEco && (
                        <Button variant="outline" size="sm" className="ghost small" onClick={() => openRev(a.itemId)}>
                          {draft && canEdit(user) ? `Edit Rev ${a.toRev}` : `View Rev ${a.toRev}`}
                        </Button>
                      )}
                      {edit && (
                        <Button variant="outline" size="sm" className="ghost small" onClick={() => run("removeAffected", { changeId: c.id, itemId: a.itemId })}>
                          Remove
                        </Button>
                      )}
                    </span>
                  ),
                },
              ]}
            />
          ) : (
            <Empty>No affected items yet.</Empty>
          )}
          {isEco && <SourceEdits c={c} />}
        </section>

        {isEco && c.affected.length > 0 && (
          <section className="card wide eco-notice" id="redlines" tabIndex={-1}>
            <h2>
              <Term k="Redline">Redlines</Term>{" "}
              <span className="h-sub">was and is, line by line</span>
            </h2>
            <p className="muted eco-notice-key">
              <span className="wi-key-was">Struck through</span> is the
              released value. <span className="wi-key-is">Underlined</span> is
              what this change makes it. Grey values do not change.
            </p>
            {c.affected.map((a) => {
              const r =
                pendRev(a.itemId) ||
                s.revisions.find(
                  (x) => x.itemId === a.itemId && x.rev === a.toRev,
                );
              const fr = fromRevObj(a);
              if (!r) return null;
              return (
                <div key={a.itemId} className="redblock">
                  <h3 className="redblock-head">
                    <ItemLink id={a.itemId} />
                    <span className="redblock-desc">{r.description}</span>
                    <span className="redblock-revs">
                      {a.fromRev ? (
                        <RevBubble letter={a.fromRev} size="sm" />
                      ) : (
                        <span className="muted">new</span>
                      )}
                      <span className="redblock-to">to</span>
                      <RevBubble
                        letter={a.toRev}
                        pending={!["Released", "Closed"].includes(c.status)}
                        size="sm"
                      />
                    </span>
                  </h3>
                  <Redlines
                    attrs={diffAttrs(fr, r)}
                    bom={diffBom(s, fr?.id, r.id).filter(
                      (d) => d.type !== "same",
                    )}
                  />
                </div>
              );
            })}
          </section>
        )}

        {(isEco || c.approvals.length > 0) && (
          <section className="card wide eco-sign" id="approvals" tabIndex={-1}>
            <h2>
              Approval route{" "}
              <span className="h-sub">one signature per role</span>
            </h2>
            {c.approvals.length ? (
              <Approvals key={c.id + user.id + String(s.serial)} c={c} />
            ) : (
              <Empty>
                The review package shows which route applies at submission.
              </Empty>
            )}
            {isEco && ["Draft", "In Review", "Approved"].includes(c.status) && (
              <>
                <h3 className="eco-check-h">Release check</h3>
                {problems.length ? (
                  <ul className="problems">
                    {problems.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="okline">
                    All lifecycle and completeness rules pass.
                  </p>
                )}
                {warnings.length > 0 && (
                  <div className="review-note">
                    <b>Worth a look. These do not block release.</b>
                    <ul className="problems">
                      {warnings.map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </section>
        )}

        <section className="card">
          <h2>Summary</h2>
          <div className="specs">
            <label className="field">
              <span>Title</span>
              <EditText
                value={c.title}
                disabled={!edit}
                onSave={(v) => save({ title: v })}
                ariaLabel="Title"
              />
            </label>
            <label className="field">
              <span>Reason</span>
              {edit ? (
                <Select
                  value={c.reason}
                  onChange={(v) => save({ reason: v })}
                  options={REASONS}
                />
              ) : (
                <span className="ro">{c.reason}</span>
              )}
            </label>
            <label className="field">
              <span>Priority</span>
              {edit ? (
                <Select
                  value={c.priority}
                  onChange={(v) => save({ priority: v })}
                  options={PRIORITIES}
                />
              ) : (
                <span className="ro">{c.priority}</span>
              )}
            </label>
            {isEco && (
              <label className="field">
                <span>
                  <Term k="Disposition">Disposition</Term>
                </span>
                {edit ? (
                  <Select
                    value={c.disposition}
                    onChange={(v) => save({ disposition: v })}
                    options={DISPOSITIONS}
                  />
                ) : (
                  <span className="ro">{c.disposition}</span>
                )}
              </label>
            )}
            {isEco && (
              <label className="field">
                <span>
                  <Term k="Effective date">Effective date</Term>
                </span>
                <EditText
                  type="date"
                  value={c.effectiveDate}
                  disabled={!edit}
                  onSave={(v) => save({ effectiveDate: v })}
                  ariaLabel="Effective date"
                />
              </label>
            )}
          </div>
          {isEco && <FaultyParts c={c} edit={edit} save={save} />}
          <ChangeCustomFields c={c} editable={edit} />
          {isEco && draft && <Cutover c={c} edit={edit} save={save} />}
          <label className="field">
            <span>Description</span>
            {edit ? (
              <DescEdit
                value={c.description}
                onSave={(v) => save({ description: v })}
              />
            ) : (
              <p className="desc">{c.description}</p>
            )}
          </label>
        </section>

        <section className="card">
          <h2>Impact</h2>
          <p className="muted">
            Top-level products that use an affected item, found through
            where-used.
          </p>
          <Impact c={c} />
        </section>

        <section className="card">
          <h2>Comments</h2>
          <Comments c={c} />
        </section>

        <ChangeTools c={c} />
        <section className="card wide">
          <h2>Audit trail</h2>
          <ul className="audit">
            {s.audit
              .filter((e) => e.target === c.id || e.detail.includes(c.id))
              .map((e) => (
                <li key={e.id}>
                  <span className="muted">
                    {new Date(e.at).toLocaleString("en-CA", {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </span>{" "}
                  <b>{e.user}</b> {e.action}{" "}
                  <span className="muted">{e.detail}</span>
                </li>
              ))}
          </ul>
        </section>
      </div>
    </>
  );
}

function DescEdit({ value, onSave }) {
  const [v, setV] = useState(value || "");
  return (
    <textarea
      rows="4"
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v !== value && onSave(v)}
      aria-label="Description"
    />
  );
}

/** Affected parts whose pending revision is identical to the released one. */
function unchangedParts(s, c) {
  return c.affected
    .filter((a) => a.fromRev)
    .filter((a) => {
      const to = s.revisions.find(
          (r) =>
            r.itemId === a.itemId && r.ecoId === c.id && r.status === "Pending",
        ),
        from = s.revisions.find(
          (r) => r.itemId === a.itemId && r.rev === a.fromRev,
        );
      return (
        to &&
        from &&
        !diffAttrs(from, to).length &&
        !diffBom(s, from.id, to.id).some((d) => d.type !== "same")
      );
    })
    .map((a) => a.itemId);
}

function UnchangedNote({ ids }) {
  if (!ids.length) return null;
  return (
    <p className="note quiet">
      <b>{ids.join(", ")}</b> {ids.length > 1 ? "have" : "has"} no differences
      yet and will still get a new revision letter on release. Edit{" "}
      {ids.length > 1 ? "them" : "it"} or remove{" "}
      {ids.length > 1 ? "them" : "it"} from this change if that is not intended.
    </p>
  );
}

function MoneyAtStake({ c }) {
  const { s } = useStore();
  const a = assess(s, c.id);
  if (!a) return <a href="#finance">See financial impact below</a>;
  return (
    <>
      <b>{money(a.totals.exposure)}</b>
      <a className="muted" href="#finance">
        exposed · new buys {money(a.totals.newBuys)}
      </a>
    </>
  );
}

function ChangeNextStep({ c, problems }) {
  const { s, user, run, askConfirm } = useStore();
  const faulty = [...new Set(plantsOf(s).flatMap((p) => faultyAt(s, c, p.id)))];
  const isEco = c.type === "ECO";
  const eng = canEdit(user);
  const who = (role) =>
    s.users.find(
      (u) => u.id === c.approvals.find((a) => a.role === role)?.assignee,
    )?.name || s.users.find((u) => u.approvalRole === role)?.name;
  const switchTo = (name) => {
    const u = s.users.find((x) => x.name === name);
    if (u) run("setUser", { userId: u.id }, `Now acting as ${u.name}.`);
  };
  const engineer = s.users.find((u) => u.role === "Engineer");
  // supplier-declaration gaps only block release, so they never stop a submit,
  // but the next step must not say everything is fine while they exist
  const gaps = isEco ? complianceGate(s, c).gaps.length : 0;
  const gapText = gaps + " compliance gap" + (gaps === 1 ? "" : "s");
  const BecomeEngineer = () => (
    <Button variant="outline" className="ghost" onClick={() => switchTo(engineer.name)}>
      Act as {engineer.name} (Engineer)
    </Button>
  );

  if (c.status === "Cancelled")
    return (
      <NextStep tone="done" title="This change was cancelled">
        Nothing was changed. Pending revisions were discarded.
      </NextStep>
    );

  if (!isEco && !["In Review", "Rejected"].includes(c.status)) {
    if (c.status === "Draft")
      return (
        <NextStep
          title={
            c.affected.length
              ? "Submit the request"
              : "Add the parts this request is about"
          }
          action={
            user.role !== "Viewer" && (
              <Button
                disabled={!c.affected.length}
                onClick={() =>
                  run("submitChange", { changeId: c.id }, "ECR submitted.")
                }
              >
                Submit ECR
              </Button>
            )
          }
        >
          {c.affected.length
            ? "Check the description explains the problem, then submit. An engineer will pick it up."
            : 'Use "Add an affected item" below. Then submit.'}
        </NextStep>
      );
    if (c.status === "Submitted")
      return eng ? (
        <NextStep
          title="Turn this request into a change order (ECO)"
          action={
            <Button
              onClick={() => {
                const id = run(
                  "createEcoFromEcr",
                  { ecrId: c.id },
                  "ECO created with pending revisions.",
                );
                if (id) go(`change-${id}`);
              }}
            >
              Create ECO from this ECR
            </Button>
          }
        >
          The app creates an ECO and makes a pending copy, at the next revision
          letter, of each part listed here. You then edit those copies.
        </NextStep>
      ) : (
        <NextStep
          tone="wait"
          title="Waiting for an engineer to start the ECO"
          action={<BecomeEngineer />}
        >
          An engineer turns this request into a change order. Only an Engineer
          or Admin can do that.
        </NextStep>
      );
    const eco = c.linked.find((l) => l.startsWith("ECO"));
    if (c.status === "In Work")
      return (
        <NextStep
          tone="wait"
          title={
            <>
              The work continues in {eco ? <ChangeLink id={eco} /> : "an ECO"}
            </>
          }
          action={
            eco && (
              <Link to={`change-${eco}`} className="btn">
                Open {eco}
              </Link>
            )
          }
        >
          This request closes by itself when that ECO is released.
        </NextStep>
      );
    return (
      <NextStep tone="done" title="Request closed">
        {eco ? (
          <>
            Carried out by <ChangeLink id={eco} />.
          </>
        ) : (
          "Finished."
        )}
      </NextStep>
    );
  }

  if (c.status === "Draft") {
    if (!c.affected.length)
      return (
        <NextStep title="Add the parts this change touches">
          Use "Add an affected item" below. Each one gets a pending revision you
          can edit.
        </NextStep>
      );
    if (problems.length)
      return (
        <NextStep
          tone="fix"
          title={`Fix ${problems.length} problem${problems.length > 1 ? "s" : ""} before you can submit`}
          action={!eng && <BecomeEngineer />}
        >
          <ul className="problems">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          <p className="muted">
            Dates and disposition are set in the Summary below; anyone but a
            Viewer can set them. For part problems, an Engineer clicks "Edit
            Rev" next to the part, changes its lifecycle or BOM, then comes
            back. A Production product may not contain a part that is In Design
            or Obsolete.
          </p>
        </NextStep>
      );
    return (
      <NextStep
        title={
          gaps
            ? `Ready to submit. Release will wait on ${gapText}`
            : "Everything checks out. Submit for approval"
        }
        action={
          user.role !== "Viewer" ? (
            <Button
              onClick={() =>
                run(
                  "submitChange",
                  { changeId: c.id },
                  "Submitted for approval.",
                )
              }
            >
              Submit for approval
            </Button>
          ) : null
        }
      >
        <RouteSentence c={c} />{" "}
        Once submitted, the ECO is locked while they review.
        {gaps > 0 && (
          <p>
            Supplier declarations for this change have {gapText}. You can
            submit now, but release is refused until they are fixed in{" "}
            <a href="#compliance">Compliance</a>.
          </p>
        )}
        {isEco && <UnchangedNote ids={unchangedParts(s, c)} />}
      </NextStep>
    );
  }
  if (c.status === "In Review") {
    const waiting = readySteps(c);
    const mine = waiting.filter((a) => eligible(c, a, user, !window.team));
    if (mine.length)
      return (
        <NextStep
          title={`Approve or reject the ${mine.map((a) => a.role).join(" and ")} step`}
          action={
            <a
              className="btn"
              href="#approvals"
              onClick={(e) => {
                e.preventDefault();
                document
                  .getElementById("approvals")
                  ?.scrollIntoView({ behavior: "smooth" });
              }}
            >
              Go to my approval
            </a>
          }
        >
          Read the redlines and the impact first. Approve if the change is right
          for your area; reject with a reason if not.
        </NextStep>
      );
    return (
      <NextStep
        tone="wait"
        title={`Waiting for ${waiting.length} approval${waiting.length > 1 ? "s" : ""}`}
        action={
          <span className="btnrow">
            {!window.team &&
              waiting.map((a) => (
                <Button variant="outline"
                  key={a.role}
                  className="ghost"
                  onClick={() => switchTo(who(a.role))}
                >
                  Act as {who(a.role)} ({a.role})
                </Button>
              ))}
          </span>
        }
      >
        Still to sign:{" "}
        {waiting.map((a) => `${a.role} (${who(a.role)})`).join(", ")}.
      </NextStep>
    );
  }
  if (c.status === "Rejected") {
    const r = c.approvals.find((a) => a.decision === "Rejected");
    return (
      <NextStep
        tone="fix"
        title={`Rejected by ${r.by} (${r.role})`}
        action={
          eng ? (
            <Button
              onClick={() =>
                run("reviseChange", { changeId: c.id }, "Back to Draft.")
              }
            >
              Return to draft and fix
            </Button>
          ) : (
            <BecomeEngineer />
          )
        }
      >
        Their reason: "{r.comment}". Return the ECO to draft, fix what they
        asked, and submit again. Approvals start over.
      </NextStep>
    );
  }
  const moneyGate = isEco && c.status === "Approved" && financeState(s, c);
  if (moneyGate && !moneyGate.valid)
    return (
      <NextStep
        tone="wait"
        title="Approved, but the financial gate is still closed"
      >
        {moneyGate.reason} Open the Financial impact panel above. Supply Chain
        or an Admin reads the exposure, writes how it will be handled and signs.
        Then an Engineer can release.
      </NextStep>
    );
  if (isEco && c.status === "Approved" && gaps)
    return (
      <NextStep tone="wait" title={`Approved, but ${gapText} block release`}>
        Open <a href="#compliance">Compliance</a>, choose the assembly, and add
        or review the supplier declaration for each part in the Compliance gate
        below. Then an Engineer can release.
      </NextStep>
    );
  if (c.status === "Approved")
    return eng ? (
      <NextStep
        title="All reviews approved. Release it"
        action={
          <Button
            className="go"
            disabled={problems.length > 0}
            onClick={() => {
              const same = unchangedParts(s, c);
              askConfirm({
                title: `Release ${c.id}?`,
                body:
                  `${c.affected.length} part${c.affected.length > 1 ? "s" : ""} move to a new revision and the plan switches on ${shortDate(c.effectiveDate + "T12:00:00")}. A release cannot be undone. A later correction needs a new change order.` +
                  pastDates(s, c).map((x) => " Note: " + x).join("") +
                  (same.length
                    ? ` Note: ${same.join(", ")} ${same.length > 1 ? "have" : "has"} no differences and will still get a new revision letter.`
                    : ""),
                confirmLabel: "Release " + c.id,
                tone: "danger",
                onConfirm: () => {
                  justReleased = c.id;
                  const ok = run(
                    "releaseChange",
                    { changeId: c.id },
                    c.effectiveDate > todayIso()
                      ? `${c.id} released. Builds switch on ${shortDate(c.effectiveDate + "T12:00:00")}.`
                      : `${c.id} released. New revisions are in use.`,
                  );
                  if (!ok) justReleased = null;
                },
              });
            }}
          >
            Release {c.id}
          </Button>
        }
      >
        Every affected part gets its new revision released and locked at the same
        moment. The current revisions stay in use until the effective date,{" "}
        {shortDate(c.effectiveDate + "T12:00:00")}. Builds from that day on use the
        new ones.
        <UnchangedNote ids={unchangedParts(s, c)} />
      </NextStep>
    ) : (
      <NextStep
        tone="wait"
        title="Approved. Waiting for an engineer to release it"
        action={<BecomeEngineer />}
      >
        Only an Engineer or Admin can release.
      </NextStep>
    );
  return (
    <NextStep tone="done" title={`Released on ${shortDate(c.releasedAt)}`}>
      {c.affected
        .map((a) =>
          c.effectiveDate > todayIso()
            ? `${a.itemId} moves to Rev ${a.toRev} on ${shortDate(c.effectiveDate + "T12:00:00")}`
            : `${a.itemId} is now Rev ${a.toRev}`,
        )
        .join(", ")}
      .{" "}
      {c.linked.length ? `${c.linked.join(", ")} closed.` : ""}
      <p>
        <b>The record changed. Stock and open orders did not.</b>{" "}
        {c.effectiveDate ? (
          <>
            Purchasing and the factory cut in on{" "}
            {shortDate(c.effectiveDate + "T12:00:00")}.
          </>
        ) : null}{" "}
        Old stock: {(c.disposition || "not stated").toLowerCase()}.
        {faulty.length > 0 && <> {faulty.join(", ")} {faulty.length === 1 ? "is" : "are"} faulty, so the service spares are scrapped too.</>}
      </p>
    </NextStep>
  );
}

function CancelButton({ c }) {
  const { run } = useStore();
  const [sure, setSure] = useState(false);
  if (!sure)
    return (
      <Button variant="outline" className="ghost" onClick={() => setSure(true)}>
        Cancel change
      </Button>
    );
  return (
    <span className="confirm">
      Cancel {c.id}? Pending revisions are discarded.{" "}
      <Button size="sm"
        className="danger small"
        onClick={() =>
          run("cancelChange", { changeId: c.id }, `${c.id} cancelled.`)
        }
      >
        Yes, cancel
      </Button>{" "}
      <Button variant="outline" size="sm" className="ghost small" onClick={() => setSure(false)}>
        Keep
      </Button>
    </span>
  );
}

function Approvals({ c }) {
  const [proof, sign] = useState("");
  const { s, user, run } = useStore();
  const [comment, setComment] = useState("");
  const [reason, setReason] = useState("");
  const [ticks, setTicks] = useState([false, false, false]);
  const checks = [
    <>
      I checked <Term k="Where-used">where-used</Term> for products this change
      missed.
    </>,
    <>
      The <Term k="Disposition">disposition</Term> ("{c.disposition}") fits the
      stock we hold.
    </>,
    <>
      The <Term k="Effective date">effective date</Term> (
      {shortDate(c.effectiveDate + "T12:00:00")}) leaves time for the new part's
      lead time.
    </>,
  ];
  return (
    <>
    <ul className="approvals sig-block" aria-label="Signatures">
      {c.approvals.map((a) => {
        const mine = eligible(c, a, user, !window.team);
        return (
          <li
            key={a.role}
            className={
              (a.decision === "Approved"
                ? "ok"
                : a.decision === "Rejected"
                  ? "bad"
                  : "wait") + (mine ? " is-mine" : "")
            }
          >
            <div className="sig-grid">
              <div className="sig-f sig-role">
                <span className="sig-l">Role</span>
                <b>{a.role}</b>
              </div>
              <div className="sig-f sig-state">
                <span className="sig-l">State</span>
                <span className="sig-v">
                  <span className="ap-icon">
                    <Icon
                      name={
                        a.decision === "Approved"
                          ? "check"
                          : a.decision === "Rejected"
                            ? "x"
                            : "clock"
                      }
                      size={16}
                    />
                  </span>
                  {a.decision || "Waiting"}
                </span>
              </div>
              <div className="sig-f sig-name">
                <span className="sig-l">{a.decision ? "Signed by" : "Assigned to"}</span>
                <span className="sig-v sig-hand">
                  {a.decision
                    ? a.by
                    : (a.assignee &&
                        s.users.find((u) => u.id === a.assignee)?.name) ||
                      "Any " + a.role + " reviewer"}
                </span>
              </div>
              <div className="sig-f sig-date">
                <span className="sig-l">Date</span>
                <span className="sig-v">
                  {a.decision && a.at ? shortDate(a.at) : <span className="sig-blank">Not signed</span>}
                </span>
              </div>
            </div>
            {a.comment && <p className="sig-note">"{a.comment}"</p>}
            {a.override && (
              <p className="sig-note">
                <b>Emergency override.</b> {a.override.conflict} Reason given: "{a.override.reason}"
              </p>
            )}
            {mine && (
              <p className="sig-note sig-yours">Your signature is due here. Sign below.</p>
            )}
            {!mine && !a.decision && c.status === "In Review" && (
              <p className="muted small sig-note">
                {readySteps(c).includes(a)
                  ? "Awaiting assigned reviewer"
                  : "Waiting for prior approval"}
              </p>
            )}
          </li>
        );
      })}
    </ul>
      {c.approvals.map((a) => {
        const mine = eligible(c, a, user, !window.team);
        if (!mine) return null;
        const review =
          a.role === "Supply Chain" &&
          c.type === "ECO" &&
          canSignImpact(s, user)
            ? assess(s, c.id)
            : null;
        const gate = review && financeState(s, c, review);
        const combined = gate?.required && !gate.valid;
        const conflict = dutyConflict(c, user, a.role);
        return (
          <section key={a.role} className="sig-act" aria-label={`Sign as ${a.role}`}>
            <h3 className="sig-act-h">Sign as {a.role}</h3>
            {mine && a.role === "Supply Chain" && (
              <fieldset className="sc-check">
                <legend>Before you sign, as the planner</legend>
                {combined && (
                  <div className="review-note">
                    <b>Financial sign-off · {review.date}</b>
                    <p>
                      {money(review.totals.exposure)} exposed, including{" "}
                      {money(review.totals.stranded)} stranded stock,{" "}
                      {money(review.totals.committed)} open orders and{" "}
                      {money(review.totals.rework)} rework. New buys{" "}
                      {money(review.totals.newBuys)} · Avoided buys{" "}
                      {money(review.totals.avoided)}.
                    </p>
                    Describe how you will handle the stock and orders. Your
                    comment and signature cover both decisions.
                  </div>
                )}
                {checks.map((label, i) => (
                  <label key={i}>
                    <input
                      type="checkbox"
                      checked={ticks[i]}
                      onChange={() =>
                        setTicks(ticks.map((v, j) => (j === i ? !v : v)))
                      }
                    />{" "}
                    <span>{label}</span>
                  </label>
                ))}
                <small>
                  Tick all three and write what you found. Approve stays off
                  until you do. If where-used shows a product nobody listed, say
                  so in the comment and raise a new ECR for it.
                </small>
              </fieldset>
            )}
            {conflict && (
              <div className="review-note">
                <b>{conflict}</b>
                {user.role === "Admin" ? (
                  <label className="field">
                    <span>
                      In an emergency an Admin can continue. The reason stays with the signature and in
                      the audit trail.
                    </span>
                    <input
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="Why nobody else can sign (at least 10 characters)"
                      aria-label="Emergency override reason"
                    />
                  </label>
                ) : (
                  <p className="muted">You can still reject it with a reason.</p>
                )}
              </div>
            )}
            {mine && (
              <div className="ap-act">
                <input
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder={
                    a.role === "Supply Chain"
                      ? "What you checked and found (required)"
                      : "Comment (required to reject)"
                  }
                  aria-label="Approval comment"
                />
                {window.team?.sso && (
                  <a href="/signin">
                    Refresh company sign-in before signing (5 minutes)
                  </a>
                )}
                {window.team && !window.team.sso && (
                  <label>
                    Confirm with your access code
                    <input
                      type="password"
                      autoComplete="off"
                      value={proof}
                      onChange={(e) => sign(e.target.value)}
                    />
                  </label>
                )}
                <Button
                  className="go"
                  disabled={
                    (a.role === "Supply Chain" &&
                      (!ticks.every(Boolean) || !comment.trim())) ||
                    (!!conflict && (user.role !== "Admin" || reason.trim().length < 10))
                  }
                  onClick={() => {
                    if (
                      run(
                        "decide",
                        {
                          changeId: c.id,
                          role: a.role,
                          decision: "Approved",
                          checklist: ticks,
                          ...(conflict ? { override: reason } : {}),
                          ...(combined
                            ? {
                                reviewedImpact: {
                                  date: review.date,
                                  totals: review.totals,
                                },
                              }
                            : {}),
                          comment,
                        },
                        combined
                          ? "Supply Chain approved and financial impact signed."
                          : `${a.role} approved.`,
                        proof,
                      )
                    )
                      setComment("");
                    sign("");
                  }}
                >
                  {combined ? "Approve and sign financial impact" : "Approve"}
                </Button>
                <Button
                  className="danger"
                  onClick={() => {
                    if (
                      run(
                        "decide",
                        {
                          changeId: c.id,
                          role: a.role,
                          decision: "Rejected",
                          comment,
                        },
                        `${a.role} rejected.`,
                        proof,
                      )
                    )
                      setComment("");
                    sign("");
                  }}
                >
                  Reject
                </Button>
              </div>
            )}
          </section>
        );
      })}
      <UnsavedGuard dirty={!!proof || !!comment || !!reason || ticks.some(Boolean)} what="this approval" />
    </>
  );
}

function Impact({ c }) {
  const { s } = useStore();
  const tops = [
    ...new Set(c.affected.flatMap((a) => topAssembliesUsing(s, a.itemId))),
  ].filter((t) => !c.affected.some((a) => a.itemId === t));
  if (!tops.length)
    return <Empty>No higher-level products use these items.</Empty>;
  return (
    <ul className="list">
      {tops.map((t) => (
        <li key={t}>
          <ItemLink id={t} /> {currentRev(s, t)?.description}{" "}
          <Lifecycle value={currentRev(s, t)?.lifecycle} />
        </li>
      ))}
    </ul>
  );
}

function Comments({ c }) {
  const { user, run } = useStore();
  const [text, setText] = useState("");
  return (
    <>
      {c.comments.length ? (
        <ul className="comments">
          {c.comments.map((m, i) => (
            <li key={i}>
              <b>{m.by}</b> <span className="muted">{shortDate(m.at)}</span>
              <p>{m.text}</p>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No comments yet.</Empty>
      )}
      {user.role !== "Viewer" && (
        <form
          className="inline"
          onSubmit={(e) => {
            e.preventDefault();
            if (run("addComment", { changeId: c.id, text })) setText("");
          }}
        >
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Add a comment"
            aria-label="Comment"
          />
          <Button variant="outline" className="ghost">Post</Button>
        </form>
      )}
      <UnsavedGuard dirty={!!text.trim()} what="this comment" />
    </>
  );
}

function SuggestedItems({ c }) {
  const { s, user, run } = useStore();
  const rows = useMemo(() => missingUses(s, c), [s, c]);
  if (!rows.length) return null;
  return (
    <div className="review-note">
      <b>Other assemblies using retiring parts</b>
      <p className="muted">
        Check direct uses first. Higher assemblies may only need an impact
        review. Adding an item opens its pending revision.
      </p>
      {rows.map((r) => (
        <div key={r.id} className="review-row">
          <div>
            <ItemLink id={r.id} /> {currentRev(s, r.id)?.description}
            <div className="muted">
              {r.direct ? "Direct use" : "Higher assembly"} ·{" "}
              {[...r.uses].join(", ")}
            </div>
          </div>
          {r.busy ? (
            <ChangeLink id={r.busy} />
          ) : (
            canEdit(user) && (
              <Button variant="outline" size="sm"
                className="ghost small"
                onClick={() =>
                  run(
                    "addAffected",
                    { changeId: c.id, itemId: r.id },
                    "Added " + r.id + " to this ECO.",
                  )
                }
              >
                Add {r.id}
              </Button>
            )
          )}
        </div>
      ))}
    </div>
  );
}

function Cutover({ c, edit, save }) {
  const { s, user } = useStore();
  const r = useMemo(() => runout(s, c), [s, c]);
  if (!r) return null;
  return (
    <div className="review-note">
      <b>Stock run-out</b>
      {r.message ? (
        <p className="muted">{r.message}</p>
      ) : (
        <>
          <p>
            <ItemLink id={r.id} />{r.plant && " at " + plantName(s, r.plant)}{" "}
            {r.surplus
              ? "has more stock than the build plan uses. The earliest date that strands the least is shown in bold."
              : r.short
                ? "has " +
                  r.left +
                  " free before the next build, too few to cover it."
                : "is down to its safety stock and service reserve after the preceding build."}{" "}
            {r.late ? "Stock points to a cutover on" : "Suggested cutover"} <strong>{r.date}</strong>.
          </p>
          {r.late && (
            <div className="note bad" role="status">
              <b>The new parts cannot be there in time for {r.date}.</b>
              <ul>
                {r.late.map((x) => (
                  <li key={x.id + x.plant}>
                    <ItemLink id={x.id} />{x.plant && " at " + plantName(s, x.plant)} is needed on hand by {x.shortOn}. It takes{" "}
                    {x.leadTimeWeeks} weeks, so the last day to order was {x.orderBy}. Ordered today, it arrives {x.arrives}.
                  </li>
                ))}
              </ul>
              {r.inTime
                ? `From ${r.inTime} they can be there in time, but more builds then use the old part. Check that it can still be bought.`
                : "No later start date inside the build plan solves this. Rush the order or move the build."}
            </div>
          )}
          <small>
            Uses future builds and dated receipts. Check undated orders before applying.
          </small>
          {can(s, user, "costs") && (
            <div tabIndex={0} role="group" aria-label="Scrollable table" className="gridscroll">
              <table>
                <thead>
                  <tr>
                    <th>Cutover</th>
                    <th>Stranded</th>
                    <th>Exposure</th>
                    <th>New buys</th>
                  </tr>
                </thead>
                <tbody>
                  {r.options.map((x) => (
                    <tr key={x.date}>
                      <td>
                        {x.date === r.date ? <b>{x.date}</b> : x.date}
                        {x.date === c.effectiveDate ? " · current" : ""}
                        {x.date === r.inTime ? " · new parts arrive in time" : ""}
                      </td>
                      <td>{money(x.stranded)}</td>
                      <td>{money(x.exposure)}</td>
                      <td>{money(x.newBuys)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {edit && (
            <Button variant="outline" size="sm"
              className="ghost small"
              disabled={c.effectiveDate === r.date}
              onClick={() => save({ effectiveDate: r.date })}
            >
              {c.effectiveDate === r.date
                ? "Suggested date applied"
                : "Use " + r.date}
            </Button>
          )}
          {edit && r.inTime && c.effectiveDate !== r.inTime && (
            <Button variant="outline" size="sm" className="ghost small" onClick={() => save({ effectiveDate: r.inTime })}>
              Use {r.inTime}
            </Button>
          )}
        </>
      )}
    </div>
  );
}

function jump(event) {
  event.preventDefault();
  const target = document.getElementById(event.currentTarget.hash.slice(1));
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "start" });
}
