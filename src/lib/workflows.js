// Approval workflows an Admin can configure: who signs, in what order, for which changes.
//
// A workflow only decides who is asked and when. It has no setting for the controls below, so it
// cannot switch them off. They run in submitChange, decide and releaseChange for every route:
//   content locked during review, financial sign-off, compliance and release checks, role checks.
// For an ECO the three standard departments are a floor. A workflow can add to them, never drop one.
import { APPROVAL_ROUTE, CATEGORIES, PRIORITIES, REASONS, itemById } from "./rules.js";
import { changeFields, optionsOf } from "./fields.js";

export const LOCKED_CONTROLS = [
  ["Three departments sign every ECO workflow", "Engineering, Supply Chain and Quality. A workflow can add departments and set the order, but cannot leave one of these out."],
  ["Content is locked during review", "Parts, BOM lines, files and dates cannot change after submission. To edit, recall the change, which clears the signatures."],
  ["Financial sign-off", "If a change strands stock, moves open orders or creates new buys, someone must sign the amount before release."],
  ["Release checks", "Lifecycle, effective date, disposition, release gates and, when switched on, compliance evidence."],
  ["Only the right person signs", "Each signature needs someone from that department. The person, time and comment are kept."],
];

/** Departments that can sign: the three standard ones plus any the Admin added. */
export const departments = (s) => [...APPROVAL_ROUTE, ...(s.departments || []).map((d) => d.name)];
export const signersOf = (s, role) =>
  s.users.filter((u) => u.role === "Approver" && u.approvalRole === role && !u.disabled);
const nameOf = (s, id) => s.users.find((u) => u.id === id)?.name || "someone who left";
export const stepLabel = (s, step) => (step.assignee ? nameOf(s, step.assignee) : "Any " + step.role + " reviewer");

const rolesIn = (w) => w.stages.flatMap((x) => x.steps.map((y) => y.role));

/** Why this workflow cannot be switched on. An empty list means it is ready. */
export function workflowProblems(s, w) {
  const out = [];
  const used = rolesIn(w);
  if (!used.length) out.push("Add at least one signature.");
  w.stages.forEach((st, i) => {
    if (!st.steps.length) out.push(`Stage ${i + 1} (${st.name}) has no signature. Add one or remove the stage.`);
  });
  if (w.type === "ECO")
    for (const role of APPROVAL_ROUTE)
      if (!used.includes(role)) out.push(`Add ${role}. Every ECO needs Engineering, Supply Chain and Quality.`);
  for (const step of w.stages.flatMap((x) => x.steps)) {
    if (!departments(s).includes(step.role)) out.push(`${step.role} is no longer a department.`);
    else if (!signersOf(s, step.role).length) out.push(`Nobody can sign for ${step.role} yet. Add a person to it first.`);
    else if (step.assignee && !signersOf(s, step.role).some((u) => u.id === step.assignee))
      out.push(`${nameOf(s, step.assignee)} can no longer sign for ${step.role}. Choose someone else.`);
  }
  return [...new Set(out)];
}

/** The first rule this change does not meet, in plain words, or "" when the workflow applies. */
export function whyNot(s, w, c, cost) {
  const k = w.when;
  if (w.type !== c.type) return `It is for ${w.type}s.`;
  if (k.priority !== "All" && k.priority !== c.priority) return `Priority is ${c.priority}, not ${k.priority}.`;
  if (k.reason !== "All" && k.reason !== c.reason) return `Reason is ${c.reason}, not ${k.reason}.`;
  if (cost < k.minCost) return `Cost impact is below $${k.minCost.toLocaleString("en-US")}.`;
  if (k.category !== "All" && !c.affected.some((a) => itemById(s, a.itemId)?.category === k.category))
    return `It touches no ${k.category} part.`;
  if (k.field && (c.custom?.[k.field] || "") !== k.value)
    return `"${k.field}" is ${c.custom?.[k.field] || "not filled in"}, not ${k.value}.`;
  return "";
}

/** One sentence saying when a workflow is used. */
export function whenText(w) {
  const k = w.when;
  const parts = [
    k.priority !== "All" && `priority is ${k.priority}`,
    k.reason !== "All" && `reason is ${k.reason}`,
    k.minCost > 0 && `cost impact is $${k.minCost.toLocaleString("en-US")} or more`,
    k.category !== "All" && `it touches a ${k.category} part`,
    k.field && `"${k.field}" is ${k.value}`,
  ].filter(Boolean);
  return parts.length ? `Used for an ${w.type} when ${parts.join(" and ")}.` : `Used for every ${w.type}.`;
}

/**
 * Turn a workflow into the signatures a change will need. This is the last line of defence: whatever
 * is stored, a repeated department counts once, a missing standard department is put back on an ECO,
 * and a named person who can no longer sign is replaced by anyone in that department.
 */
export function compile(s, w) {
  const steps = [], seen = new Set();
  let stage = 0;
  for (const st of w.stages || []) {
    const rows = (st.steps || []).filter((x) => departments(s).includes(x.role) && !seen.has(x.role) && seen.add(x.role));
    if (!rows.length) continue;
    stage += 1;
    for (const x of rows)
      steps.push({ role: x.role, assignee: signersOf(s, x.role).some((u) => u.id === x.assignee) ? x.assignee : null, stage, stageName: st.name });
  }
  const missing = w.type === "ECO" ? APPROVAL_ROUTE.filter((r) => !seen.has(r)) : [];
  if (missing.length) stage += 1;
  for (const role of missing) steps.push({ role, assignee: null, stage, stageName: "Required sign-offs" });
  return steps;
}

/** The workflow a change follows: the first one that is on and matches. Undefined means the default route. */
export function pickWorkflow(s, c, cost) {
  for (const w of s.workflows || []) {
    if (!w.on || whyNot(s, w, c, cost)) continue;
    const steps = compile(s, w);
    if (steps.length) return { id: w.id, name: w.name, version: w.version, mode: "Staged", days: w.days, steps };
  }
}

/** Steps of the lowest stage that still has an open signature. */
export const openStage = (pending) => {
  const first = Math.min(...pending.map((a) => a.stage || 1));
  return pending.filter((a) => (a.stage || 1) === first);
};

/** Group steps into stages for drawing. */
export function stagesOf(steps) {
  const map = new Map();
  for (const x of steps) {
    const n = x.stage || 1;
    if (!map.has(n)) map.set(n, { n, name: x.stageName || "Review", steps: [] });
    map.get(n).steps.push(x);
  }
  return [...map.values()].sort((a, b) => a.n - b.n);
}

// ---------- Admin edits ----------

export const FLOW_KINDS = ["flowSave", "flowState", "flowDelete", "flowMove", "deptAdd", "deptDelete", "deptMember"];
const RESERVED = ["engineer", "admin", "viewer", "approver", "supplier", "finance", ...APPROVAL_ROUTE.map((x) => x.toLowerCase())];

export function flowOps(s, u, { kind, id, fields: f = {} }, fail, log) {
  if (u?.role !== "Admin") fail("Only an Admin can set up approval workflows.");
  if (kind.startsWith("dept")) return departmentOps(s, u, { kind, id, fields: f }, fail, log);
  const list = (s.workflows ??= []);
  const old = id ? list.find((x) => x.id === id) || fail("Workflow not found.") : null;
  if (kind !== "flowSave" && !old) fail("Choose a workflow.");

  if (kind === "flowState") {
    if (f.on) {
      const problems = workflowProblems(s, old);
      if (problems.length) fail("Not ready to switch on. " + problems.join(" "));
    }
    old.on = !!f.on;
    log(s, u, old.on ? "Workflow switched on" : "Workflow switched off", old.id, `${old.name} · version ${old.version}`);
    return old.id;
  }
  if (kind === "flowDelete") {
    if (old.on) fail("Switch the workflow off before you delete it.");
    list.splice(list.indexOf(old), 1);
    log(s, u, "Workflow deleted", old.id, old.name);
    return old.id;
  }
  if (kind === "flowMove") {
    const at = list.indexOf(old), to = at + f.direction;
    if (![1, -1].includes(f.direction) || !list[to]) fail("It cannot move further.");
    [list[at], list[to]] = [list[to], list[at]];
    log(s, u, "Workflow order changed", old.id, `Position ${at + 1} to ${to + 1}`);
    return old.id;
  }

  const name = String(f.name || "").trim();
  if (name.length < 3 || name.length > 60) fail("Give the workflow a name of 3 to 60 characters.");
  if (list.some((x) => x !== old && x.name.toLowerCase() === name.toLowerCase())) fail("Another workflow has this name.");
  if (!["ECO", "ECR"].includes(f.type)) fail("Choose ECO or ECR.");
  const days = Number(f.days);
  if (!Number.isInteger(days) || days < 1 || days > 90) fail("Days to decide is 1 to 90.");
  const k = f.when || {};
  const when = {
    priority: k.priority || "All",
    reason: k.reason || "All",
    minCost: Number(k.minCost || 0),
    category: k.category || "All",
    field: k.field || "",
    value: k.field ? k.value || "" : "",
  };
  if (!["All", ...PRIORITIES].includes(when.priority) || !["All", ...REASONS].includes(when.reason)) fail("Choose a priority and a reason from the lists.");
  if (!Number.isFinite(when.minCost) || when.minCost < 0) fail("The cost impact is zero or more.");
  if (when.category !== "All" && !CATEGORIES.some((c) => c.name === when.category)) fail("Choose a part category from the list.");
  if (when.field) {
    const def = changeFields(s, f.type).find((x) => x.name === when.field && ["choice", "yesno"].includes(x.type));
    if (!def || !optionsOf(def).includes(when.value)) fail("Choose a custom field and one of its answers.");
  }
  if (!Array.isArray(f.stages) || !f.stages.length || f.stages.length > 6) fail("Use between 1 and 6 stages.");
  const seen = new Set();
  const stages = f.stages.map((st, i) => ({
    name: String(st?.name || "").trim().slice(0, 40) || "Stage " + (i + 1),
    steps: (Array.isArray(st?.steps) ? st.steps : []).map((x) => {
      if (!departments(s).includes(x?.role)) fail("Choose a department from the list.");
      if (seen.has(x.role)) fail(`${x.role} appears twice. Each department signs once.`);
      seen.add(x.role);
      if (x.assignee && !signersOf(s, x.role).some((p) => p.id === x.assignee)) fail(`Choose someone who can sign for ${x.role}.`);
      return { role: x.role, assignee: x.assignee || null };
    }),
  }));
  const next = { name, type: f.type, days, when, stages };
  if (old) {
    if (old.on) {
      const problems = workflowProblems(s, next);
      if (problems.length) fail("This workflow is on, so it must stay complete. " + problems.join(" "));
    }
    Object.assign(old, next, { version: old.version + 1, by: u.name, at: new Date().toISOString() });
    log(s, u, "Workflow updated", old.id, `${name} · version ${old.version}`);
    return old.id;
  }
  if (list.length >= 50) fail("50 workflows is the limit. Delete one you no longer use.");
  const made = { id: "WF-" + ++s.seq.misc, ...next, on: false, version: 1, by: u.name, at: new Date().toISOString() };
  list.push(made);
  log(s, u, "Workflow created", made.id, name);
  return made.id;
}

function departmentOps(s, u, { kind, id, fields: f }, fail, log) {
  const list = (s.departments ??= []);
  if (kind === "deptAdd") {
    const name = String(f.name || "").trim();
    if (!/^[A-Za-z][A-Za-z &-]{1,29}$/.test(name)) fail("Use 2 to 30 letters for the department name.");
    if (RESERVED.includes(name.toLowerCase()) || list.some((d) => d.name.toLowerCase() === name.toLowerCase()))
      fail(`"${name}" is already used in Boxy. Choose another name.`);
    if (list.length >= 12) fail("12 extra departments is the limit.");
    const row = { id: "DEP-" + ++s.seq.misc, name };
    list.push(row);
    log(s, u, "Department added", row.id, name);
    return row.id;
  }
  const open = (test) =>
    s.changes.find((c) => ["In Review", "Approved"].includes(c.status) && (c.approvals || []).some((a) => !a.decision && test(a)));
  if (kind === "deptDelete") {
    const row = list.find((d) => d.id === id) || fail("The three standard departments stay.");
    const w = (s.workflows || []).find((x) => rolesIn(x).includes(row.name));
    if (w) fail(`The workflow "${w.name}" needs ${row.name}. Remove it there first.`);
    const c = open((a) => a.role === row.name);
    if (c) fail(`${c.id} is waiting for ${row.name}. Finish or recall that review first.`);
    const who = s.users.find((x) => x.approvalRole === row.name);
    if (who) fail(`${who.name} is still in ${row.name}. Take them out first.`);
    list.splice(list.indexOf(row), 1);
    log(s, u, "Department removed", row.id, row.name);
    return row.id;
  }
  // deptMember: put a read-only person into an extra department, or take them out again.
  const person = s.users.find((x) => x.id === id) || fail("Choose a person.");
  const extra = list.map((d) => d.name);
  if (person.id === u.id) fail("You cannot change your own role.");
  if (person.role !== "Viewer" && !(person.role === "Approver" && extra.includes(person.approvalRole)))
    fail(`${person.name} already has the ${person.approvalRole || person.role} role. Only a Viewer can join, so nobody loses a job they already do.`);
  if (f.department && !extra.includes(f.department)) fail("Choose one of the extra departments.");
  if (person.role === "Approver") {
    const c = open((a) => a.assignee === person.id);
    if (c) fail(`${person.name} still has to sign ${c.id}. Delegate that signature first.`);
    const w = (s.workflows || []).find((x) => x.on && x.stages.some((st) => st.steps.some((y) =>
      y.role === person.approvalRole && (y.assignee === person.id || signersOf(s, y.role).every((p) => p.id === person.id)))));
    if (w && f.department !== person.approvalRole) fail(`The workflow "${w.name}" depends on ${person.name}. Change it first.`);
  }
  if (f.department) Object.assign(person, { role: "Approver", approvalRole: f.department });
  else {
    person.role = "Viewer";
    delete person.approvalRole;
  }
  log(s, u, "Department member changed", person.id, `${person.name} · ${f.department || "read only"}`);
  return person.id;
}

/** Ready-made starting points for the editor. Nothing is saved until the Admin saves it. */
const any = { priority: "All", reason: "All", minCost: 0, category: "All", field: "", value: "" };
const sign = (...roles) => roles.map((role) => ({ role, assignee: null }));
export const WORKFLOW_EXAMPLES = [
  { label: "Engineering first, then the rest", name: "Engineering first", type: "ECO", days: 5, when: any, stages: [{ name: "Design check", steps: sign("Engineering") }, { name: "Business check", steps: sign("Supply Chain", "Quality") }] },
  { label: "Quality first for quality problems", name: "Quality fix", type: "ECO", days: 3, when: { ...any, reason: "Quality" }, stages: [{ name: "Root cause agreed", steps: sign("Quality") }, { name: "Design and supply", steps: sign("Engineering", "Supply Chain") }] },
  { label: "Review requests before they join the queue", name: "Request intake", type: "ECR", days: 5, when: any, stages: [{ name: "Intake", steps: sign("Engineering") }] },
];
