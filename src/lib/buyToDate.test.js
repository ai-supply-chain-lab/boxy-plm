import { describe, expect, it } from "vitest";
import { buildSeed } from "../data/seed.js";
import { isPurchased, supplyPosition } from "./rules.js";

describe("buy needed to date, over several plants", () => {
  const s = buildSeed();
  it("keeps counting a plant that went short on an earlier day", () => {
    // North is 1,520 short by April 12. South goes 60 short on May 3.
    const t = supplyPosition(s, "320-00310").timeline;
    expect(t.map((d) => d.required)).toEqual([280, 1240, 1480, 1520, 1580]);
  });
  it("ends at the net shortage for every part, and never falls", () => {
    for (const i of s.items.filter((x) => isPurchased(s, x.id))) {
      const p = supplyPosition(s, i.id);
      const need = p.timeline.map((d) => d.required);
      expect(need.at(-1) || 0, i.id).toBe(p.net);
      expect(need, i.id).toEqual([...need].sort((a, b) => a - b));
    }
  });
});
