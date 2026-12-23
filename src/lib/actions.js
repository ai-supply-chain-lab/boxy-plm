import { previewItems } from "./migrate.js";
import { visible,can, canSignImpact } from "./access.js";
import { assess, financeOps } from "./finance.js";
import { route, eligible, valuation } from "./flow.js";
import { similarItems, scopeOf, remember, carry, stampDeadlines, afterRelease } from "./followup.js";
import { guard, operations } from "./operations.js";
import { checkTree, packet, amlOf, avlOf, touch, dutyConflict, LIFECYCLES } from "./rules.js";
import { validDate, confirmPlaced } from "./exchange.js";
import { settleOrders } from "./plants.js";
import { faultyProblems, setFaulty } from "./faulty.js";
import { sourceGate, stageSource, applySourceEdits, linkSource, unlinkSource } from "./sourceControl.js";
import { checkAttrs, setChangeFields, carryFields, fieldProblems } from "./fields.js";
// State changes. Each action takes (state, user, payload), works on a copy and returns
// { state, error, result }. Rules live in rules.js; this file only applies them.
import {
  APPROVAL_ROUTE,
  nextNumber,
  nextRev,
  currentRev,
  releasedRev,
  workingRev,
  pendingRev,
  revById,
  isEditableRev,
  bomOf,
  releaseProblems,
  approvalState,
  canEdit,
  canApproveAs,
  changeById,
  itemById,
} from "./rules.js";

const now = () => new Date().toISOString();
const clone = (s) =>
  typeof structuredClone === "function"
    ? structuredClone(s)
    : JSON.parse(JSON.stringify(s));

class ActionError extends Error {}
const fail = (msg) => {
  throw new ActionError(msg);
};

function log(s, user, action, target, detail = "") {
  s.seq.misc += 1;
  s.audit.unshift({
    id: `e${s.seq.misc}`,
    at: now(),
    userId: user?.id,
    user: user?.name || "System",
    action,
    target,
    detail,
  });
}

const needEdit = (user) => {
  if (!canEdit(user))
    fail(
      "Your role cannot make changes. Switch to an Engineer or Admin in the top bar.",
    );
};
const MIN_REASON = 10;
/** An effective date is either blank or a real calendar date. */
const checkDate = (date) => {
  if (date && !validDate(date)) fail("Enter a real effective date as YYYY-MM-DD.");
};
/** Values every revision must hold, wherever the edit came from. */
const checkRevPatch = (s, r, patch) => {
  if ("lifecycle" in patch) {
    if (!LIFECYCLES.includes(patch.lifecycle))
      fail("Choose a lifecycle: " + LIFECYCLES.join(", ") + ".");
    const was = releasedRev(s, r.itemId)?.lifecycle,
      from = LIFECYCLES.indexOf(was),
      to = LIFECYCLES.indexOf(patch.lifecycle);
    // a part can come back from Not for New Design, but never from Obsolete or to an earlier design stage
    const revived = was === "Not for New Design" && patch.lifecycle === "Production";
    if (was && to < from && !revived)
      fail(`${r.itemId} is released as ${was}. It cannot go back to ${patch.lifecycle}.`);
  }
  if ("uom" in patch && !String(patch.uom || "").trim()) fail("Enter a unit of measure, such as ea.");
  for (const [k, label] of [["cost", "Unit cost"], ["leadTimeWeeks", "Lead time"]])
    if (k in patch && patch[k] !== "" && !(Number(patch[k]) >= 0))
      fail(label + " must be zero or more.");
};
const editableRev = (s, revId) => {
  const r = revById(s, revId);
  if (!isEditableRev(r))
    fail(
      "This revision is released and locked. Add the item to an ECO to change it.",
    );
  if (r.status === "Pending" && changeById(s, r.ecoId)?.status !== "Draft")
    fail("Review locked. Recall the ECO before editing.");
  return r;
};

import { control, today } from "./controls.js";
const handlers = {
  control(s, u, p) {
    return control(s, u, p, fail, log);
  },
  operation(s, u, p) {
    return operations(s, u, p, fail, log, handlers);
  },
  setUser(s, _u, { userId }) {
    s.currentUserId = userId;
  },

  createItem(
    s,
    user,
    {
      category,
      description,
      uom = "ea",
      cost = 0,
      leadTimeWeeks = 0,
      attrs = {},
    },
  ) {
    needEdit(user);
    if (!description?.trim()) fail("Description is required.");
    if (!String(uom || "").trim()) fail("Enter a unit of measure, such as ea.");
    const twin = similarItems(s, description, category).find((x) => x.score >= 0.85);
    if (twin && !arguments[2].allowDuplicate)
      fail(
        "This looks like " + twin.id + " (" + twin.description + "). Reuse it, or tick Create anyway if it is a different part.",
      );
    attrs = checkAttrs(s, category, {}, attrs, fail);
    const number = nextNumber(s.items, category);
    s.items.push({
      id: number,
      number,
      category,
      owner: user.name,
      createdAt: now(),
    });
    s.revisions.push({
      id: `r${s.seq.rev++}`,
      itemId: number,
      rev: "A",
      description: description.trim(),
      lifecycle: "In Design",
      cost: Number(cost) || 0,
      uom,
      leadTimeWeeks: Number(leadTimeWeeks) || 0,
      attrs,
      status: "Working",
      ecoId: null,
      releasedAt: null,
      releasedBy: null,
    });
    log(s, user, "Created item", number, description);
    return number;
  },

  /** One-time move-in of parts from another system. Admin only. Parts already in the library are left alone. */
  importItems(s, user, { rows = [], source = "file", defaultCategory, fillUnknown }) {
    if (user?.role !== "Admin") fail("Only an Admin can import parts.");
    if (!Array.isArray(rows) || !rows.length) fail("There are no rows to import.");
    if (rows.length > 20000) fail("Import at most 20,000 parts at a time.");
    const table = { headers: ["number", "description", "category", "rev", "lifecycle", "cost", "uom", "leadTimeWeeks"], rows: rows.map((r) => [r.number, r.description, r.category, r.rev, r.lifecycle, r.cost, r.uom, r.leadTimeWeeks]) };
    const check = previewItems(s, table, { number: 0, description: 1, category: 2, rev: 3, lifecycle: 4, cost: 5, uom: 6, leadTimeWeeks: 7 }, { defaultCategory, fillUnknown });
    const bad = check.rows.filter((r) => r.status === "error");
    if (bad.length) fail("Row " + bad[0].line + ": " + bad[0].problems[0] + ". Fix the file and check again.");
    let made = 0;
    for (const r of check.rows) {
      if (r.status !== "new") continue;
      const it = r.item;
      s.items.push({ id: it.number, number: it.number, category: it.category, owner: user.name, createdAt: now() });
      s.revisions.push({
        id: `r${s.seq.rev++}`,
        itemId: it.number,
        rev: it.rev,
        description: it.description,
        lifecycle: it.lifecycle,
        cost: it.cost,
        uom: it.uom,
        leadTimeWeeks: it.leadTimeWeeks,
        attrs: {},
        status: "Released",
        ecoId: null,
        releasedAt: now(),
        releasedBy: user.name,
      });
      made++;
    }
    log(s, user, "Imported parts", source, made + " new, " + check.summary.exists + " already there");
    return { created: made, skipped: check.summary.exists };
  },

  updateRev(s, user, { revId, patch }) {
    needEdit(user);
    const r = editableRev(s, revId);
    if (patch.attrs) patch = { ...patch, attrs: checkAttrs(s, itemById(s, r.itemId)?.category, r.attrs, patch.attrs, fail) };
    const allowed = [
      "description",
      "lifecycle",
      "cost",
      "uom",
      "leadTimeWeeks",
      "attrs",
    ];
    checkRevPatch(s, r, patch);
    for (const k of Object.keys(patch))
      if (allowed.includes(k))
        r[k] =
          k === "cost" || k === "leadTimeWeeks"
            ? Number(patch[k]) || 0
            : patch[k];
    log(
      s,
      user,
      "Edited",
      `${r.itemId} Rev ${r.rev}`,
      Object.keys(patch).join(", "),
    );
  },

  importLines(s, user, { revId, lines, merge = false }) {
    if(!can(s,user,"cad"))fail("CAD import permission required.")
    if (!lines?.length) fail("Paste at least one BOM line.");
    if (new Set(lines.map((x) => x.childItemId)).size !== lines.length)
      fail("Duplicate BOM rows.");
    for (const line of lines) {
      if(!visible(s,user,line.childItemId))fail("Restricted BOM part.")
      const current=currentRev(s,line.childItemId)?.rev
      if(line.cadRevision&&line.cadRevision!==current){
        if(!current||line.useRevision!==current)fail("Resolve the CAD revision conflict for "+line.childItemId)
        log(s,user,"CAD revision resolved",revId,line.childItemId+" · CAD "+line.cadRevision+" → PLM "+current)
      }
      const old = bomOf(s, revId).find(
        (l) => l.childItemId === line.childItemId,
      );
      if (merge && old)
        handlers.updateBomLine(s, user, {
          lineId: old.id,
          patch: { qty: line.qty, refDes: line.refDes },
        });
      else handlers.addBomLine(s, user, { ...line, revId });
    }
  },
  addBomLine(s, user, { revId, childItemId, qty = 1, refDes = "" }) {
    needEdit(user);
    const r = editableRev(s, revId);
    if (!itemById(s, childItemId)) fail(`Unknown part ${childItemId}.`);
    if (childItemId === r.itemId) fail("An item cannot contain itself.");
    // block cycles: the child must not already use the parent anywhere below it
    const usesParent = (id, seen = new Set()) => {
      if (id === r.itemId) return true;
      if (seen.has(id)) return false;
      seen.add(id);
      // include a release that is still waiting for its date
      return [...new Set([currentRev(s, id), releasedRev(s, id)])]
        .filter(Boolean)
        .some((cr) => bomOf(s, cr.id).some((l) => usesParent(l.childItemId, seen)));
    };
    if (usesParent(childItemId))
      fail(
        `${childItemId} already contains ${r.itemId}, so this would make a loop.`,
      );
    const existing = bomOf(s, revId);
    if (existing.some((l) => l.childItemId === childItemId))
      fail(
        `${childItemId} is already on this BOM. Change its quantity instead.`,
      );
    const find = (existing.at(-1)?.find || 0) + 10;
    s.bomLines.push({
      id: `l${s.seq.line++}`,
      parentRevId: revId,
      childItemId,
      qty: Number(qty) || 0,
      refDes,
      find,
    });
    checkTree(s, r, fail);
    log(
      s,
      user,
      "BOM line added",
      `${r.itemId} Rev ${r.rev}`,
      `${childItemId} x ${qty}`,
    );
  },

  updateBomLine(s, user, { lineId, patch }) {
    needEdit(user);
    const l =
      s.bomLines.find((x) => x.id === lineId) || fail("Line not found.");
    const r = editableRev(s, l.parentRevId);
    if ("qty" in patch) l.qty = Math.max(0, Number(patch.qty) || 0);
    if ("refDes" in patch) l.refDes = patch.refDes;
    if ("childItemId" in patch) {
      if (!itemById(s, patch.childItemId))
        fail(`Unknown part ${patch.childItemId}.`);
      l.childItemId = patch.childItemId;
    }
    checkTree(s, r, fail);
    log(s, user, "BOM line edited", `${r.itemId} Rev ${r.rev}`, l.childItemId);
  },

  removeBomLine(s, user, { lineId }) {
    needEdit(user);
    const l =
      s.bomLines.find((x) => x.id === lineId) || fail("Line not found.");
    const r = editableRev(s, l.parentRevId);
    s.bomLines = s.bomLines.filter((x) => x.id !== lineId);
    checkTree(s, r, fail);
    log(s, user, "BOM line removed", `${r.itemId} Rev ${r.rev}`, l.childItemId);
  },

  createChange(
    s,
    user,
    {
      type,
      title,
      reason,
      priority,
      description,
      disposition = "",
      effectiveDate = "",
      affectedItemIds = [],
      linked = [],
    },
  ) {
    if (!user || user.role === "Viewer") fail("Viewers cannot raise changes.");
    if (!title?.trim()) fail("Title is required.");
    checkDate(effectiveDate);
    const id =
      type === "ECO"
        ? `ECO-${String(s.seq.eco++).padStart(4, "0")}`
        : `ECR-${String(s.seq.ecr++).padStart(4, "0")}`;
    const c = {
      id,
      type,
      title: title.trim(),
      reason,
      priority,
      status: "Draft",
      description,
      disposition,
      effectiveDate,
      createdBy: user.name,
      createdById: user.id,
      createdAt: now(),
      linked: [...linked],
      affected: [],
      approvals: [],
      comments: [],
    };
    s.changes.unshift(c);
    log(s, user, "Created", id, c.title);
    for (const itemId of affectedItemIds)
      handlers.addAffected(s, user, { changeId: id, itemId }, true);
    for (const l of linked) {
      const o = changeById(s, l);
      if (o && !o.linked.includes(id)) o.linked.push(id);
    }
    return id;
  },

  updateChange(s, user, { changeId, patch }) {
    const c = changeById(s, changeId) || fail("Change not found.");
    if (c.status !== "Draft") fail("Only a Draft change can be edited.");
    if (!user || user.role === "Viewer") fail("Viewers cannot edit changes.");
    const mine = c.createdById ? c.createdById === user.id : c.createdBy === user.name;
    const planned = Object.keys(patch).every((k) => ["effectiveDate", "disposition", "faulty"].includes(k));
    if (!mine && !canEdit(user) && !(user.approvalRole === "Supply Chain" && planned))
      fail(
        "Only the author, an Engineer or an Admin can edit this change. Supply Chain can set its effective date, disposition and faulty parts.",
      );
    if ("effectiveDate" in patch) checkDate(patch.effectiveDate);
    for (const k of [
      "title",
      "reason",
      "priority",
      "description",
      "disposition",
      "effectiveDate",
    ])
      if (k in patch) c[k] = patch[k];
    if ("faulty" in patch) log(s, user, "Faulty part answer", c.id, setFaulty(s, c, patch.faulty, fail));
    if ("custom" in patch) setChangeFields(s, c, patch.custom, fail);
  },

  addAffected(s, user, { changeId, itemId }, quiet) {
    const c = changeById(s, changeId) || fail("Change not found.");
    if (c.status !== "Draft")
      fail("Affected items can only change while the change is a Draft.");
    if (!itemById(s, itemId)) fail(`Unknown part ${itemId}.`);
    if (c.affected.some((a) => a.itemId === itemId))
      fail(`${itemId} is already on ${c.id}.`);
    if (c.type === "ECR") {
      c.affected.push({ itemId });
      if (!quiet) log(s, user, "Affected item added", c.id, itemId);
      return;
    }
    needEdit(user);
    const p = pendingRev(s, itemId);
    if (p)
      fail(
        `${itemId} already has pending Rev ${p.rev} on ${p.ecoId}. Finish that change first.`,
      );
    const w = workingRev(s, itemId);
    if (w) {
      w.status = "Pending";
      w.ecoId = c.id;
      c.affected.push({ itemId, fromRev: null, toRev: w.rev });
    } else {
      const rel =
        releasedRev(s, itemId) || fail(`${itemId} has no revision to change.`);
      const nr = {
        ...rel,
        attrs: { ...rel.attrs },
        id: `r${s.seq.rev++}`,
        rev: nextRev(rel.rev, s.revisionScheme),
        status: "Pending",
        ecoId: c.id,
        releasedAt: null,
        releasedBy: null,
      };
      s.revisions.push(nr);
      for (const l of bomOf(s, rel.id))
        s.bomLines.push({ ...l, id: `l${s.seq.line++}`, parentRevId: nr.id });
      for (const f of s.files.filter(
        (x) =>
          x.ownerType === "revision" && x.ownerId === rel.id && !x.supersededBy,
      )) {
        s.seq.misc += 1;
        s.files.push({
          ...f,
          previous: null,
          version: 1,
          id: `f${s.seq.misc}`,
          ownerId: nr.id,
        });
      }
      c.affected.push({ itemId, fromRev: rel.rev, toRev: nr.rev });
    }
    if (!quiet) log(s, user, "Affected item added", c.id, itemId);
  },

  removeAffected(s, user, { changeId, itemId }) {
    const c = changeById(s, changeId) || fail("Change not found.");
    if (c.status !== "Draft")
      fail("Affected items can only change while the change is a Draft.");
    const a =
      c.affected.find((x) => x.itemId === itemId) ||
      fail("Not on this change.");
    if (c.type === "ECO") {
      needEdit(user);
      const r = s.revisions.find(
        (x) =>
          x.itemId === itemId && x.ecoId === c.id && x.status === "Pending",
      );
      if (r && a.fromRev === null) {
        r.status = "Working";
        r.ecoId = null;
      } else if (r) {
        s.revisions = s.revisions.filter((x) => x.id !== r.id);
        s.bomLines = s.bomLines.filter((l) => l.parentRevId !== r.id);
        s.files = s.files.filter(
          (f) => !(f.ownerType === "revision" && f.ownerId === r.id),
        );
      }
    }
    c.affected = c.affected.filter((x) => x.itemId !== itemId);
    if (c.sourceEdits) c.sourceEdits = c.sourceEdits.filter((e) => e.itemId !== itemId);
    log(s, user, "Affected item removed", c.id, itemId);
  },

  createEcoFromEcr(s, user, { ecrId }) {
    needEdit(user);
    const r = changeById(s, ecrId) || fail("ECR not found.");
    if (r.type !== "ECR") fail("Pick an ECR.");
    if (r.status !== "Submitted")
      fail("Submit the ECR before turning it into an ECO.");
    const id = handlers.createChange(s, user, {
      type: "ECO",
      title: r.title,
      reason: r.reason,
      priority: r.priority,
      description: r.description,
      disposition: "Use up existing stock",
      linked: [ecrId],
    });
    carryFields(s, r, changeById(s, id));
    // carry over affected items that can be revised now
    for (const a of r.affected) {
      handlers.addAffected(s, user, { changeId: id, itemId: a.itemId }, true);
    }
    r.status = "In Work";
    // Starting the work is the decision to accept it, so the record always shows who made it.
    if (!r.triage) {
      r.triage = { decision: "Accepted", by: user.name, at: now() };
      log(s, user, "Request triaged", r.id, "Accepted by creating " + id);
    }
    return id;
  },

  submitChange(s, user, { changeId }) {
    const c = changeById(s, changeId) || fail("Change not found.");
    if (c.status !== "Draft") fail("Only a Draft can be submitted.");
    if (!user || user.role === "Viewer") fail("Viewers cannot submit.");
    if (!c.affected.length) fail("Add at least one affected item first.");
    const unanswered = [...fieldProblems(s, c), ...faultyProblems(s, c)];
    if (unanswered.length) fail(`Fix these before submitting: ${unanswered.join(" ")}`);
    const { rule, cost } = route(s, c);
    delete c.routing;
    if (rule) {
      if (c.type === "ECO") {
        const problems = releaseProblems(s, c);
        if (problems.length) fail(problems.join(" "));
      }
      c.routing = { ...rule, cost };
      c.first = null;
      c.status = "In Review";
      c.due = new Date(Date.parse(today()) + rule.days * 86400000)
        .toISOString()
        .slice(0, 10);
      c.approvals = rule.steps.map((a) => ({ ...a, decision: null }));
      const kept = carry(s, c);
      if (approvalState(c) === "approved")
        c.status = c.type === "ECR" ? "Submitted" : "Approved";
      stampDeadlines(s, c);
      log(s, user, "Submitted for approval", c.id, rule.id + " · " + rule.mode + (kept.length ? " · kept " + kept.join(", ") : ""));
      return;
    }
    if (c.type === "ECR") {
      c.status = "Submitted";
      log(s, user, "Submitted", c.id, c.title);
      return;
    }
    const policy = s.reviewPolicy;
    if (
      policy &&
      (policy.priority === "All" || policy.priority === c.priority)
    ) {
      c.first = policy.first;
      c.due = new Date(Date.parse(today()) + policy.days * 86400000)
        .toISOString()
        .slice(0, 10);
    }
    const problems = releaseProblems(s, c);
    if (problems.length)
      fail(`Fix these before submitting: ${problems.join(" ")}`);
    c.status = "In Review";
    // Fast-track: Quality reviews after release instead of before. The financial gate stays.
    const roles = c.urgent
      ? APPROVAL_ROUTE.filter((r) => r !== "Quality")
      : APPROVAL_ROUTE;
    c.approvals = roles.map((role) => ({ role, decision: null }));
    const kept = carry(s, c);
    if (approvalState(c) === "approved") c.status = "Approved";
    stampDeadlines(s, c);
    log(s, user, "Submitted for approval", c.id, roles.join(", ") + (c.urgent ? " · fast-track" : "") + (kept.length ? " · kept " + kept.join(", ") : ""));
  },

  decide(
    s,
    user,
    { changeId, role, decision, comment = "", reviewedImpact, checklist, override = "" },
  ) {
    const c = changeById(s, changeId) || fail("Change not found.");
    if (c.status !== "In Review")
      fail("This change is not waiting for approval.");
    if (!canApproveAs(user, role))
      fail(
        `Only the ${role} approver (or an Admin) can sign this step. Switch user in the top bar.`,
      );
    const step =
      c.approvals.find((a) => a.role === role) || fail("No such step.");
    if (step.decision)
      fail(`${role} already ${step.decision.toLowerCase()} this change.`);
    if (!eligible(c, step, user, true))
      fail("Only the assigned approver may sign the current step.");
    const conflict = decision === "Approved" ? dutyConflict(c, user, role) : "";
    if (conflict) {
      if (user.role !== "Admin") fail(conflict);
      if (String(override).trim().length < MIN_REASON)
        fail(conflict + " In an emergency an Admin can continue by giving a reason of at least 10 characters.");
      step.override = { reason: String(override).trim(), conflict };
      log(s, user, "Emergency override", c.id, role + ": " + step.override.reason);
    }
    if (decision === "Rejected" && !comment.trim())
      fail("Say why you are rejecting, so the author knows what to fix.");
    if (reviewedImpact !== undefined) {
      if (
        c.type !== "ECO" ||
        role !== "Supply Chain" ||
        decision !== "Approved"
      )
        fail(
          "Only an ECO Supply Chain approval can include financial sign-off.",
        );
      if (!canSignImpact(s, user))
        fail("Full cost access and financial signing permission are required.");
      if (
        !Array.isArray(checklist) ||
        checklist.length !== 3 ||
        !checklist.every((x) => x === true) ||
        !comment.trim()
      )
        fail("Complete the supply checklist and enter a disposition note.");
      const a = assess(s, c.id);
      if (
        reviewedImpact?.date !== a.date ||
        Object.keys(a.totals).some(
          (k) => reviewedImpact.totals?.[k] !== a.totals[k],
        )
      )
        fail(
          "The financial impact changed. Reload and review the latest amounts before signing.",
        );
      financeOps(
        s,
        user,
        { kind: "financeSign", id: c.id, fields: { note: comment } },
        fail,
        log,
        (cap) => can(s, user, cap),
      );
    }
    Object.assign(step, {
      signerId: user.id,
      decision,
      by: user.name,
      at: now(),
      comment,
    });
    if (decision === "Approved") step.scope = scopeOf(s, c, role);
    log(s, user, decision, c.id, role + (comment ? `: ${comment}` : ""));
    const st = approvalState(c);
    if (st === "rejected") c.status = "Rejected";
    if (st === "approved")
      c.status = c.type === "ECR" ? "Submitted" : "Approved";
  },

  reviseChange(s, user, { changeId }) {
    needEdit(user);
    const c = changeById(s, changeId) || fail("Change not found.");
    if (c.status !== "Rejected")
      fail("Only a rejected change goes back to Draft.");
    c.status = "Draft";
    remember(c);
    c.approvals = [];
    log(s, user, "Returned to draft", c.id);
  },

  releaseChange(s, user, { changeId }) {
    needEdit(user);
    const c = changeById(s, changeId) || fail("Change not found.");
    if (c.status !== "Approved")
      fail("All approvers must approve before release.");
    const problems = releaseProblems(s, c);
    if (problems.length) fail(`Release blocked: ${problems.join(" ")}`);
    const at = now();
    const snapshots = c.affected.map((a) => {
      const old = releasedRev(s, a.itemId),
        next = pendingRev(s, a.itemId);
      return {
        old,
        next,
        before: old && valuation(s, old),
        after: valuation(s, next, c),
      };
    });
    for (const { old, next, before, after } of snapshots) {
      if (old && !old.costSnapshot)
        old.costSnapshot = { ...before, at, basis: "Before replacement" };
      next.costSnapshot = { ...after, at, basis: "Release" };
    }
    // All revisions move together. "Superseded" here means a newer release exists; until the
    // effective date the older revision is still the one in use (see effectiveRev in rules.js).
    for (const a of c.affected) {
      const pend = s.revisions.find(
        (x) =>
          x.itemId === a.itemId && x.ecoId === c.id && x.status === "Pending",
      );
      const old = releasedRev(s, a.itemId);
      if (a.fromRev === null && old) fail(a.itemId + " was released elsewhere. Reload and check this ECO.");
      if (old && !old.sources)
        old.sources = amlOf(s, a.itemId).map((x) => ({
          ...x,
          vendors: avlOf(s, x.part.id),
        }));
      if (
        (old?.effective || old?.releasedAt?.slice(0, 10) || "") >
        c.effectiveDate
      )
        fail("Date must follow the previous release.");
      pend.effective = c.effectiveDate;
      applySourceEdits(s, user, c, a.itemId, fail, log);
      pend.sources = amlOf(s, a.itemId).map((x) => ({
        ...x,
        vendors: avlOf(s, x.part.id),
      }));
      if (old) old.status = "Superseded";
      Object.assign(pend, {
        status: "Released",
        releasedAt: at,
        releasedBy: user.name,
      });
    }
    c.status = "Released";
    c.releasedAt = at;
    afterRelease(s, c, user);
    c.exportPacket = packet(s, c);
    for (const l of c.linked) {
      const r = changeById(s, l);
      if (r?.type === "ECR") {
        r.status = "Closed";
        log(s, user, "Closed", r.id, `by ${c.id}`);
      }
    }
    log(
      s,
      user,
      "Released",
      c.id,
      c.affected
        .map((a) => `${a.itemId} ${a.fromRev || "new"} to ${a.toRev}`)
        .join("; "),
    );
  },

  cancelChange(s, user, { changeId }) {
    const c = changeById(s, changeId) || fail("Change not found.");
    if (["Released", "Closed", "Cancelled"].includes(c.status))
      fail("This change is already finished.");
    if (!canEdit(user)) fail("Only an Engineer or Admin can cancel.");
    if (c.type === "ECR" && c.status === "In Work")
      fail("Cancel the linked ECO first.");
    if (c.type === "ECO") {
      for (const a of [...c.affected]) {
        const r = s.revisions.find(
          (x) =>
            x.itemId === a.itemId && x.ecoId === c.id && x.status === "Pending",
        );
        if (r && a.fromRev === null) {
          r.status = "Working";
          r.ecoId = null;
        } else if (r) {
          s.revisions = s.revisions.filter((x) => x.id !== r.id);
          s.bomLines = s.bomLines.filter((l) => l.parentRevId !== r.id);
        }
      }
    }
    for (const id of c.linked) {
      const request = changeById(s, id);
      if (request?.type === "ECR" && request.status === "In Work") {
        request.status = "Submitted";
        request.linked = request.linked.filter((x) => x !== c.id);
        log(s, user, "Reopened", id, c.id);
      }
    }
    s.files = s.files.filter(
      (f) => f.ownerType !== "revision" || revById(s, f.ownerId),
    );
    c.status = "Cancelled";
    log(s, user, "Cancelled", c.id);
  },

  addComment(s, user, { changeId, text }) {
    const c = changeById(s, changeId) || fail("Change not found.");
    if (!text?.trim()) fail("Write something first.");
    c.comments.push({ by: user.name, at: now(), text: text.trim() });
  },

  attachFile(
    s,
    user,
    { ownerType, ownerId, name, size, type, data, replaceId },
  ) {
    needEdit(user);
    if (ownerType === "revision") editableRev(s, ownerId);
    s.seq.misc += 1;
    if (
      !["revision", "change"].includes(ownerType) ||
      !name?.trim() ||
      typeof data !== "string" ||
      !Number.isInteger(size) ||
      size <= 0 ||
      size > 16000000 ||
      data.length !== Math.ceil(size / 3) * 4 ||
      atob(data).length !== size
    )
      fail("Invalid attachment or file exceeds 16 MB.");
    const previous = replaceId && s.files.find((f) => f.id === replaceId);
    if (replaceId) {
      if (
        !previous ||
        previous.ownerType !== ownerType ||
        previous.ownerId !== ownerId ||
        previous.supersededBy ||
        previous.lock
      )
        fail("Check in the latest version before replacing it.");
      previous.supersededBy = "f" + s.seq.misc;
    }
    s.files.push({
      previous: replaceId || null,
      version: previous ? (previous.version || 1) + 1 : 1,
      id: `f${s.seq.misc}`,
      ownerType,
      ownerId,
      name,
      size,
      type,
      data,
      addedAt: now(),
      addedBy: user.name,
    });
    log(
      s,
      user,
      previous
        ? "File replaced · v" + ((previous.version || 1) + 1)
        : "File attached",
      ownerType === "revision"
        ? (() => {
            const r = revById(s, ownerId);
            return `${r.itemId} Rev ${r.rev}`;
          })()
        : ownerId,
      name,
    );
  },

  removeFile(s, user, { fileId }) {
    needEdit(user);
    const f = s.files.find((x) => x.id === fileId) || fail("File not found.");
    if (f.supersededBy || f.previous)
      fail("Version history is retained. Replace the current file instead.");
    if (f.ownerType === "revision") editableRev(s, f.ownerId);
    s.files = s.files.filter((x) => x.id !== fileId);
    log(s, user, "File removed", f.ownerId, f.name);
  },

  addAml(
    s,
    user,
    {
      itemId,
      mfrId,
      mpn,
      lifecycle = "Active",
      preference = "Alternate",
      rohs = "Unknown",
    },
  ) {
    needEdit(user);
    if (!mpn?.trim()) fail("Manufacturer part number is required.");
    const source = { itemId, mfrId, mpn: mpn.trim(), lifecycle, preference, rohs };
    const eco = sourceGate(s, itemId, fail);
    if (eco) return stageSource(s, user, eco, { op: "add", ...source }, fail, log);
    linkSource(s, source, fail);
    log(s, user, "AML entry added", itemId, mpn);
  },

  removeAml(s, user, { amlId }) {
    needEdit(user);
    const a = s.aml.find((x) => x.id === amlId) || fail("Not found.");
    const eco = sourceGate(s, a.itemId, fail);
    if (eco) return stageSource(s, user, eco, { op: "remove", itemId: a.itemId, amlId }, fail, log);
    unlinkSource(s, a);
    log(s, user, "AML entry removed", a.itemId);
  },

  /** Take back a source change that is waiting on a draft ECO. */
  dropSourceEdit(s, user, { changeId, editId }) {
    needEdit(user);
    const c = changeById(s, changeId) || fail("Change not found.");
    if (c.status !== "Draft") fail("Recall the ECO before editing its source changes.");
    const e = (c.sourceEdits || []).find((x) => x.id === editId) || fail("Not found.");
    c.sourceEdits = c.sourceEdits.filter((x) => x.id !== editId);
    log(s, user, "Source change withdrawn", c.id, e.itemId + " " + e.mpn);
  },

  setMfrPartLifecycle(s, user, { mfrPartId, lifecycle }) {
    needEdit(user);
    const mp = s.mfrParts.find((x) => x.id === mfrPartId) || fail("Not found.");
    mp.lifecycle = lifecycle;
    delete mp.lifecycleSource;
    delete mp.lifecycleAsOf;
    log(s, user, "Manufacturer status set", mp.mpn, lifecycle);
  },

  addAvl(s, user, { mfrPartId, supplierId, unitPrice, leadTimeWeeks, moq }) {
    needEdit(user);
    s.seq.misc += 1;
    s.avl.push({
      id: `v${s.seq.misc}`,
      mfrPartId,
      supplierId,
      unitPrice: Number(unitPrice) || 0,
      leadTimeWeeks: Number(leadTimeWeeks) || 0,
      moq: Number(moq) || 1,
    });
    log(
      s,
      user,
      "Supplier added",
      s.mfrParts.find((m) => m.id === mfrPartId)?.mpn || mfrPartId,
    );
  },

  removeAvl(s, user, { avlId }) {
    needEdit(user);
    s.avl = s.avl.filter((v) => v.id !== avlId);
  },

  setStock(s, user, { itemId, patch }) {
    if (!user || user.role === "Viewer")
      fail("Viewers cannot change stock figures.");
    const cur = s.stock[itemId] || { onHand: 0, onOrder: 0 };
    const next = { ...cur };
    for (const k of ["onHand", "onOrder", "safety", "service"])
      if (k in patch) {
        const n = Number(patch[k]);
        if (!Number.isFinite(n) || n < 0)
          fail("Enter a quantity of zero or more.");
        next[k] = Math.round(n);
      }
    s.stock[itemId] = next;
    if ("onOrder" in patch) settleOrders(s, itemId, confirmPlaced(s, itemId));
    log(
      s,
      user,
      "Stock updated",
      itemId,
      `on hand ${next.onHand}, on order ${next.onOrder}`,
    );
  },

  setBuildQty(s, user, { itemId, qty }) {
    if (!user || user.role === "Viewer")
      fail("Viewers cannot change the build plan.");
    const n = Number(qty);
    if (!Number.isFinite(n) || n < 0) fail("Enter a quantity of zero or more.");
    const line =
      s.buildPlan.find((p) => p.itemId === itemId) ||
      fail("Not on the build plan.");
    line.qty = Math.round(n);
    log(s, user, "Build plan updated", itemId, `${line.qty} to build`);
  },

  addCompany(s, user, { kind, name, country, type }) {
    needEdit(user);
    if (!name?.trim()) fail("Name is required.");
    s.seq.misc += 1;
    if (kind === "manufacturer")
      s.manufacturers.push({
        id: `m${s.seq.misc}`,
        name: name.trim(),
        country,
        status: "Active",
      });
    else
      s.suppliers.push({
        id: `s${s.seq.misc}`,
        name: name.trim(),
        country,
        type: type || "Distributor",
      });
    log(s, user, `Added ${kind}`, name);
  },
};

export function apply(state, name, payload = {}) {
  const user = state.users.find((u) => u.id === state.currentUserId);
  const s = clone(state);
  try {
    if (!Object.hasOwn(handlers, name)) fail("Unknown action.");
    guard(s, user, name, payload, fail);
    touch(); // the working copy is about to change: drop cached demand
    const result = handlers[name](s, user, payload);
    touch();
    if (
      ["removeFile", "cancelChange", "removeAffected"].includes(name) &&
      s.records?.some(
        (x) =>
          x.file &&
          state.files.some((f) => f.id === x.file) &&
          !s.files.some((f) => f.id === x.file),
      )
    )
      fail(
        "An attached file is referenced by a review or certificate. Preserve the file before removal.",
      );
    if (
      state.files.some(
        (f) =>
          (f.lock || state.controls?.some((r) => r.file === f.id)) &&
          !s.files.some((y) => y.id === f.id),
      )
    )
      fail("Check in files and preserve all referenced training documents.");
    if (
      s.controls?.length &&
      ![
        "control",
        "setUser",
        "submitChange",
        "releaseChange",
        "decide",
      ].includes(name)
    ) {
      const bundle = (data, id) => {
        const c = changeById(data, id);
        const revisions = data.revisions.filter(
          (x) => x.ecoId === id && x.status === "Pending",
        );
        const ids = new Set(revisions.map((x) => x.id));
        const sources = data.aml.filter((a) =>
          revisions.some((r) => r.itemId === a.itemId),
        );
        return JSON.stringify([
          c?.affected,
          c?.effectiveDate,
          c?.disposition,
          c?.faulty,
          c?.custom,
          revisions,
          data.bomLines.filter((l) => ids.has(l.parentRevId)),
          data.files
            .filter((f) => f.ownerId === id || ids.has(f.ownerId))
            .map((f) => f.id),
          sources,
          data.avl.filter((v) =>
            sources.some((a) => a.mfrPartId === v.mfrPartId),
          ),
        ]);
      };
      for (const id of new Set(
        s.controls
          .filter(
            (x) =>
              x.completed &&
              x.change &&
              changeById(s, x.change)?.status === "Draft",
          )
          .map((x) => x.change),
      )) {
        if (bundle(state, id) !== bundle(s, id))
          for (const row of s.controls.filter(
            (x) => x.completed && x.change === id,
          )) {
            row.completed = null;
            row.events.push({
              kind: "Recheck",
              note: "Draft content changed after sign-off",
              by: user.id,
              at: now(),
            });
          }
      }
    }
    if (name !== "setUser") {
      const changes = [];
      if (JSON.stringify(state.reviewPolicy) !== JSON.stringify(s.reviewPolicy))
        changes.push({
          table: "reviewPolicy",
          id: "ECO",
          field: "default",
          before: state.reviewPolicy,
          after: s.reviewPolicy,
        });
      for (const k of [
        "controls",
        "routes",
        "snapshots",
        "revisions",
        "bomLines",
        "files",
        "avl",
        "aml",
        "changes",
        "stock",
        "quotes",
        "buildPlan",
        "records",
        "mfrParts",
        "items",
        "alternates",
        "webhooks",
        "apiTokens",
        "ltb",
        "access",
        "users",
        "requisitions",
        "fieldDefs",
        "workflows",
        "departments",
        "plants",
        "plantStock",
        "receiptPlants",
        "mboms",
        "deviations",
      ]) {
        const rows = (d) =>
          new Map(
            (Array.isArray(d[k])
              ? d[k]
              : Object.entries(d[k] || {}).map(([id, v]) => (v && typeof v === "object" ? { id, ...v } : { id, value: v }))
            ).map((x) => [x.id || x.itemId, x]),
          );
        const a = rows(state),
          b = rows(s);
        for (const id of new Set([...a.keys(), ...b.keys()])) {
          const before = a.get(id) || {},
            after = b.get(id) || {};
          for (const field of new Set([
            ...Object.keys(before),
            ...Object.keys(after),
          ])) {
            if (
              field !== "data" &&
              field !== "hash" &&
              JSON.stringify(before[field]) !== JSON.stringify(after[field])
            )
              changes.push({
                table: k,
                id,
                field,
                before: before[field],
                after: after[field],
              });
          }
        }
      }
      if (s.audit.length === state.audit.length)
        log(
          s,
          user,
          name === "updateChange"
            ? "Summary edited: " + Object.keys(payload.patch || {}).join(", ")
            : name,
          payload.changeId || payload.avlId || result || name,
        );
      s.audit[0].delta = changes;
      s.serial = (state.serial || 0) + 1;
    }
    return { state: s, result };
  } catch (e) {
    if (e instanceof ActionError) return { state, error: e.message };
    throw e;
  }
}
