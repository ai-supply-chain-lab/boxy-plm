import { describe, it, expect } from "vitest";
import { buildSeed } from "../data/seed.js";
import { apply } from "./actions.js";
import { route, readySteps } from "./flow.js";
import { changeById, currentRev, diffAttrs } from "./rules.js";
import { fieldProblems } from "./fields.js";
import { compile, workflowProblems, WORKFLOW_EXAMPLES } from "./workflows.js";
import { FIELD_EXAMPLES } from "./fields.js";
import { redact } from "./access.js";
import { assess, financeState } from "./finance.js";

// u1 engineer, u2 Engineering, u3 Supply Chain, u4 Quality, u5 Admin, u6 Viewer
const ECO = "ECO-0007";
const act = (s, u, name, p) => apply({ ...s, currentUserId: u }, name, p);
const op = (s, u, kind, fields, id) => act(s, u, "operation", { kind, id, fields });
const ok = (r) => {
  expect(r.error).toBeFalsy();
  return r.state;
};
const no = (r, text) => expect(r.error).toMatch(text);
const draft = (start = buildSeed()) =>
  ok(act(ok(act(start, "u1", "createEcoFromEcr", { ecrId: "ECR-0012" })), "u1", "updateChange", { changeId: ECO, patch: { effectiveDate: "2099-01-01" } }));
const any = { priority: "All", reason: "All", minCost: 0, category: "All", field: "", value: "" };
const flow = (stages, more = {}) => ({
  name: "Test flow", type: "ECO", days: 4, when: any,
  stages: stages.map((roles, i) => ({ name: "S" + (i + 1), steps: roles.map((r) => (typeof r === "string" ? { role: r, assignee: null } : r)) })),
  ...more,
});
const ALL = [["Quality"], ["Engineering", "Supply Chain"]];
const add = (s, f, on = true) => {
  const r = op(s, "u5", "flowSave", f);
  ok(r);
  return on ? ok(op(r.state, "u5", "flowState", { on: true }, r.result)) : r.state;
};
const submit = (s, u = "u1") => act(s, u, "submitChange", { changeId: ECO });
const sign = (s, u, role) => act(s, u, "decide", { changeId: ECO, role, decision: "Approved", comment: "Checked", checklist: [true, true, true] });
const eco = (s) => changeById(s, ECO);
const field = (s, f) => ok(op(s, "u5", "fieldSave", { name: "Origin", on: "item", type: "text", ...f }));

describe("workflow routing", () => {
  it("keeps the three parallel approvals when nothing is configured", () => {
    const s = ok(submit(draft()));
    expect(eco(s).approvals.map((a) => a.role)).toEqual(["Engineering", "Supply Chain", "Quality"]);
    expect(readySteps(eco(s))).toHaveLength(3);
    expect(eco(s).routing).toBeUndefined();
  });
  it("opens one stage at a time and lets a stage sign in any order", () => {
    let s = ok(submit(add(draft(), flow(ALL))));
    expect(readySteps(eco(s)).map((a) => a.role)).toEqual(["Quality"]);
    no(sign(s, "u2", "Engineering"), /current step/);
    s = ok(sign(s, "u4", "Quality"));
    expect(readySteps(eco(s)).map((a) => a.role)).toEqual(["Engineering", "Supply Chain"]);
    s = ok(sign(s, "u3", "Supply Chain"));
    expect(eco(s).status).toBe("In Review");
    s = ok(sign(s, "u2", "Engineering"));
    expect(eco(s).status).toBe("Approved");
  });
  it("uses the first workflow that fits and skips the ones that are off", () => {
    let s = draft();
    s = add(s, flow(ALL, { name: "Never", when: { ...any, minCost: 1e9 } }));
    s = add(s, flow(ALL, { name: "Off" }), false);
    s = add(s, flow([["Engineering"], ["Quality"], ["Supply Chain"]], { name: "Match" }));
    s = add(s, flow(ALL, { name: "Later" }));
    expect(route(s, eco(s)).rule.name).toBe("Match");
    s = ok(op(s, "u5", "flowMove", { direction: -1 }, s.workflows[3].id));
    expect(route(s, eco(s)).rule.name).toBe("Later");
  });
  it("matches on part category and on a custom field answer", () => {
    let s = field(draft(), { name: "Customer notice", on: "change", type: "yesno" });
    s = add(s, flow(ALL, { name: "Notice", when: { ...any, category: "Power IC", field: "Customer notice", value: "Yes" } }));
    expect(route(s, eco(s)).rule).toBeUndefined();
    s = ok(act(s, "u1", "updateChange", { changeId: ECO, patch: { custom: { "Customer notice": "Yes" } } }));
    expect(route(s, eco(s)).rule.name).toBe("Notice");
  });
  it("keeps the path a change was submitted with when the workflow is edited or deleted", () => {
    let s = ok(submit(add(draft(), flow(ALL))));
    const id = s.workflows[0].id;
    s = ok(op(s, "u5", "flowSave", flow([["Engineering", "Supply Chain", "Quality"]]), id));
    s = ok(op(s, "u5", "flowState", { on: false }, id));
    s = ok(op(s, "u5", "flowDelete", {}, id));
    expect(eco(s).routing.version).toBe(1);
    expect(readySteps(eco(s)).map((a) => a.role)).toEqual(["Quality"]);
  });
  it("adds a department, and only its members can sign for it", () => {
    let s = ok(op(draft(), "u5", "deptAdd", { name: "Regulatory" }));
    const f = flow([["Regulatory"], ["Engineering", "Supply Chain", "Quality"]]);
    const saved = op(s, "u5", "flowSave", f);
    no(op(ok(saved), "u5", "flowState", { on: true }, saved.result), /Nobody can sign for Regulatory/);
    no(op(saved.state, "u5", "deptMember", { department: "Regulatory" }, "u4"), /already has the Quality role/);
    s = ok(op(saved.state, "u5", "deptMember", { department: "Regulatory" }, "u6"));
    s = ok(op(s, "u5", "flowState", { on: true }, saved.result));
    s = ok(submit(s));
    no(sign(s, "u4", "Regulatory"), /Only the Regulatory approver/);
    no(sign(s, "u6", "Quality"), /Only the Quality approver/);
    no(op(s, "u5", "deptMember", { department: "" }, "u6"), /depends on/);
    no(op(s, "u5", "deptDelete", {}, s.departments[0].id), /needs Regulatory/);
    s = ok(sign(s, "u6", "Regulatory"));
    expect(readySteps(eco(s))).toHaveLength(3);
    // least access by default: the new department signs without seeing costs
    expect(redact(s, s.users.find((u) => u.id === "u6")).hidden.costs).toBe("none");
  });
  it("sends an ECR through a workflow and then on to the engineering queue", () => {
    let s = add(buildSeed(), { ...WORKFLOW_EXAMPLES[2] });
    const id = "ECR-0011";
    if (!changeById(s, id).affected.length) changeById(s, id).affected.push({ itemId: "700-00500" });
    s = ok(act(s, "u1", "submitChange", { changeId: id }));
    expect(changeById(s, id).status).toBe("In Review");
    s = ok(act(s, "u2", "decide", { changeId: id, role: "Engineering", decision: "Approved" }));
    expect(changeById(s, id).status).toBe("Submitted");
  });
  it("ships examples that save, and records every edit in the audit trail", () => {
    let s = buildSeed();
    for (const x of WORKFLOW_EXAMPLES) s = add(s, x);
    for (const x of FIELD_EXAMPLES) s = ok(op(s, "u5", "fieldSave", x));
    expect(s.workflows.every((w) => w.on)).toBe(true);
    expect(s.fieldDefs).toHaveLength(FIELD_EXAMPLES.length);
    expect(s.audit[0].delta.some((d) => d.table === "fieldDefs")).toBe(true);
  });
});

describe("a workflow cannot get around the controls", () => {
  it("cannot be switched on, or saved while on, without all three departments", () => {
    let s = add(draft(), flow([["Engineering"]]), false);
    const id = s.workflows[0].id;
    no(op(s, "u5", "flowState", { on: true }, id), /Add Supply Chain.*Add Quality/);
    expect(route(s, eco(s)).rule).toBeUndefined();
    s = ok(op(s, "u5", "flowSave", flow(ALL), id));
    s = ok(op(s, "u5", "flowState", { on: true }, id));
    no(op(s, "u5", "flowSave", flow([["Quality"]]), id), /must stay complete/);
  });
  it("puts missing departments back if stored data was tampered with", () => {
    let s = draft();
    s.workflows = [{ id: "x", version: 1, on: true, ...flow([["Quality", "Quality", "Ghost"]]) }];
    expect(compile(s, s.workflows[0]).map((x) => x.role)).toEqual(["Quality", "Engineering", "Supply Chain"]);
    s = ok(submit(s));
    s = ok(sign(s, "u4", "Quality"));
    expect(eco(s).status).toBe("In Review");
    no(act(s, "u1", "releaseChange", { changeId: ECO }), /All approvers/);
  });
  it("still needs the financial sign-off before release", () => {
    // swap the end-of-life controller on two cards, so stock and orders of the old part are stranded
    let s = add(draft(), flow(ALL));
    const pend = (id) => s.revisions.find((r) => r.itemId === id && r.ecoId === ECO);
    for (const card of ["200-00021", "200-00022"]) {
      const line = s.bomLines.find((l) => l.parentRevId === pend(card).id && l.childItemId === "320-00310");
      s = ok(act(s, "u1", "updateBomLine", { lineId: line.id, patch: { childItemId: "320-00315" } }));
    }
    s = ok(act(s, "u1", "updateRev", { revId: pend("320-00310").id, patch: { lifecycle: "Not for New Design" } }));
    s = ok(act(s, "u1", "addAffected", { changeId: ECO, itemId: "320-00315" }));
    s = ok(act(s, "u1", "updateRev", { revId: pend("320-00315").id, patch: { lifecycle: "Production" } }));
    s = ok(act(s, "u3", "updateChange", { changeId: ECO, patch: { effectiveDate: "2027-04-01" } }));
    s = ok(submit(s));
    for (const [u, role] of [["u4", "Quality"], ["u2", "Engineering"], ["u3", "Supply Chain"]]) s = ok(sign(s, u, role));
    expect(eco(s).status).toBe("Approved");
    expect(financeState(s, eco(s), assess(s, ECO)).required).toBe(true);
    no(act(s, "u1", "releaseChange", { changeId: ECO }), /signed|financial/i);
    s = ok(op(s, "u3", "financeSign", { note: "Use up the stock first." }, ECO));
    s = ok(act(s, "u1", "releaseChange", { changeId: ECO }));
    expect(eco(s).status).toBe("Released");
  });
  it("keeps content locked during a staged review, custom fields included", () => {
    let s = field(draft(), { name: "Customer notice", on: "change", type: "yesno" });
    s = field(s, {});
    s = ok(submit(add(s, flow(ALL))));
    const rev = s.revisions.find((r) => r.ecoId === ECO);
    no(act(s, "u1", "updateRev", { revId: rev.id, patch: { attrs: { ...rev.attrs, Origin: "Canada" } } }), /Review locked/);
    no(act(s, "u1", "updateChange", { changeId: ECO, patch: { custom: { "Customer notice": "Yes" } } }), /Draft/);
    no(act(s, "u1", "addAffected", { changeId: ECO, itemId: "700-00500" }), /Draft/);
  });
  it("keeps the Quality step on a fast-track change", () => {
    let s = add(draft(), flow(ALL));
    s = ok(op(s, "u1", "urgent", { on: true, reason: "Line is down in assembly" }, ECO));
    s = ok(submit(s));
    expect(eco(s).approvals.map((a) => a.role).sort()).toEqual(["Engineering", "Quality", "Supply Chain"]);
  });
  it("drops a signature when a custom answer changes after a recall", () => {
    let s = field(draft(), { name: "Customer notice", on: "change", type: "yesno" });
    s = ok(submit(add(s, flow(ALL))));
    s = ok(sign(s, "u4", "Quality"));
    const back = ok(op(s, "u1", "recall", {}, ECO));
    expect(eco(ok(submit(back))).approvals.find((a) => a.role === "Quality").carried).toBe(true);
    const edited = ok(act(back, "u1", "updateChange", { changeId: ECO, patch: { custom: { "Customer notice": "Yes" } } }));
    expect(eco(ok(submit(edited))).approvals.every((a) => !a.decision)).toBe(true);
  });
  it("lets only an Admin configure anything", () => {
    for (const u of ["u1", "u2", "u3", "u4", "u6"]) {
      expect(op(draft(), u, "flowSave", flow(ALL)).error).toBeTruthy();
      expect(op(draft(), u, "fieldSave", { name: "Origin", on: "item", type: "text" }).error).toBeTruthy();
      expect(op(draft(), u, "deptAdd", { name: "Regulatory" }).error).toBeTruthy();
    }
  });
  it("falls back to anyone in the department when a named signer has left", () => {
    const s = add(draft(), flow([[{ role: "Quality", assignee: "u4" }], ["Engineering", "Supply Chain"]]));
    s.users.push({ ...s.users.find((u) => u.id === "u4"), id: "u9", name: "Second reviewer" });
    s.users.find((u) => u.id === "u4").disabled = true;
    expect(workflowProblems(s, s.workflows[0]).join()).toMatch(/can no longer sign/);
    const done = ok(submit(s));
    ok(sign(done, "u9", "Quality"));
  });
  it("refuses malformed workflows and reserved department names", () => {
    const s = draft();
    no(op(s, "u5", "flowSave", flow([["Quality"], ["Quality"]])), /twice/);
    no(op(s, "u5", "flowSave", flow([["Admin"]])), /department/);
    no(op(s, "u5", "flowSave", flow([[{ role: "Quality", assignee: "u2" }]])), /can sign for Quality/);
    no(op(s, "u5", "flowSave", { ...flow(ALL), stages: [] }), /stages/);
    no(op(s, "u5", "flowSave", flow(ALL, { days: 0 })), /Days/);
    for (const name of ["Admin", "quality", "Engineer"]) no(op(s, "u5", "deptAdd", { name }), /already used/);
  });
});

describe("custom fields", () => {
  const rev = (s) => s.revisions.find((r) => r.ecoId === ECO);
  const set = (s, v, u = "u1") => act(s, u, "updateRev", { revId: rev(s).id, patch: { attrs: { ...rev(s).attrs, Origin: v } } });
  it("blocks submission until required answers are in, then shows them in the redlines", () => {
    let s = field(draft(), { required: true });
    no(submit(s), /fill in "Origin"/);
    for (const r of s.revisions.filter((x) => x.ecoId === ECO))
      s = ok(act(s, "u1", "updateRev", { revId: r.id, patch: { attrs: { ...r.attrs, Origin: "Canada" } } }));
    expect(fieldProblems(s, eco(s))).toEqual([]);
    expect(diffAttrs(currentRev(buildSeed(), rev(s).itemId), rev(s))).toContainEqual({ field: "Origin", from: undefined, to: "Canada" });
    ok(submit(s));
  });
  it("checks numbers, dates and lists on save", () => {
    let s = field(draft(), { type: "number", min: 1, max: 5 });
    no(set(s, "abc"), /number/);
    no(set(s, "9"), /5 or less/);
    expect(rev(ok(set(s, " 3.5 "))).attrs.Origin).toBe("3.5");
    s = field(draft(), { type: "date" });
    no(set(s, "2026-02-31"), /real date/);
    s = field(draft(), { type: "choice", options: ["A", "B"] });
    no(set(s, "C"), /one of/);
    no(act(field(draft(), { type: "yesno", required: true }), "u5", "createItem", { category: "Passive", description: "Odd new widget part", attrs: { Origin: "Maybe" } }), /one of/);
  });
  it("cannot be used to edit a released revision", () => {
    const s = field(buildSeed(), {});
    const r = s.revisions.find((x) => x.status === "Released");
    no(act(s, "u1", "updateRev", { revId: r.id, patch: { attrs: { Origin: "X" } } }), /locked/);
  });
  it("protects history: a used field cannot be renamed, retyped or deleted, only retired", () => {
    let s = ok(set(field(draft(), {}), "Canada"));
    const id = s.fieldDefs[0].id;
    no(op(s, "u5", "fieldSave", { name: "Made in", on: "item", type: "text" }, id), /fixed/);
    no(op(s, "u5", "fieldSave", { name: "Origin", on: "item", type: "number" }, id), /fixed/);
    no(op(s, "u5", "fieldDelete", {}, id), /Retire it/);
    s = ok(op(s, "u5", "fieldState", { active: false }, id));
    expect(rev(s).attrs.Origin).toBe("Canada");
    no(set(s, "Mexico"), /retired/);
  });
  it("refuses names that clash with built-in fields or object internals", () => {
    for (const name of ["Description", "package", "constructor", "__proto__"])
      expect(op(buildSeed(), "u5", "fieldSave", { name, on: "item", type: "text" }).error).toBeTruthy();
  });
  it("keeps a workflow's condition field from being retired or changed under it", () => {
    let s = field(draft(), { name: "Region", on: "change", type: "choice", options: ["CA", "EU"] });
    s = add(s, flow(ALL, { when: { ...any, field: "Region", value: "EU" } }));
    const id = s.fieldDefs[0].id;
    no(op(s, "u5", "fieldState", { active: false }, id), /uses this field/);
    no(op(s, "u5", "fieldSave", { name: "Region", on: "change", type: "choice", options: ["CA", "US"] }, id), /depends on/);
  });
  it("carries request answers to the ECO and hides part answers on restricted products", () => {
    let s = field(buildSeed(), { name: "Region", on: "change", type: "text" });
    changeById(s, "ECR-0012").custom = { Region: "EU" };
    s = draft(s);
    expect(eco(s).custom).toEqual({ Region: "EU" });
    s = field(s, {});
    s = ok(set(s, "Canada"));
    s = ok(op(s, "u5", "restrict", { item: rev(s).itemId, users: [] }));
    expect(redact(s, s.users.find((u) => u.id === "u4")).revisions.find((r) => r.id === rev(s).id).attrs).toEqual({});
  });
});
