import {
  APPROVAL_ROUTE,
  PRIORITIES,
  REASONS,
  currentRev,
  afterReleaseRev,
  bomOf,
  isPurchased,
  canApproveAs,
} from "./rules.js";
import { validDate } from "./exchange.js";
import { pickWorkflow, openStage } from "./workflows.js";
export function valuation(s, rev, change, seen = new Set()) {
  if (!rev || seen.has(rev.id))
    return { total: 0, lines: [], incomplete: true };
  const next = new Set(seen).add(rev.id);
  const lines = (isPurchased(s, rev.itemId) ? [] : bomOf(s, rev.id)).map(
    (l) => {
      const child = change
        ? afterReleaseRev(s, change, l.childItemId)
        : currentRev(s, l.childItemId);
      const value = valuation(s, child, change, next);
      return {
        part: l.childItemId,
        rev: child?.rev,
        qty: l.qty,
        ref: l.refDes,
        unit: value.total,
        total: value.total * l.qty,
        incomplete: value.incomplete,
      };
    },
  );
  return {
    total: lines.reduce((v, l) => v + l.total, Number(rev.cost) || 0),
    lines,
    incomplete: lines.some((l) => l.incomplete) || rev.cost == null,
  };
}
export function route(s, c) {
  const calculated = c.affected.reduce((total, a) => {
    const old = currentRev(s, a.itemId);
    if (c.type === "ECR") return total + Math.abs(valuation(s, old).total);
    const next = afterReleaseRev(s, c, a.itemId);
    return (
      total +
      Math.abs(
        valuation(s, next, c).total - (a.fromRev ? valuation(s, old).total : 0),
      )
    );
  }, 0);
  const cost = Math.max(
    Number(c.estimate) || 0,
    Math.round(calculated * 100) / 100,
  );
  const rule = pickWorkflow(s, c, cost) || (s.routes || []).find(
    (r) =>
      r.type === c.type &&
      r.min <= cost &&
      (r.priority === "All" || r.priority === c.priority) &&
      (r.reason === "All" || r.reason === c.reason),
  );
  return { cost, rule };
}
export function readySteps(c) {
  const pending = c.approvals?.filter((a) => !a.decision) || [];
  const first = pending.find((a) => a.role === c.first);
  return c.status !== "In Review"
    ? []
    : first
      ? [first]
      : c.routing?.mode === "Sequential"
        ? pending.slice(0, 1)
        : c.routing?.mode === "Staged" && pending.length
          ? openStage(pending)
          : pending;
}
export function eligible(c, a, u, allowAdmin = false) {
  return (
    readySteps(c).includes(a) &&
    (a.assignee
      ? a.assignee === u.id &&
        u.role === "Approver" &&
        u.approvalRole === a.role
      : allowAdmin
        ? canApproveAs(u, a.role)
        : u.approvalRole === a.role && u.role === "Approver")
  );
}
export function workflow(s, u, { kind, id, fields: f = {} }, fail, log) {
  const c = s.changes.find((x) => x.id === id);
  if (kind === "delegate") {
    const step = c?.approvals.find((a) => a.role === f.role);
    const target = s.users.find(
      (x) =>
        x.id === f.to && x.role === "Approver" && x.approvalRole === f.role,
    );
    if (
      !step ||
      c.status !== "In Review" ||
      step.decision ||
      !target ||
      !f.note?.trim() ||
      target.id === step.assignee ||
      target.id === u.id ||
      !(u.role === "Admin" || eligible(c, step, u))
    )
      fail("Choose another approver in the same department and give a reason.");
    step.assignee = target.id;
    log(s, u, "Delegated " + f.role, id, target.name + " · " + f.note);
    return id;
  }
  if (kind === "estimate") {
    if (
      !c ||
      c.status !== "Draft" ||
      !["Admin", "Engineer"].includes(u.role) ||
      !Number.isFinite(f.amount) ||
      f.amount < 0
    )
      fail("Enter a nonnegative cost on an editable draft.");
    c.estimate = f.amount;
    log(s, u, "Updated estimate", id, String(f.amount));
    return id;
  }
  if (u.role !== "Admin") fail("Admin required.");
  const rules = (s.routes ??= []);
  if(kind==="moveRoute"){
    const index=rules.findIndex(r=>r.id===id),to=index+f.direction
    if(index<0||![1,-1].includes(f.direction)||to<0||to>=rules.length)fail("Choose a valid rule position.")
    rules.splice(to,0,rules.splice(index,1)[0])
    log(s,u,"Approval priority changed",id,"Position "+(index+1)+" → "+(to+1))
    return id
  }
  if (kind === "deleteRoute") {
    const ix = rules.findIndex((r) => r.id === id);
    if (ix < 0) fail("Route missing.");
    rules.splice(ix, 1);
    log(s, u, "Removed route", id);
    return id;
  }
  if (
    !["ECR", "ECO"].includes(f.type) ||
    !["All", ...PRIORITIES].includes(f.priority) ||
    !["All", ...REASONS].includes(f.reason) ||
    !Number.isFinite(f.min) ||
    f.min < 0 ||
    !Number.isInteger(f.days) ||
    f.days < 1 ||
    f.days > 90 ||
    !["Sequential", "Parallel"].includes(f.mode) ||
    !Array.isArray(f.steps) ||
    !f.steps.length
  )
    fail("Check type, threshold, reviewers and deadline.");
  const steps = f.steps.map((uid) => {
    const a = s.users.find(
      (x) =>
        x.id === uid &&
        x.role === "Approver" &&
        APPROVAL_ROUTE.includes(x.approvalRole),
    );
    if (!a) fail("Choose a valid approver.");
    return { role: a.approvalRole, assignee: a.id };
  });
  if (new Set(steps.map((x) => x.role)).size !== steps.length)
    fail("Choose one signer per department.");
  const key = "Route-" + ++s.seq.misc;
  rules.unshift({
    id: key,
    type: f.type,
    reason: f.reason,
    priority: f.priority,
    min: f.min,
    days: f.days,
    mode: f.mode,
    steps,
  });
  log(s, u, "Created approval route", key, JSON.stringify(rules[0]));
  return key;
}
export function qualityCheck(s, rec, f, fail) {
  if (
    f.linkedCapa &&
    !s.records.some(
      (x) =>
        x.id === f.linkedCapa &&
        x.type === "CAPA" &&
        x.item === f.item &&
        x.id !== rec?.id,
    )
  )
    fail("Choose a CAPA for this item.");
  if (f.state !== "Closed" || !rec) return;
  const now = new Date().toLocaleDateString("sv-SE");
  if ([f.auditDate, f.received, f.issued].some((x) => x && x > now))
    fail("Completion evidence cannot be dated in the future.");
  if (
    f.linkedCapa &&
    !s.records.some(
      (x) => x.id === f.linkedCapa && x.state === "Closed" && x.reviewedBy,
    )
  )
    fail("Close the linked CAPA first.");
  if (
    f.type === "Audit" &&
    (!validDate(f.auditDate) || !f.scope?.trim() || !f.findings?.trim())
  )
    fail("Save audit date, scope and findings first.");
  if (
    f.type === "Complaint" &&
    (!validDate(f.received) || !f.customer?.trim() || !f.responseText?.trim())
  )
    fail("Save receipt date, customer and resolution first.");
  if (f.type === "CAPA" && f.effectiveness && f.effectiveness !== "Effective")
    fail("Resolve the failed or pending effectiveness check.");
  if (
    f.type === "Evidence" &&
    f.file &&
    ["RoHS", "REACH"].includes(f.standard) &&
    (!validDate(f.issued) ||
      f.issued > f.due ||
      !s.avl.some((a) => a.mfrPartId === f.mp && a.supplierId === f.supplier))
  )
    fail("Choose an approved supplier and valid declaration date.");
}
export function declarations(s, items, standard, date) {
  return items.flatMap((item) => {
    const links = s.aml.filter((a) => a.itemId === item);
    return (links.length ? links : [{}]).flatMap((link) => {
      const mp = s.mfrParts.find((m) => m.id === link.mfrPartId);
      const suppliers = [
        ...new Set(
          s.avl.filter((a) => a.mfrPartId === mp?.id).map((a) => a.supplierId),
        ),
      ];
      return (suppliers.length ? suppliers : [null]).map((id) => {
        const record = (s.records || [])
          .filter(
            (x) =>
              x.type === "Evidence" &&
              x.item === item &&
              x.mp === mp?.id &&
              x.standard === standard &&
              (x.supplier === id ||
                (!x.supplier && !["RoHS", "REACH"].includes(standard))) &&
              (!x.issued || x.issued <= date),
          )
          .sort((a, b) =>
            String(b.issued || b.at).localeCompare(String(a.issued || a.at)),
          )[0];
        const result = !record
          ? "Missing"
          : !validDate(record.due)||record.due < date
            ? "Expired"
            : record.state !== "Closed" ||
                !record.reviewedBy ||
                !s.files.some((x) => x.id === record.file && x.data && !x.supersededBy)
              ? "Review needed"
              : record.result;
        return [
          item,
          mp?.mpn || "No source",
          s.suppliers.find((v) => v.id === id)?.name || "Unassigned",
          record?.certificate || "None on file",
          record?.due || "No date",
          result,
        ];
      });
    });
  });
}
