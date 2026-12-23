import { describe, it, expect } from "vitest";
import { buildSeed } from "../data/seed.js";
import { apply } from "./actions.js";
import {
  nextRev,
  nextNumber,
  currentRev,
  releasedRev,
  dated,
  bomOf,
  rolledCost,
  whereUsed,
  topAssembliesUsing,
  releaseProblems,
  changeById,
  diffBom,
  sourcingFlags,
  flatBom,
  parseBomCsv,
  supplyPosition,
} from "./rules.js";

const as = (s, userId) => ({ ...s, currentUserId: userId });
const seedAs = (userId) => as(buildSeed(), userId);
const run = (s, name, payload) => {
  const r = apply(s, name, payload);
  if (r.error) throw new Error(r.error);
  return r;
};

describe("basics", () => {
  it("bumps revision letters", () => {
    expect(nextRev("A")).toBe("B");
    expect(nextRev("Z")).toBe("AA");
    expect(nextRev(null)).toBe("A");
  });
  it("numbers by category prefix", () => {
    const s = buildSeed();
    expect(nextNumber(s.items, "Power IC")).toBe("320-00321");
  });
  it("seed has one released revision per released item", () => {
    const s = buildSeed();
    expect(releasedRev(s, "200-00021").rev).toBe("C");
    expect(currentRev(s, "320-00315").status).toBe("Working");
  });
});

describe("BOM and where-used", () => {
  it("rolls up cost through levels", () => {
    const s = buildSeed();
    const card = rolledCost(s, "200-00021");
    const ws = rolledCost(s, "100-00010");
    expect(card).toBeGreaterThan(1450);
    expect(ws).toBeCloseTo(
      420 + 4 * card + rolledCost(s, "700-00500") + 310,
      5,
    );
  });
  it("finds parents and top assemblies", () => {
    const s = buildSeed();
    const parents = whereUsed(s, "320-00310").map((p) => p.item.number);
    expect(parents).toEqual([
      "200-00021",
      "200-00022",
      "200-00030",
      "200-00031",
    ]);
    expect(topAssembliesUsing(s, "320-00310").sort()).toEqual([
      "100-00010",
      "100-00011",
      "200-00022",
      "200-00030",
    ]);
  });
  it("flattens quantities", () => {
    const s = buildSeed();
    const gddr = flatBom(s, "100-00010").find(
      (r) => r.item.number === "310-00201",
    );
    expect(gddr.qty).toBe(64);
  });
  it("flags EOL and single source", () => {
    const s = buildSeed();
    expect(sourcingFlags(s, "320-00310").map((f) => f.text)).toEqual([
      "Single source",
      "Manufacturer EOL",
    ]);
    expect(sourcingFlags(s, "310-00201")).toEqual([]);
    expect(sourcingFlags(s, "300-00101").map((f) => f.text)).toEqual([
      "Sole source by design",
    ]);
    expect(sourcingFlags(s, "700-00500").map((f) => f.text)).toEqual([
      "Sole source by design",
    ]);
  });
  it("parses pasted CSV", () => {
    const s = buildSeed();
    const { lines, errors } = parseBomCsv(
      s,
      "part,qty,ref\n340-00501,4,C1-C4\n999-1,2,",
    );
    expect(lines).toEqual([
      { childItemId: "340-00501", qty: 4, refDes: "C1-C4" },
    ]);
    expect(errors.length).toBe(1);
  });
});

describe("demo story: VRM controller EOL", () => {
  it("runs ECR to released revisions", () => {
    let s = seedAs("u1"); // Priya, Engineer
    const { state: s1, result: ecoId } = run(s, "createEcoFromEcr", {
      ecrId: "ECR-0012",
    });
    s = s1;
    expect(ecoId).toBe("ECO-0007");
    const eco = changeById(s, ecoId);
    expect(
      eco.affected.map((a) => `${a.itemId}:${a.fromRev}>${a.toRev}`),
    ).toEqual(["320-00310:A>B", "200-00021:C>D", "200-00022:B>C"]);
    expect(changeById(s, "ECR-0012").status).toBe("In Work");

    // swap the controller on both cards
    for (const card of ["200-00021", "200-00022"]) {
      const pend = s.revisions.find(
        (r) => r.itemId === card && r.ecoId === ecoId,
      );
      const line = bomOf(s, pend.id).find((l) => l.childItemId === "320-00310");
      s = run(s, "updateBomLine", {
        lineId: line.id,
        patch: { childItemId: "320-00315" },
      }).state;
    }
    // old controller becomes Obsolete: blocked because E1 and E2 still use it
    const oldPend = s.revisions.find(
      (r) => r.itemId === "320-00310" && r.ecoId === ecoId,
    );
    s = run(s, "updateRev", {
      revId: oldPend.id,
      patch: { lifecycle: "Obsolete" },
    }).state;
    let probs = releaseProblems(s, changeById(s, ecoId));
    expect(probs.some((p) => p.includes("200-00031"))).toBe(true);
    expect(
      // never released, so nothing may be released on top of it
      probs.some((p) => p.includes("320-00315, which has never been released")),
    ).toBe(true);
    // keep old part as Not for New Design instead, and release the new controller
    s = run(s, "updateRev", {
      revId: oldPend.id,
      patch: { lifecycle: "Not for New Design" },
    }).state;
    s = run(s, "addAffected", { changeId: ecoId, itemId: "320-00315" }).state;
    const newPend = s.revisions.find(
      (r) => r.itemId === "320-00315" && r.ecoId === ecoId,
    );
    s = run(s, "updateRev", {
      revId: newPend.id,
      patch: { lifecycle: "Production" },
    }).state;
    expect(releaseProblems(s, changeById(s, ecoId)).join(" ")).toMatch(
      /effective date/,
    );
    s = run(as(s, "u3"), "updateChange", {
      changeId: ecoId,
      patch: { effectiveDate: "2027-04-01" },
    }).state;
    s = as(s, "u1");
    expect(releaseProblems(s, changeById(s, ecoId))).toEqual([]);

    s = run(s, "submitChange", { changeId: ecoId }).state;
    expect(
      apply(s, "decide", {
        changeId: ecoId,
        role: "Quality",
        decision: "Approved",
      }).error,
    ).toMatch(/Only the Quality approver/);
    s = run(as(s, "u2"), "decide", {
      changeId: ecoId,
      role: "Engineering",
      decision: "Approved",
    }).state;
    s = run(as(s, "u3"), "decide", {
      changeId: ecoId,
      role: "Supply Chain",
      decision: "Approved",
    }).state;
    s = run(as(s, "u4"), "decide", {
      changeId: ecoId,
      role: "Quality",
      decision: "Approved",
    }).state;
    expect(changeById(s, ecoId).status).toBe("Approved");
    // the financial gate: release is blocked until Supply Chain signs the impact
    expect(
      apply(as(s, "u1"), "releaseChange", { changeId: ecoId }).error,
    ).toMatch(/financial gate/);
    s = run(as(s, "u3"), "operation", {
      kind: "financeSign",
      id: ecoId,
      fields: { note: "Use up remaining stock before cutover." },
    }).state;
    s = run(as(s, "u1"), "releaseChange", { changeId: ecoId }).state;

    expect(releasedRev(s, "200-00021").rev).toBe("D");
    expect(releasedRev(s, "200-00022").rev).toBe("C");
    expect(releasedRev(s, "320-00315").lifecycle).toBe("Production");
    expect(changeById(s, "ECR-0012").status).toBe("Closed");
    // released, but the cards keep using the old controller until 1 April
    expect(whereUsed(s, "320-00310").map((p) => p.item.number)).toEqual([
      "200-00021",
      "200-00022",
      "200-00030",
      "200-00031",
    ]);
    expect(
      whereUsed(dated(s, "2027-04-01"), "320-00310").map((p) => p.item.number),
    ).toEqual(["200-00030", "200-00031"]);
    const d = diffBom(
      s,
      s.revisions.find((r) => r.itemId === "200-00021" && r.rev === "C").id,
      releasedRev(s, "200-00021").id,
    );
    expect(
      d
        .filter((x) => x.type !== "same")
        .map((x) => `${x.type}:${x.childItemId}`),
    ).toEqual(["removed:320-00310", "added:320-00315"]);
  });

  it("locks released revisions and blocks viewers", () => {
    const s = seedAs("u1");
    const rel = releasedRev(s, "200-00021");
    expect(
      apply(s, "updateRev", { revId: rel.id, patch: { cost: 1 } }).error,
    ).toMatch(/locked/);
    expect(
      apply(as(s, "u6"), "createItem", {
        category: "Passive",
        description: "x",
      }).error,
    ).toMatch(/role/);
  });

  it("rejection sends the ECO back to draft", () => {
    let s = as(buildSeed(), "u3");
    s = run(s, "decide", {
      changeId: "ECO-0006",
      role: "Supply Chain",
      decision: "Rejected",
      comment: "Wait for stock",
    }).state;
    expect(changeById(s, "ECO-0006").status).toBe("Rejected");
    s = run(as(s, "u1"), "reviseChange", { changeId: "ECO-0006" }).state;
    expect(changeById(s, "ECO-0006").status).toBe("Draft");
  });

  it("blocks BOM loops", () => {
    let s = seedAs("u1");
    const { state, result: num } = run(s, "createItem", {
      category: "Card assembly",
      description: "Test card",
    });
    s = state;
    const w = currentRev(s, num);
    s = run(s, "addBomLine", {
      revId: w.id,
      childItemId: "320-00315",
      qty: 1,
    }).state;
    expect(
      apply(s, "addBomLine", { revId: w.id, childItemId: num }).error,
    ).toMatch(/itself/);
  });
});

import { buildLessons } from "./lessons.js";
describe("lessons", () => {
  it("computes answers from the seed", () => {
    const ls = buildLessons(buildSeed());
    const t = (id) => ls.flatMap((l) => l.tasks).find((x) => x.id === id);
    expect(t("l1a").answer).toBe(64);
    expect(t("l1b").answer).toBe(1200);
    expect(t("l1c").answer).toBe("300-00101");
    expect(t("l2a").answer).toBe(4);
    expect(t("l2c").answer).toBe(8);
    expect(t("l3a").options.some((o) => o.value === t("l3a").answer)).toBe(
      true,
    );
    expect(
      t("l3b").options.find((o) => o.value === t("l3b").answer).label,
    ).toMatch(/Digi-Key: 10 wk/);
    expect(
      t("l3c").options.find((o) => o.value === t("l3c").answer).label,
    ).toMatch(/Direct from manufacturer: 16 wk/);
    expect(t("l4a").done).toBe(false);
    expect(t("l5a").answer).toBe(1600); // before the fix: 60x8 + 120x8 + 200x2 + 40x1 = 1880, less 300
  });
  it("sizes the last-time buy after the fix releases", () => {
    let s = seedAs("u1");
    const eco = run(s, "createEcoFromEcr", { ecrId: "ECR-0012" });
    s = eco.state;
    for (const card of ["200-00021", "200-00022"]) {
      const pend = s.revisions.find(
        (r) => r.itemId === card && r.ecoId === eco.result,
      );
      s = run(s, "updateBomLine", {
        lineId: bomOf(s, pend.id).find((l) => l.childItemId === "320-00310").id,
        patch: { childItemId: "320-00315" },
      }).state;
    }
    s = run(s, "addAffected", {
      changeId: eco.result,
      itemId: "320-00315",
    }).state;
    s = run(s, "updateRev", {
      revId: s.revisions.find(
        (r) => r.itemId === "320-00315" && r.ecoId === eco.result,
      ).id,
      patch: { lifecycle: "Production" },
    }).state;
    s = run(s, "updateChange", {
      changeId: eco.result,
      patch: { effectiveDate: "2027-04-01" },
    }).state;
    s = run(s, "submitChange", { changeId: eco.result }).state;
    for (const [u, role] of [
      ["u2", "Engineering"],
      ["u3", "Supply Chain"],
      ["u4", "Quality"],
    ])
      s = run(as(s, u), "decide", {
        changeId: eco.result,
        role,
        decision: "Approved",
        comment: "ok",
      }).state;
    s = run(as(s, "u3"), "operation", {
      kind: "financeSign",
      id: eco.result,
      fields: { note: "Use up remaining stock before cutover." },
    }).state;
    s = run(as(s, "u1"), "releaseChange", { changeId: eco.result }).state;
    const p = supplyPosition(s, "320-00310");
    expect([p.gross, p.net, p.buy]).toEqual([1000, 800, 800]); // the 100 at South are no use to North
    expect(supplyPosition(s, "320-00315").gross).toBe(880);
    s = run(as(s, "u3"), "setBuildQty", {
      itemId: "100-00011",
      qty: 130,
    }).state;
    expect(supplyPosition(s, "320-00310").net).toBe(880);
  });
});

describe("planner controls", () => {
  const draft = () =>
    run(seedAs("u1"), "createEcoFromEcr", { ecrId: "ECR-0012" }).state;
  const changeId = "ECO-0007";
  it("freezes edits and files after review and requires fresh signatures", () => {
    let s = draft();
    const r = s.revisions.find((x) => x.ecoId === changeId);
    s = run(s, "updateChange", {
      changeId,
      patch: { effectiveDate: "2027-06-01" },
    }).state;
    s = run(s, "submitChange", { changeId }).state;
    for (const [i, role] of [
      "Engineering",
      "Supply Chain",
      "Quality",
    ].entries())
      s = run(as(s, "u" + (i + 2)), "decide", {
        changeId,
        role,
        decision: "Approved",
      }).state;
    s = as(s, "u1");
    expect(
      apply(s, "updateRev", { revId: r.id, patch: { description: "x" } }).error,
    ).toMatch(/locked/);
    expect(
      apply(s, "attachFile", {
        ownerType: "revision",
        ownerId: r.id,
        name: "x",
      }).error,
    ).toMatch(/locked/);
    s = run(s, "operation", { kind: "recall", id: changeId }).state;
    expect(changeById(s, changeId).approvals).toEqual([]);
    expect(apply(s, "releaseChange", { changeId }).error).toBeTruthy();
  });
  it("rejects invalid replacements before saving", () => {
    const s = draft(),
      r = s.revisions.find(
        (x) => x.ecoId === changeId && x.itemId === "200-00021",
      ),
      lines = bomOf(s, r.id);
    for (const patch of [
      { qty: 0 },
      { qty: -1 },
      { childItemId: r.itemId },
      { childItemId: lines[1].childItemId },
    ])
      expect(
        apply(s, "updateBomLine", { lineId: lines[0].id, patch }).error,
      ).toBeTruthy();
  });
  it("restores ECR and cleans copied files after cancellation", () => {
    const s = run(draft(), "cancelChange", { changeId }).state;
    expect(changeById(s, "ECR-0012").status).toBe("Submitted");
    expect(
      s.files.filter(
        (x) =>
          x.ownerType === "revision" &&
          !s.revisions.find((r) => r.id === x.ownerId),
      ),
    ).toHaveLength(0);
  });
  it("keeps future revisions out of earlier plans", () => {
    let s = draft();
    const r = s.revisions.find(
      (x) => x.ecoId === changeId && x.itemId === "200-00021",
    );
    const line = bomOf(s, r.id).find((x) => x.childItemId === "320-00310");
    s = run(s, "updateBomLine", { lineId: line.id, patch: { qty: 3 } }).state;
    s = run(s, "updateChange", {
      changeId,
      patch: { effectiveDate: "2099-01-01" },
    }).state;
    s = run(s, "submitChange", { changeId }).state;
    for (const [i, role] of [
      "Engineering",
      "Supply Chain",
      "Quality",
    ].entries())
      s = run(as(s, "u" + (i + 2)), "decide", {
        changeId,
        role,
        decision: "Approved",
      }).state;
    s = run(as(s, "u1"), "releaseChange", { changeId }).state;
    expect(supplyPosition(s, "320-00310").gross).toBe(1880);
    s.buildPlan[0].date = "2099-01-01";
    expect(supplyPosition(s, "320-00310").gross).toBe(2120);
  });
  it("distinguishes minimum, pack size and late orders", () => {
    const s = draft(),
      id = "320-00310",
      v = supplyPosition(s, id).offer;
    Object.assign(
      s.avl.find((x) => x.id === v.id),
      { moq: 100, pack: 10 },
    );
    s.stock[id] = { onHand: 1770, onOrder: 110, eta: "2099-01-01" };
    expect(supplyPosition(s, id).buy).toBe(110);
  });
  it("links a corrective action to its change request", () => {
    const s = run(seedAs("u3"), "operation", {
      kind: "record",
      fields: { type: "CAPA", title: "Fan", item: "510-00077" },
    }).state;
    const x = run(s, "operation", { kind: "escalate", id: s.records[0].id });
    expect(x.state.records[0].ecr).toBe(x.result);
  });
});
it("rolls back every line in a failed import", () => {
  const r = run(seedAs("u1"), "createItem", {
    category: "Card assembly",
    description: "Trial",
  });
  const revId = currentRev(r.state, r.result).id;
  const line = { childItemId: "320-00310", qty: 2 };
  const bad = apply(r.state, "importLines", { revId, lines: [line, line] });
  expect(bad.error).toBeTruthy();
  expect(bomOf(bad.state, revId)).toHaveLength(0);
});
