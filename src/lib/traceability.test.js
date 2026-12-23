import { beforeEach, describe, expect, it } from "vitest";
import { buildSeed } from "../data/seed.js";
import { buildManufacturing } from "../data/manufacturing.js";
import { apply } from "./actions.js";
import { redact } from "./access.js";
import { addMonths, activeParts, claimPatterns, coverage, findLot, findUnit, lotUse, parentsOf, readBuilds, readLots, recallNew, recallScope, trackingOf } from "./traceability.js";

const CARD = "200-00031", STATION = "100-00011", MEM = "310-00201", ASIC = "300-00090", VRM = "320-00310";
const PLANNER = "u3", QUALITY = "u4", ADMIN = "u5", VIEWER = "u6";
let s;
beforeEach(() => { s = buildSeed(); });
const send = (user, kind, fields = {}, id) => apply({ ...s, currentUserId: user }, "operation", { kind, id, fields });
const ok = (...a) => {
  const r = send(...a);
  if (r.error) throw Error(r.error);
  s = r.state;
  return r.result;
};
const no = (reason, ...a) => expect(send(...a).error).toMatch(reason);
const lot = (no) => findLot(s, MEM, no);
const card = (n) => findUnit(s, CARD, "EMB-26-" + String(n).padStart(4, "0"));
const scope = (...lots) => recallScope(s, { itemId: MEM, lotIds: lots.map((l) => lot(l).id) });
const serials = (r, level) => r.rows.filter((x) => x.level === level).map((x) => x.unit.serial);
const build = (more = {}) => ({ item: CARD, rev: "D", builtOn: "2026-11-02", serials: ["T-1"], parts: [{ itemId: MEM, lotId: lot("SG6-2631-B").id, qty: 12 }], ...more });

describe("the sample history", () => {
  it("is the same every time and also loads with the manufacturing demo", () => {
    expect(buildSeed().builtUnits).toEqual(s.builtUnits);
    expect(buildManufacturing().builtUnits).toHaveLength(18);
  });
  it("finds who has the bad lot: the workstation is listed, not the cards inside it", () => {
    const r = scope("SG6-2631-B");
    expect(serials(r, "confirmed")).toEqual(["EMB-26-0011", "EMB-26-0012", "EMB-26-0013", "EMB-26-0014", "EMB-26-0015", "WSE-26-002"]);
    expect(serials(r, "possible")).toEqual(["EMB-26-0016"]); // its memory lot was never written down
    expect(r.rows.find((x) => x.unit.serial === "WSE-26-002").reasons.map((x) => x.path[0])).toHaveLength(4);
  });
  it("points the two claims at the lot they share, not at lots every unit has", () => {
    expect(claimPatterns(s).rows.map((r) => [r.lotId, r.failed, r.units])).toEqual([[lot("SG6-2631-B").id, 2, 3]]);
  });
});

describe("recall search", () => {
  it("does not call a unit possible when it was finished before the lot arrived", () => {
    ok(PLANNER, "lotReceive", { item: MEM, lotNo: "LATE", qty: 50, received: "2026-12-01" });
    expect(scope("LATE").rows).toEqual([]);
  });
  it("without a lot, finds every unit with the part", () => expect(recallScope(s, { itemId: MEM }).rows).toHaveLength(10));
  it("respects build dates", () => expect(recallScope(s, { itemId: MEM, from: "2026-09-21" }).rows.map((r) => r.unit.serial)).not.toContain("EMB-26-0005"));
  it("finds a product by its own number, in the unit that holds it", () => {
    expect(recallScope(s, { itemId: CARD }).rows.map((r) => r.unit.serial)).toContain("WSE-26-001");
  });
});

describe("recording a build", () => {
  it("records lots and draws them down once, however the entry is split", () => {
    const before = lotUse(s).get(lot("SG6-2631-B").id);
    ok(PLANNER, "buildRecord", build({ serials: ["T-1", "T-2"] }));
    expect(lotUse(s).get(lot("SG6-2631-B").id)).toBe(before + 24);
    expect(findUnit(s, CARD, "t-1").parts[0].qty).toBe(12);
    no(/already on record/, PLANNER, "buildRecord", build());
  });
  it("does not touch ERP stock", () => {
    const stock = JSON.stringify(s.stock);
    ok(PLANNER, "buildRecord", build());
    expect(JSON.stringify(s.stock)).toBe(stock);
  });
  it("lists what was not recorded", () => {
    ok(PLANNER, "buildRecord", build());
    expect(coverage(s, findUnit(s, CARD, "T-1")).filter((c) => c.missing).map((c) => c.itemId)).toEqual([ASIC, VRM]);
  });
  it.each([
    ["more than the lot holds", /has 10 left/, () => build({ serials: ["T-1", "T-2", "T-3", "T-4", "T-5", "T-6", "T-7"] })],
    ["more than the BOM needs", /needs 12 x 310-00201, but 13/, () => build({ parts: [{ itemId: MEM, lotId: lot("SG6-2631-B").id, qty: 12 }, { itemId: MEM, lotId: lot("SG6-2624-A").id, qty: 1 }] })],
    ["a lot that arrived later", /arrived on 2026-08-03/, () => build({ builtOn: "2026-07-01" })],
    ["a part that is not on the BOM", /not on the BOM/, () => build({ parts: [{ itemId: "300-00101", qty: 1, lotId: "x" }] })],
    ["a date in the future", /in the future/, () => build({ builtOn: "2999-01-01" })],
    ["an old revision without a reason", /not the revision in force.*Rev D/, () => build({ rev: "C" })],
    ["an unreleased revision", /Choose a released revision/, () => build({ rev: "Z" })],
    ["a fraction", /whole number/, () => build({ parts: [{ itemId: MEM, lotId: lot("SG6-2631-B").id, qty: 1.5 }] })],
  ])("refuses %s", (_, reason, fields) => no(reason, PLANNER, "buildRecord", fields()));
  it("takes an old revision with a reason, and an alternate only when approved or explained", () => {
    ok(PLANNER, "buildRecord", build({ rev: "C", note: "Service stock for an old order" }));
    ok(PLANNER, "lotReceive", { item: "320-00315", lotNo: "NEW", qty: 10, received: "2026-10-01" });
    const alt = { itemId: "320-00315", insteadOf: VRM, qty: 2, lotId: findLot(s, "320-00315", "NEW").id };
    no(/not an approved alternate/, PLANNER, "buildRecord", build({ serials: ["A"], parts: [alt] }));
    ok(PLANNER, "buildRecord", build({ serials: ["A"], parts: [{ ...alt, note: "DEV-0007" }] }));
    expect(coverage(s, findUnit(s, CARD, "A")).find((c) => c.itemId === VRM).missing).toBe(0);
  });
  it("puts each serial in one place only", () => {
    const children = (list) => ({ item: STATION, rev: "C", builtOn: "2026-11-02", serials: ["W-1"], children: { [CARD]: list } });
    no(/already fitted in WSE-26-001/, PLANNER, "buildRecord", children(["EMB-26-0001"]));
    no(/is shipped/, PLANNER, "buildRecord", children(["EMB-26-0011"]));
    ok(PLANNER, "buildRecord", children(["EMB-26-0013", "EMB-26-0014"]));
    expect(parentsOf(s).get(card(13).id).serial).toBe("W-1");
    no(/do not divide evenly/, PLANNER, "buildRecord", { ...children(["EMB-26-0015"]), serials: ["W-2", "W-3"] });
  });
  it("keeps tracking rules steady once there are records", () => {
    no(/already has records/, "u1", "traceRule", { item: MEM, track: "none" });
    ok("u1", "traceRule", { item: "510-00080", track: "lot" });
    expect(trackingOf(s, "510-00080")).toBe("lot");
    no(/decides what is tracked/, PLANNER, "traceRule", { item: "510-00080", track: "none" });
  });
  it("is closed to viewers", () => {
    for (const kind of ["buildRecord", "lotReceive", "unitShip", "recallOpen", "claimOpen", "traceImport"]) expect(send(VIEWER, kind, build()).error, kind).toBeTruthy();
  });
});

describe("shipping, returns and repairs", () => {
  it("does not ship a unit with a quarantined lot, also deep inside", () => {
    ok(QUALITY, "lotStatus", { state: "Quarantined", reason: "Test" }, lot("SG6-2631-B").id);
    no(/quarantined lot SG6-2631-B/, PLANNER, "unitShip", { unitIds: [card(13).id], customer: "X", date: "2026-12-01", months: 12 });
    no(/is quarantined/, PLANNER, "buildRecord", build());
    no(/Quality or Admin/, PLANNER, "lotStatus", { state: "Available", reason: "x" }, lot("SG6-2631-B").id);
  });
  it("replaces some of the parts and keeps the history", () => {
    const memory = activeParts(card(11)).find((p) => p.itemId === MEM);
    no(/quarantined|has \d+ left|Choose the lot/, PLANNER, "unitSwap", { partId: memory.id, qty: 1, date: "2026-12-01", reason: "x" }, card(11).id);
    ok(PLANNER, "unitSwap", { partId: memory.id, qty: 5, lotId: lot("SG6-2624-A").id, date: "2026-12-01", reason: "Failed test" }, card(11).id);
    const parts = card(11).parts.filter((p) => p.itemId === MEM);
    expect(parts.filter((p) => !p.off).map((p) => p.qty).sort()).toEqual([5, 7]);
    expect(parts.find((p) => p.off)).toMatchObject({ qty: 5, off: "2026-12-01" });
    expect(serials(scope("SG6-2631-B"), "confirmed")).toContain("EMB-26-0011"); // 7 bad ones are still in there
  });
  it("sends a repaired unit back with its original warranty", () => {
    const end = card(11).warrantyEnd;
    ok(PLANNER, "unitStatus", { state: "Returned", reason: "Fault" }, card(11).id);
    ok(PLANNER, "unitStatus", { state: "Shipped", reason: "Repaired" }, card(11).id);
    expect(card(11)).toMatchObject({ state: "Shipped", warrantyEnd: end });
    no(/cannot become scrapped/, PLANNER, "unitStatus", { state: "Scrapped", reason: "x" }, card(11).id);
  });
  it("counts months to the last day of a short month", () => {
    expect(addMonths("2026-08-31", 6)).toBe("2027-02-28");
    expect(addMonths("2026-01-15", 24)).toBe("2028-01-15");
  });
});

describe("a recall from start to finish", () => {
  const open = (more = {}) => ok(QUALITY, "recallOpen", { title: "Memory errors", action: "Replace the memory", item: MEM, lotIds: [lot("SG6-2631-B").id], withPossible: true, ...more });
  const recall = () => s.recalls[0];
  const settle = (rows, result, note = "") => ok(PLANNER, "recallResolve", { unitIds: rows.map((x) => x.unitId), result, note }, recall().id);
  it("quarantines the lot, holds the units, and closes only when all is settled by a second person", () => {
    no(/Quality or Admin/, PLANNER, "recallOpen", { title: "x", action: "x", item: MEM });
    const id = open();
    expect(recall().units).toHaveLength(7);
    expect(lot("SG6-2631-B").state).toBe("Quarantined");
    no(/on an open recall/, QUALITY, "lotStatus", { state: "Available", reason: "x" }, lot("SG6-2631-B").id);
    ok(PLANNER, "recallNotify", { unitIds: recall().units.map((x) => x.unitId), date: "2026-12-21" }, id);
    no(/still has the affected part/, PLANNER, "recallResolve", { unitIds: [card(12).id], result: "Repaired" }, id);
    ok(PLANNER, "unitSwap", { partId: activeParts(card(12)).find((p) => p.itemId === MEM).id, lotId: lot("SG6-2624-A").id, date: "2026-12-21", reason: "Recall" }, card(12).id);
    settle([{ unitId: card(12).id }], "Repaired");
    no(/Add a note/, PLANNER, "recallResolve", { unitIds: [card(16).id], result: "Inspected, not affected" }, id);
    settle([{ unitId: card(16).id }], "Inspected, not affected", "Label shows lot SG6-2624-A");
    no(/5 units are still open/, ADMIN, "recallClose", { note: "x" }, id);
    settle(recall().units.filter((x) => !x.result), "Replaced");
    no(/Someone other than Dana Okafor/, QUALITY, "recallClose", { note: "x" }, id);
    ok(ADMIN, "recallClose", { note: "All done" }, id);
    expect(recall().state).toBe("Closed");
  });
  it("notices a unit recorded late, and will not close without it", () => {
    ok(PLANNER, "lotReceive", { item: MEM, lotNo: "Z", qty: 24, received: "2026-10-01" });
    ok(PLANNER, "buildRecord", build({ serials: ["Z-1"], parts: [{ itemId: MEM, lotId: lot("Z").id, qty: 12 }] }));
    const id = open({ lotIds: [lot("Z").id], withPossible: false });
    settle(recall().units, "Scrapped");
    // a card repaired out of a unit, or a late record: here the record is made by hand
    s.builtUnits.push({ ...structuredClone(findUnit(s, CARD, "Z-1")), id: "late", serial: "Z-2", state: "Shipped" });
    expect(recallNew(s, recall()).map((x) => x.unit.serial)).toEqual(["Z-2"]);
    no(/More units now match/, ADMIN, "recallClose", { note: "x" }, id);
    ok(QUALITY, "recallAdd", {}, id);
    expect(recall().units).toHaveLength(2);
  });
  it("says so when nobody is affected", () => {
    ok(PLANNER, "lotReceive", { item: MEM, lotNo: "UNUSED", qty: 5, received: "2026-12-10" });
    no(/No unit on record is affected/, QUALITY, "recallOpen", { title: "x", action: "x", item: MEM, lotIds: [lot("UNUSED").id] });
  });
});

describe("warranty", () => {
  const claim = () => s.warrantyClaims.find((c) => c.serial === "EMB-26-0011");
  it("checks cover against the date of the fault", () => {
    ok(PLANNER, "claimOpen", { unitId: card(12).id, date: "2026-12-01", fault: "Dead" });
    expect(s.warrantyClaims[0].covered).toBe(true);
    no(/already has an open claim/, PLANNER, "claimOpen", { unitId: card(12).id, date: "2026-12-01", fault: "Dead" });
    no(/has not shipped/, PLANNER, "claimOpen", { unitId: card(13).id, date: "2026-12-01", fault: "Dead" });
    no(/before the unit shipped/, PLANNER, "claimOpen", { unitId: card(16).id, date: "2026-01-01", fault: "Dead" });
  });
  it("gives a replacement the rest of the first warranty", () => {
    no(/Quality or Admin/, PLANNER, "claimClose", { result: "Repaired", note: "x" }, claim().id);
    no(/serial of the replacement/, QUALITY, "claimClose", { result: "Replaced", note: "x" }, claim().id);
    ok(QUALITY, "claimClose", { result: "Replaced", note: "Bad memory", serial: "EMB-26-0013", date: "2026-12-20" }, claim().id);
    expect(card(13)).toMatchObject({ state: "Shipped", customer: "Fernhill Robotics", warrantyEnd: card(11).warrantyEnd });
    expect(card(11).state).toBe("Returned");
  });
  it("leaves rejected claims out of the pattern", () => {
    ok(QUALITY, "claimClose", { result: "No fault found", note: "Works" }, claim().id);
    expect(claimPatterns(s).rows).toEqual([]);
  });
});

describe("importing records", () => {
  const LOTS = "Part number,Lot,Quantity,Received\n310-00201,IMP,24,2026-10-19\n";
  const BUILDS = "Part number,Serial,Revision,Built on,Component,Component lot,Component serial,Quantity\n100-00011,I-W,C,2026-11-03,200-00031,,I-1,\n200-00031,I-1,D,2026-11-02,310-00201,IMP,,12\n200-00031,I-1,D,2026-11-02,300-00090,EM-C-0412,,2\n";
  it("takes lots, cards and the unit around them in one file, in any order", () => {
    expect(ok(PLANNER, "traceImport", { lots: readLots(LOTS), builds: readBuilds(BUILDS) })).toEqual({ lots: 1, units: 2 });
    expect(parentsOf(s).get(findUnit(s, CARD, "I-1").id).serial).toBe("I-W");
  });
  it("saves nothing when one line is wrong, and names the line", () => {
    const before = s.builtUnits.length;
    no(/^Line 3: Lot IMP.*Receive it first/, PLANNER, "traceImport", { lots: [], builds: readBuilds(BUILDS) });
    expect(s.builtUnits).toHaveLength(before);
    expect(() => readBuilds("Serial\nA\n")).toThrow(/Part number, Revision, Built on/);
    expect(() => readBuilds(BUILDS.replace("I-1,D,2026-11-02,300", "I-1,C,2026-11-02,300"))).toThrow(/two different revisions/);
  });
});

it("a restricted product stays hidden, and lots of open parts stay visible", () => {
  s.access = { ...s.access, restricted: { [STATION]: ["u1"] } };
  const seen = redact(s, s.users.find((u) => u.id === PLANNER));
  expect(seen.builtUnits.some((u) => u.itemId === STATION)).toBe(false);
  expect(JSON.stringify([seen.builtUnits, seen.warrantyClaims, seen.recalls || []])).not.toMatch(/Tidewater/);
  expect(seen.traceLots).toHaveLength(4);
});

it("a workspace saved before this feature still works", () => {
  for (const k of ["traceRules", "traceLots", "builtUnits", "recalls", "warrantyClaims"]) delete s[k];
  delete s.seq.trace;
  expect(recallScope(s, { itemId: MEM })).toMatchObject({ rows: [], total: 0 });
  expect(redact({ ...s, access: { ...s.access, restricted: { [STATION]: ["u1"] } } }, s.users.find((u) => u.id === PLANNER)).builtUnits).toBeUndefined();
  ok(PLANNER, "lotReceive", { item: MEM, lotNo: "FIRST", qty: 5, received: "2026-12-10" });
  expect(s.traceLots).toHaveLength(1);
});
