import { it, expect, describe } from "vitest";
import { buildSeed } from "../data/seed.js";
import { onePlant } from "./onePlant.fixture.js";
import { apply } from "./actions.js";
import { packet, supplyPosition } from "./rules.js";
import { schedule, comparePacket, headers, validateFeed } from "./exchange.js";
import { parseSTL } from "./mesh.js";
const id = "320-00310";
const action = (s, kind, fields, key, who = "u3") =>
  apply({ ...s, currentUserId: who }, "operation", { kind, fields, id: key });
const feed = (s, type, data) =>
  action(s, "feed", { type, text: headers[type] + "\n" + data });
describe("Dated supply", () => {
  it("finds an earlier shortage even when total supply exceeds demand", () => {
    const { state } = feed(
      onePlant(buildSeed()),
      "deliveries",
      id + ",A,100,2027-01-11\n" + id + ",B,2000,2027-01-26",
    );
    const p = supplyPosition(state, id);
    expect(p.firstGap).toBe("2027-01-11"); // 3 May build, less 16 weeks of assembly
    expect(p.net).toBe(1040);
    expect(p.buy).toBe(1100);
    expect(p.expedite).toBe(1040);
    expect(p.purchasesAfterRush).toBe(0);
    expect(p.moves[0].line).toBe("B");
    expect(p.surplus).toBe(520);
    expect(p.orderBy).toBe("2026-08-24");
  });
  it("reserves stock, handles same-day receipts first and consolidates builds", () => {
    const d = "2027-01-12";
    const p = schedule(
      { onHand: 50, safety: 30, deliveries: [{ qty: 40, date: d }] },
      [
        { need: 20, date: d },
        { need: 60, date: d },
      ],
      1,
    );
    expect(p.net).toBe(20);
    expect(p.timeline).toHaveLength(1);
    expect(p.orderBy).toBe("2027-01-05");
  });
  it("reimport replaces affected parts without double counting", () => {
    const data = id + ",A1,140,2027-05-04";
    const a = feed(buildSeed(), "deliveries", data).state;
    const b = feed(a, "deliveries", data).state;
    expect(b.stock[id].onOrder).toBe(140);
    expect(b.stock["300-00101"].onOrder).toBe(200);
    expect(
      feed(b, "deliveries", "300-00101,A1,2,2027-05-03").error,
    ).toBeTruthy();
  });
  it("rejects duplicate, unknown, fractional and impossible deliveries atomically", () => {
    const s = buildSeed();
    for (const line of [
      id + ",A1,20,2027-05-05",
      "404-00000,A2,1,2027-05-03",
      id + ",A2,0.5,2027-05-03",
      id + ",A2,50,2027-02-30",
    ]) {
      const r = feed(s, "deliveries", id + ",A1,100,2027-05-03\n" + line);
      expect(r.error).toBeTruthy();
      expect(r.state.stock[id]).toEqual(s.stock[id]);
    }
  });
  it("limits inventory feeds to planners and admins", () => {
    const fields = {
      type: "stock",
      text: headers.stock + "\n" + id + ",60,10",
    };
    expect(action(buildSeed(), "feed", fields, null, "u2").error).toMatch(
      /Supply Chain/,
    );
    expect(action(buildSeed(), "feed", fields).state.stock[id].safety).toBe(10);
  });
  it("accepts quoted supplier names and rejects stale or unqualified quotes", () => {
    const q = id + ',CVP-8812Q,"Vendor, East",50,5.50,4,NRND,2025-01-01';
    const r = feed(buildSeed(), "market", q);
    expect(r.state.quotes[0].source).toBe("Vendor, East");
    expect(
      feed(r.state, "market", q.replace("2025", "2024")).error,
    ).toBeTruthy();
    expect(
      feed(r.state, "market", q.replace("CVP-8812Q", "X")).error,
    ).toBeTruthy();
  });
});
describe("ERP reconciliation", () => {
  const s = buildSeed(),
    p = packet(
      s,
      s.changes.find((x) => x.id === "ECO-0005"),
    );
  it("accepts reordered records and gateway metadata", () => {
    const x = {
      items: p.items.map(({ id, lines, ...props }) => ({
        lines: lines.slice().reverse(),
        ...props,
        id,
        internalId: 123,
      })),
    };
    expect(comparePacket(p, x)).toEqual([]);
  });
  it("reports extra items, duplicate rows, missing lines and wrong quantities", () => {
    const bad = structuredClone(p),
      item = bad.items[0];
    item.lines[0].qty += 1;
    item.lines.pop();
    item.lines.push(item.lines[0]);
    bad.items.push({ id: "extra" });
    expect(comparePacket(p, bad).join(" ")).toMatch(
      /duplicate.*qty.*missing.*Unexpected/,
    );
  });
  it("records comparison separately from gateway receipt", () => {
    const r = action(s, "readback", p, p.order);
    expect(r.state.changes.find((x) => x.id === p.order).readback.count).toBe(
      0,
    );
    expect(action(s, "readback", p, "ECO-0006").error).toBeTruthy();
  });
});
describe("Quality review", () => {
  const fields = {
    title: "Review",
    type: "CAPA",
    state: "Open",
    item: id,
    due: "2027-04-01",
    owner: "Marco",
    cause: "lot",
    verify: "audit",
    fix: "inspect",
    prevent: "controls",containment:"Hold lot",analysisMethod:"5 Whys",implemented:"2025-03-01",checkDue:"2025-04-01",checkedOn:"2025-04-01",effectiveness:"Effective",
  };
  it("requires independent closure and a reason to reopen", () => {
    const a = action(buildSeed(), "record", fields);
    const close = { ...a.state.records[0], state: "Closed" };
    expect(action(a.state, "record", close, a.result).error).toBeTruthy();
    const b = action(a.state, "record", close, a.result, "u4");
    expect(b.state.records[0].reviewedBy).toBe("Dana Okafor");
    expect(action(b.state, "record", fields, a.result).error).toBeTruthy();
    expect(
      action(b.state, "reopen", { reason: "follow up" }, a.result, "u4").state
        .records[0].state,
    ).toBe("In progress");
  });
  it("prevents signoff on changed or missing evidence", () => {
    const s = buildSeed(),
      a = action(s, "record", {
        ...fields,
        type: "Evidence",
        standard: "RoHS",
        certificate: "example",
        mp: s.aml.find((x) => x.itemId === id).mfrPartId,
        result: "Compliant",
      });
    expect(
      action(
        a.state,
        "record",
        { ...a.state.records[0], state: "Closed" },
        a.result,
        "u4",
      ).error,
    ).toMatch(/file/);
  });
});
it("reads ASCII and binary STL and rejects invalid files", () => {
  const ascii = new TextEncoder().encode(
    "vertex 0 0 0\n vertex 1 0 0\n vertex 0 2 0",
  ).buffer;
  expect(parseSTL(ascii).size).toEqual([1, 2, 0]);
  const binary = new ArrayBuffer(134),
    v = new DataView(binary);
  v.setUint32(80, 1, true);
  v.setFloat32(108, 1, true);
  v.setFloat32(124, 2, true);
  expect(parseSTL(binary).size).toEqual([1, 2, 0]);
  expect(() => parseSTL(new ArrayBuffer(0))).toThrow();
});
it("expedites later receipts first so a second gap is also covered", () => {
  const s = onePlant(buildSeed());
  s.stock[id] = {
    onHand: 300,
    deliveries: [
      { date: "2027-01-14", qty: 300, line: "A" },
      { date: "2027-04-20", qty: 1400, line: "B" },
    ],
  };
  const p = supplyPosition(s, id);
  expect(p.moves).toEqual([{ line: "B", qty: 1280, date: "2027-04-20" }]);
  const demand = p.byProduct;
  const changed = {
    onHand: 300,
    deliveries: [
      { date: "2027-01-14", qty: 300 },
      { date: p.firstGap, qty: p.expedite },
      { date: "2027-04-20", qty: 1400 - p.expedite },
    ],
  };
  expect(schedule(changed, demand, 20).net).toBe(0);
});
