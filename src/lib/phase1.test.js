// One test per case in the logic validation report of 2026-12-22, plus a three-level MRP example
// worked out by hand. If one of these fails, a planner would be given a wrong number or a rule
// could be bypassed.
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { buildSeed } from "../data/seed.js";
import { onePlant } from "./onePlant.fixture.js";
import { apply } from "./actions.js";
import { assess, financeState } from "./finance.js";
import { horizon } from "./horizon.js";
import { PLANNING_TABLES } from "./planning.js";
import {
  amlOf,
  avlOf,
  bomOf,
  byBuild,
  changeById,
  currentRev,
  dated,
  itemById,
  nextRev,
  pendingRev,
  planGaps,
  plannedBuilds,
  releasedRev,
  releaseProblems,
  releaseWarnings,
  revStatus,
  supplyPosition,
  whereUsed,
} from "./rules.js";

const TODAY = "2026-12-22";
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(TODAY + "T12:00:00"));
});
afterAll(() => vi.useRealTimers());

const [ENG, LEAD, PLANNER, QUALITY, ADMIN] = ["u1", "u2", "u3", "u4", "u5"];
const act = (s, user, name, payload) => apply({ ...s, currentUserId: user }, name, payload);
const go = (s, user, name, payload) => {
  const r = act(s, user, name, payload);
  if (r.error) throw new Error(name + ": " + r.error);
  return r;
};
const op = (s, user, kind, id, fields) => act(s, user, "operation", { kind, id, fields });

/** A draft ECO on the given items, with a date and an owner. */
function eco(s, items, patch = {}) {
  const made = go(s, ENG, "createChange", {
    type: "ECO",
    title: "Test change",
    description: "Test",
    reason: "Supply",
    priority: "Medium",
    affectedItemIds: items,
  });
  let next = made.state;
  const id = made.result;
  next = go(next, ENG, "updateChange", {
    changeId: id,
    patch: { effectiveDate: "2027-08-01", disposition: "Use up existing stock", ...patch },
  }).state;
  return { s: next, id };
}
const pend = (s, itemId) => pendingRev(s, itemId);
const patchRev = (s, itemId, patch) =>
  go(s, ENG, "updateRev", { revId: pend(s, itemId).id, patch }).state;
function release(s, id) {
  s = go(s, ENG, "submitChange", { changeId: id }).state;
  for (const [u, role] of [
    [LEAD, "Engineering"],
    [PLANNER, "Supply Chain"],
    [QUALITY, "Quality"],
  ])
    s = go(s, u, "decide", { changeId: id, role, decision: "Approved", comment: "Checked" }).state;
  if (!financeState(s, changeById(s, id)).valid)
    s = go(s, PLANNER, "operation", { kind: "financeSign", id, fields: { note: "Agreed with finance." } }).state;
  return go(s, ENG, "releaseChange", { changeId: id }).state;
}
const revOf = (itemId, over = {}) => ({
  id: "x" + itemId,
  itemId,
  rev: "A",
  description: itemId,
  lifecycle: "Production",
  cost: 10,
  uom: "ea",
  leadTimeWeeks: 0,
  attrs: {},
  status: "Released",
  ecoId: null,
  releasedAt: "2026-01-01T00:00:00.000Z",
  releasedBy: "Test",
  ...over,
});

describe("three-level MRP worked by hand", () => {
  // A (1 week to build) = 2 x B.   B (2 weeks) = 3 x C + 1 x D.   C (1 week) = 4 x D.
  // B: 30 in stock.  C: 50 in stock, 10 of it safety stock.
  // D: bought, 200 in stock, 500 arriving 1 June, lead time 3 weeks, minimum 500, pack 250.
  const [A, B, C, D] = ["100-90001", "200-90001", "200-90002", "340-90001"];
  function plant() {
    const s = buildSeed();
    s.items = [
      [A, "Top assembly"],
      [B, "Card assembly"],
      [C, "Card assembly"],
      [D, "Passive"],
    ].map(([id, category]) => ({ id, number: id, category, owner: "Test" }));
    s.revisions = [
      revOf(A, { leadTimeWeeks: 1 }),
      revOf(B, { leadTimeWeeks: 2 }),
      revOf(C, { leadTimeWeeks: 1 }),
      revOf(D),
    ];
    s.bomLines = [
      [A, B, 2],
      [B, C, 3],
      [B, D, 1],
      [C, D, 4],
    ].map(([p, c, qty], i) => ({ id: "l" + i, parentRevId: "x" + p, childItemId: c, qty, refDes: "", find: i + 1 }));
    s.mfrParts = [{ id: "mpD", mfrId: s.manufacturers[0].id, mpn: "D-1", lifecycle: "Active" }];
    s.aml = [{ id: "aD", itemId: D, mfrPartId: "mpD", preference: "Primary" }];
    s.avl = [{ id: "vD", mfrPartId: "mpD", supplierId: s.suppliers[0].id, unitPrice: 1, leadTimeWeeks: 3, moq: 500, pack: 250 }];
    s.stock = {
      [B]: { onHand: 30, onOrder: 0 },
      [C]: { onHand: 50, onOrder: 0, safety: 10 },
      [D]: { onHand: 200, onOrder: 500, deliveries: [{ date: "2027-06-01", qty: 500, line: "PO-1" }] },
    };
    s.changes = [];
    s.buildPlan = [
      { itemId: A, qty: 100, date: "2027-06-28" },
      { itemId: A, qty: 100, date: "2027-07-26" },
    ];
    return s;
  }
  const brief = (rows) => rows.map((r) => [r.need, r.fromStock, r.qty, r.start, r.due]);

  it("plans every subassembly build: quantity, start and finish", () => {
    const s = plant();
    // 100 x 2 = 200, less 30 in stock = 170. A starts one week before 28 June.
    expect(brief(plannedBuilds(s, B))).toEqual([
      [200, 30, 170, "2027-06-07", "2027-06-21"],
      [200, 0, 200, "2027-07-05", "2027-07-19"],
    ]);
    // 170 x 3 = 510, less 50 in stock but keeping 10 safe = 470.
    expect(brief(plannedBuilds(s, C))).toEqual([
      [510, 40, 470, "2027-05-31", "2027-06-07"],
      [600, 0, 600, "2027-06-28", "2027-07-05"],
    ]);
  });
  it("adds up the bought part, dates each need and sizes the order", () => {
    const p = supplyPosition(plant(), D);
    // C needs 470 x 4 = 1,880 by 31 May and 600 x 4 = 2,400 by 28 June.
    // B needs 170 by 7 June and 200 by 5 July.
    expect(p.timeline.map((t) => [t.date, t.received, t.need, t.balance])).toEqual([
      ["2027-05-31", 0, 1880, -1680],
      ["2027-06-01", 500, 0, -1180],
      ["2027-06-07", 0, 170, -1350],
      ["2027-06-28", 0, 2400, -3750],
      ["2027-07-05", 0, 200, -3950],
    ]);
    expect(p.gross).toBe(4650);
    expect(p.net).toBe(3950); // 4,650 - 200 - 500
    expect(p.buy).toBe(4000); // next multiple of 250
    expect(p.firstGap).toBe("2027-05-31");
    expect(p.orderBy).toBe("2027-05-10"); // three weeks earlier
  });
  it("groups the same numbers by finished build for the coverage grid", () => {
    expect(byBuild(supplyPosition(plant(), D)).map((r) => [r.date, r.need, r.needBy, r.balance, r.orderBy])).toEqual([
      ["2027-06-28", 2050, "2027-05-31", -1350, "2027-05-10"],
      ["2027-07-26", 2600, "2027-06-28", -3950, "2027-06-07"],
    ]);
  });
  it("gives the 18-month view the same totals", () => {
    const s = plant();
    const rows = ["2027-06", "2027-07"].map((month) => ({ month, qty: 100, material: A, firm: true }));
    const { series } = horizon(s, rows, { start: "2027-01", day: 28 }).parts.find((x) => x.id === D);
    expect(series.filter((m) => m.qty).map((m) => [m.day, m.by, m.qty])).toEqual([
      ["2027-06-28", "2027-05-31", 2050],
      ["2027-07-28", "2027-06-30", 2600],
    ]);
  });
});

describe("high severity", () => {
  it("1. refuses to release an assembly that contains a never-released part", () => {
    let { s, id } = eco(buildSeed(), ["200-00021"]);
    const made = go(s, ENG, "createItem", { category: "Passive", description: "Unproven coupling element zz", cost: 1 });
    s = made.state;
    const child = made.result;
    s = go(s, ENG, "updateRev", { revId: currentRev(s, child).id, patch: { lifecycle: "Production" } }).state;
    s = go(s, ENG, "addBomLine", { revId: pend(s, "200-00021").id, childItemId: child, qty: 5 }).state;
    expect(releaseProblems(s, changeById(s, id)).join(" ")).toContain(child + ", which has never been released");
    expect(act(s, ENG, "submitChange", { changeId: id }).error).toBeTruthy();
    // releasing the part on the same ECO clears it, once it has an approved source
    s = go(s, ENG, "addAffected", { changeId: id, itemId: child }).state;
    expect(releaseProblems(s, changeById(s, id)).join(" ")).not.toContain("never been released");
  });

  it("2. says so when it cannot look inside an assembly", () => {
    const s = buildSeed();
    expect(planGaps(s)).toEqual([]);
    const card = "200-00021";
    expect(supplyPosition(s, "370-00901").gross).toBeGreaterThan(0);
    const unreleased = {
      ...s,
      revisions: s.revisions.map((r) => (r.itemId === card ? { ...r, status: "Working", releasedAt: null } : r)),
    };
    const gaps = planGaps(unreleased);
    expect(gaps.length).toBeGreaterThan(0);
    expect(gaps.every((g) => g.itemId === card && /No released revision/.test(g.reason))).toBe(true);
  });

  it("3. keeps the old revision in use until the effective date", () => {
    let { s, id } = eco(buildSeed(), ["200-00021"], { effectiveDate: "2027-08-01" });
    const before = supplyPosition(s, "320-00310").gross;
    const line = bomOf(s, pend(s, "200-00021").id).find((l) => l.childItemId === "320-00310");
    s = go(s, ENG, "removeBomLine", { lineId: line.id }).state;
    s = release(s, id);
    const oldRev = currentRev(s, "200-00021"),
      newRev = releasedRev(s, "200-00021");
    expect(newRev.rev).not.toBe(oldRev.rev);
    expect(revStatus(s, newRev)).toMatchObject({ starts: "2027-08-01" });
    expect(revStatus(s, oldRev)).toMatchObject({ ends: "2027-08-01" });
    expect(whereUsed(s, "320-00310").map((x) => x.item.id)).toContain("200-00021");
    expect(whereUsed(dated(s, "2027-08-01"), "320-00310").map((x) => x.item.id)).not.toContain("200-00021");
    // every build is before August, so demand has not moved
    expect(supplyPosition(s, "320-00310").gross).toBe(before);
    // and nobody can retire the part while those builds still need it
    const second = eco(s, ["320-00310"], { effectiveDate: "2027-04-01" });
    const retired = patchRev(second.s, "320-00310", { lifecycle: "Obsolete" });
    expect(releaseProblems(retired, changeById(retired, second.id)).join(" ")).toMatch(/200-00021/);
  });

  it("4. changes approved manufacturers on a released part only through an ECO", () => {
    const asic = "300-00101";
    let s = buildSeed();
    const real = amlOf(s, asic)[0];
    const fake = { itemId: asic, mfrId: s.manufacturers[1].id, mpn: "FAKE-1", preference: "Primary" };
    expect(act(s, ENG, "addAml", fake).error).toMatch(/Add it to an ECO/);
    expect(act(s, ENG, "removeAml", { amlId: real.id }).error).toMatch(/Add it to an ECO/);
    const draft = eco(s, [asic]);
    s = go(draft.s, ENG, "addAml", fake).state;
    expect(amlOf(s, asic).map((a) => a.part.mpn)).toEqual(amlOf(buildSeed(), asic).map((a) => a.part.mpn));
    expect(changeById(s, draft.id).sourceEdits).toHaveLength(1);
    expect(amlOf(release(s, draft.id), asic).map((a) => a.part.mpn)).toContain("FAKE-1");
    // a proposed change can be withdrawn, and a submitted one is frozen
    const dropped = go(s, ENG, "dropSourceEdit", { changeId: draft.id, editId: changeById(s, draft.id).sourceEdits[0].id }).state;
    expect(changeById(dropped, draft.id).sourceEdits).toEqual([]);
    const sent = go(s, ENG, "submitChange", { changeId: draft.id }).state;
    expect(act(sent, ENG, "addAml", { ...fake, mpn: "FAKE-2" }).error).toMatch(/frozen/);
  });

  it("5. uses finished cards before asking for ASICs, and prices them in the finance gate", () => {
    let s = buildSeed();
    const asic = "300-00101",
      card = "200-00021";
    const per = bomOf(s, currentRev(s, card).id).find((l) => l.childItemId === asic)?.qty;
    expect(per).toBeGreaterThan(0);
    const before = supplyPosition(s, asic).gross;
    expect(before).toBe(440);
    s = go(s, PLANNER, "setStock", { itemId: card, patch: { onHand: 240 } }).state;
    const cardNeed = plannedBuilds(s, card).reduce((n, b) => n + b.need, 0);
    const used = Math.min(240, cardNeed);
    expect(used).toBeGreaterThan(0);
    expect(supplyPosition(s, asic).gross).toBe(before - used * per);
    // scrapping that card from day one strands every one of them
    const draft = eco(s, [card], { effectiveDate: "2027-01-04", disposition: "Scrap existing stock" });
    const row = assess(draft.s, draft.id).lines.find((x) => x.id === card);
    expect(row).toMatchObject({ made: true, scrapQty: 240 });
    expect(row.scrap).toBeCloseTo(240 * row.price, 0);
    expect(row.price).toBeGreaterThan(0);
  });

  it("6. steps each level back by its own build time", () => {
    const s = buildSeed();
    const row = supplyPosition(s, "300-00101").byProduct.find((r) => r.item.id === "100-00010");
    // 6 weeks of workstation build and 10 of card build before 3 May
    expect(row).toMatchObject({ buildDate: "2027-05-03", date: "2027-01-11" });
  });

  it("7. counts an ordered purchase request as supply until the ERP reports it", () => {
    const id = "320-00310";
    let s = onePlant(buildSeed());
    expect(supplyPosition(s, id).buy).toBe(1600);
    s = go(s, PLANNER, "operation", { kind: "requisition", fields: { item: id, qty: 1600, reason: "Shortage" } }).state;
    const pr = s.requisitions[0].id;
    s = go(s, PLANNER, "operation", { kind: "requisition", id: pr, fields: { status: "Ordered", po: "PO-77" } }).state;
    const p = supplyPosition(s, id);
    expect(p.onOrder).toBe(1600);
    expect(p.buy).toBe(0);
    expect(op(s, PLANNER, "requisition", undefined, { item: id, qty: 1600, reason: "Shortage" }).error).toBeTruthy();
    // a planning system reading the feed sees it too
    expect(PLANNING_TABLES.receipts[2](s).filter((r) => r.item === id)).toEqual([
      { item: id, order: "PO-77", quantity: 1600, dueDate: s.requisitions[0].arrival },
    ]);
    // the ERP then reports the same order: 1,600 in total, not 3,200
    s = go(s, PLANNER, "operation", { kind: "feed", fields: { type: "deliveries", text: "part,po_line,quantity,arrival\n" + id + ",PO-77,1600,2027-05-14" } }).state;
    expect(supplyPosition(s, id).onOrder).toBe(1600);
  });

  it("8. leaves out orders with no date or a passed date, and lists them", () => {
    const id = "320-00310";
    const s = buildSeed();
    const base = supplyPosition(s, id).net;
    s.stock[id] = { onHand: 300, deliveries: [
      { date: "2026-11-02", qty: 400, line: "PO-1" },
      { date: "", qty: 100, line: "PO-2" },
      { date: TODAY, qty: 50, line: "PO-3" },
    ] };
    const p = supplyPosition(s, id);
    expect(p.onOrder).toBe(550);
    expect(p.unconfirmed).toBe(500);
    expect(p.chase.map((r) => [r.line, r.why])).toEqual([["PO-1", "Overdue"], ["PO-2", "No arrival date"]]);
    expect(p.net).toBe(base - 50);
    // the 18-month view follows the same rule
    const rows = [{ month: "2027-05", qty: 60, material: "100-00010", firm: true }];
    const { series } = horizon(s, rows, { start: "2027-01", day: 3 }).parts.find((x) => x.id === id);
    const may = series.find((m) => m.qty);
    expect([may.opening + may.before, may.net]).toEqual([350, 130]);
  });
});

describe("medium and low severity", () => {
  it("stops one person from creating and approving a change, unless an Admin gives a reason", () => {
    let s = buildSeed();
    const made = go(s, ADMIN, "createChange", { type: "ECO", title: "Solo", description: "x", reason: "Supply", priority: "Low" });
    s = go(made.state, ADMIN, "addAffected", { changeId: made.result, itemId: "200-00021" }).state;
    s = go(s, ADMIN, "updateChange", { changeId: made.result, patch: { effectiveDate: "2027-08-01", disposition: "Use up existing stock" } }).state;
    s = go(s, ADMIN, "submitChange", { changeId: made.result }).state;
    const sign = { changeId: made.result, role: "Engineering", decision: "Approved", comment: "ok" };
    expect(act(s, ADMIN, "decide", sign).error).toMatch(/You created this change/);
    expect(act(s, ADMIN, "decide", { ...sign, override: "short" }).error).toMatch(/at least 10/);
    s = go(s, ADMIN, "decide", { ...sign, override: "Line down, approver on leave" }).state;
    const step = changeById(s, made.result).approvals.find((a) => a.role === "Engineering");
    expect(step.override.reason).toBe("Line down, approver on leave");
    expect(s.audit.some((e) => e.action === "Emergency override" && e.target === made.result)).toBe(true);
  });

  it("stops one Admin from signing for two departments", () => {
    let { s, id } = eco(buildSeed(), ["200-00021"]);
    s = go(s, ENG, "submitChange", { changeId: id }).state;
    s = go(s, ADMIN, "decide", { changeId: id, role: "Engineering", decision: "Approved", comment: "ok" }).state;
    expect(act(s, ADMIN, "decide", { changeId: id, role: "Quality", decision: "Approved", comment: "ok" }).error).toMatch(/already signed for Engineering/);
  });

  it("buys from the primary source, then on price, and reports a part nobody can sell", () => {
    const id = "320-00310";
    const s = buildSeed();
    const link = amlOf(s, id)[0];
    const other = s.suppliers.find((x) => x.id !== avlOf(s, link.part.id)[0].supplierId);
    s.avl = [...s.avl, { id: "cheap", mfrPartId: link.part.id, supplierId: other.id, unitPrice: 0.01, leadTimeWeeks: 1, moq: 1, pack: 1 }];
    expect(supplyPosition(s, id).offer.id).toBe("cheap");
    // a planner's own choice always wins
    s.stock = { ...s.stock, [id]: { ...s.stock[id], offer: avlOf(s, link.part.id)[0].id } };
    expect(supplyPosition(s, id).offer.id).toBe(avlOf(s, link.part.id)[0].id);
    // a last-time-buy date in the past means no order can be placed
    const late = buildSeed();
    late.mfrParts = late.mfrParts.map((m) => (m.id === link.part.id ? { ...m, ltbDate: "2026-12-01" } : m));
    const p = supplyPosition(late, id);
    expect(p.buy).toBe(0);
    expect(p.uncovered).toBe(1600);
    expect(p.blocked).toBeTruthy();
    expect(p.net).toBeGreaterThan(0);
  });

  it("checks whole units, repeated designators and the designator count", () => {
    let { s, id } = eco(buildSeed(), ["200-00021"]);
    const rev = pend(s, "200-00021"),
      line = bomOf(s, rev.id)[0];
    const set = (patch) => ({ ...s, bomLines: s.bomLines.map((l) => (l.id === line.id ? { ...l, ...patch } : l)) });
    const problems = (x) => releaseProblems(x, changeById(x, id)).join(" ");
    expect(problems(set({ qty: 12.5, refDes: "U1" }))).toMatch(/whole/i);
    expect(problems(set({ qty: 2, refDes: "U1, U1" }))).toMatch(/U1/);
    const off = set({ qty: 3, refDes: "U901, U902" });
    expect(problems(off)).toBe("");
    expect(releaseWarnings(off, changeById(off, id)).join(" ")).toMatch(/designator/i);
  });

  it("removes a source from one item without touching another that shares it", () => {
    let s = buildSeed();
    const made = go(s, ENG, "createItem", { category: "Passive", description: "Shared source probe qq", cost: 1 });
    s = made.state;
    const from = amlOf(s, "320-00310")[0],
      offers = avlOf(s, from.part.id).length;
    s = go(s, ENG, "addAml", { itemId: made.result, mfrId: from.part.mfrId, mpn: from.part.mpn.toLowerCase(), preference: "Primary" }).state;
    const link = amlOf(s, made.result)[0];
    expect(link.part.id).toBe(from.part.id); // same record, not a twin
    expect(act(s, ENG, "addAml", { itemId: made.result, mfrId: from.part.mfrId, mpn: from.part.mpn, preference: "Alternate" }).error).toMatch(/already/);
    s = go(s, ENG, "removeAml", { amlId: link.id }).state;
    expect(avlOf(s, from.part.id)).toHaveLength(offers);
  });

  it("validates lifecycle, dates, units and cost in the data layer", () => {
    const { s, id } = eco(buildSeed(), ["200-00022"]);
    const revId = pend(s, "200-00022").id;
    const bad = (patch) => act(s, ENG, "updateRev", { revId, patch }).error;
    expect(bad({ lifecycle: "Banana" })).toBeTruthy();
    expect(bad({ uom: " " })).toBeTruthy();
    expect(bad({ cost: -1 })).toBeTruthy();
    expect(act(s, ENG, "updateChange", { changeId: id, patch: { effectiveDate: "2027-02-30" } }).error).toMatch(/real effective date/);
    const prod = patchRev(s, "200-00022", { lifecycle: "Production" });
    const released = { ...prod, revisions: prod.revisions.map((r) => (r.itemId === "200-00022" && r.status === "Released" ? { ...r, lifecycle: "Production" } : r)) };
    expect(act(released, ENG, "updateRev", { revId, patch: { lifecycle: "In Design" } }).error).toBeTruthy();
  });

  it("lets only the author and named roles edit a draft", () => {
    const { s, id } = eco(buildSeed(), ["200-00021"]);
    const edit = (user, patch) => act(s, user, "updateChange", { changeId: id, patch }).error;
    expect(edit(QUALITY, { effectiveDate: "2027-09-01" })).toBeTruthy();
    expect(edit(PLANNER, { title: "Mine now" })).toBeTruthy();
    expect(edit(PLANNER, { effectiveDate: "2027-09-01" })).toBeFalsy();
    expect(edit(ADMIN, { title: "Clearer title" })).toBeFalsy();
  });

  it("records who accepted a request when it becomes an ECO", () => {
    const { state } = go(buildSeed(), ENG, "createEcoFromEcr", { ecrId: "ECR-0012" });
    expect(JSON.stringify(changeById(state, "ECR-0012").triage)).toMatch(/Accepted/);
  });

  it("can skip the revision letters that are easy to misread", () => {
    expect(["H", "N", "P", "R", "W", "Y"].map((r) => nextRev(r, "skip"))).toEqual(["J", "P", "R", "T", "Y", "AA"]);
    let s = buildSeed();
    expect(op(s, ENG, "revisionScheme", undefined, { scheme: "skip" }).error).toMatch(/Admin/);
    s = go(s, ADMIN, "operation", { kind: "revisionScheme", fields: { scheme: "skip" } }).state;
    s.revisions = s.revisions.map((r) => (r.itemId === "200-00021" && r.status === "Released" ? { ...r, rev: "H" } : r));
    expect(pend(eco(s, ["200-00021"]).s, "200-00021").rev).toBe("J");
  });
});

describe("workspaces saved before these rules", () => {
  it("load and plan without the new fields", () => {
    const s = buildSeed();
    s.requisitions = [{ id: "PR-0001", item: "320-00310", qty: 1600, status: "Ordered", po: "OLD" }];
    // an old order without an arrival is not guessed at
    expect(supplyPosition(s, "320-00310").buy).toBe(1600);
    expect(itemById(s, "320-00310")).toBeTruthy();
    expect(s.revisionScheme).toBeUndefined();
    expect(planGaps(s)).toEqual([]);
  });
});
