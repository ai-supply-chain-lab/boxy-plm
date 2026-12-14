import { it, expect } from "vitest";
import { months, netMonths, parseForecast, horizon } from "./horizon.js";
import { buildSeed } from "../data/seed.js";
const start = "2027-01";
const series = months(start);
const orders = series.map((month) => ({
  month,
  qty: 1,
  material: "100-00010",
}));
it("keeps unrounded need separate from buy multiples and carries surplus once", () => {
  const stock = {
    onHand: 2000,
    safety: 500,
    deliveries: [
      { date: "2027-02-01", qty: 500 },
      { date: "2027-03-01", qty: 1000 },
    ],
  };
  const demand = [600, 850, 1100, 1350, 1600, 1850].map((qty, i) => ({
    qty,
    day: series[i] + "-01",
  }));
  const r = netMonths(demand, stock, { pack: 100, leadTimeWeeks: 16 }).series;
  expect(r.map((x) => x.net)).toEqual([0, 0, 0, 900, 1600, 1850]);
  expect(r.map((x) => x.suggested)).toEqual([0, 0, 0, 900, 1600, 1900]);
  expect(r.at(-1).closing).toBe(550);
  expect(r[3].orderBy).toBe("2026-12-10");
  expect(netMonths(demand, stock, {}).series.at(-1).suggested).toBe(1850);
});
it("does not use undated or late receipts prematurely", () => {
  const a = netMonths(
    [
      { day: "2027-01-01", qty: 10 },
      { day: "2027-02-01", qty: 11 },
    ],
    {
      deliveries: [
        { date: "", qty: 10 },
        { date: "2027-01-05", qty: 10 },
      ],
    },
    { pack: 4, moq: 11 },
  );
  expect(a.undated).toBe(10);
  expect(a.series.map((r) => r.closing)).toEqual([12, 1]);
});
it("reads the Boxy forecast CSV and rejects bad files", () => {
  const rows = parseForecast(
    'Program,Product,Plant,Month,Quantity,Confirmed\n"Demo, Q",100-00010,P,2027-01,10,Yes\n"Demo, Q",100-00010,P,2027-02,0,No',
  );
  expect(rows[0]).toMatchObject({ material: "100-00010", plant: "P", program: "Demo, Q", qty: 10, firm: true });
  expect(rows[1]).toMatchObject({ qty: 0, firm: false });
  expect(parseForecast("Product,Month,Quantity\nA,2027-03,4")[0]).toMatchObject({ plant: "", program: "", firm: false });
  expect(horizon(buildSeed(), rows, { start, percent: 130 }).inputs[0][2]).toBe(
    10,
  );
  expect(() => parseForecast("Product,Forecast\nA,9")).toThrow(/Month, Quantity/);
  expect(() => parseForecast("Product,Month,Quantity\nA,2027-01,9\nA,2027-01,2")).toThrow(/Duplicate/);
  expect(() => parseForecast("Product,Month,Quantity\nA,Jan 2027,9")).toThrow(/YYYY-MM/);
  expect(() => parseForecast("Product,Month,Quantity\nA,2027-01,2.5")).toThrow(/whole units/);
});
it("changes dated demand without touching the workspace or exploding a purchased kit", () => {
  const s = buildSeed(),
    raw = JSON.stringify(s);
  const a = horizon(s, orders, {
    start,
    swap: { from: "320-00310", to: "320-00315", date: "2027-04-15" },
  });
  const part = (id) => a.parts.find((x) => x.id === id);
  expect(a.axis).toHaveLength(18);
  expect(a.trace.some((x) => x[2] === "700-00500")).toBe(false);
  expect(
    part("320-00310")
      .series.slice(0, 5)
      .map((x) => x.qty),
  ).toEqual([8, 8, 8, 8, 0]);
  expect(part("320-00310").remaining).toBe(268);
  expect(part("320-00315").first.day).toBe("2027-05-01");
  expect(JSON.stringify(s)).toBe(raw);
});
it("switches on released ECO effectivity and preserves demand across other products", () => {
  const s = buildSeed();
  const parent = s.revisions.find(
    (x) => x.itemId === "200-00021" && x.status === "Released",
  );
  s.revisions.push({
    ...parent,
    id: "future",
    rev: "ZZ",
    effective: "2027-04-01",
    ecoId: "future-eco",
  });
  parent.status = "Superseded";
  const late = horizon(s, orders.slice(4), { start });
  expect(late.parts.find((x) => x.id === "320-00310")?.retired).toBe(true);
  s.bomLines.push({
    parentRevId: "future",
    id: "new",
    childItemId: "310-00201",
    qty: 1,
  });
  const rows = [
    ...orders,
    ...orders.map((r) => ({ ...r, material: "200-00022" })),
  ];
  const a = horizon(s, rows, { start });
  const old = a.parts.find((x) => x.id === "320-00310");
  expect(old.series[3].qty).toBe(2);
  expect(old.retired).toBe(false);
  expect(a.trace.some((x) => x[0] === "2027-04-01" && x[3] === "ZZ")).toBe(
    true,
  );
});
