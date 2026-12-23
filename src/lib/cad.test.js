import { describe, expect, it } from "vitest";
import { buildSeed } from "../data/seed.js";
import { EXAMPLE_CSV, exampleKicad } from "../data/cadExample.js";
import { apply } from "./actions.js";
import { redact } from "./access.js";
import { csvRows, joinRefs, kicadRows, matchRow, onshapeRows, planCadImport, splitRefs } from "./cad.js";
import { readKicad } from "./kicad.js";
import { bomOf, changeById, currentRev, pendingRev, releasedRev } from "./rules.js";

const as = (s, id) => ({ ...s, currentUserId: id });
const row = (partNumber, qty, more = {}) => ({ key: "pn:" + partNumber, partNumber, mpn: "", manufacturer: "", description: "", value: "", footprint: "", revision: "", refDes: "", qty, ...more });
const send = (s, fields) => apply(s, "operation", { kind: "cadImport", fields: { source: "csv", project: "p1", title: "t", ...fields } });
const ok = (s, fields) => {
  const r = send(s, fields);
  if (r.error) throw Error(r.error);
  return r;
};
const card = "200-00030";
const whole = (s) => bomOf(s, releasedRev(s, card).id).map((l) => row(l.childItemId, l.qty, { refDes: l.refDes }));

describe("reference designators", () => {
  it("expands ranges and shortens them again", () => {
    expect(splitRefs("C1-C3, C7;R2")).toEqual(["C1", "C2", "C3", "C7", "R2"]);
    expect(splitRefs("R1-4")).toEqual(["R1", "R2", "R3", "R4"]);
    expect(joinRefs(["C10", "C2", "C1", "C3", "R1", "R2"])).toBe("C1-C3, C10, R1-R2");
    expect(splitRefs("J1-A2")).toEqual(["J1-A2"]); // a name, not a range
  });
});

describe("reading CSV exports", () => {
  it("reads grouped KiCad columns and sets DNP rows apart", () => {
    const out = csvRows('Reference,Value,Footprint,Quantity,DNP\n"R1-R3",10k,0402,3,\nR9,1k,0402,1,DNP\n');
    expect(out.rows).toEqual([expect.objectContaining({ value: "10k", qty: 3, refDes: "R1-R3" })]);
    expect(out.notFitted.map((r) => r.refDes)).toEqual(["R9"]);
  });
  it("adds up rows of the same part", () => expect(csvRows("Part Number,Qty\nA,2\nA,3\n").rows).toMatchObject([{ partNumber: "A", qty: 5 }]));
  it.each([
    ["Part Number,Qty\nA,none\n", /Line 2: the quantity "none"/],
    ["Reference,Value,Qty\n\"R1,R2\",1k,3\n", /quantity 3 does not match its 2/],
    ["Colour,Qty\nred,1\n", /names the part/],
    ["Part Number\nA\n", /Quantity or Reference/],
  ])("refuses %j", (text, reason) => expect(() => csvRows(text)).toThrow(reason));
});

describe("reading an Onshape reply", () => {
  const bom = (rows, headers = [["a", "Teil", "partNumber"], ["b", "Menge", "quantity"]]) => ({ headers: headers.map(([id, name, propertyName]) => ({ id, name, propertyName })), rows });
  it("finds columns by property, also when the headings were renamed, and stays on the top level", () => {
    const out = onshapeRows(bom([{ indentLevel: 0, headerIdToValue: { a: "X-1", b: "2" } }, { indentLevel: 1, headerIdToValue: { a: "X-2", b: 9 } }]));
    expect(out.rows).toMatchObject([{ partNumber: "X-1", qty: 2 }]);
    expect(out.notes[0]).toMatch(/1 rows inside subassemblies/);
  });
  it("refuses a reply without quantities", () => {
    expect(() => onshapeRows(bom([], [["a", "PN", "partNumber"]]))).toThrow(/no Quantity column/);
    expect(() => onshapeRows(bom([{ headerIdToValue: { a: "X-1", b: null } }]))).toThrow(/no usable quantity/);
    expect(() => onshapeRows({})).toThrow(/did not return/);
  });
});

describe("matching", () => {
  const s = buildSeed();
  it("uses the part number, then the manufacturer part number, and never guesses from a value", () => {
    expect(matchRow(s, "kicad", row("300-00090", 1)).itemId).toBe("300-00090");
    expect(matchRow(s, "kicad", row("", 1, { mpn: "cvp-8812q" }))).toMatchObject({ itemId: "320-00310", how: "Manufacturer part number" });
    expect(matchRow(s, "kicad", row("", 1, { value: "10k" })).itemId).toBeNull();
  });
  it("asks when the two numbers point at different parts", () => {
    const m = matchRow(s, "kicad", row("320-00315", 1, { mpn: "CVP-8812Q" }));
    expect(m.itemId).toBeNull();
    expect(m.options).toEqual(["320-00315", "320-00310"]);
  });
});

describe("importing goes through change control", () => {
  it("runs the KiCad example end to end and leaves the released BOM alone", () => {
    const s = as(buildSeed(), "u1");
    const read = readKicad(exampleKicad());
    const { rows, notFitted } = kicadRows(read.parts);
    expect(notFitted.map((r) => r.refDes)).toEqual(["J9"]);
    const ask = { source: "kicad", project: read.project.key, itemId: card, rows };
    expect(planCadImport(s, ask).waiting.map((w) => w.row.value || w.row.mpn)).toEqual(["10k", "ESD array"]);
    const [r10k, esd] = planCadImport(s, ask).waiting.map((w) => w.row.key);
    const choices = { [r10k]: { itemId: "340-00503" }, [esd]: { create: { category: "Power IC", description: "ESD protection array, 4 channel" } } };
    const before = JSON.stringify(bomOf(s, releasedRev(s, card).id));
    const out = ok(s, { ...ask, item: card, choices });
    const n = out.state, eco = changeById(n, out.result);
    expect(eco).toMatchObject({ type: "ECO", status: "Draft" });
    expect(JSON.stringify(bomOf(n, releasedRev(n, card).id))).toBe(before);
    const now = Object.fromEntries(bomOf(n, pendingRev(n, card).id).map((l) => [l.childItemId, l]));
    expect(now["310-00201"]).toMatchObject({ qty: 8, refDes: "U10-U17" });
    expect(now["340-00503"].qty).toBe(12);
    expect(now["320-00310"].qty).toBe(1); // not in the file, but nobody ticked it away
    expect(now["510-00080"].qty).toBe(1); // screws and brackets are not in a schematic
    const made = n.cadImports[0].created[0];
    expect(now[made].qty).toBe(2);
    expect(eco.affected.map((a) => a.itemId)).toEqual([card, made]);
    expect(currentRev(n, made).attrs).toMatchObject({ "CAD part number": "TVS-4CH-05" });
    expect(n.audit.some((a) => a.action === "CAD BOM imported" && a.target === eco.id)).toBe(true);
    // the same file again: every match is remembered, nothing is left to change
    const again = planCadImport(n, ask);
    expect(again.waiting).toEqual([]);
    expect(again.problems).toEqual(["The BOM in Boxy already matches the CAD file. No change order is needed."]);
  });
  it("removes a line only when ticked, and suggests only lines the same project brought", () => {
    let s = as(buildSeed(), "u1");
    s = ok(s, { item: card, rows: [...whole(s), row("360-00801", 1)] }).state;
    const ask = { source: "csv", project: "p1", itemId: card, rows: whole(s).slice(1) };
    const plan = planCadImport(s, ask);
    expect(plan.absent.map((a) => [a.itemId, a.cameFromCad])).toEqual([["300-00090", true], ["360-00801", true]]);
    const n = ok(s, { item: card, rows: ask.rows, remove: ["360-00801"] }).state;
    const left = bomOf(n, pendingRev(n, card).id).map((l) => l.childItemId);
    expect(left).toContain("300-00090");
    expect(left).not.toContain("360-00801");
  });
  it("keeps designators that the CAD tool does not know", () => {
    const s = as(buildSeed(), "u1");
    const plan = planCadImport(s, { source: "csv", project: "p", itemId: card, rows: [row("310-00201", 6)] });
    expect(plan.lines[0]).toMatchObject({ status: "same", refDes: "U10-U15" });
  });
  it("stops on an unsettled revision difference", () => {
    const s = as(buildSeed(), "u1");
    const { rows } = csvRows(EXAMPLE_CSV);
    const extra = rows.find((r) => !r.partNumber).key;
    const choices = { [extra]: { skip: true } };
    const psu = rows.find((r) => r.partNumber === "700-00510");
    const chassis = rows.find((r) => r.partNumber === "700-00501");
    psu.qty = 2;
    expect(send(s, { item: "100-00011", rows, choices }).error).toMatch(/1 revision difference to settle/);
    const out = ok(s, { item: "100-00011", rows, choices: { ...choices, [chassis.key]: { useRevision: "B" } } });
    expect(out.state.audit.some((a) => a.action === "CAD revision resolved" && /CAD A, Boxy B/.test(a.detail))).toBe(true);
    // an approval given for another revision does not carry over
    expect(send(s, { item: "100-00011", rows, choices: { ...choices, [chassis.key]: { useRevision: "A" } } }).error).toMatch(/revision difference/);
  });
  it("adds to a draft that is already open, and refuses one under review", () => {
    let s = as(buildSeed(), "u1");
    const first = ok(s, { item: card, rows: [row("310-00201", 7)] });
    const second = ok(first.state, { item: card, rows: [row("310-00201", 8)] });
    expect(second.result).toBe(first.result);
    const busy = structuredClone(first.state);
    changeById(busy, first.result).status = "In Review";
    expect(send(busy, { item: card, rows: [row("310-00201", 8)] }).error).toMatch(/already being changed/);
  });
  it("ties a project to one assembly, until its change order is cancelled", () => {
    const s = as(buildSeed(), "u1");
    const first = ok(s, { item: card, rows: [row("310-00201", 7)] });
    expect(send(first.state, { item: "200-00031", rows: [row("310-00201", 7)] }).error).toMatch(/already belongs to 200-00030/);
    const off = structuredClone(first.state);
    changeById(off, first.result).status = "Cancelled";
    expect(send(off, { item: "200-00031", rows: [row("310-00201", 7)] }).error).toBeUndefined();
  });
  it("refuses a loop, bad input and people without the right", () => {
    const s = as(buildSeed(), "u1");
    expect(send(s, { item: "200-00031", rows: [row("100-00011", 1)] }).error).toMatch(/loop|contain|itself/i);
    expect(send(s, { item: card, rows: [row("310-00201", -1)] }).error).toMatch(/no identity or quantity/);
    expect(send(s, { item: card, rows: [row("310-00201", 1), row("310-00201", 1)] }).error).toMatch(/repeat a part/);
    expect(send(s, { item: "310-00201", rows: [row("300-00090", 1)] }).error).toMatch(/no BOM of its own/);
    expect(send(s, { item: card, rows: [row("310-00201", 7)], source: "toString" }).error).toMatch(/Unknown CAD source/);
    for (const id of ["u3", "u6"]) expect(send(as(s, id), { item: card, rows: [row("310-00201", 7)] }).error).toBeTruthy();
    expect(s.cadImports).toBeUndefined(); // a refused import leaves no trace
  });
  it("hides imports of restricted products", () => {
    const s = ok(as(buildSeed(), "u1"), { item: card, rows: [row("310-00201", 7)] }).state;
    s.access = { ...s.access, restricted: { [card]: ["u1"] } };
    const seen = redact(s, s.users.find((u) => u.id === "u3"));
    expect([seen.cadImports.length, seen.cadLinks.length]).toEqual([0, 0]);
  });
});
