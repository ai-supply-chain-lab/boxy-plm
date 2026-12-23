import { it, expect } from "vitest";
import { buildSeed } from "../data/seed.js";
import { apply } from "./actions.js";
import { route, readySteps, valuation } from "./flow.js";
import { currentRev, changeById, parseBomCsv, bomOf } from "./rules.js";
import { waiting } from "./work.js";
import { digiPreview } from "../../market.mjs";
const act = (s, u, name, p) => apply({ ...s, currentUserId: u }, name, p);
const op = (s, u, kind, fields, id) =>
  act(s, u, "operation", { kind, fields, id });
function success(r) {
  expect(r.error).toBeFalsy();
  return r.state;
}
const id = "ECO-0007";
function draft() {
  const s = success(
    act(buildSeed(), "u1", "createEcoFromEcr", { ecrId: "ECR-0012" }),
  );
  return success(
    act(s, "u1", "updateChange", {
      changeId: id,
      patch: { effectiveDate: "2099-01-01" },
    }),
  );
}
const rule = {
  type: "ECO",
  reason: "All",
  priority: "All",
  mode: "Sequential",
  min: 50,
  days: 4,
  steps: ["u4", "u2"],
};
const sign = (s, user, role, changeId = id) =>
  act(s, user, "decide", { changeId, role, decision: "Approved" });
it("routes on cost, freezes reviewers, rejects out of order signatures and captures release costs", () => {
  let s = draft();
  expect(op(s, "u1", "saveRoute", rule).error).toBeTruthy();
  s = success(op(s, "u5", "saveRoute", rule));
  expect(route(s, changeById(s, id)).rule).toBeFalsy();
  s = success(op(s, "u1", "estimate", { amount: 50 }, id));
  s = success(act(s, "u1", "submitChange", { changeId: id }));
  s = success(op(s, "u5", "deleteRoute", {}, s.routes[0].id));
  expect(readySteps(changeById(s, id)).map((x) => x.assignee)).toEqual(["u4"]);
  expect(sign(s, "u2", "Engineering").error).toBeTruthy();
  expect(sign(s, "u5", "Quality").error).toBeTruthy();
  s = success(sign(s, "u4", "Quality"));
  s = success(sign(s, "u2", "Engineering"));
  s = success(act(s, "u1", "releaseChange", { changeId: id }));
  const r = s.revisions.find((x) => x.ecoId === id);
  expect(r.costSnapshot.total).toBe(valuation(s, r).total);
  expect(s.audit[0].userId).toBe("u1");
});
it("delegates in department and moves the notification", () => {
  let s = draft();
  s.users.push({ ...s.users[3], id: "u7", name: "Second reviewer" });
  s = success(op(s, "u5", "saveRoute", { ...rule, min: 0, mode: "Parallel" }));
  s = success(act(s, "u1", "submitChange", { changeId: id }));
  expect(readySteps(changeById(s, id))).toHaveLength(2);
  expect(
    op(s, "u4", "delegate", { role: "Quality", to: "u3", note: "Trip" }, id)
      .error,
  ).toBeTruthy();
  s = success(
    op(s, "u4", "delegate", { role: "Quality", to: "u7", note: "Trip" }, id),
  );
  expect(waiting(s, s.users.at(-1)).some((x) => x.id === id)).toBe(true);
  expect(sign(s, "u4", "Quality").error).toBeTruthy();
  success(sign(s, "u7", "Quality"));
});
it("routes ECRs to engineering intake only after acceptance", () => {
  let s = success(
    op(buildSeed(), "u5", "saveRoute", {
      ...rule,
      type: "ECR",
      steps: ["u2"],
      min: 0,
    }),
  );
  const c = changeById(s, "ECR-0011");
  if (!c.affected.length) c.affected.push({ itemId: "700-00500" });
  s = success(act(s, "u1", "submitChange", { changeId: c.id }));
  expect(changeById(s, c.id).status).toBe("In Review");
  s = success(sign(s, "u2", "Engineering", c.id));
  expect(changeById(s, c.id).status).toBe("Submitted");
});
it("detects duplicate CAD parts and merges mapped rows atomically", () => {
  const s = draft(),
    rev = s.revisions.find((x) => x.ecoId === id && bomOf(s, x.id).length);
  const line = bomOf(s, rev.id)[0],
    t = "Count,Code,Refs\n7," + line.childItemId + ",A7";
  const map = { quantity: 0, part: 1, ref: 2 };
  expect(
    parseBomCsv(s, t + "\n1," + line.childItemId + ",A1", map).errors,
  ).toHaveLength(1);
  const lines = parseBomCsv(s, t, map).lines;
  const after = success(
    act(s, "u1", "importLines", { revId: rev.id, lines, merge: true }),
  );
  expect(bomOf(after, rev.id)[0].qty).toBe(7);
  expect(bomOf(after, rev.id)).toHaveLength(bomOf(s, rev.id).length);
});
it("requires audit findings and reviewed corrective actions", () => {
  const f = {
    type: "Audit",
    item: "700-00500",
    title: "Assembly",
    state: "Open",
    due: "2026-12-12",
    owner: "Priya Raman",
    cause: "Test",
    fix: "test",
    verify: "verified",
  };
  let s = success(op(buildSeed(), "u1", "record", f));
  const row = s.records[0];
  expect(
    op(s, "u4", "record", { ...row, state: "Closed" }, row.id).error,
  ).toMatch(/findings/);
  s = success(
    op(
      s,
      "u1",
      "record",
      {
        ...row,
        auditDate: "2026-10-10",
        scope: "packing",
        findings: "exceptions",
      },
      row.id,
    ),
  );
  success(op(s, "u4", "record", { ...s.records[0], state: "Closed" }, row.id));
});
it("validates exact provider matches, retains missing price and raises lifecycle notices", async () => {
  const s = buildSeed();
  s.aml = s.aml.filter((x) => x.itemId === "700-00500");
  const mock = async (url) => ({
    ok: true,
    json: async () =>
      url.includes("token")
        ? { access_token: "mock" }
        : {
            Products: [
              {
                ManufacturerProductNumber: "IVE-TWR-HC-KIT",
                QuantityAvailable: 0,
                EndOfLife: true,
              },
            ],
          },
  });
  const { text } = await digiPreview(
    s,
    { DIGIKEY_CLIENT_ID: "mock", DIGIKEY_CLIENT_SECRET: "mock" },
    mock,
  );
  const next = success(op(s, "u3", "feed", { type: "market", text }));
  expect(next.quotes[0].price).toBeNull();
  expect(
    waiting(next, next.users[2]).some((x) => x.text.includes("IVE-TWR")),
  ).toBe(true);
});
import { declarations } from "./flow.js";
it("keeps supplier declarations separate and checks expiry", () => {
  const s = buildSeed(),
    item = "700-00500",
    mp = s.aml.find((x) => x.itemId === item).mfrPartId;
  s.avl.push({ id: "extra", mfrPartId: mp, supplierId: "s2" });
  s.files.push({ id: "test", data: "YQ==" });
  s.records = [
    {
      type: "Evidence",
      item,
      mp,
      standard: "RoHS",
      supplier: "s1",
      file: "test",
      state: "Closed",
      reviewedBy: "Dana",
      result: "Compliant",
      issued: "2026-01-01",
      due: "2026-12-31",
    },
  ];
  expect(
    declarations(s, [item], "RoHS", "2026-12-12").map((x) => x[5]),
  ).toEqual(["Compliant", "Missing"]);
  expect(declarations(s, [item], "RoHS", "2027-01-01")[0][5]).toBe("Expired");
});
