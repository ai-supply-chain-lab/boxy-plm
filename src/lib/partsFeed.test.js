import { describe, it, expect } from "vitest";
import { readFeed, readFacts, parseFile, tariffCode, mapReply, NOTICE_HEADER, FACT_HEADER } from "./partsFeed.js";

describe("reading provider data", () => {
  it("accepts 6, 8 and 10 digit tariff codes only", () => {
    expect(tariffCode("8542390090")).toBe("8542.39.0090");
    expect(tariffCode("8542.39")).toBe("8542.39");
    expect(() => tariffCode("85423")).toThrow();
  });
  it("leaves a missing answer missing", () => {
    expect(readFacts({ mpn: "A", pfas: "", carbon: null }, "x")).not.toHaveProperty("pfas");
  });
  it.each([
    [{ mpn: "A", origin: "Taiwan" }, /two letter/],
    [{ mpn: "A", origin: "QQ" }, /two letter/],
    [{ mpn: "A", carbon: -1 }, /Carbon/],
    [{ mpn: "A", dutyPct: "" + NaN }, /Duty/],
    [{ mpn: "A", lifecycle: "Zombie" }, /not a known value/],
    [{ mpn: "A", asOf: "2999-01-01" }, /future/],
    [{}, /missing/],
  ])("refuses %j", (row, why) => expect(() => readFacts(row, "x")).toThrow(why));
  it("skips a bad row, says which, and keeps the good ones", () => {
    const r = readFeed({ parts: [{ mpn: "A" }, { mpn: "B", hts: "1" }], notices: [{ type: "EOL", number: "7", mpn: "A", lastOrder: "31/12/2027" }] }, "P");
    expect(r.facts.map((f) => f.mpn)).toEqual(["A"]);
    expect(r.problems).toEqual([expect.stringContaining("Part 2 (B)"), expect.stringMatching(/Notice 1 \(7\).*YYYY-MM-DD/)]);
  });
  it("drops a link that is not a web address", () => {
    expect(readFeed({ notices: [{ type: "PCN", mpn: "A", url: "javascript:alert(1)" }] }, "P").notices[0].url).toBe("");
  });
  it("refuses a last ship date before the last order date", () => {
    expect(readFeed({ notices: [{ type: "EOL", mpn: "A", lastOrder: "2027-05-01", lastShip: "2027-04-01" }] }, "P").problems[0]).toMatch(/before/);
  });
  it("reads its own output again without change", () => {
    const one = readFeed({ parts: [{ mpn: "A", hts: "854239", svhc: { status: "yes", substances: ["Lead"] } }], notices: [{ type: "pdn", mpn: "A" }] }, "P");
    const two = readFeed({ parts: one.facts, notices: one.notices }, "P");
    expect(two).toEqual(one);
  });
});

describe("files", () => {
  it("groups CSV rows that share a notice number", () => {
    const r = readFeed(parseFile(NOTICE_HEADER + "\nEOL,77,A,M,2026-12-01,2027-06-01,,A2,\"Line closing, sorry\"\nEOL,77,B,M,2026-12-01,2027-07-01,,,\n"), "S");
    expect(r.problems).toEqual([]);
    expect(r.notices).toHaveLength(1);
    expect(r.notices[0].parts.map((p) => [p.mpn, p.lastOrder])).toEqual([["A", "2027-06-01"], ["B", "2027-07-01"]]);
    expect(r.notices[0].summary).toBe("Line closing, sorry");
  });
  it("reads part facts", () => {
    const r = readFeed(parseFile(FACT_HEADER + "\nA,M,2026-12-01,NRND,8542.39.00,TW,12.5,Contains,,0.3"), "S");
    expect(r.facts[0]).toMatchObject({ lifecycle: "NRND", origin: "TW", dutyPct: 12.5, pfas: { status: "Contains" }, carbon: { kg: 0.3 } });
    expect(r.facts[0]).not.toHaveProperty("svhc");
  });
  it("explains a file it cannot read", () => {
    expect(() => parseFile("hello\nworld")).toThrow(/include mpn/);
    expect(() => parseFile("{oops")).toThrow(/JSON/);
  });
});

it("maps a provider's own field names", () => {
  const out = mapReply({ R: { L: [{ PN: "A", T: { H: "854239" }, P: "Phase 4" }] } }, { parts: "R.L", part: { mpn: "PN", hts: "T.H", lifecycle: "P" }, values: { lifecycle: { "Phase 4": "NRND" } } });
  expect(readFeed(out, "P").facts[0]).toMatchObject({ mpn: "A", hts: "8542.39", lifecycle: "NRND" });
});
