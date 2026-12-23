import { describe, it, expect } from "vitest";
import { buildSeed } from "../data/seed.js";
import { apply } from "./actions.js";
import { assess, financeState } from "./finance.js";
import { redact } from "./access.js";
import { effectiveRev, packet, supplyPosition } from "./rules.js";
import { cutoverAt, plantBuilds, plantRev, plantStockOf, siteProblems, splitProblems } from "./plants.js";
import { assessPlant, plantPlan } from "./plantplan.js";
import { mbomFor, mbomProblems, mbomState, reconcile, mbomFollowUps } from "./mbom.js";
import { deviationState, remainingOf } from "./deviations.js";

const as = (s, id) => ({ ...s, currentUserId: id });
const [ENG, LEAD, PLAN, QUAL, ADMIN, VIEW] = ["u1", "u2", "u3", "u4", "u5", "u6"];
const op = (s, u, kind, id, fields) => apply(as(s, u), "operation", { kind, id, fields });
const ok = (r) => {
  expect(r.error).toBeUndefined();
  return r.state;
};
const act = (s, u, name, p) => ok(apply(as(s, u), name, p));

const CARD = "200-09001", OLD = "320-09001", NEW = "320-09002", GLUE = "340-09001";

/**
 * Small enough to check by hand. One card uses 2 of the OLD part. ECO: use 2 of the NEW part instead.
 * 160 cards to build: 100 at Main on 7 June, 60 at South on 14 June. Lead times are zero.
 */
function world() {
  const s = buildSeed();
  const rev = (itemId, cost) => ({
    id: "r-" + itemId, itemId, rev: "A", description: "Test " + itemId, lifecycle: "Production", cost, uom: "ea",
    leadTimeWeeks: 0, attrs: {}, status: "Released", ecoId: null, releasedAt: "2026-01-05T12:00:00.000Z", releasedBy: "Lee Chen",
  });
  const parts = [[CARD, "Card assembly", 0], [OLD, "Power IC", 5], [NEW, "Power IC", 4], [GLUE, "Passive", 1]];
  Object.assign(s, {
    items: parts.map(([id, category]) => ({ id, number: id, category, owner: "Priya Raman", createdAt: "2026-01-01" })),
    revisions: parts.map(([id, , cost]) => rev(id, cost)),
    bomLines: [{ id: "x1", parentRevId: "r-" + CARD, childItemId: OLD, qty: 2, refDes: "U1-U2", find: 10 }],
    mfrParts: [OLD, NEW, GLUE].map((id) => ({ id: "mp-" + id, mfrId: "m1", mpn: "T-" + id, lifecycle: "Active", rohs: "Compliant", reach: "Compliant" })),
    aml: [OLD, NEW, GLUE].map((id) => ({ id: "a-" + id, itemId: id, mfrPartId: "mp-" + id, preference: "Primary" })),
    avl: [[OLD, 5], [NEW, 4], [GLUE, 1]].map(([id, unitPrice]) => ({ id: "v-" + id, mfrPartId: "mp-" + id, supplierId: "s1", unitPrice, leadTimeWeeks: 0, moq: 1, pack: 1 })),
    files: [], changes: [], records: [], audit: [], alternates: [], priceHistory: [],
    stock: { [OLD]: { onHand: 250, onOrder: 0 }, [NEW]: { onHand: 50, onOrder: 0 }, [GLUE]: { onHand: 0, onOrder: 0 } },
    buildPlan: [{ itemId: CARD, qty: 160, date: "2027-06-07" }],
  });
  for (const k of ["plants", "plantStock", "receiptPlants", "mboms", "deviations"]) delete s[k];
  return s;
}
function twoPlants() {
  let s = ok(op(world(), PLAN, "plantSave", undefined, { code: "SOUTH", name: "South plant" }));
  s = ok(op(s, PLAN, "plantStock", OLD, { plant: "SOUTH", onHand: 90 }));
  return ok(op(s, PLAN, "plantBuild", CARD, { plant: "SOUTH", qty: 60, date: "2027-06-14", lot: 7 }));
}
/** Draft ECO: OLD out, NEW in. Main starts 1 June (before its build), South 1 July (after its build). */
function withEco(s = twoPlants()) {
  const r = apply(as(s, ENG), "createChange", { type: "ECO", title: "Swap controller", reason: "Cost", priority: "High", description: "", disposition: "Use up existing stock", effectiveDate: "2027-06-01", affectedItemIds: [CARD] });
  s = ok(r);
  const id = r.result;
  const pend = s.revisions.find((x) => x.ecoId === id);
  s = act(s, ENG, "addBomLine", { revId: pend.id, childItemId: NEW, qty: 2, refDes: "U1-U2" });
  s = act(s, ENG, "removeBomLine", { lineId: s.bomLines.find((l) => l.parentRevId === pend.id && l.childItemId === OLD).id });
  return { s, id, pend: pend.id };
}
const row = (s, plant, id) => plantPlan(s, plant).rows.find((x) => x.id === id);

describe("a workspace without plants", () => {
  it("plans its one plant exactly like the company", () => {
    const s = world();
    const co = supplyPosition(s, OLD),
      one = row(s, "MAIN", OLD);
    expect([one.gross, one.net, one.buy, one.onHand]).toEqual([co.gross, co.net, co.buy, co.onHand]);
    expect(packet(s, { id: "x", affected: [] })).not.toHaveProperty("sites");
  });
});

describe("plants share the company totals", () => {
  it("gives the main plant whatever the others do not hold", () => {
    const s = twoPlants();
    expect(plantStockOf(s, "MAIN", OLD).onHand).toBe(160);
    expect(plantStockOf(s, "SOUTH", OLD).onHand).toBe(90);
    expect(plantBuilds(s).map((b) => [b.plant, b.qty, b.date])).toEqual([["MAIN", 100, "2027-06-07"], ["SOUTH", 60, "2027-06-14"]]);
  });
  it("keeps the shares equal to the total after a stock count", () => {
    const s = act(twoPlants(), PLAN, "setStock", { itemId: OLD, patch: { onHand: 300 } });
    expect(plantStockOf(s, "MAIN", OLD).onHand + plantStockOf(s, "SOUTH", OLD).onHand).toBe(300);
  });
  it("refuses to give out more than there is, and flags it when the total later drops", () => {
    const s = twoPlants();
    expect(op(s, PLAN, "plantStock", OLD, { plant: "SOUTH", onHand: 251 }).error).toMatch(/Only 250/);
    expect(op(s, PLAN, "plantBuild", CARD, { plant: "SOUTH", qty: 161 }).error).toMatch(/Only 160/);
    expect(splitProblems(s)).toEqual([]);
    const low = act(s, PLAN, "setStock", { itemId: OLD, patch: { onHand: 40 } });
    expect(splitProblems(low)[0].text).toMatch(/claim 90 on hand.*total is 40/);
  });
  it("sends a dated order line to a plant and keeps it there after a re-import", () => {
    const feed = (s) => ok(op(s, PLAN, "feed", undefined, { type: "deliveries", text: `part,po_line,quantity,arrival\n${OLD},PO1-1,40,2027-05-01\n${OLD},PO1-2,10,2027-05-02` }));
    let s = ok(op(feed(twoPlants()), PLAN, "plantReceipt", "PO1-1", { plant: "SOUTH" }));
    s = feed(s);
    expect(plantStockOf(s, "SOUTH", OLD).onOrder).toBe(40);
    expect(plantStockOf(s, "MAIN", OLD).onOrder).toBe(10);
  });
  it("lets only Supply Chain or an Admin set shares, and protects a plant in use", () => {
    const s = twoPlants();
    for (const u of [ENG, QUAL, VIEW]) expect(op(s, u, "plantStock", OLD, { plant: "SOUTH", onHand: 1 }).error).toBeTruthy();
    expect(op(s, PLAN, "plantRemove", "SOUTH").error).toMatch(/still has/);
    expect(op(s, PLAN, "plantRemove", "MAIN").error).toMatch(/main plant/i);
    for (const bad of ["", "-1", "1.5"]) expect(op(s, PLAN, "plantStock", OLD, { plant: "SOUTH", onHand: bad }).error).toMatch(/whole quantity/);
  });
});

describe("report test: one ECO cuts over two plants on different dates", () => {
  const setup = () => {
    let { s, id, pend } = withEco();
    s = ok(op(s, PLAN, "plantTerms", id, { plant: "SOUTH", date: "2027-07-01" }));
    return { s, id, pend };
  };
  it("gives each plant the right exposure", () => {
    const { s, id } = setup();
    const [main, south] = [assessPlant(s, id, "MAIN"), assessPlant(s, id, "SOUTH")];
    // Main switches before its build: 160 OLD x $5 are stranded; it needs 200 NEW, has 50, buys 150 x $4.
    // It no longer buys the 40 OLD it was short (200 needed, 160 on hand): 40 x $5 avoided.
    expect(main.totals).toMatchObject({ stranded: 800, committed: 0, exposure: 800, newBuys: 600, avoided: 200 });
    // South builds before 1 July, so nothing changes there.
    expect(south.totals).toMatchObject({ stranded: 0, exposure: 0, newBuys: 0, avoided: 0 });
    // The ECO adds up its plants.
    expect(assess(s, id).totals.exposure).toBe(800);
    // One company-wide date would strand all 250 OLD x $5, because it ignores that South still builds with them.
    expect(assess(s, id, "2027-06-01").totals.stranded).toBe(1250);
    expect(assess(s, id).plants.map((p) => p.plant)).toEqual(["MAIN", "SOUTH"]);
  });
  it("applies a different disposition per part and site", () => {
    let { s, id } = setup();
    s = ok(op(s, PLAN, "plantDisposition", id, { item: OLD, plant: "MAIN", action: "Rework existing stock", unitCost: 1.5 }));
    s = ok(op(s, PLAN, "plantDisposition", id, { plant: "SOUTH", action: "Scrap existing stock" }));
    const a = assess(s, id);
    expect(a.lines.find((x) => x.plant === "MAIN" && x.id === OLD)).toMatchObject({ action: "Rework existing stock", rework: 240, scrap: 0 });
    expect(a.totals).toMatchObject({ rework: 240, exposure: 1040, scrap: 0 });
    // Move South's date before its build and its 90 units are scrapped.
    s = ok(op(s, PLAN, "plantTerms", id, { plant: "SOUTH", date: "2027-06-10" }));
    expect(assessPlant(s, id, "SOUTH").totals).toMatchObject({ stranded: 450, scrap: 450, rework: 0 });
  });
  it("gives each plant the right shortages after release, and voids a sign-off when a plant date moves", () => {
    let { s, id } = setup();
    s = act(s, ENG, "submitChange", { changeId: id });
    for (const [u, role] of [[LEAD, "Engineering"], [PLAN, "Supply Chain"], [QUAL, "Quality"]])
      s = act(s, u, "decide", { changeId: id, role, decision: "Approved", comment: "ok" });
    expect(apply(as(s, ENG), "releaseChange", { changeId: id }).error).toMatch(/financial gate/);
    s = ok(op(s, PLAN, "financeSign", id, { note: "Main sells the rest back" }));
    const moved = structuredClone(s);
    moved.changes.find((c) => c.id === id).sites[0].date = "2027-06-10";
    expect(financeState(moved, moved.changes.find((c) => c.id === id)).valid).toBe(false);
    s = act(s, ENG, "releaseChange", { changeId: id });
    expect(row(s, "MAIN", OLD)).toMatchObject({ gross: 0, net: 0, onHand: 160 });
    expect(row(s, "MAIN", NEW)).toMatchObject({ gross: 200, onHand: 50, net: 150 });
    expect(row(s, "SOUTH", OLD)).toMatchObject({ gross: 120, onHand: 90, net: 30 });
    expect(row(s, "SOUTH", NEW)).toBeUndefined();
    expect(s.changes.find((c) => c.id === id).exportPacket.sites).toEqual([
      { plant: "MAIN", effective: "2027-06-01" },
      { plant: "SOUTH", effective: "2027-07-01" },
    ]);
  });
  it("locks plant dates once the ECO leaves Draft and rejects dates before the last release", () => {
    let { s, id } = setup();
    const early = ok(op(s, PLAN, "plantTerms", id, { plant: "SOUTH", date: "2025-12-01" }));
    expect(siteProblems(early, early.changes.find((c) => c.id === id))[0]).toMatch(/cannot start before/);
    expect(apply(as(early, ENG), "submitChange", { changeId: id }).error).toMatch(/plant dates/);
    s = act(s, ENG, "submitChange", { changeId: id });
    expect(op(s, PLAN, "plantTerms", id, { plant: "SOUTH", date: "2027-08-01" }).error).toMatch(/Draft/);
  });
});

describe("effectivity by lot", () => {
  it("starts on the first planned build that carries the lot, and follows it when the plan moves", () => {
    let { s, id } = withEco();
    const c = () => s.changes.find((x) => x.id === id);
    s = ok(op(s, PLAN, "plantTerms", id, { plant: "SOUTH", date: "2027-09-01", fromLot: 7 }));
    expect(cutoverAt(s, c(), "SOUTH")).toMatchObject({ date: "2027-06-14", basis: "Lot", lot: 7 });
    s = ok(op(s, PLAN, "plantBuild", CARD, { plant: "SOUTH", qty: 60, date: "2027-08-02", lot: 7 }));
    expect(cutoverAt(s, c(), "SOUTH").date).toBe("2027-08-02");
    s = ok(op(s, PLAN, "plantTerms", id, { plant: "SOUTH", date: "2027-09-01", fromLot: 8 }));
    expect(cutoverAt(s, c(), "SOUTH")).toMatchObject({ date: "2027-09-01", basis: "Lot not planned yet" });
    expect(cutoverAt(s, c(), "MAIN")).toEqual({ date: "2027-06-01", basis: "ECO date" });
  });
});

describe("manufacturing BOMs", () => {
  const start = (s = twoPlants()) => {
    const r = op(s, ENG, "mbomCreate", undefined, { item: CARD, plant: "SOUTH" });
    return { s: ok(r), id: r.result };
  };
  const get = (s, id) => s.mboms.find((m) => m.id === id);
  it("starts as a copy, needs a reason for each difference, and a second person to release", () => {
    let { s, id } = start();
    expect(reconcile(s, get(s, id)).map((r) => r.kind)).toEqual(["Same"]);
    s = ok(op(s, ENG, "mbomLine", id, { part: GLUE, qty: 3, step: "Bond" }));
    expect(mbomProblems(s, get(s, id))[0]).toMatch(/say why it is added/);
    expect(op(s, LEAD, "mbomRelease", id).error).toMatch(/say why/);
    s = ok(op(s, ENG, "mbomReason", id, { part: GLUE, reason: "Underfill at South" }));
    expect(op(s, ENG, "mbomRelease", id).error).toBeTruthy();
    s = ok(op(s, LEAD, "mbomRelease", id));
    expect(op(s, ENG, "mbomLine", id, { part: GLUE, qty: 4 }).error).toMatch(/locked/);
  });
  it("drives planning at its own plant only, scrap allowance included", () => {
    let { s, id } = start();
    s = ok(op(s, ENG, "mbomLine", id, { part: GLUE, qty: 3, reason: "Underfill" }));
    s = ok(op(s, ENG, "mbomLine", id, { part: OLD, scrapPct: 5 }));
    expect(row(s, "SOUTH", GLUE)).toBeUndefined(); // a draft changes nothing
    s = ok(op(s, LEAD, "mbomRelease", id));
    expect(row(s, "SOUTH", GLUE).gross).toBe(180); // 60 x 3
    expect(row(s, "SOUTH", OLD).gross).toBe(126); // 60 x 2 x 1.05
    expect(row(s, "MAIN", GLUE)).toBeUndefined();
    expect(row(s, "MAIN", OLD).gross).toBe(200);
  });
  it("carries the plant's choices to a new revision and says which plants still need one", () => {
    let { s, id } = start();
    s = ok(op(s, ENG, "mbomLine", id, { part: GLUE, qty: 3, step: "Bond", reason: "Underfill" }));
    s = ok(op(s, LEAD, "mbomRelease", id));
    const eco = withEco(s);
    s = eco.s;
    const c = s.changes.find((x) => x.id === eco.id);
    expect(mbomFollowUps(s, c)).toMatchObject([{ plant: "SOUTH", ready: false }]);
    const r = op(s, ENG, "mbomCreate", undefined, { item: CARD, plant: "SOUTH", revId: eco.pend });
    s = ok(r);
    expect(get(s, r.result).lines.map((l) => [l.childItemId, l.qty])).toEqual([[NEW, 2], [GLUE, 3]]);
    expect(get(s, r.result).reasons[GLUE]).toBe("Underfill");
    s = ok(op(s, LEAD, "mbomRelease", r.result));
    expect(mbomFollowUps(s, c)[0].ready).toBe(true);
    // Engineering edits the draft afterwards: the plant BOM is out of date and planning stops using it.
    s = act(s, ENG, "updateBomLine", { lineId: s.bomLines.find((l) => l.parentRevId === eco.pend).id, patch: { qty: 3 } });
    expect(mbomState(s, get(s, r.result)).state).toBe("Out of date");
    expect(mbomFor(s, CARD, "SOUTH", eco.pend)).toBeNull();
  });
  it("refuses loops, part units and unreleased parts", () => {
    let { s, id } = start();
    expect(op(s, ENG, "mbomLine", id, { part: CARD, qty: 1 }).error).toMatch(/loop/);
    expect(op(s, ENG, "mbomLine", id, { part: GLUE, qty: 1.5 }).error).toMatch(/whole units/);
    expect(op(s, PLAN, "mbomLine", id, { part: GLUE, qty: 1 }).error).toMatch(/Engineer/);
    s.revisions.find((r) => r.itemId === GLUE).status = "Working";
    s = ok(op(s, ENG, "mbomLine", id, { part: GLUE, qty: 1, reason: "x" }));
    expect(op(s, LEAD, "mbomRelease", id).error).toMatch(/never been released/);
  });
});

describe("deviations and waivers", () => {
  const DAY = new Date().toLocaleDateString("sv-SE");
  const form = { type: "Deviation", title: "Use new controller", item: OLD, plant: "SOUTH", substitute: NEW, qty: 20, from: DAY, to: "2027-06-30", reason: "South is 30 short" };
  const raise = (s, f = form) => {
    const r = op(s, PLAN, "deviationSave", undefined, f);
    return { s: ok(r), id: r.result };
  };
  const approve = (s, id) => {
    s = ok(op(s, PLAN, "deviationSubmit", id));
    s = ok(op(s, LEAD, "deviationDecide", id, { role: "Engineering", decision: "Approved" }));
    return ok(op(s, QUAL, "deviationDecide", id, { role: "Quality", decision: "Approved" }));
  };
  it("covers a shortage up to its limit, at its plant only, and moves the need to the substitute", () => {
    let { s, id } = raise(twoPlants());
    expect(row(s, "SOUTH", OLD).net).toBe(30); // not approved yet: no effect
    s = approve(s, id);
    expect(row(s, "SOUTH", OLD)).toMatchObject({ net: 10, covered: 20, onOrder: 0 });
    expect(row(s, "SOUTH", NEW)).toMatchObject({ gross: 20, net: 20 });
    expect(row(s, "MAIN", OLD).net).toBe(40);
  });
  it("does nothing when the part is not short, or when the build is outside the window", () => {
    let { s, id } = raise(twoPlants(), { ...form, to: "2027-06-01" });
    s = approve(s, id);
    expect(row(s, "SOUTH", OLD).net).toBe(30);
    s = act(s, PLAN, "setStock", { itemId: OLD, patch: { onHand: 400 } });
    s = ok(op(s, PLAN, "plantStock", OLD, { plant: "SOUTH", onHand: 200 }));
    const again = raise(s);
    expect(row(approve(again.s, again.id), "SOUTH", NEW)).toBeUndefined();
  });
  it("counts use against the limit and then stops", () => {
    let { s, id } = raise(twoPlants());
    expect(op(s, PLAN, "deviationUse", id, { qty: 5 }).error).toMatch(/draft/);
    s = approve(s, id);
    s = ok(op(s, PLAN, "deviationUse", id, { qty: 15, lot: "7" }));
    expect(op(s, PLAN, "deviationUse", id, { qty: 6 }).error).toMatch(/Only 5 of 20/);
    expect(remainingOf(s.deviations[0])).toBe(5);
    s = ok(op(s, PLAN, "deviationUse", id, { qty: 5 }));
    expect(deviationState(s.deviations[0])).toBe("Used up");
    expect(deviationState({ ...s.deviations[0], uses: [] }, "2027-07-01")).toBe("Expired");
  });
  it("needs two different approvers, neither of them the author", () => {
    let { s, id } = raise(twoPlants());
    s = ok(op(s, PLAN, "deviationSubmit", id));
    expect(op(s, PLAN, "deviationDecide", id, { role: "Quality", decision: "Approved" }).error).toBeTruthy();
    s = ok(op(s, ADMIN, "deviationDecide", id, { role: "Engineering", decision: "Approved" }));
    expect(op(s, ADMIN, "deviationDecide", id, { role: "Quality", decision: "Approved" }).error).toMatch(/different person/);
    expect(op(s, QUAL, "deviationDecide", id, { role: "Quality", decision: "Rejected" }).error).toMatch(/Say why/);
  });
  it("requires lots on a waiver, a limit, an end date and a usable substitute", () => {
    const s = twoPlants();
    const err = (f) => op(s, PLAN, "deviationSave", undefined, { ...form, ...f }).error;
    expect(err({ type: "Waiver" })).toMatch(/lots/);
    expect(err({ qty: 0 })).toMatch(/limit/);
    expect(err({ to: "2020-01-01" })).toMatch(/end date/);
    expect(err({ substitute: OLD })).toMatch(/different part/);
    expect(op(s, VIEW, "deviationSave", undefined, form).error).toMatch(/Read-only/);
  });
});

describe("restricted products", () => {
  it("hides their manufacturing BOMs and deviations", () => {
    const s = twoPlants();
    s.mboms = [{ id: "MBOM-1", itemId: CARD, lines: [] }];
    s.deviations = [{ id: "DEV-1", item: OLD }];
    s.access = { levels: {}, restricted: { [CARD]: [] } };
    const seen = redact(s, s.users.find((u) => u.id === PLAN));
    expect(seen.mboms).toEqual([]);
    expect(seen.deviations).toHaveLength(1);
  });
});

/**
 * Three levels, by hand. A server uses 1 card (2 weeks to assemble the server, 3 weeks to build a card).
 * 100 servers: 60 at Main on 7 June 2027, 40 at South on 5 July 2027. Cards in stock: 25, of which 10 at South.
 */
describe("per-plant planning on the multi-level engine", () => {
  const TOP = "100-09001";
  const deep = () => {
    let s = twoPlants();
    s.items.push({ id: TOP, number: TOP, category: "Top assembly", owner: "Priya Raman", createdAt: "2026-01-01" });
    s.revisions.push({ ...s.revisions[0], id: "r-" + TOP, itemId: TOP, leadTimeWeeks: 2 });
    s.revisions.find((r) => r.itemId === CARD).leadTimeWeeks = 3;
    s.bomLines.push({ id: "x2", parentRevId: "r-" + TOP, childItemId: CARD, qty: 1, refDes: "", find: 10 });
    s.stock[CARD] = { onHand: 25, onOrder: 0 };
    s.buildPlan = [{ itemId: TOP, qty: 100, date: "2027-06-07" }];
    s = ok(op(s, PLAN, "plantBuild", TOP, { plant: "SOUTH", qty: 40, date: "2027-07-05" }));
    return ok(op(s, PLAN, "plantStock", CARD, { plant: "SOUTH", onHand: 10 }));
  };
  const release = (s, id) => {
    s = act(s, ENG, "submitChange", { changeId: id });
    for (const [u, role] of [[LEAD, "Engineering"], [PLAN, "Supply Chain"], [QUAL, "Quality"]])
      s = act(s, u, "decide", { changeId: id, role, decision: "Approved", comment: "ok" });
    s = ok(op(s, PLAN, "financeSign", id, { note: "Agreed" }));
    return act(s, ENG, "releaseChange", { changeId: id });
  };
  it("uses each plant's own cards first and steps back the build time of every level", () => {
    const s = deep();
    const [main, south] = [plantPlan(s, "MAIN"), plantPlan(s, "SOUTH")];
    // Main: 60 cards needed 24 May, 15 in stock, 45 to build, so 90 OLD on 3 May. It holds 160.
    expect(main.assemblies).toMatchObject([{ id: CARD, gross: 60, onHand: 15, make: 45, start: "2027-05-03" }]);
    expect(main.rows.find((x) => x.id === OLD)).toMatchObject({ gross: 90, onHand: 160, net: 0 });
    expect(main.rows.find((x) => x.id === OLD).byProduct[0]).toMatchObject({ date: "2027-05-03", buildDate: "2027-06-07" });
    // South: 40 cards needed 21 June, 10 in stock, 30 to build, so 60 OLD on 31 May. It holds 90.
    expect(south.assemblies).toMatchObject([{ id: CARD, gross: 40, onHand: 10, make: 30, start: "2027-05-31" }]);
    expect(south.rows.find((x) => x.id === OLD)).toMatchObject({ gross: 60, net: 0 });
  });
  it("cuts over two plants on different dates: shortages and exposure match the hand calculation", () => {
    let { s, id } = withEco(deep());
    s = ok(op(s, PLAN, "plantTerms", id, { plant: "SOUTH", date: "2027-08-01" }));
    // Main switches 1 June: it no longer uses 90 OLD. 160 were 70 too many, now all 160 are idle: 90 x $5.
    // It needs 90 NEW, has 50, buys 40 x $4.
    expect(assessPlant(s, id, "MAIN").totals).toMatchObject({ stranded: 450, exposure: 450, newBuys: 160, avoided: 0 });
    expect(assessPlant(s, id, "SOUTH").totals).toMatchObject({ stranded: 0, exposure: 0, newBuys: 0, avoided: 0 });
    expect(assess(s, id).totals).toMatchObject({ exposure: 450, newBuys: 160 });
    s = release(s, id);
    expect(row(s, "MAIN", NEW)).toMatchObject({ gross: 90, onHand: 50, net: 40 });
    expect(row(s, "MAIN", OLD)).toMatchObject({ gross: 0, net: 0 });
    expect(row(s, "SOUTH", OLD)).toMatchObject({ gross: 60, net: 0 });
    expect(row(s, "SOUTH", NEW)).toBeUndefined();
    // Between the two dates the plants really are on different revisions.
    expect(plantRev(s, CARD, "MAIN", "2027-07-01").rev).toBe("B");
    expect(plantRev(s, CARD, "SOUTH", "2027-07-01").rev).toBe("A");
    expect(plantRev(s, CARD, "SOUTH", "2027-08-01").rev).toBe("B");
    expect(effectiveRev(s, CARD).rev).toBe("A");
  });
  it("scraps cards in stock only at the plant that says so, before and after release", () => {
    let { s, id } = withEco(deep());
    s = ok(op(s, PLAN, "plantTerms", id, { plant: "SOUTH", date: "2027-07-01" }));
    s = ok(op(s, PLAN, "plantDisposition", id, { item: CARD, plant: "SOUTH", action: "Scrap existing stock" }));
    expect(assessPlant(s, id, "SOUTH").lines.find((x) => x.id === CARD)).toMatchObject({ scrapQty: 10, action: "Scrap existing stock" });
    expect(assessPlant(s, id, "MAIN").lines.find((x) => x.id === CARD)?.scrapQty || 0).toBe(0);
    s = release(s, id);
    // South loses its 10 cards, so it builds all 40 and needs 80 NEW. Main still uses its 15.
    expect(row(s, "SOUTH", NEW).gross).toBe(80);
    expect(row(s, "MAIN", NEW).gross).toBe(90);
  });
  it("counts an ordered request at its own plant, and keeps the plant when the ERP reports the order", () => {
    let s = twoPlants(); // South is 30 OLD short
    const r = op(s, PLAN, "requisition", undefined, { item: OLD, qty: 30, reason: "Shortage" });
    s = ok(op(ok(r), PLAN, "plantReceipt", r.result, { plant: "SOUTH" }));
    expect(row(s, "SOUTH", OLD).net).toBe(30); // asked for, not ordered
    s = ok(op(s, PLAN, "requisition", r.result, { status: "Ordered", po: "PO9", arrival: "2027-05-01" }));
    expect(row(s, "SOUTH", OLD)).toMatchObject({ onOrder: 30, net: 0 });
    expect(row(s, "MAIN", OLD)).toMatchObject({ onOrder: 0, net: 40 });
    expect(op(s, PLAN, "plantRemove", "SOUTH").error).toMatch(/still has/);
    s = ok(op(s, PLAN, "feed", undefined, { type: "deliveries", text: `part,po_line,quantity,arrival\n${OLD},PO9-1,30,2027-05-03` }));
    expect(row(s, "SOUTH", OLD)).toMatchObject({ onOrder: 30, net: 0 });
    s = ok(op(s, PLAN, "plantReceipt", "PO9-1", { plant: "MAIN" })); // a planner can still redirect it
    expect(row(s, "SOUTH", OLD).net).toBe(30);
    expect(row(s, "MAIN", OLD).net).toBe(10);
  });
  it("does not count a passed or undated order as cover at a plant", () => {
    let s = twoPlants();
    s.stock[OLD].deliveries = [{ line: "A1", qty: 30, date: "2026-01-05" }, { line: "A2", qty: 30, date: "" }];
    s.stock[OLD].onOrder = 60;
    for (const l of ["A1", "A2"]) s = ok(op(s, PLAN, "plantReceipt", l, { plant: "SOUTH" }));
    expect(row(s, "SOUTH", OLD)).toMatchObject({ onOrder: 60, unconfirmed: 60, net: 30 });
  });
  it("refuses a plant date before a part the change uses takes effect", () => {
    let { s, id } = withEco();
    s.revisions.find((r) => r.itemId === NEW).effective = "2027-05-20";
    s = ok(op(s, PLAN, "plantTerms", id, { plant: "SOUTH", date: "2027-05-10" }));
    expect(siteProblems(s, s.changes.find((c) => c.id === id)).join()).toMatch(/not in effect at South plant on 2027-05-10/);
  });
  it("starts a plant BOM from the revision in use while a newer release waits for its date", () => {
    let { s, id } = withEco();
    s = release(s, id);
    const r = op(s, ENG, "mbomCreate", undefined, { item: CARD, plant: "SOUTH" });
    s = ok(r);
    expect(s.mboms[0].revId).toBe("r-" + CARD);
    s = ok(op(s, LEAD, "mbomRelease", r.result));
    expect(mbomState(s, s.mboms[0]).text).toMatch(/In use for Rev A/);
  });
});
