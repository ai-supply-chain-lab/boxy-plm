import { describe, expect, it } from "vitest";
import { bigWorkspace } from "../../test-support/bigWorkspace.js";
import { buildSeed } from "../data/seed.js";
import { inventory } from "./controls.js";
import { isPurchased, pastDates, releaseWarnings, supplyPosition, todayIso } from "./rules.js";
import { steady } from "./steady.js";

describe("one plan check for a pass over many parts", () => {
  it("gives the same answers inside and outside", () => {
    const s = buildSeed(),
      all = () => s.items.map((i) => supplyPosition(s, i.id));
    expect(JSON.stringify(steady(all))).toBe(JSON.stringify(all()));
  });
  it("sees an edit made in place before the next pass, and after an error", () => {
    const s = buildSeed(),
      need = () => steady(() => supplyPosition(s, "320-00310").gross);
    const was = need();
    expect(() => steady(() => { throw Error("stop"); })).toThrow("stop");
    s.buildPlan[0].qty += 10; // 10 workstations x 4 cards x 2
    expect(need()).toBe(was + 80);
  });
  it("does not check the whole build plan again for every part", () => {
    const s = bigWorkspace(4000),
      plan = s.buildPlan;
    let reads = 0;
    Object.defineProperty(s, "buildPlan", { configurable: true, enumerable: true, get: () => (reads++, plan) });
    steady(() => s.items.filter((i) => isPurchased(s, i.id)).slice(0, 300).forEach((i) => supplyPosition(s, i.id)));
    expect(reads).toBeLessThan(30);
  });
  it("lists every bought part", () => {
    const s = buildSeed();
    expect(inventory(s).length).toBe(s.items.filter((i) => isPurchased(s, i.id)).length);
  });
});

describe("a change that starts in the past", () => {
  const eco = (patch) => ({ type: "ECO", status: "Approved", affected: [], approvals: [], effectiveDate: "2027-05-01", ...patch });
  const s = buildSeed();
  it("warns only once the date has passed", () => {
    expect(pastDates(s, eco(), "2027-05-01")).toEqual([]);
    expect(pastDates(s, eco(), "2027-05-02")[0]).toMatch(/2027-05-01, has passed.*recall/);
    expect(releaseWarnings(s, eco({ effectiveDate: "2020-01-01" }))[0]).toMatch(/has passed/);
    expect(releaseWarnings(s, eco({ effectiveDate: todayIso() }))).toEqual([]);
  });
  it("names the plant whose own date has passed, and leaves out an ECO date no plant uses", () => {
    const sites = [{ plant: "NORTH", date: "2027-08-01" }, { plant: "SOUTH", date: "2027-05-01" }];
    const out = pastDates(s, eco({ sites }), "2027-06-01");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatch(/South plant, 2027-05-01/);
  });
});
