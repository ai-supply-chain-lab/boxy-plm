import { describe, it, expect } from "vitest";
import { buildSeed } from "../data/seed.js";
import { apply } from "./actions.js";
import { assess, financeState } from "./finance.js";
import { runout } from "./review.js";
import { packet, supplyPosition } from "./rules.js";
import { ltbPlan } from "./sourcing.js";
import { stress } from "./readiness.js";
import { horizon, months, netMonths } from "./horizon.js";
import { explode } from "./mrp.js";
import { faultyQuestions } from "./faulty.js";
import { headers, STOCK_SERVICE_HEADER, validateFeed } from "./exchange.js";
import { plantStockOf, splitProblems } from "./plants.js";
import { assessPlant, assessSites, plantPlan } from "./plantplan.js";

const [ENG, PLAN] = ["u1", "u3"];
const as = (s, id) => ({ ...s, currentUserId: id });
const op = (s, kind, id, fields) => apply(as(s, PLAN), "operation", { kind, id, fields });
const ok = (r) => {
  expect(r.error).toBeUndefined();
  return r.state;
};
const act = (s, u, name, p) => ok(apply(as(s, u), name, p));
const CARD = "200-09001", OLD = "320-09001", NEW = "320-09002", START = "2027-01-01", BUILD = "2027-06-07";

/** 160 cards on 7 June, 2 OLD parts each: 320 needed. OLD costs 5. Easy to check by hand. */
function world(stock) {
  const s = buildSeed();
  const parts = [[CARD, "Card assembly", 0], [OLD, "Power IC", 5], [NEW, "Power IC", 4]];
  Object.assign(s, {
    items: parts.map(([id, category]) => ({ id, number: id, category, owner: "Priya Raman", createdAt: "2026-01-01" })),
    revisions: parts.map(([itemId, , cost]) => ({
      id: "r-" + itemId, itemId, rev: "A", description: "Test " + itemId, lifecycle: "Production", cost, uom: "ea",
      leadTimeWeeks: 0, attrs: {}, status: "Released", ecoId: null, releasedAt: "2026-01-05T12:00:00.000Z", releasedBy: "Lee Chen",
    })),
    bomLines: [{ id: "x1", parentRevId: "r-" + CARD, childItemId: OLD, qty: 2, refDes: "U1-U2", find: 10 }],
    mfrParts: [OLD, NEW].map((id) => ({ id: "mp-" + id, mfrId: "m1", mpn: "T-" + id, lifecycle: "Active", rohs: "Compliant", reach: "Compliant" })),
    aml: [OLD, NEW].map((id) => ({ id: "a-" + id, itemId: id, mfrPartId: "mp-" + id, preference: "Primary" })),
    avl: [[OLD, 5], [NEW, 4]].map(([id, unitPrice]) => ({ id: "v-" + id, mfrPartId: "mp-" + id, supplierId: "s1", unitPrice, leadTimeWeeks: 0, moq: 1, pack: 1 })),
    files: [], changes: [], records: [], audit: [], alternates: [], priceHistory: [], requisitions: [],
    stock: { [OLD]: { onOrder: 0, ...stock }, [NEW]: { onHand: 0, onOrder: 0 } },
    buildPlan: [{ itemId: CARD, qty: 160, date: BUILD }],
  });
  for (const k of ["plants", "plantStock", "receiptPlants", "mboms", "deviations"]) delete s[k];
  return s;
}
/** Draft ECO on the card: OLD out, NEW in. */
function withEco(start, disposition = "Use up existing stock", affectedItemIds = [CARD]) {
  const r = apply(as(start, ENG), "createChange", { type: "ECO", title: "Swap", reason: "Cost", priority: "High", description: "", disposition, effectiveDate: "2027-06-01", affectedItemIds });
  let s = ok(r);
  const pend = s.revisions.find((x) => x.ecoId === r.result && x.itemId === CARD);
  s = act(s, ENG, "addBomLine", { revId: pend.id, childItemId: NEW, qty: 2, refDes: "U1-U2" });
  s = act(s, ENG, "removeBomLine", { lineId: s.bomLines.find((l) => l.parentRevId === pend.id && l.childItemId === OLD).id });
  return { s, c: s.changes.find((x) => x.id === r.result) };
}
const line = (a) => a.lines.find((x) => x.id === OLD);

describe("a service reserve of zero", () => {
  it("changes nothing in the plan, the run-out date or the costs", () => {
    const answers = (stock) => {
      const { s, c } = withEco(world(stock));
      const { service, ...p } = supplyPosition(s, OLD);
      expect(service).toBe(0);
      return JSON.stringify([p, { ...runout(s, c, START) }, assess(s, c.id, "2027-06-01").totals, ltbPlan(s, OLD).scenarios]);
    };
    expect(answers({ onHand: 330, safety: 10, service: 0 })).toBe(answers({ onHand: 330, safety: 10 }));
  });
});

describe("a service reserve on a part being used up", () => {
  it("gives the planner and the run-out date the same answer", () => {
    const free = withEco(world({ onHand: 330, safety: 10 }));
    expect(supplyPosition(free.s, OLD).net).toBe(0);
    expect(runout(free.s, free.c, START)).toMatchObject({ date: "2027-06-08", left: 0, short: false });

    const { s, c } = withEco(world({ onHand: 330, safety: 10, service: 15 }));
    expect(supplyPosition(s, OLD)).toMatchObject({ safety: 10, service: 15, reserve: 25, net: 15, firstGap: BUILD, firstShort: "" });
    expect(runout(s, c, START)).toMatchObject({ date: BUILD, left: 305, short: true });
  });
  it("does not cost the spares as stranded stock", () => {
    // Switching before the build leaves 330. Safety holds 10 and service 15, so 305 are stranded.
    const { s, c } = withEco(world({ onHand: 330, safety: 10, service: 15 }));
    expect(line(assess(s, c.id, "2027-06-01")).stranded).toBe(305 * 5);
  });
  it("keeps the spares when a change scraps the rest", () => {
    const { s, c } = withEco(world({ onHand: 330, service: 15 }), "Scrap existing stock", [CARD, OLD]);
    expect(line(assess(s, c.id, "2027-06-01"))).toMatchObject({ scrapQty: 315, stranded: 315 * 5 });
  });
  it("keeps the spares after the change is released and the part has no demand", () => {
    const { s, c } = withEco(world({ onHand: 330, service: 15 }));
    const done = {
      ...s,
      changes: s.changes.map((x) => (x.id === c.id ? { ...x, status: "Released" } : x)),
      revisions: s.revisions.map((r) => (r.ecoId === c.id ? { ...r, status: "Released", effective: "2027-06-01" } : r)),
    };
    expect(supplyPosition(done, OLD)).toMatchObject({ gross: 0, net: 0, service: 15, surplus: 315 });
  });
  it("carries into the stress test", () => {
    const s = world({ onHand: 330, safety: 10, service: 15 });
    const row = { id: OLD, ...supplyPosition(s, OLD) };
    // 10% more demand is 352. 352 + 25 kept - 330 = 47.
    expect(stress([row], 0, 10)[0]).toMatchObject({ baseline: 15, projected: 47 });
  });
});

describe("last-time buy", () => {
  const input = { months: 12, monthly: 100, service: 5, yield: 0 };
  const base = (service) => ltbPlan(world({ onHand: 330, safety: 10, service }), OLD, input).scenarios.find((x) => x.name === "Baseline");
  it("covers spares by the larger of the percentage and the fixed reserve, once", () => {
    // 5% of 320 + 1,200 is 76.
    expect(base(50)).toMatchObject({ serviceQty: 76, safety: 10, net: 1520 + 76 + 10 - 330 });
    expect(base(200)).toMatchObject({ serviceQty: 200, safety: 10, net: 1520 + 200 + 10 - 330 });
  });
});

describe("monthly plan and subassemblies", () => {
  it("drops safety stock when a part retires but keeps its spares", () => {
    const run = (stock) => netMonths([{ day: "2027-01-15", qty: 10 }], stock, {}, "2027-01-01").series[0].net;
    expect(run({ onHand: 10, safety: 5 })).toBe(0);
    expect(run({ onHand: 10, safety: 5, service: 7 })).toBe(7);
  });
  it("does not report the spares of a retired part as units at risk", () => {
    const orders = months("2027-01").map((month) => ({ material: "100-00010", month, qty: 1 }));
    const left = (service) => {
      const s = buildSeed();
      s.stock["320-00310"] = { ...s.stock["320-00310"], service };
      return horizon(s, orders, { start: "2027-01", swap: { from: "320-00310", to: "320-00315", date: "2027-04-15" } })
        .parts.find((x) => x.id === "320-00310");
    };
    const plain = left(0);
    expect(plain.retired).toBe(true);
    expect(left(100).remaining).toBe(plain.remaining - 100);
  });
  it("builds enough subassemblies to leave the spares on the shelf", () => {
    const go = (st) =>
      explode({
        builds: [{ itemId: "TOP", qty: 10, date: BUILD }],
        revisionOf: (b, id) => ({ id }),
        linesOf: (rev) => (rev.id === "TOP" ? [{ childItemId: "SUB", qty: 1 }] : []),
        made: () => true,
        leadWeeks: () => 0,
        stockOf: (id) => (id === "SUB" ? st : {}),
      }).orders.get("SUB")[0].qty;
    expect(go({ onHand: 10 })).toBe(0);
    expect(go({ onHand: 10, safety: 2, service: 3 })).toBe(5);
  });
});

describe("plants", () => {
  function split() {
    let s = ok(op(world({ onHand: 330, service: 30 }), "plantSave", undefined, { code: "SOUTH", name: "South plant" }));
    s = ok(op(s, "plantStock", OLD, { plant: "SOUTH", onHand: 100, service: 20 }));
    return ok(op(s, "plantBuild", CARD, { plant: "SOUTH", qty: 60, date: "2027-06-14" }));
  }
  it("shares the reserve out instead of counting it at every plant", () => {
    const s = split();
    expect(plantStockOf(s, "SOUTH", OLD).service).toBe(20);
    expect(plantStockOf(s, "MAIN", OLD).service).toBe(10);
    expect(plantPlan(s, "SOUTH").rows.find((x) => x.id === OLD)).toMatchObject({ service: 20, net: 40 });
    expect(op(s, "plantStock", OLD, { plant: "SOUTH", service: 31 }).error).toMatch(/Only 30 service reserve/);
    const cut = act(s, PLAN, "setStock", { itemId: OLD, patch: { service: 5 } });
    expect(splitProblems(cut)[0].text).toMatch(/plants claim 20 service reserve, but the company total is 5/);
  });
  it("does not show the spares as left over on the cutover page", () => {
    const { s, c } = withEco(split());
    const units = (plant) => assessPlant(s, c.id, plant).lines.find((x) => x.id === OLD)?.strandedUnits;
    // Both plants switch on 1 June, before they build. South has 100 and keeps 20.
    // Main has 230 and keeps 10. It had 20 too many before the change, so the change strands 200.
    expect(units("SOUTH")).toBe(80);
    expect(units("MAIN")).toBe(200);
    expect(assessSites(s, c.id).totals.stranded).toBe(280 * 5);
  });
});

describe("entering the reserve", () => {
  const load = (s, text) => op(s, "feed", undefined, { type: "stock", text });
  it("imports a fourth column, and leaves the reserve alone when the file has three", () => {
    let s = ok(load(world({ onHand: 330 }), `${STOCK_SERVICE_HEADER}\n${OLD},300,10,25`));
    expect(s.stock[OLD]).toMatchObject({ onHand: 300, safety: 10, service: 25 });
    s = ok(load(s, `${headers.stock}\n${OLD},280,12`));
    expect(s.stock[OLD]).toMatchObject({ onHand: 280, safety: 12, service: 25 });
  });
  it("refuses a missing, negative or fractional reserve", () => {
    for (const bad of [`${OLD},300,10`, `${OLD},300,10,`, `${OLD},300,10,-1`, `${OLD},300,10,1.5`])
      expect(validateFeed(world({ onHand: 1 }), "stock", `${STOCK_SERVICE_HEADER}\n${bad}`).errors).toHaveLength(1);
  });
  it("can be set in bulk edit and on the part page", () => {
    let s = ok(op(world({ onHand: 330 }), "bulk", undefined, { dataset: "stock", edits: { [OLD]: { service: 9 } } }));
    expect(s.stock[OLD].service).toBe(9);
    s = act(s, PLAN, "setStock", { itemId: OLD, patch: { service: 4 } });
    expect(s.stock[OLD].service).toBe(4);
  });
});

describe("is this part faulty?", () => {
  const SCRAP = "Scrap existing stock", MAY = "2027-05-03";
  const answer = (s, c, value, who = ENG) => {
    const next = act(s, who, "updateChange", { changeId: c.id, patch: { faulty: { [OLD]: value } } });
    return { s: next, c: next.changes.find((x) => x.id === c.id) };
  };
  /** The same record with the ECO released for 1 June 2027, which is still ahead. */
  const release = ({ s, c }) => ({
    ...s,
    changes: s.changes.map((x) => (x.id === c.id ? { ...x, status: "Released" } : x)),
    revisions: s.revisions.map((r) =>
      r.ecoId === c.id ? { ...r, status: "Released", effective: "2027-06-01", releasedAt: "2026-12-20T00:00:00.000Z" }
        : c.affected.some((a) => a.itemId === r.itemId) ? { ...r, status: "Superseded" } : r),
  });
  /** An ECO that only revises OLD, so builds still need it afterwards. A build in May uses the old units. */
  const revised = (stock) => {
    const s = world(stock);
    s.buildPlan.unshift({ itemId: CARD, qty: 100, date: MAY });
    const r = apply(as(s, ENG), "createChange", { type: "ECO", title: "Fix", reason: "Quality", priority: "High", description: "", disposition: SCRAP, effectiveDate: "2027-06-01", affectedItemIds: [OLD] });
    return { s: ok(r), c: r.state.changes.find((x) => x.id === r.result) };
  };

  it("scraps the spares on a yes and keeps them on a no", () => {
    const start = withEco(world({ onHand: 330, service: 15 }), SCRAP, [CARD, OLD]);
    const cost = ({ s, c }) => line(assess(s, c.id, "2027-06-01"));
    expect(cost(answer(start.s, start.c, false))).toMatchObject({ scrapQty: 315, stranded: 315 * 5 });
    expect(cost(answer(start.s, start.c, true))).toMatchObject({ scrapQty: 330, stranded: 330 * 5, scrap: 330 * 5 });
  });
  it("works for a part the ECO only takes off the BOM", () => {
    const start = withEco(world({ onHand: 330, service: 15 }), SCRAP);
    expect(faultyQuestions(start.s, start.c)).toEqual([{ id: OLD, onHand: 330, service: 15, answer: null }]);
    const { s, c } = answer(start.s, start.c, true);
    expect(line(assess(s, c.id, "2027-06-01"))).toMatchObject({ scrapQty: 330, stranded: 330 * 5 });
  });
  it("leaves nothing to keep or buy once the part is released out of the design", () => {
    const start = withEco(world({ onHand: 330, safety: 10, service: 15 }), SCRAP);
    const done = release(answer(start.s, start.c, true));
    expect(supplyPosition(done, OLD)).toMatchObject({ gross: 0, net: 0, buy: 0, scrapped: 330, scrapDate: "2027-06-01", service: 0, surplus: 0, excess: 0, faulty: start.c.id });
  });
  it("buys good spares back when builds still use the part, and none before the cutover", () => {
    // 205 on hand. May uses 200 and leaves 5. June needs 320 good units.
    const start = revised({ onHand: 205, service: 15 });
    const no = supplyPosition(release(answer(start.s, start.c, false)), OLD);
    expect(no).toMatchObject({ firstGap: MAY, scrapped: 0 });
    const yes = supplyPosition(release(answer(start.s, start.c, true)), OLD);
    expect(yes).toMatchObject({ firstGap: BUILD, scrapped: 5, scrapDate: BUILD, net: 335, service: 15 });
    // 10% more: May needs 220, 15 more than the shelf. June then needs 352 and 15 spares. No old unit is left to scrap,
    // but the stress test keeps the 5 it was told about, so the total is 220 + 352 + 5 + 15 - 205.
    expect(stress([{ id: OLD, ...yes }], 0, 10)[0]).toMatchObject({ projected: 387, gap: MAY });
  });
  it("agrees in the monthly plan and at subassemblies", () => {
    const rows = [{ day: "2027-05-15", qty: 200 }, { day: "2027-06-15", qty: 320 }];
    const net = (scrapAll) => netMonths(rows, { onHand: 205, service: 15 }, {}, "", { scrapFrom: "2027-06-01", scrapAll }).series.map((x) => x.net);
    expect(net(true)).toEqual([0, 335]);
    expect(net(false)).toEqual([10, 320]);
    const build = (scrapAll) =>
      explode({
        builds: [{ itemId: "TOP", qty: 200, date: MAY }, { itemId: "TOP", qty: 320, date: BUILD }],
        revisionOf: (b, id) => ({ id }), linesOf: (rev) => (rev.id === "TOP" ? [{ childItemId: "SUB", qty: 1 }] : []),
        made: () => true, leadWeeks: () => 0,
        stockOf: (id) => (id === "SUB" ? { onHand: 205, service: 15, scrapFrom: "2027-06-01", scrapAll } : {}),
      }).orders.get("SUB").map((o) => o.qty);
    expect(build(true)).toEqual([0, 335]);
    expect(build(false)).toEqual([10, 320]);
  });
  it("does not count faulty units toward a last-time buy", () => {
    const start = revised({ onHand: 230, service: 15 });
    const plan = ltbPlan(release(answer(start.s, start.c, true)), OLD, { months: 0, monthly: 0, service: 0, yield: 0 });
    // 30 of the 230 are scrapped. 520 + 15 spares - 200 = 335.
    expect(plan.scenarios[1]).toMatchObject({ onHand: 200, serviceQty: 15, net: 335 });
    expect(plan.faulty).toBe(start.c.id);
  });
  it("must be answered before submitting, but only where spares would be scrapped", () => {
    const send = ({ s, c }) => apply(as(s, ENG), "submitChange", { changeId: c.id }).error;
    const start = withEco(world({ onHand: 330, service: 15 }), SCRAP);
    expect(send(start)).toMatch(/Say whether 320-09001 is faulty.*15 service spares/);
    expect(send(answer(start.s, start.c, false))).toBeUndefined();
    expect(send(answer(start.s, start.c, true))).toBeUndefined();
    expect(send(withEco(world({ onHand: 330 }), SCRAP))).toBeUndefined();
    const used = withEco(world({ onHand: 330, service: 15 }));
    expect(faultyQuestions(used.s, used.c)).toEqual([]);
    expect(send(used)).toBeUndefined();
  });
  it("ignores a yes when the old stock is not scrapped after all", () => {
    const start = withEco(world({ onHand: 330, service: 15 }), SCRAP);
    const yes = answer(start.s, start.c, true);
    const s = act(yes.s, ENG, "updateChange", { changeId: yes.c.id, patch: { disposition: "Use up existing stock" } });
    expect(line(assess(s, yes.c.id, "2027-06-01"))).toMatchObject({ scrapQty: 0, stranded: 315 * 5 });
  });
  it("voids the financial sign-off, is logged, and checks who and what", () => {
    const start = withEco(world({ onHand: 330, service: 15 }), SCRAP);
    const no = answer(start.s, start.c, false, PLAN); // Supply Chain can answer
    const signed = ok(op(no.s, "financeSign", no.c.id, { note: "Scrap it" }));
    const at = (s) => financeState(s, s.changes.find((x) => x.id === no.c.id));
    expect(at(signed).valid).toBe(true);
    const yes = answer(signed, no.c, true);
    expect(at(yes.s)).toMatchObject({ valid: false, reason: expect.stringMatching(/edited after sign-off/) });
    expect(JSON.stringify(yes.s.audit)).toContain(OLD + ": yes");
    const bad = (faulty) => apply(as(start.s, ENG), "updateChange", { changeId: start.c.id, patch: { faulty } }).error;
    expect(bad({ [NEW]: true })).toMatch(/does not replace or remove 320-09002/);
    expect(bad({ [OLD]: "yes" })).toMatch(/yes or no/);
    expect(answer(yes.s, no.c, null).c.faulty).toBeUndefined();
  });
  it("follows each plant's own terms, and tells the ERP which plant scraps its spares", () => {
    let s = ok(op(world({ onHand: 330, service: 30 }), "plantSave", undefined, { code: "SOUTH", name: "South plant" }));
    s = ok(op(s, "plantStock", OLD, { plant: "SOUTH", onHand: 100, service: 20 }));
    s = ok(op(s, "plantBuild", CARD, { plant: "SOUTH", qty: 60, date: "2027-06-14" }));
    const start = withEco(s);
    s = ok(op(start.s, "plantDisposition", start.c.id, { item: OLD, plant: "SOUTH", action: SCRAP }));
    expect(faultyQuestions(s, s.changes.find((x) => x.id === start.c.id))).toEqual([{ id: OLD, onHand: 100, service: 20, answer: null }]);
    const yes = answer(s, start.c, true);
    const at = (plant) => assessPlant(yes.s, start.c.id, plant).lines.find((x) => x.id === OLD);
    expect(at("SOUTH")).toMatchObject({ scrapQty: 100, strandedUnits: 100 });
    expect(at("MAIN")).toMatchObject({ scrapQty: 0, strandedUnits: 200 }); // 20 were spare before
    const done = release(yes);
    expect(supplyPosition(done, OLD)).toMatchObject({ scrapped: 100, service: 10, onHand: 330 });
    expect(packet(done, done.changes.find((x) => x.id === start.c.id)).scrapServiceReserve).toEqual([{ plant: "SOUTH", items: [OLD] }]);
  });
  it("never buys safety stock back for a scrapped part no build uses", () => {
    const start = withEco(world({ onHand: 330, safety: 10, service: 15 }), SCRAP, [CARD, OLD]);
    const no = answer(start.s, start.c, false);
    // 315 are scrapped and the 15 good spares stay. Safety stock has no build left to protect.
    const p = supplyPosition(release(no), OLD);
    expect(p).toMatchObject({ gross: 0, net: 0, buy: 0, firstGap: "", scrapped: 315, safety: 0, service: 15, balance: 15, excess: 0 });
    expect(stress([{ id: OLD, ...p }], 0, 10)).toEqual([]);
    expect(line(assess(no.s, no.c.id, "2027-06-01"))).toMatchObject({ scrapQty: 315, newBuy: 0 });
  });
  it("still holds safety stock before the cutover, and again after it when builds use the part", () => {
    // 205 on hand, May uses 200. Keeping 10 leaves May 5 short. June needs 320 and the 10 again.
    const start = revised({ onHand: 205, safety: 10 });
    expect(supplyPosition(release(start), OLD)).toMatchObject({ firstGap: MAY, scrapped: 5, net: 330, safety: 10 });
  });
  it("counts an order that lands after the scrap as left over in full", () => {
    const s = world({ onHand: 290, safety: 10, deliveries: [{ line: "PO-1", qty: 40, date: "2027-07-01" }] });
    const start = withEco(s, SCRAP, [CARD, OLD]);
    expect(line(assess(start.s, start.c.id, "2027-06-01"))).toMatchObject({ stranded: 290 * 5, committed: 40 * 5 });
  });
});
