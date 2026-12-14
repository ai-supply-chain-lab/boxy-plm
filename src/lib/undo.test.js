import { describe, it, expect } from "vitest";
import { buildSeed } from "../data/seed.js";
import { apply } from "./actions.js";
import { inverse } from "./store.jsx";

const seed = () => {
  const s = buildSeed();
  s.currentUserId = "u3"; // planner
  return s;
};

describe("team-mode undo (inverse actions)", () => {
  it("puts a build quantity back", () => {
    const s = seed();
    const before = s.buildPlan[0].qty;
    const p = { itemId: s.buildPlan[0].itemId, qty: before + 25 };
    const after = apply(s, "setBuildQty", p).state;
    const inv = inverse(s, "setBuildQty", p);
    const back = apply(after, inv[0], inv[1]).state;
    expect(after.buildPlan[0].qty).toBe(before + 25);
    expect(back.buildPlan[0].qty).toBe(before);
  });

  it("puts a build date back", () => {
    const s = seed();
    const b = s.buildPlan[0];
    const p = { kind: "schedule", id: b.itemId, fields: { date: "2030-01-01" } };
    const after = apply(s, "operation", p).state;
    const inv = inverse(s, "operation", p);
    const back = apply(after, inv[0], inv[1]).state;
    expect(after.buildPlan[0].date).toBe("2030-01-01");
    expect(back.buildPlan[0].date).toBe(b.date);
  });

  it("puts stock figures back", () => {
    const s = seed();
    const id = Object.keys(s.stock)[0];
    const p = { itemId: id, patch: { onHand: 12345 } };
    const after = apply(s, "setStock", p).state;
    const inv = inverse(s, "setStock", p);
    const back = apply(after, inv[0], inv[1]).state;
    expect(after.stock[id].onHand).toBe(12345);
    expect(back.stock[id].onHand).toBe(s.stock[id].onHand);
  });

  it("turns add into remove and remove into add for affected parts", () => {
    const s = seed();
    expect(inverse(s, "addAffected", { changeId: "ECO-1", itemId: "x" })[0]).toBe("removeAffected");
    expect(inverse(s, "removeAffected", { changeId: "ECO-1", itemId: "x" })[0]).toBe("addAffected");
  });

  it("offers no undo for actions it cannot reverse safely", () => {
    expect(inverse(seed(), "releaseChange", { changeId: "ECO-1" })).toBeNull();
  });
});
