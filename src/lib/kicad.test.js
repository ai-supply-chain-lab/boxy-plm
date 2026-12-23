import { describe, expect, it } from "vitest";
import { readKicad } from "./kicad.js";

// Small schematics written for these tests, in the file format of KiCad 7 to 10.
const sym = (ref, value, path, { unit = 1, more = "", flags = "(in_bom yes) (dnp no)", footprint = "Lib:X" } = {}) =>
  `(symbol (lib_id "Lib:X") (unit ${unit}) ${flags} (property "Reference" "${ref}") (property "Value" "${value}") (property "Footprint" "${footprint}") ${more} (instances (project "p" ${[].concat(path).map(([p, r]) => `(path "${p}" (reference "${r}") (unit ${unit}))`).join(" ")})))`;
const sheet = (id, file, flags = "") => `(sheet ${flags} (uuid "${id}") (property "Sheetname" "${id}") (property "Sheetfile" "${file}"))`;
const file = (name, id, body, title = "") => ({ name, text: `(kicad_sch (version 20250114) (uuid "${id}") ${title} ${body})` });
const refs = (out) => out.parts.map((p) => p.ref + (p.fitted ? "" : "!"));

describe("reading a KiCad project", () => {
  it("reads parts, title and revision, and ignores power symbols and excluded parts", () => {
    const out = readKicad([file("main.kicad_sch", "r", sym("R1", '10k \\"1%\\"', [["/r", "R1"]], { more: '(property "MPN" "ABC-1")' }) + sym("#PWR01", "GND", [["/r", "#PWR01"]]) + sym("TP1", "Pad", [["/r", "TP1"]], { flags: "(in_bom no) (dnp no)" }), '(title_block (title "Demo") (rev "2"))')]);
    expect(out.parts).toEqual([expect.objectContaining({ ref: "R1", value: '10k "1%"', fitted: true })]);
    expect(out.parts[0].fields.MPN).toBe("ABC-1");
    expect(out.project).toMatchObject({ key: "kicad:r", title: "Demo", label: "Rev 2" });
    expect(out.notes.join()).toMatch(/1 symbol is marked "exclude from BOM"/);
  });
  it("counts a sheet used twice as two sets of parts with their own numbers", () => {
    const amp = file("amp.kicad_sch", "a", sym("R?", "1k", [["/r/s1", "R1"], ["/r/s2", "R2"]]));
    expect(refs(readKicad([amp, file("main.kicad_sch", "r", sheet("s1", "amp.kicad_sch") + sheet("s2", "amp.kicad_sch"))]))).toEqual(["R1", "R2"]);
  });
  it("counts a chip drawn as two units once, and not at all when one unit is not fitted", () => {
    const at = [["/r", "U1"]];
    expect(refs(readKicad([file("m.kicad_sch", "r", sym("U1", "OP", at) + sym("U1", "OP", at, { unit: 2 }))]))).toEqual(["U1"]);
    expect(refs(readKicad([file("m.kicad_sch", "r", sym("U1", "OP", at) + sym("U1", "OP", at, { unit: 2, flags: "(in_bom yes) (dnp yes)" }))]))).toEqual(["U1!"]);
  });
  it("applies 'do not populate' and 'exclude from BOM' of a sheet to the parts on it", () => {
    const sub = file("sub.kicad_sch", "a", sym("R1", "1k", [["/r/s1", "R1"]]));
    expect(refs(readKicad([sub, file("m.kicad_sch", "r", sheet("s1", "sub.kicad_sch", "(in_bom yes) (dnp yes)"))]))).toEqual(["R1!"]);
    expect(refs(readKicad([sub, file("m.kicad_sch", "r", sheet("s1", "sub.kicad_sch", "(in_bom no) (dnp no)"))]))).toEqual([]);
  });
  it.each([
    ["a missing sub-sheet", [file("m.kicad_sch", "r", sheet("s1", "gone.kicad_sch"))], /gone\.kicad_sch is missing.*short/],
    ["two projects at once", [file("a.kicad_sch", "a", ""), file("b.kicad_sch", "b", "")], /more than one project: a\.kicad_sch, b\.kicad_sch/],
    ["parts without numbers", [file("m.kicad_sch", "r", sym("R?", "1k", [["/r", "R?"]]))], /1 symbol has no number yet.*Annotate/],
    ["one number on two parts", [file("m.kicad_sch", "r", sym("R1", "1k", [["/r", "R1"]]) + sym("R1", "2k", [["/r", "R1"]]))], /R1 is used for two different parts/],
    ["an old file", [{ name: "m.kicad_sch", text: '(kicad_sch (uuid "r") (symbol (property "Reference" "R1")))' }], /KiCad 6 or older/],
    ["another kind of file", [{ name: "m.kicad_pcb", text: "(kicad_pcb)" }], /not a KiCad schematic/],
    ["a cut-off file", [{ name: "m.kicad_sch", text: '(kicad_sch (uuid "r")' }], /could not be read/],
    ["no file", [], /Choose at least one/],
  ])("refuses %s with a reason", (_, files, reason) => expect(() => readKicad(files)).toThrow(reason));
});
