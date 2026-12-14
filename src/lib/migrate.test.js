import { describe, it, expect } from "vitest";
import { buildSeed } from "../data/seed.js";
import { apply } from "./actions.js";
import { parseCsv, suggestMapping, previewItems } from "./migrate.js";
import { currentRev } from "./rules.js";

const CSV = `Item Number,Name,Category,Revision,Lifecycle Phase,Unit Cost,UOM,Lead Time
900-00001,"Resistor, 10k 1%",Passive,B,Production,$0.003,ea,6
900-00002,Heat sink 40mm,Mechanical,A,Prototype,1.20,ea,
320-00310,Already here,Power IC,A,Production,6.2,ea,20
900-00004,Bad cost,Passive,A,Production,abc,ea,
900-00005,Mystery part,Gadget,A,Production,1,ea,
900-00001,Repeated number,Passive,A,Production,1,ea,
`;

describe("CSV reading", () => {
  it("handles quotes, commas inside quotes and a BOM", () => {
    const t = parseCsv("﻿a,b\n\"x, y\",\"say \"\"hi\"\"\"\n");
    expect(t.headers).toEqual(["a", "b"]);
    expect(t.rows).toEqual([["x, y", 'say "hi"']]);
  });
  it("detects semicolons and tabs, and skips blank lines", () => {
    expect(parseCsv("a;b\n1;2\n\n3;4").rows).toEqual([["1", "2"], ["3", "4"]]);
    expect(parseCsv("a\tb\n1\t2").rows).toEqual([["1", "2"]]);
  });
  it("keeps a line break inside quotes", () => {
    expect(parseCsv('a,b\n"line one\nline two",x').rows[0][0]).toBe("line one\nline two");
  });
});

describe("column matching", () => {
  it("recognises the usual names from other systems", () => {
    const m = suggestMapping(parseCsv(CSV).headers);
    expect(m).toMatchObject({ number: 0, description: 1, category: 2, rev: 3, lifecycle: 4, cost: 5, uom: 6, leadTimeWeeks: 7 });
  });
  it("leaves a field unmatched instead of guessing", () => {
    expect(suggestMapping(["Foo", "Bar"]).number).toBe(-1);
  });
});

describe("preview", () => {
  const s = buildSeed();
  const table = parseCsv(CSV);
  const r = previewItems(s, table, suggestMapping(table.headers));
  it("says what will happen to each row", () => {
    expect(r.rows.map((x) => x.status)).toEqual(["new", "new", "exists", "error", "error", "error"]);
    expect(r.summary).toEqual({ total: 6, new: 2, exists: 1, error: 3 });
  });
  it("explains each problem in plain words", () => {
    expect(r.rows[3].problems[0]).toMatch(/not a number/);
    expect(r.rows[4].problems[0]).toMatch(/Unknown category "Gadget"/);
    expect(r.rows[5].problems.join(" ")).toMatch(/twice/);
  });
  it("cleans money and maps lifecycle names", () => {
    expect(r.rows[0].item).toMatchObject({ cost: 0.003, lifecycle: "Production", rev: "B" });
    const t = parseCsv("number,description,category,status\nX-1,A thing,Passive,Released");
    expect(previewItems(s, t, suggestMapping(t.headers)).rows[0].item.lifecycle).toBe("Production");
  });
  it("can fill a blank category with a default", () => {
    const t = parseCsv("number,description\nX-2,A thing");
    const m = suggestMapping(t.headers);
    expect(previewItems(s, t, m).rows[0].status).toBe("error");
    expect(previewItems(s, t, m, { defaultCategory: "Passive" }).rows[0].status).toBe("new");
  });
});

describe("import action", () => {
  const goodRows = [
    { number: "900-00001", description: "Resistor", category: "Passive", rev: "B", lifecycle: "Production", cost: 0.003, uom: "ea", leadTimeWeeks: 6 },
    { number: "900-00002", description: "Heat sink", category: "Mechanical", rev: "A", lifecycle: "Prototype", cost: 1.2, uom: "ea", leadTimeWeeks: 0 },
    { number: "320-00310", description: "Already here", category: "Power IC", rev: "A", lifecycle: "Production", cost: 1, uom: "ea", leadTimeWeeks: 1 },
  ];
  const admin = () => ({ ...buildSeed(), currentUserId: "u5" });

  it("adds new parts as released revisions and leaves existing parts alone", () => {
    const s = admin();
    const before = s.items.length;
    const out = apply(s, "importItems", { rows: goodRows, source: "Arena export" });
    expect(out.error).toBeUndefined();
    expect(out.result).toEqual({ created: 2, skipped: 1 });
    expect(out.state.items.length).toBe(before + 2);
    const rev = currentRev(out.state, "900-00001");
    expect(rev).toMatchObject({ rev: "B", status: "Released", description: "Resistor" });
    expect(currentRev(out.state, "320-00310").description).toBe(currentRev(s, "320-00310").description);
    expect(out.state.audit[0].action).toBe("Imported parts");
  });
  it("is safe to run twice", () => {
    const first = apply(admin(), "importItems", { rows: goodRows });
    const second = apply(first.state, "importItems", { rows: goodRows });
    expect(second.result.created).toBe(0);
    expect(second.state.items.length).toBe(first.state.items.length);
  });
  it("is for Admins only", () => {
    const s = { ...buildSeed(), currentUserId: "u1" };
    expect(apply(s, "importItems", { rows: goodRows }).error).toMatch(/Admin/);
  });
  it("refuses a file with a bad row instead of importing half of it", () => {
    const rows = [...goodRows, { ...goodRows[0], number: "900-00009", cost: "abc" }];
    const out = apply(admin(), "importItems", { rows });
    expect(out.error).toMatch(/not a number/);
  });
  it("refuses an empty import", () => {
    expect(apply(admin(), "importItems", { rows: [] }).error).toMatch(/no rows/);
  });
});
