import { describe, expect, it } from "vitest";
import { buildSeed } from "../data/seed.js";
import { horizon, horizonByPlant } from "./horizon.js";
import { plantBuilds } from "./plants.js";
import { supplyPosition } from "./rules.js";

const rowsOf = (s) =>
  plantBuilds(s).map((b) => ({ month: b.date.slice(0, 7), material: b.itemId, qty: b.qty, plant: b.plant }));
const total = (list, key) => list.reduce((n, x) => n + x[key], 0);
const forecast = (s, options) => horizonByPlant(s, rowsOf(s), { start: "2026-12", ...options });
const same = (s) => {
  for (const x of forecast(s).parts) {
    const p = supplyPosition(s, x.id);
    expect([x.id, total(x.series, "qty"), total(x.plants, "net")]).toEqual([x.id, p.gross, p.net]);
    for (const b of x.series) expect(b.opening + b.before + b.suggested - b.qty + b.late).toBe(b.closing);
  }
};

describe("18-month forecast, plant by plant", () => {
  it("asks for the same parts as the supply plan", () => {
    const s = buildSeed();
    // North: 240 builds x 1 pad set + 120 x 1. South fits 2 on each of its 80 builds, from its own BOM.
    expect(total(forecast(s).parts.find((x) => x.id === "510-00090").series, "qty")).toBe(520);
    same(s);
  });
  it("still agrees when one plant scraps its stock", () => {
    const s = buildSeed(),
      id = "320-00310";
    s.changes.push({
      id: "ECO-T", type: "ECO", status: "Released", effectiveDate: "2027-06-01", approvals: [], disposition: "Use up existing stock",
      affected: [{ itemId: id, fromRev: "A", toRev: "B" }], dispositions: [{ plant: "SOUTH", action: "Scrap existing stock" }],
    });
    same(s);
  });
  it("counts an order only for the builds it can reach", () => {
    // The June workstation starts its card builds before the May card does, so it needs the part first.
    const s = buildSeed();
    s.plants = undefined;
    s.plantStock = {};
    s.mboms = [];
    s.buildPlan = [
      { itemId: "200-00021", qty: 100, date: "2027-05-01" },
      { itemId: "100-00010", qty: 50, date: "2027-06-01" },
    ];
    s.revisions.find((r) => r.itemId === "100-00010" && r.status === "Released").leadTimeWeeks = 12;
    s.stock["200-00021"] = { onHand: 0, onOrder: 0 };
    // June needs 400 on December 29. May needs 200 on February 20. The order lands in between.
    s.stock["320-00310"] = { onHand: 0, onOrder: 600, eta: "2027-01-20" };
    expect(supplyPosition(s, "320-00310").net).toBe(400);
    const { series } = horizon(s, rowsOf(s), { start: "2027-05" }).parts.find((p) => p.id === "320-00310");
    expect(series.slice(0, 2).map((b) => [b.qty, b.net])).toEqual([[200, 0], [400, 400]]);
  });
  it("shows one plant alone, and the plants add up", () => {
    const s = buildSeed(),
      sum = (options) => total(forecast(s, options).parts.find((x) => x.id === "320-00310").series, "qty");
    expect([sum({ only: "NORTH" }), sum({ only: "SOUTH" }), sum({})]).toEqual([1720, 160, 1880]);
  });
  it("starts an open ECO on each plant's own date", () => {
    const s = buildSeed(),
      card = "200-00022";
    const now = s.revisions.find((r) => r.itemId === card && r.status === "Released");
    s.revisions.push({ ...now, id: "next", rev: "Z", status: "Pending", ecoId: "ECO-T", effective: undefined, releasedAt: null });
    s.changes.push({
      id: "ECO-T", type: "ECO", status: "Draft", effectiveDate: "2027-05-15", disposition: "", approvals: [],
      affected: [{ itemId: card, fromRev: now.rev, toRev: "Z" }], sites: [{ plant: "SOUTH", date: "2027-09-01" }],
    });
    const { inputs } = forecast(s, { ecoId: "ECO-T" });
    expect(inputs.filter((r) => r[1] === card).map((r) => [r.at(-1), r[3]])).toEqual([["NORTH", "Z"], ["SOUTH", now.rev]]);
  });
});
