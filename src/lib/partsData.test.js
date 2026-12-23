import { describe, it, expect } from "vitest";
import { buildSeed } from "../data/seed.js";
import { sampleReply } from "../data/partsSample.js";
import { apply } from "./actions.js";
import { redact } from "./access.js";
import { ltbPlan } from "./sourcing.js";
import { lastTimeBuy } from "./rules.js";
import { waiting } from "./work.js";
import { materials, tradeRows, dutyEffect, liveLines, noticesOf, unsure } from "./partsData.js";

const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const as = (s, id) => ({ ...s, currentUserId: id });
const op = (s, kind, fields, id) => {
  const r = apply(s, "operation", { kind, id, fields });
  if (r.error) throw Error(r.error);
  return r;
};
const feed = (s, f, source = "Provider A") => op(s, "partsFeed", { feed: f, source });
const eol = (over = {}, part = {}) => ({ type: "EOL", number: "N-1", issued: day(-5), parts: [{ mpn: "MMS-CM-1M", manufacturer: "Mosaic Microsystems", lastOrder: day(150), lastShip: day(330), replacement: "MMS-X", ...part }], ...over });
const ecrs = (s) => s.changes.filter((c) => c.notice);

describe("done when: an end-of-life notice becomes a draft ECR with quantity and cost", () => {
  it("fills in every number with no typing", () => {
    const before = buildSeed();
    const { state: s, result } = feed(before, { notices: [eol()] });
    expect(result).toMatchObject({ received: 1, drafted: ["ECR-0013"], problems: [] });
    const c = s.changes.find((x) => x.id === "ECR-0013");
    expect(c).toMatchObject({ type: "ECR", status: "Draft", reason: "Supply", priority: "High", affected: [{ itemId: "380-00950" }] });
    const [l] = c.notice.lines;
    // worked by hand from the seed: 480 + 480 + 200 + 40 cards... each uses one controller
    const uses = 60 * 4 + 120 * 4 + 200 + 40;
    expect(l.planned).toBe(uses);
    const tail = Math.ceil(l.monthly * 24),
      service = Math.ceil((uses + tail) * 0.05),
      loss = Math.ceil((uses + tail + service) * 0.02);
    const net = uses + tail + service + loss - l.onHand - l.onOrder;
    expect(l).toMatchObject({ after: tail, service, loss, net, moq: 250, pack: 250, price: 3.1, supplier: "Avnet" });
    expect(l.buy).toBe(Math.ceil(net / 250) * 250);
    expect(l.buy).toBeGreaterThan(0);
    expect(l.cash).toBeCloseTo(l.buy * 3.1, 2);
    expect(c.notice.cash).toBe(l.cash);
    expect(c.title).toContain(day(150));
    expect(c.description).toContain(l.buy.toLocaleString("en-US"));
    expect(lastTimeBuy(s, "380-00950").date).toBe(day(150));
    // and it agrees with the calculator page
    expect(l.buy).toBe(ltbPlan(s, "380-00950").scenarios[1].buy);
    // a person can take it from there
    expect(apply(s, "submitChange", { changeId: c.id }).state.changes.find((x) => x.id === c.id).status).toBe("Submitted");
  });
  it("prices the part that is going away, not the buyer's other source", () => {
    const { state: s } = feed(buildSeed(), { notices: [eol({}, { mpn: "MLX-QDD800-1x1", manufacturer: "Molex" })] });
    const [l] = ecrs(s)[0].notice.lines;
    expect(l).toMatchObject({ itemId: "330-00405", price: 9.9, moq: 50, otherSources: ["AMP-QDD8-CAGE"] });
    expect(l.buy % 50).toBe(0);
  });
  it("tells the planner a draft is waiting, and flags open changes on the same part", () => {
    const { state: s } = feed(buildSeed(), { notices: [eol({}, { mpn: "CVP-8812Q", manufacturer: "Corvane Power" })] });
    expect(ecrs(s)[0].description).toContain("ECR-0012");
    expect(waiting(s, s.users.find((u) => u.id === "u3")).some((x) => x.page === "change-" + ecrs(s)[0].id)).toBe(true);
  });
});

describe("notices over time", () => {
  it("ignores a repeat, and updates the draft when the date moves", () => {
    const a = feed(buildSeed(), { notices: [eol()] }).state;
    const again = feed(a, { notices: [eol()] });
    expect(again.result).toMatchObject({ unchanged: 1, received: 0, drafted: [] });
    const { state: b } = feed(a, { notices: [eol({}, { lastOrder: day(60) })] });
    expect(ecrs(b)).toHaveLength(1);
    expect(ecrs(b)[0].notice.lines[0].lastOrder).toBe(day(60));
    expect(ecrs(b)[0].comments.at(-1).text).toContain("it was " + day(150));
    expect(lastTimeBuy(b, "380-00950").date).toBe(day(60));
  });
  it("follows the notice when the supplier swaps the part it covers", () => {
    const a = feed(buildSeed(), { notices: [eol()] }).state;
    const b = feed(a, { notices: [eol({}, { mpn: "HPD-PS70A", manufacturer: "" })] }).state;
    const c = ecrs(b)[0];
    expect(b.mfrParts.find((m) => m.mpn === "MMS-CM-1M").lifecycle).toBe("Active");
    expect(c.affected.map((x) => x.itemId)).toEqual(["380-00950", "320-00320"]);
    expect(c.comments.at(-1).text).toMatch(/now also covers 320-00320.*does not cover 380-00950/);
  });
  it("puts the old status back when the notice is withdrawn", () => {
    const a = feed(buildSeed(), { notices: [eol()] }).state;
    const { state: b } = feed(a, { notices: [eol({ withdrawn: true })] });
    expect(b.mfrParts.find((m) => m.mpn === "MMS-CM-1M")).toMatchObject({ lifecycle: "Active" });
    expect(lastTimeBuy(b, "380-00950")).toBeNull();
    expect(noticesOf(b)[0].state).toBe("Withdrawn");
    expect(ecrs(b)[0].status).toBe("Draft");
  });
  it("joins a second source's report of the same end of life to the first request", () => {
    const a = feed(buildSeed(), { notices: [eol()] }).state;
    const { state: b } = feed(a, { notices: [eol({ number: "Z9" }, { lastOrder: "" })] }, "Provider B");
    expect(ecrs(b)).toHaveLength(1);
    expect(noticesOf(b).map((n) => n.ecr)).toEqual(["ECR-0013", "ECR-0013"]);
    expect(ecrs(b)[0].notice.lines[0].lastOrder).toBe(day(150));
  });
  it("treats a bare status change as a notice, once", () => {
    const f = { parts: [{ mpn: "MMS-CM-1M", lifecycle: "Last Time Buy", lastOrder: day(90) }] };
    const a = feed(buildSeed(), f);
    expect(a.result.drafted).toHaveLength(1);
    expect(feed(a.state, f).result.drafted).toEqual([]);
  });
  it("does not let a distributor quote that says Active hide the notice", () => {
    const a = feed(buildSeed(), { notices: [eol()] }).state;
    const text = "part,mpn,source,available,unit_price,lead_weeks,lifecycle,as_of\n380-00950,MMS-CM-1M,Shop,10,3.2,4,Active," + new Date().toLocaleDateString("sv-SE");
    const b = op(a, "feed", { type: "market", text }).state;
    expect(b.mfrParts.find((m) => m.mpn === "MMS-CM-1M").lifecycle).toBe("EOL");
    expect(lastTimeBuy(b, "380-00950")).not.toBeNull();
  });
  it("lets a person overrule the status, and keeps it", () => {
    const a = feed(buildSeed(), { notices: [eol()] }).state;
    const mp = a.mfrParts.find((m) => m.mpn === "MMS-CM-1M");
    const b = apply(as(a, "u5"), "setMfrPartLifecycle", { mfrPartId: mp.id, lifecycle: "Active" }).state;
    const c = feed(b, { parts: [{ mpn: "HPD-PS70A", origin: "DE" }] }).state;
    expect(c.mfrParts.find((m) => m.id === mp.id).lifecycle).toBe("Active");
  });
  it("records a passed date and a missing date plainly", () => {
    expect(ecrs(feed(buildSeed(), { notices: [eol({}, { lastOrder: day(-3), lastShip: "" })] }).state)[0].description).toContain("already passed");
    expect(ecrs(feed(buildSeed(), { notices: [eol({}, { lastOrder: "", lastShip: "" })] }).state)[0].description).toContain("no last order date");
  });
  it("keeps a notice for a part we do not use, without a change request", () => {
    const { state: s, result } = feed(buildSeed(), { notices: [eol({}, { mpn: "NOPE" })] });
    expect(result.drafted).toEqual([]);
    expect(noticesOf(s)[0].state).toBe("Not used");
  });
  it("comments on a change under review that holds the part", () => {
    const s0 = buildSeed();
    s0.changes.find((c) => c.id === "ECO-0006").affected.push({ itemId: "380-00950" });
    const { state: s } = feed(s0, { notices: [eol()] });
    expect(s.changes.find((c) => c.id === "ECO-0006").comments.at(-1).text).toContain("PN-0001");
  });
  it("reopens a closed notice when the supplier changes it, and does not draft over the person", () => {
    let s = op(buildSeed(), "partsRules", { EOL: false, PCN: false, TRADE: false, months: 24 }).state;
    s = feed(s, { notices: [eol()] }).state;
    expect(noticesOf(s)[0].state).toBe("New");
    expect(apply(s, "operation", { kind: "partsDismiss", id: "PN-0001", fields: { reason: " " } }).error).toMatch(/Say why/);
    s = op(s, "partsDismiss", { reason: "Product is ending first" }, "PN-0001").state;
    s = op(s, "partsRules", { EOL: true, PCN: false, TRADE: false, months: 24 }).state;
    const r = feed(s, { notices: [eol({}, { lastOrder: day(30) })] });
    expect(r.result.drafted).toEqual([]);
    expect(noticesOf(r.state)[0].state).toBe("New");
  });
});

describe("matching", () => {
  const shared = () => {
    const s = buildSeed();
    s.mfrParts.push({ id: "mpX", mfrId: "m4", mpn: "MMS-CM-1M", lifecycle: "Active", rohs: "Unknown", reach: "Unknown" });
    s.aml.push({ id: "aX", itemId: "320-00310", mfrPartId: "mpX", preference: "Alternate" });
    return s;
  };
  it("asks a person when two makers share a number, then does the rest", () => {
    const blind = feed(shared(), { notices: [eol({}, { manufacturer: "" })] });
    expect(blind.result.drafted).toEqual([]);
    expect(blind.state.mfrParts.filter((m) => m.lifecycle === "EOL" && m.mpn === "MMS-CM-1M")).toEqual([]);
    const n = noticesOf(blind.state)[0];
    expect(n.state).toBe("New");
    expect(unsure(blind.state, n)).toHaveLength(2);
    const pick = unsure(blind.state, n).find((x) => x.items[0] === "380-00950");
    const done = op(blind.state, "partsMatch", { mfrPartId: pick.mfrPartId }, n.id);
    expect(done.state.changes.find((c) => c.id === done.result).affected).toEqual([{ itemId: "380-00950" }]);
    expect(done.state.mfrParts.find((m) => m.id === "mpX").lifecycle).toBe("Active");
    expect(feed(done.state, { notices: [eol({}, { manufacturer: "" })] }).result.unchanged).toBe(1);
  });
  it("uses the maker's name when it settles the question", () => {
    expect(ecrs(feed(shared(), { notices: [eol()] }).state)[0].affected).toEqual([{ itemId: "380-00950" }]);
  });
  it("asks once when the data names a different maker, and remembers the answer", () => {
    const other = { manufacturer: "Bought Out Semi" };
    const a = feed(buildSeed(), { notices: [eol({}, other)] });
    expect(a.result.drafted).toEqual([]);
    const [x] = unsure(a.state, noticesOf(a.state)[0]);
    expect(x.why).toMatch(/names Bought Out Semi, but our part is from Mosaic/);
    const b = op(a.state, "partsMatch", { mfrPartId: x.mfrPartId }, "PN-0001").state;
    expect(ecrs(b)).toHaveLength(1);
    const c = feed(b, { parts: [{ mpn: "MMS-CM-1M", ...other, origin: "JP" }] });
    expect(c.result).toMatchObject({ facts: 1, problems: [] });
  });
  it("an end-of-life status under another maker's name still reaches a person", () => {
    const f = { parts: [{ mpn: "MMS-CM-1M", manufacturer: "Bought Out Semi", lifecycle: "EOL" }] };
    const a = feed(buildSeed(), f);
    expect(noticesOf(a.state)[0].state).toBe("New");
    expect(waiting(a.state, a.state.users.find((u) => u.id === "u3")).some((x) => /confirm which part/.test(x.text))).toBe(true);
    expect(noticesOf(feed(a.state, f).state)).toHaveLength(1);
  });
});

describe("tariffs and origin", () => {
  const base = { mpn: "KC-14L-H4-C", hts: "8534.00.00.00", origin: "TW", dutyPct: 10 };
  it("raises a notice only when a known value changes, with its cost", () => {
    const a = feed(buildSeed(), { parts: [base] });
    expect(noticesOf(a.state)).toEqual([]);
    const { state: s, result } = feed(a.state, { parts: [{ ...base, dutyPct: 25 }] });
    expect(result.received).toBe(1);
    expect(result.drafted).toEqual([]);
    const row = tradeRows(s).find((r) => r.itemId === "410-00012");
    expect(row.duty).toBeCloseTo(row.value * 0.25, 1);
    expect(dutyEffect(s, noticesOf(s)[0])).toBeCloseTo(row.value * 0.15, 1);
    const d = op(s, "partsDraft", {}, "PN-0001");
    expect(d.state.changes[0]).toMatchObject({ id: d.result, reason: "Cost", type: "ECR" });
  });
  it("keeps what it knows when a later report leaves a field out, and ignores older reports", () => {
    const a = feed(buildSeed(), { parts: [base] }).state;
    const b = feed(a, { parts: [{ mpn: base.mpn, carbon: 5 }] }).state;
    expect(tradeRows(b).find((r) => r.itemId === "410-00012").facts).toMatchObject({ origin: "TW", dutyPct: 10 });
    const c = feed(b, { parts: [{ ...base, origin: "CN", asOf: "2020-01-01" }] }).state;
    expect(tradeRows(c).find((r) => r.itemId === "410-00012").facts.origin).toBe("TW");
  });
});

describe("PFAS, SCIP and carbon", () => {
  it("shows missing answers as unknown, never as clear or zero", () => {
    const m = materials(buildSeed(), "200-00021");
    expect(m.pfas).toEqual({ contains: 0, none: 0, unknown: m.parts });
    expect(m.carbon).toEqual({ kg: 0, known: 0, missing: m.parts });
  });
  it("flags a part when any approved source contains the substance, and multiplies carbon by quantity", () => {
    const { state: s } = feed(buildSeed(), { parts: [
      { mpn: "SG6-16G-X16-160", pfas: "None declared", svhc: "Below 0.1%", carbon: 2 },
      { mpn: "MG6-16GB-16-A", pfas: { status: "Contains", substances: [{ name: "X", cas: "1-2-3" }] } },
    ] });
    const r = materials(s, "200-00021").rows.find((x) => x.itemId === "310-00201");
    expect(r).toMatchObject({ qty: 16, pfas: "Contains", pfasNames: ["X (1-2-3)"], svhc: "Unknown", carbon: 32 });
  });
});

describe("who may see and do what", () => {
  it("hides the cost from roles without full cost access, in the box, the text and the log", () => {
    const { state: s } = feed(buildSeed(), { notices: [eol()] });
    const cash = ecrs(s)[0].notice.cash;
    const quality = redact(s, s.users.find((u) => u.id === "u4"));
    expect(ecrs(quality)[0].notice).toMatchObject({ cash: null });
    expect(ecrs(quality)[0].notice.lines[0]).toMatchObject({ price: null, cash: null });
    expect(JSON.stringify([quality.changes, quality.audit, quality.partsData])).not.toContain(String(cash));
    expect(ecrs(redact(s, s.users.find((u) => u.id === "u3")))[0].notice.cash).toBe(cash);
  });
  it("refuses a Viewer, and a Quality approver", () => {
    for (const id of ["u6", "u4"]) expect(apply(as(buildSeed(), id), "operation", { kind: "partsFeed", fields: { feed: { notices: [eol()] } } }).error).toBeTruthy();
  });
  it("leaves a workspace without parts data exactly as it was", () => {
    const s = buildSeed();
    expect(s.partsData).toBeUndefined();
    expect(redact(s, s.users[2])).toBe(s);
  });
});

it("shows when the plan has moved, and refreshes the draft on request", () => {
  let s = feed(buildSeed(), { notices: [eol()] }).state;
  const id = ecrs(s)[0].id, was = ecrs(s)[0].notice.lines[0].buy;
  s = apply(s, "setBuildQty", { itemId: "200-00022", qty: 3000 }).state;
  expect(liveLines(s, ecrs(s)[0])[0].buy).toBeGreaterThan(was);
  expect(ecrs(s)[0].notice.lines[0].buy).toBe(was);
  s = op(s, "partsRefresh", {}, id).state;
  expect(ecrs(s)[0].notice.lines[0].buy).toBeGreaterThan(was);
});

it("sample data runs both rounds cleanly", () => {
  const a = feed(buildSeed(), sampleReply(buildSeed()), "Sample data");
  expect(a.result.problems).toEqual([]);
  expect(a.result.drafted).toHaveLength(1);
  const b = feed(a.state, sampleReply(a.state, 2), "Sample data");
  expect(b.result.problems).toEqual([]);
  expect(noticesOf(b.state).filter((n) => n.type === "TRADE").length).toBeGreaterThan(0);
  expect(b.result).toMatchObject({ drafted: [], updated: 0 });
  expect(ecrs(b.state)[0].notice).toEqual(ecrs(a.state)[0].notice);
});
