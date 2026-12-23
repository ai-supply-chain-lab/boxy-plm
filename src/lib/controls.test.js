import { it, expect } from "vitest";
import { apply } from "./actions.js";
import { inventory, outstanding, today } from "./controls.js";
import { buildSeed } from "../data/seed.js";
const act = (s, u, n, p) => apply({ ...s, currentUserId: u }, n, p);
const ctl = (s, u, kind, id, fields) =>
  act(s, u, "control", { kind, id, fields });
const base = {
  type: "Requirement",
  item: "200-00021",
  owner: "u2",
  title: "Test power",
  criteria: "Pass current test",
  due: today(),
  start: today(),
};
function draft() {
  const e = act(buildSeed(), "u1", "createEcoFromEcr", { ecrId: "ECR-0012" });
  return act(e.state, "u1", "updateChange", {
    changeId: e.result,
    patch: { effectiveDate: "2099-01-01" },
  }).state;
}
const changeId = "ECO-0007";
it("blocks ECO submission until independent acceptance", () => {
  const a = ctl(draft(), "u1", "assign", null, { ...base, change: changeId });
  expect(outstanding(a.state, changeId)).toHaveLength(1);
  expect(act(a.state, "u1", "submitChange", { changeId }).error).toMatch(
    /gates/,
  );
  expect(
    ctl(a.state, "u1", "complete", a.result, { note: "Self" }).error,
  ).toBeTruthy();
  const fail = ctl(a.state, "u2", "fail", a.result, { note: "Low voltage" });
  expect(outstanding(fail.state, changeId)).toHaveLength(1);
  const pass = ctl(fail.state, "u2", "complete", a.result, {
    note: "Trace 12",
  });
  expect(
    act(pass.state, "u1", "submitChange", { changeId }).error,
  ).toBeUndefined();
});
it("applies a first approval policy only from an admin", () => {
  const s = draft(),
    policy = { priority: "High", first: "Quality", days: 5 };
  expect(ctl(s, "u1", "route", null, policy).error).toBeTruthy();
  const set = ctl(s, "u5", "route", null, policy);
  const submitted = act(set.state, "u1", "submitChange", { changeId });
  expect(
    act(submitted.state, "u2", "decide", {
      changeId,
      role: "Engineering",
      decision: "Approved",
    }).error,
  ).toMatch(/Quality must review/);
});
it("validates predecessors, file requirements and recurrence", () => {
  const a = ctl(buildSeed(), "u1", "assign", null, {
    ...base,
    type: "Review",
    repeat: 30,
  });
  const b = ctl(a.state, "u1", "assign", null, { ...base, parent: a.result });
  expect(
    ctl(b.state, "u2", "complete", b.result, { note: "verified" }).error,
  ).toMatch(/predecessor/);
  const done = ctl(b.state, "u2", "complete", a.result, { note: "reviewed" });
  expect(done.state.controls[0].previous).toBe(a.result);
  expect(
    ctl(a.state, "u1", "assign", null, { ...base, type: "Training" }).error,
  ).toMatch(/document/);
  expect(
    ctl(a.state, "u1", "assign", null, {
      ...base,
      type: "FMEA",
      severity: 11,
      occurrence: 1,
      detection: 10,
    }).error,
  ).toBeTruthy();
});
it("preserves a checked-out document until check-in", () => {
  const s = draft(),
    rev = s.revisions.find((x) => x.ecoId === changeId);
  const f = act(s, "u1", "attachFile", {
    ownerType: "revision",
    ownerId: rev.id,
    name: "test",
    data: "eA==",
    size: 1,
  });
  const id = f.state.files.at(-1).id;
  const a = ctl(f.state, "u1", "checkout", id);
  expect(act(a.state, "u1", "removeFile", { fileId: id }).error).toBeTruthy();
  expect(act(a.state, "u1", "submitChange", { changeId }).error).toMatch(
    /Check in/,
  );
  expect(
    ctl(a.state, "u1", "checkin", id, { note: "Done" }).error,
  ).toBeUndefined();
});
it("keeps scenario calculations local and validates purchase dates", () => {
  const s = buildSeed(),
    copy = structuredClone(s);
  const x = inventory(s).find((r) => r.id === "320-00310");
  expect(x.buy).toBe(1600);
  expect(inventory(s, 100, "", 1).find((r) => r.id === x.id).deadline).toBe(
    "2026-08-17", // 20 week supplier lead, before 16 weeks of card and server assembly
  );
  expect(inventory(s, 0).reduce((n, x) => n + x.buy, 0)).toBe(0);
  expect(inventory(s, 200).find((r) => r.id === x.id).gross).toBe(3760);
  expect(s).toEqual(copy);
});
it("records previous transfer outcomes", () => {
  const post = (s, status) =>
    act(s, "u3", "operation", {
      kind: "receipt",
      id: "ECO-0005",
      fields: { status },
    });
  const r = post(
    post(buildSeed(), "Simulation failed").state,
    "Simulation matched",
  );
  expect(
    r.state.changes.find((c) => c.id === "ECO-0005").transferHistory[0].status,
  ).toBe("Simulation failed");
});
import { impact } from "./controls.js";
import { bomOf } from "./rules.js";
it("previews pending demand by effective date without releasing", () => {
  const s = draft();
  const r = s.revisions.find(
    (x) => x.ecoId === changeId && x.itemId === "200-00021",
  );
  const l = bomOf(s, r.id).find((x) => x.childItemId === "320-00310");
  const change = act(s, "u1", "updateBomLine", {
    lineId: l.id,
    patch: { qty: 3 },
  });
  const rows = impact(change.state, changeId, "2027-01-01");
  expect(rows.find((x) => x.id === "320-00310").delta).toBeGreaterThan(0);
  expect(impact(change.state, changeId, "2099-01-01")).toHaveLength(0);
});
it("issues nonduplicated RFQs for listed sources only", () => {
  const s = buildSeed(),
    item = "320-00310",
    supplier = inventory(s).find((x) => x.id === item).offer.supplier.id;
  const f = { item, due: today(), suppliers: [supplier] };
  const a = ctl(s, "u3", "rfq", null, f);
  expect(a.state.records[0].rfq).toEqual(a.result);
  expect(ctl(a.state, "u3", "rfq", null, f).error).toMatch(/open RFQ/);
  expect(
    ctl(s, "u3", "rfq", null, { ...f, suppliers: [supplier, "unlisted"] }).state
      .records?.length || 0,
  ).toBe(s.records.length);
});
it("invalidates completed verification if the draft changes", () => {
  const a = ctl(draft(), "u1", "assign", null, { ...base, change: changeId });
  const pass = ctl(a.state, "u2", "complete", a.result, { note: "Passed" });
  const x = act(pass.state, "u1", "updateChange", {
    changeId,
    patch: { disposition: "Scrap" },
  });
  expect(outstanding(x.state, changeId)).toHaveLength(1);
});
