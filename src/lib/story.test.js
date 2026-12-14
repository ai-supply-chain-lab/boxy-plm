import { describe, it, expect } from "vitest";
import { buildSeed } from "../data/seed.js";
import { apply } from "./actions.js";
import { bomOf } from "./rules.js";
import { assess } from "./finance.js";
import { persona, storyProgress, storySteps } from "./story.js";

const as = (s, userId) => ({ ...s, currentUserId: userId });
const run = (s, name, payload) => {
  const r = apply(s, name, payload);
  if (r.error) throw new Error(r.error);
  return r.state;
};
const at = (s, seen) => storyProgress(s, seen).step?.id;

describe("guided story", () => {
  it("starts at the problem and names a person for every role it uses", () => {
    const s = buildSeed();
    expect(at(s, {})).toBe("problem");
    expect(at(s, { problem: true })).toBe("eco");
    for (const step of storySteps(s))
      if (step.who) expect(persona(s, step.who), step.id).toBeTruthy();
  });

  it("follows the record from the request to the ERP handoff", () => {
    let s = as(buildSeed(), "u1");
    s = run(s, "createEcoFromEcr", { ecrId: "ECR-0012" });
    const ecoId = s.changes.find((c) => c.type === "ECO" && c.linked.includes("ECR-0012")).id;
    let p = storyProgress(s);
    expect(p.step.id).toBe("swap");
    expect(p.step.go).toMatchObject({ to: "item-200-00021", tab: "bom" });
    expect(p.step.go.rev).toBeTruthy();

    for (const card of ["200-00021", "200-00022"]) {
      const pend = s.revisions.find((r) => r.itemId === card && r.ecoId === ecoId);
      const line = bomOf(s, pend.id).find((l) => l.childItemId === "320-00310");
      s = run(s, "updateBomLine", { lineId: line.id, patch: { childItemId: "320-00315" } });
      if (card === "200-00021") expect(storyProgress(s).step.go.to).toBe("item-200-00022");
    }
    expect(at(s)).toBe("ready");
    expect(storyProgress(s).step.go.to).toBe("change-" + ecoId);

    s = run(s, "addAffected", { changeId: ecoId, itemId: "320-00315" });
    expect(storyProgress(s).step.go).toMatchObject({ to: "item-320-00315", tab: "specs" });
    const newPend = s.revisions.find((r) => r.itemId === "320-00315" && r.ecoId === ecoId);
    s = run(s, "updateRev", { revId: newPend.id, patch: { lifecycle: "Production" } });
    expect(at(s)).toBe("date");

    s = run(as(s, "u3"), "updateChange", { changeId: ecoId, patch: { effectiveDate: "2027-05-03" } });
    expect(at(s)).toBe("submit");
    s = run(s, "submitChange", { changeId: ecoId });
    expect(at(s)).toBe("sign");

    // the story asks for each signer in turn
    const signers = [];
    for (let i = 0; i < 3; i++) {
      const step = storyProgress(s).step;
      expect(step.id).toBe("sign");
      const who = persona(s, step.who);
      signers.push(step.who);
      s = run(as(s, who.id), "decide", {
        changeId: ecoId,
        role: step.who,
        decision: "Approved",
        checklist: [true, true, true],
        comment: "Checked for the story test.",
        ...(step.who === "Supply Chain"
          ? { reviewedImpact: (({ date, totals }) => ({ date, totals }))(assess(s, ecoId)) }
          : {}),
      });
    }
    expect(signers.sort()).toEqual(["Engineering", "Quality", "Supply Chain"]);
    expect(at(s)).toBe("release");

    s = run(as(s, "u1"), "releaseChange", { changeId: ecoId });
    expect(at(s)).toBe("plan");
    expect(at(s, { plan: true })).toBe("erp");
    const end = storyProgress(s, { plan: true, erp: true });
    expect(end.complete).toBe(true);
    expect(end.step).toBe(null);
  });

  it("does not count the closing steps as seen before the release", () => {
    expect(at(buildSeed(), { problem: true, plan: true, erp: true })).toBe("eco");
  });
});
