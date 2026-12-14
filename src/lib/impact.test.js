import { describe, it, expect } from "vitest";
import { buildSeed } from "../data/seed.js";
import { ecrImpact, escalations } from "./impact.js";

describe("ECR impact", () => {
  it("finds the products, builds and exposure behind a part", () => {
    const s = buildSeed();
    const c = s.changes.find((x) => x.id === "ECR-0012"); // VRM controller end of life
    const r = ecrImpact(s, c);
    const vrm = r.rows.find((x) => x.id === "320-00310");
    expect(vrm.parents).toBeGreaterThan(0);
    expect(vrm.flags.join(" ")).toMatch(/EOL/);
    expect(r.products.length).toBeGreaterThan(0);
    expect(r.units).toBeGreaterThan(0);
    expect(r.level).toBe("high");
  });

  it("calls a change to a top-level product with no stock low", () => {
    const s = buildSeed();
    s.buildPlan = [];
    s.stock = {};
    const c = { affected: [{ itemId: "100-00010" }] };
    expect(ecrImpact(s, c).level).toBe("low");
  });

  it("handles a change with no parts", () => {
    const r = ecrImpact(buildSeed(), { affected: [] });
    expect(r.rows).toEqual([]);
    expect(r.level).toBe("low");
  });
});

describe("approval escalation", () => {
  const base = () => ({
    users: [{ id: "u5", name: "Sam Patel", role: "Admin" }, { id: "u4", name: "Dana Okafor", role: "Approver" }],
    alertPolicy: { days: 5 },
    changes: [
      { id: "ECO-1", title: "A", status: "In Review", due: "2026-12-12", approvals: [{ role: "Quality", assignee: "u4" }, { role: "Engineering", decision: "Approved" }] },
      { id: "ECO-2", title: "B", status: "In Review", due: "2026-12-01", approvals: [{ role: "Quality", assignee: "u4" }] },
      { id: "ECO-3", title: "C", status: "In Review", due: "2026-12-20", approvals: [{ role: "Quality" }] },
      { id: "ECO-4", title: "D", status: "Released", due: "2026-11-01", approvals: [] },
    ],
  });
  it("reminds after one day and escalates after the policy period", () => {
    const r = escalations(base(), "2026-12-13");
    expect(r.map((x) => [x.id, x.level, x.daysLate])).toEqual([["ECO-2", "escalate", 12], ["ECO-1", "remind", 1]]);
  });
  it("names who is waited on and who is told", () => {
    const [esc, soft] = escalations(base(), "2026-12-13");
    expect(esc.waitingOn).toEqual([{ role: "Quality", person: "Dana Okafor" }]);
    expect(esc.notify).toEqual(["Dana Okafor", "Sam Patel"]);
    expect(soft.notify).toEqual(["Dana Okafor"]);
    expect(esc.text).toMatch(/Escalated to Sam Patel/);
  });
  it("ignores changes that are not late or not in review", () => {
    expect(escalations(base(), "2026-12-01")).toEqual([]);
  });
});
