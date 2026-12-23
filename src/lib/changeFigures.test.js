import { afterAll, beforeAll, describe, it, expect, vi } from "vitest";
import { buildSeed } from "../data/seed.js";
import { apply } from "./actions.js";
import { api } from "./api.js";
import { assess } from "./finance.js";
import { runout } from "./review.js";
import { bomOf, supplyPosition } from "./rules.js";
import { persona, storyProgress } from "./story.js";

// The figures a planner sees for one change have to agree wherever they are shown: Stock run-out,
// Financial impact and Plant cutover, before and after release.

const DAY = "2027-05-03";

// "Too late to order" depends on the calendar, so these run on one fixed day.
beforeAll(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T12:00:00Z") }));
afterAll(() => vi.useRealTimers());

const as = (s, userId) => ({ ...s, currentUserId: userId });
const run = (s, name, payload) => {
  const r = apply(s, name, payload);
  if (r.error) throw new Error(r.error);
  return r.state;
};

/** ECR-0012 drafted as an ECO: both cards take 320-00315 in place of 320-00310. */
function drafted() {
  let s = run(as(buildSeed(), "u1"), "createEcoFromEcr", { ecrId: "ECR-0012" });
  const id = s.changes.find((c) => c.type === "ECO" && c.linked.includes("ECR-0012")).id;
  for (const card of ["200-00021", "200-00022"]) {
    const rev = s.revisions.find((r) => r.itemId === card && r.ecoId === id);
    const line = bomOf(s, rev.id).find((l) => l.childItemId === "320-00310");
    s = run(s, "updateBomLine", { lineId: line.id, patch: { childItemId: "320-00315" } });
  }
  s = run(s, "addAffected", { changeId: id, itemId: "320-00315" });
  const rev = s.revisions.find((r) => r.itemId === "320-00315" && r.ecoId === id);
  s = run(s, "updateRev", { revId: rev.id, patch: { lifecycle: "Production" } });
  s = run(as(s, "u3"), "updateChange", { changeId: id, patch: { effectiveDate: DAY } });
  return { s, id };
}

function released() {
  let { s, id } = drafted();
  s = run(s, "submitChange", { changeId: id });
  let signed;
  while (storyProgress(s).step.id === "sign") {
    const role = storyProgress(s).step.who;
    const { date, totals } = assess(s, id);
    if (role === "Supply Chain") signed = totals;
    s = run(as(s, persona(s, role).id), "decide", {
      changeId: id, role, decision: "Approved", checklist: [true, true, true], comment: "Checked.",
      ...(role === "Supply Chain" ? { reviewedImpact: { date, totals } } : {}),
    });
  }
  return { s: run(as(s, "u1"), "releaseChange", { changeId: id }), id, signed };
}

const change = (s, id) => s.changes.find((c) => c.id === id);

describe("one buy cost for a change", () => {
  it("shows the same new buys in Stock run-out and Financial impact", () => {
    const { s, id } = drafted();
    const option = runout(s, change(s, id)).options.find((o) => o.date === DAY);
    const { totals } = assess(s, id);
    expect(option.newBuys).toBe(totals.newBuys);
    expect(option.avoided).toBe(totals.avoided);
    expect(totals.newBuys).toBe(6120);
  });

  it("buys what the Supply plan would buy once the change is released", () => {
    const { s, id, signed } = released();
    const { buy, offer } = supplyPosition(s, "320-00315");
    const cost = Math.round(buy * offer.unitPrice * 100) / 100;
    expect(cost).toBeGreaterThan(0);
    expect(signed.newBuys).toBe(cost);
    expect(assess(s, id).lines.filter((x) => x.id === "320-00315").reduce((n, x) => n + x.newBuy, 0)).toBe(cost);
  });
});

describe("a change after release", () => {
  it("keeps the figures that were signed", () => {
    const { s, id, signed } = released();
    expect(change(s, id).status).toBe("Released");
    expect(signed.exposure).toBe(620);
    expect(assess(s, id).totals).toEqual(signed);
  });

  it("gives them to other systems too", () => {
    const { s, id, signed } = released();
    const admin = s.users.find((u) => u.role === "Admin");
    const r = api(s, admin, "GET", `/api/v1/changes/${id}/financial-impact`);
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.body)).toContain(`"exposure":${signed.exposure}`);
  });

  it("does not touch the saved record while working them out", () => {
    const { s, id } = released();
    const before = JSON.stringify(s);
    assess(s, id);
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe("the replacement part has to be there in time", () => {
  it("names the day it is needed, ahead of the cutover by the build time", () => {
    const { s, id } = drafted();
    const need = assess(s, id).replacements.filter((x) => x.id === "320-00315");
    // Each plant's first build from the cutover on is built after its parts arrive: 11 January for North,
    // 3 May for South. Fourteen weeks before those days are 5 October and 25 January.
    expect(need).toMatchObject([
      { plant: "NORTH", neededOn: "2027-01-11", short: 720, leadTimeWeeks: 14, orderBy: "2026-10-05", arrives: "2027-03-31", late: true },
      { plant: "SOUTH", neededOn: "2027-05-03", short: 160, leadTimeWeeks: 14, orderBy: "2027-01-25", arrives: "2027-03-31", late: false },
    ]);
  });

  it("warns when an order placed today would be late, and offers a date it can make", () => {
    const { s, id } = drafted();
    const r = runout(s, change(s, id));
    expect(r.late.map((x) => x.id)).toContain("320-00315");
    expect(r.inTime > r.date).toBe(true);
    expect(assess(s, id, r.inTime).replacements.some((x) => x.late)).toBe(false);
    expect(r.options.map((o) => o.date)).toContain(r.inTime);
  });

  it("stays quiet when enough is already in stock", () => {
    const { s, id } = drafted();
    s.stock = { ...s.stock, "320-00315": { onHand: 5000, onOrder: 0, safety: 0, receipts: [] } };
    expect(runout(s, change(s, id)).late || []).toEqual([]);
  });
});

describe("the planning lookup", () => {
  it("notices stock of an assembly changed in place", () => {
    const s = buildSeed();
    const before = supplyPosition(s, "320-00310").gross;
    s.stock["200-00021"] = { ...s.stock["200-00021"], onHand: 5000 };
    expect(supplyPosition(s, "320-00310").gross).toBeLessThan(before);
    s.stock["200-00021"].onHand = 0;
    expect(supplyPosition(s, "320-00310").gross).toBeGreaterThanOrEqual(before);
  });
});
