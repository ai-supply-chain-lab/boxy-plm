// The where_used, change_impact and runout_date tools an AI assistant calls over MCP.
import { describe, it, expect } from "vitest";
import { buildSeed } from "../data/seed.js";
import { onePlant } from "./onePlant.fixture.js";
import { apply } from "./actions.js";
import { mcp } from "./api.js";
import { impact } from "./controls.js";
import { runout } from "./review.js";
import { bomOf, changeById, whereUsed } from "./rules.js";

const old = "320-00310", next = "320-00315", start = "2027-01-01";
const run = (s, name, payload) => {
  const r = apply(s, name, payload);
  if (r.error) throw new Error(r.error);
  return r;
};
const user = (s, id) => s.users.find((u) => u.id === id);

// ECR-0012 becomes a draft ECO that swaps the old controller for the new one on two cards.
function swapEco() {
  const made = run({ ...buildSeed(), currentUserId: "u1" }, "createEcoFromEcr", { ecrId: "ECR-0012" });
  let s = made.state;
  for (const card of ["200-00021", "200-00022"]) {
    const rev = s.revisions.find((r) => r.itemId === card && r.ecoId === made.result);
    const line = bomOf(s, rev.id).find((l) => l.childItemId === old);
    s = run(s, "updateBomLine", { lineId: line.id, patch: { childItemId: next } }).state;
  }
  return { s, ecoId: made.result };
}
function call(s, u, name, args) {
  const { result } = mcp(s, u, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  return { failed: result.isError, body: JSON.parse(result.content[0].text) };
}
const fails = (r, why) => {
  expect(r.failed).toBe(true);
  expect(r.body.error).toMatch(why);
};
const setCosts = (s, role, level) => ({ ...s, access: { ...s.access, levels: { ...s.access?.levels, [role]: { ...s.access?.levels?.[role], costs: level } } } });

describe("where_used", () => {
  it("lists direct parents, then every level up to the product", () => {
    const s = buildSeed(), u = user(s, "u3");
    const one = call(s, u, "where_used", { item: old }).body;
    expect(one.parents.map((p) => p.parent)).toEqual(whereUsed(s, old).map((p) => p.item.id));
    expect(one.parents.every((p) => p.level === 1 && p.uses === old)).toBe(true);
    const all = call(s, u, "where_used", { item: old, allLevels: true }).body;
    expect(all.parents.length).toBeGreaterThan(one.parents.length);
    expect(Math.max(...all.parents.map((p) => p.level))).toBeGreaterThan(1);
    expect(all.topProducts.length).toBeGreaterThan(0);
    expect(all.topProducts.every((p) => p.qtyPerUnit > 0)).toBe(true);
  });
  it("refuses unknown and restricted items, and hides restricted parents", () => {
    let s = buildSeed();
    const u = user(s, "u3");
    fails(call(s, u, "where_used", { item: "999-00000" }), /not found/);
    s = { ...s, access: { ...s.access, restricted: { "200-00021": ["u1"] } } };
    fails(call(s, u, "where_used", { item: "200-00021" }), /restricted/);
    const r = call(s, u, "where_used", { item: old, allLevels: true }).body;
    expect(r.parents.some((p) => p.parent === "200-00021" || p.uses === "200-00021")).toBe(false);
    expect(r.warning).toMatch(/restricted/);
  });
});

describe("change_impact", () => {
  it("matches the impact shown on screen", () => {
    const { s, ecoId } = swapEco();
    const r = call(s, user(s, "u3"), "change_impact", { change: ecoId, cutover: start }).body;
    const want = impact(s, ecoId, start);
    expect(want.length).toBeGreaterThan(0);
    expect(r.parts.map((p) => [p.part, p.before.demand, p.after.demand, p.before.buy, p.after.buy, p.after.buyCost])).toEqual(
      want.map((x) => [x.id, x.old.gross, x.gross, x.old.buy, x.buy, x.amount]),
    );
    const was = r.parts.find((p) => p.part === old), now = r.parts.find((p) => p.part === next);
    expect(was.after.demand).toBeLessThan(was.before.demand);
    expect(now.after.demand).toBeGreaterThan(now.before.demand);
  });
  it("uses the ECO's own date when none is given", () => {
    const { s, ecoId } = swapEco(), u = user(s, "u3");
    fails(call(s, u, "change_impact", { change: ecoId }), /no effective date/);
    changeById(s, ecoId).effectiveDate = "2027-04-01";
    expect(call(s, u, "change_impact", { change: ecoId }).body).toEqual(call(s, u, "change_impact", { change: ecoId, cutover: "2027-04-01" }).body);
  });
  it("answers with an error, not an empty list, when it cannot work", () => {
    const { s, ecoId } = swapEco(), u = user(s, "u3");
    for (const cutover of ["March", "2027-02-30", "01/03/2027"]) fails(call(s, u, "change_impact", { change: ecoId, cutover }), /YYYY-MM-DD/);
    fails(call(s, u, "change_impact", { change: "ECO-9999" }), /not found/);
    fails(call(s, u, "change_impact", { change: "ECR-0012" }), /Only an ECO/);
    const done = s.changes.find((c) => c.type === "ECO" && c.status === "Released");
    fails(call(s, u, "change_impact", { change: done.id, cutover: start }), /released/);
  });
  it("leaves out every cost for a role without cost access", () => {
    const { s: base, ecoId } = swapEco();
    const s = setCosts(base, "Quality", "none"), u = user(s, "u4");
    const r = call(s, u, "change_impact", { change: ecoId, cutover: start });
    expect(r.failed).toBe(false);
    expect(r.body.parts.length).toBeGreaterThan(0);
    expect(JSON.stringify(r.body)).not.toMatch(/cost|exposure|price/i);
  });
  it("never uses supplier prices for a role with limited costs", () => {
    const { s, ecoId } = swapEco();
    const edited = { ...s, avl: s.avl.map((v) => ({ ...v, unitPrice: 987654 })) };
    const r = call(edited, user(s, "u4"), "change_impact", { change: ecoId, cutover: start }).body;
    expect(r).toEqual(call(s, user(s, "u4"), "change_impact", { change: ecoId, cutover: start }).body);
    expect(r.warnings.join(" ")).toMatch(/standard unit cost/);
  });
});

describe("runout_date", () => {
  const tight = () => {
    const x = swapEco();
    onePlant(x.s);
    x.s.stock[old] = { onHand: 400, safety: 20, deliveries: [{ date: "2027-01-12", qty: 100 }] };
    return x;
  };
  it("gives the same date as the change page and keeps safety stock", () => {
    const { s, ecoId } = tight();
    const r = call(s, user(s, "u3"), "runout_date", { change: ecoId, start }).body;
    const want = runout(s, changeById(s, ecoId), start);
    expect(r).toMatchObject({ suggestedCutover: want.date, part: old, stockLeft: 380 });
    expect(r.basis).toMatch(/safety stock/);
  });
  it("says why when there is no date to give", () => {
    const { s, ecoId } = tight(), u = user(s, "u3"), c = changeById(s, ecoId);
    fails(call(s, u, "runout_date", { change: ecoId, start: "soon" }), /YYYY-MM-DD/);
    fails(call(s, u, "runout_date", { change: ecoId, start: "2040-01-01" }), /No planned build/);
    c.disposition = "Scrap existing stock";
    fails(call(s, u, "runout_date", { change: ecoId, start }), /Use up existing stock/);
    c.disposition = "Use up existing stock";
    c.status = "In Review";
    fails(call(s, u, "runout_date", { change: ecoId, start }), /draft/);
  });
  it("does not guess a cost-based date, or show costs, without cost access", () => {
    const { s: base, ecoId } = tight();
    const s = setCosts(base, "Quality", "none"), u = user(s, "u4");
    const r = call(s, u, "runout_date", { change: ecoId, start }).body;
    expect(r.suggestedCutover).toBe(runout(base, changeById(base, ecoId), start).date);
    expect(JSON.stringify(r)).not.toMatch(/cost|exposure|newBuys/i);
    s.stock[old].onHand = 20000;
    fails(call(s, u, "runout_date", { change: ecoId, start }), /costs this user cannot see/);
    expect(call(base, user(base, "u3"), "runout_date", { change: ecoId, start }).body.basis).toMatch(/outlasts/);
  });
});
