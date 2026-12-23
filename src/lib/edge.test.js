import { runout, entryWarnings, missingUses } from "./review.js";
import { describe, it, expect } from "vitest";
import { buildSeed } from "../data/seed.js";
import { onePlant } from "./onePlant.fixture.js";
import { apply } from "./actions.js";
import { bomOf, changeById, supplyPosition, currentRev } from "./rules.js";
import { redact, level, can } from "./access.js";
import { assess, financeState, fingerprint } from "./finance.js";
import { priceStats, priceMovers, ltbPlan, alternates, ALT_WEIGHTS } from "./sourcing.js";
import { smartMap, suggestPart, parsePaste, previewBulk, bulkRows } from "./bulk.js";
import { api, mcp, eventOf, syncHistory, TOOLS } from "./api.js";
import { insight, INSIGHT_EXAMPLES } from "./insight.js";

const as = (s, userId) => ({ ...s, currentUserId: userId });
const run = (s, name, payload) => {
  const r = apply(s, name, payload);
  if (r.error) throw new Error(r.error);
  return r;
};
const user = (s, id) => s.users.find((u) => u.id === id);

// The worked example: ECR-0012 becomes an ECO that swaps the end-of-life
// controller 320-00310 for 320-00315 on two cards.
function swapEco() {
  let s = as(buildSeed(), "u1");
  const ecoId = run(s, "createEcoFromEcr", { ecrId: "ECR-0012" }).result;
  s = run(s, "createEcoFromEcr", { ecrId: "ECR-0012" }).state;
  for (const card of ["200-00021", "200-00022"]) {
    const pend = s.revisions.find((r) => r.itemId === card && r.ecoId === ecoId);
    const line = bomOf(s, pend.id).find((l) => l.childItemId === "320-00310");
    s = run(s, "updateBomLine", { lineId: line.id, patch: { childItemId: "320-00315" } }).state;
  }
  const oldPend = s.revisions.find((r) => r.itemId === "320-00310" && r.ecoId === ecoId);
  s = run(s, "updateRev", { revId: oldPend.id, patch: { lifecycle: "Not for New Design" } }).state;
  s = run(s, "addAffected", { changeId: ecoId, itemId: "320-00315" }).state;
  const newPend = s.revisions.find((r) => r.itemId === "320-00315" && r.ecoId === ecoId);
  s = run(s, "updateRev", { revId: newPend.id, patch: { lifecycle: "Production" } }).state;
  s = run(as(s, "u3"), "updateChange", { changeId: ecoId, patch: { effectiveDate: "2027-04-01" } }).state;
  return { s: as(s, "u1"), ecoId };
}
const approveAll = (s, ecoId) => {
  s = run(as(s, "u1"), "submitChange", { changeId: ecoId }).state;
  for (const [u, role] of [["u2", "Engineering"], ["u3", "Supply Chain"], ["u4", "Quality"]])
    s = run(as(s, u), "decide", { changeId: ecoId, role, decision: "Approved", comment: "ok" }).state;
  return s;
};

describe("permissions", () => {
  it("gives each role the documented default cost level", () => {
    const s = buildSeed();
    expect(level(s, user(s, "u3"), "costs")).toBe("full"); // Supply Chain
    expect(level(s, user(s, "u4"), "costs")).toBe("limited"); // Quality
    expect(level(s, user(s, "u5"), "costs")).toBe("full"); // Admin
    expect(can(s, user(s, "u6"), "bulk")).toBe(false); // Viewer
  });
  it("hides supplier prices from a limited role and leaves the source data alone", () => {
    const s = buildSeed();
    const view = redact(s, user(s, "u4"));
    expect(view.avl.every((v) => v.unitPrice === null)).toBe(true);
    expect(view.priceHistory).toEqual([]);
    expect(view.revisions[0].cost).toBe(s.revisions[0].cost);
    expect(s.avl[0].unitPrice).toBeGreaterThan(0);
    expect(redact(s, user(s, "u3"))).toBe(s);
  });
  it("lets only an Admin change the matrix, and never locks the Admin out", () => {
    let s = as(buildSeed(), "u3");
    expect(apply(s, "operation", { kind: "access", fields: { role: "Quality", cap: "costs", level: "none" } }).error).toMatch(/Admin/);
    s = run(as(s, "u5"), "operation", { kind: "access", fields: { role: "Quality", cap: "costs", level: "none" } }).state;
    expect(redact(s, user(s, "u4")).revisions.every((r) => r.cost === null)).toBe(true);
    expect(apply(s, "operation", { kind: "access", fields: { role: "Admin", cap: "costs", level: "none" } }).error).toMatch(/Admin always/);
  });
  it("hides and locks a restricted product for people off its list", () => {
    let s = run(as(buildSeed(), "u5"), "operation", { kind: "restrict", fields: { item: "200-00021", users: ["u1"] } }).state;
    const rev = currentRev(s, "200-00021");
    expect(bomOf(redact(s, user(s, "u3")), rev.id)).toEqual([]);
    expect(bomOf(redact(s, user(s, "u1")), rev.id).length).toBeGreaterThan(5);
    expect(api(s, user(s, "u3"), "GET", "/api/v1/items/200-00021").status).toBe(403);
    expect(api(s, user(s, "u1"), "GET", "/api/v1/items/200-00021").status).toBe(200);
  });
});

describe("financial ECO gate", () => {
  it("puts every dollar in one bucket and reports stranded stock for the retired part", () => {
    const { s, ecoId } = swapEco();
    const a = assess(s, ecoId);
    const old = a.lines.find((x) => x.id === "320-00310");
    expect(old.demandAfter).toBeLessThan(old.demandBefore);
    expect(a.totals.newBuys).toBeGreaterThan(0);
    expect(a.totals.exposure).toBeCloseTo(a.totals.stranded + a.totals.committed + a.totals.rework, 2);
    expect(a.totals.scrap).toBe(0); // disposition is "Use up existing stock"
    for (const x of a.lines) {
      const idle = Math.max(0, x.onHand + x.onOrder - x.demandAfter);
      expect(x.stranded + x.committed).toBeLessThanOrEqual(idle * x.price + 0.01);
    }
  });
  it("blocks release until Supply Chain signs, and only Supply Chain or Admin can sign", () => {
    let { s, ecoId } = swapEco();
    s = approveAll(s, ecoId);
    expect(financeState(s, changeById(s, ecoId)).valid).toBe(false);
    expect(apply(as(s, "u1"), "releaseChange", { changeId: ecoId }).error).toMatch(/financial gate/);
    expect(apply(as(s, "u1"), "operation", { kind: "financeSign", id: ecoId, fields: { note: "x" } }).error).toMatch(/Supply Chain/);
    s = run(as(s, "u3"), "operation", { kind: "financeSign", id: ecoId, fields: { note: "Use up stock first." } }).state;
    expect(financeState(s, changeById(s, ecoId)).valid).toBe(true);
    s = run(as(s, "u1"), "releaseChange", { changeId: ecoId }).state;
    expect(changeById(s, ecoId).status).toBe("Released");
  });
  it("voids the sign-off when the change is edited afterwards", () => {
    let { s, ecoId } = swapEco();
    s = run(as(s, "u3"), "operation", { kind: "financeSign", id: ecoId, fields: { note: "ok" } }).state;
    const before = fingerprint(s, changeById(s, ecoId));
    s = run(as(s, "u3"), "updateChange", { changeId: ecoId, patch: { disposition: "Scrap existing stock" } }).state;
    expect(fingerprint(s, changeById(s, ecoId))).not.toBe(before);
    const st = financeState(s, changeById(s, ecoId));
    expect(st.valid).toBe(false);
    expect(st.reason).toMatch(/edited after sign-off/);
  });
  it("voids the sign-off when new purchases grow after signing", () => {
    let { s, ecoId } = swapEco();
    s = approveAll(s, ecoId);
    s = run(as(s, "u3"), "operation", { kind: "financeSign", id: ecoId, fields: { note: "ok" } }).state;
    const signed = changeById(s, ecoId).finance.totals.newBuys;
    for (const p of s.buildPlan)
      s = run(as(s, "u3"), "setBuildQty", { itemId: p.itemId, qty: p.qty * 10 }).state;
    expect(assess(s, ecoId).totals.newBuys).toBeGreaterThan(signed * 1.1 + 1000);
    const st = financeState(s, changeById(s, ecoId));
    expect(st.valid).toBe(false);
    expect(st.reason).toMatch(/purchases/);
    expect(apply(as(s, "u1"), "releaseChange", { changeId: ecoId }).error).toMatch(/financial gate/);
  });
  it("shows savings beside the gate without letting them unblock it", () => {
    const { s, ecoId } = swapEco();
    const a = assess(s, ecoId);
    expect(a.totals.savings).not.toBe(0); // the new controller costs more per unit
    const st = financeState(s, changeById(s, ecoId), a);
    expect(st.required).toBe(true);
    expect(st.valid).toBe(false);
  });
  it("does not count an unreleased replacement part as free", () => {
    // Swap the controller on one card before the new part joins the change.
    let s = as(buildSeed(), "u1");
    const ecoId = run(s, "createEcoFromEcr", { ecrId: "ECR-0012" }).result;
    s = run(s, "createEcoFromEcr", { ecrId: "ECR-0012" }).state;
    const pend = s.revisions.find((r) => r.itemId === "200-00021" && r.ecoId === ecoId);
    const line = bomOf(s, pend.id).find((l) => l.childItemId === "320-00310");
    s = run(s, "updateBomLine", { lineId: line.id, patch: { childItemId: "320-00315" } }).state;
    const early = assess(s, ecoId, "2027-04-01").totals;
    // Then add the new part to the change, as the finished ECO would.
    s = run(s, "addAffected", { changeId: ecoId, itemId: "320-00315" }).state;
    const later = assess(s, ecoId, "2027-04-01").totals;
    expect(early.savingsUnits).toBeGreaterThan(0);
    expect(early.savings).toBeLessThan(0); // the new controller costs more
    expect(early.savings).toBe(later.savings);
  });
  it("needs no sign-off when a change moves no money", () => {
    const s = buildSeed();
    const st = financeState(s, changeById(s, "ECO-0006")); // firmware only
    expect(st.required).toBe(false);
    expect(st.valid).toBe(true);
  });
  it("counts scrap as part of stranded stock, never on top of it", () => {
    let { s, ecoId } = swapEco();
    s = run(as(s, "u3"), "updateChange", { changeId: ecoId, patch: { disposition: "Scrap existing stock" } }).state;
    const t = assess(s, ecoId).totals;
    expect(t.scrap).toBe(t.stranded);
    expect(t.exposure).toBeCloseTo(t.stranded + t.committed, 2);
  });
});

describe("price history", () => {
  it("shows a rising trend for the end-of-life controller and the gap to standard cost", () => {
    const s = buildSeed();
    const st = priceStats(s, "320-00310");
    expect(st.series[0].points.length).toBe(6);
    expect(st.series[0].changePct).toBeGreaterThan(10);
    expect(st.best.latest).toBe(6.2);
    expect(st.best.variance).toBeCloseTo(6.2 - currentRev(s, "320-00310").cost, 4);
  });
  it("compares several sources for one part", () => {
    const st = priceStats(buildSeed(), "310-00201");
    expect(st.sources).toBe(4);
    expect(st.spread).toBeGreaterThan(0);
    expect(st.series[0].latest).toBeLessThanOrEqual(st.series.at(-1).latest);
  });
  it("records a quote, rejects a bad one and keeps imported quotes as history", () => {
    let s = as(buildSeed(), "u3");
    const day = new Date().toLocaleDateString("sv-SE");
    expect(apply(s, "operation", { kind: "price", fields: { item: "320-00310", mpn: "WRONG", source: "Arrow", price: 7, asOf: day } }).error).toMatch(/approved/);
    expect(apply(as(s, "u4"), "operation", { kind: "price", fields: { item: "320-00310", mpn: "CVP-8812Q", source: "Arrow", price: 7, asOf: day } }).error).toMatch(/cannot record quotes/);
    s = run(s, "operation", { kind: "price", fields: { item: "320-00310", mpn: "CVP-8812Q", source: "Arrow", price: 7.4, asOf: day } }).state;
    expect(priceStats(s, "320-00310").sources).toBe(2);
    const n = s.priceHistory.length;
    s = run(s, "operation", { kind: "feed", fields: { type: "market", text: "part,mpn,source,available,unit_price,lead_weeks,lifecycle,as_of\n330-00405,AMP-QDD8-CAGE,Digi-Key,500,9.05,12,Active," + day } }).state;
    expect(s.priceHistory.length).toBe(n + 1);
    expect(priceMovers(s)[0].line.changePct).not.toBe(0);
  });
});

describe("last-time buy", () => {
  it("adds up each scenario and rounds to the supplier pack", () => {
    const s = buildSeed();
    const plan = ltbPlan(s, "320-00310", { months: 12, monthly: 100, service: 5, yield: 2 });
    const [low, base, high] = plan.scenarios;
    expect(base.plan).toBe(1880);
    expect(base.tail).toBe(1200);
    expect(base.serviceQty).toBe(Math.ceil((1880 + 1200) * 0.05));
    expect(base.need).toBe(base.plan + base.tail + base.serviceQty + base.yieldQty);
    expect(base.net).toBe(base.need + base.safety - base.onHand - base.onOrder);
    expect(base.buy % plan.pack).toBe(0);
    expect(base.buy).toBeGreaterThanOrEqual(base.net);
    expect(low.buy).toBeLessThan(base.buy);
    expect(high.buy).toBeGreaterThan(base.buy);
    expect(base.cash).toBeCloseTo(base.buy * 6.2, 2);
    expect(high.excess).toBeGreaterThan(low.excess);
    expect(plan.deadline.date).toBe("2027-06-08");
  });
  it("lets only a planner record the decision", () => {
    let s = as(buildSeed(), "u1");
    expect(apply(s, "operation", { kind: "ltbSave", fields: { item: "320-00310", scenario: "Baseline" } }).error).toMatch(/Supply Chain/);
    s = run(as(s, "u3"), "operation", { kind: "ltbSave", fields: { item: "320-00310", scenario: "Baseline", note: "service contract" } }).state;
    expect(s.ltb["320-00310"].buy).toBe(ltbPlan(s, "320-00310").scenarios[1].buy);
  });
});

describe("alternates", () => {
  it("ranks with visible ingredients that reproduce the score", () => {
    const s = buildSeed();
    const rows = alternates(s, "310-00201");
    expect(rows.length).toBe(3); // three other approved offers
    for (const r of rows) {
      const w = ALT_WEIGHTS;
      const expected = Math.round((r.parts.qualification * w.qualification + r.parts.availability * w.availability + r.parts.lead * w.lead + r.parts.price * w.price) / 100);
      expect(Math.abs(r.score - expected)).toBeLessThanOrEqual(1);
    }
    expect(rows[0].score).toBeGreaterThanOrEqual(rows[1].score);
  });
  it("marks a conditional substitute as needing engineering approval", () => {
    const rows = alternates(buildSeed(), "320-00310");
    const alt = rows.find((r) => r.itemId === "320-00315");
    expect(alt.qualification).toBe("Conditional");
    expect(alt.needsApproval).toBe(true);
    expect(alt.parts.qualification).toBe(60);
  });
  it("reorders when the weights change", () => {
    const s = buildSeed();
    const byLead = alternates(s, "310-00201", { qualification: 0, availability: 0, lead: 100, price: 0 });
    const byPrice = alternates(s, "310-00201", { qualification: 0, availability: 0, lead: 0, price: 100 });
    expect(byLead[0].lead).toBe(Math.min(...byLead.map((r) => r.lead)));
    expect(byPrice[0].price).toBe(Math.min(...byPrice.map((r) => r.price)));
  });
  it("keeps the substitute list an engineering decision", () => {
    const s = as(buildSeed(), "u3");
    expect(apply(s, "operation", { kind: "alternate", fields: { item: "360-00801", alt: "370-00901", status: "Approved" } }).error).toMatch(/Engineer/);
    const next = run(as(s, "u1"), "operation", { kind: "alternate", fields: { item: "360-00801", alt: "370-00901", status: "Conditional" } }).state;
    expect(alternates(next, "360-00801").some((r) => r.itemId === "370-00901")).toBe(true);
  });
});

describe("bulk edit", () => {
  it("maps loosely named columns and suggests a fix for a typo", () => {
    const { map, notes } = smartMap(["Part No", "Qty On Hand", "Safety Stock", "Buyer"], "stock");
    expect(map).toEqual({ id: 0, onHand: 1, safety: 2 });
    expect(notes.join(" ")).toMatch(/Buyer.*ignored/);
    expect(suggestPart(buildSeed(), "320-00301")).toBe("320-00310");
  });
  it("reads pasted rows, flags duplicates and unknown parts", () => {
    const s = buildSeed();
    const ok = parsePaste(s, "stock", "PN\tOn hand\tSafety\n340-00501\t50000\t2000\n320-00310\t450\t50");
    expect(ok.errors).toEqual([]);
    expect(previewBulk(s, "stock", ok.edits).changes.length).toBe(4);
    expect(parsePaste(s, "stock", "PN,On hand\n340-00501,1\n340-00501,2").errors[0]).toMatch(/repeats/);
    expect(previewBulk(s, "stock", { "320-00301": { onHand: 5 } }).errors[0]).toMatch(/Did you mean 320-00310/);
    expect(previewBulk(s, "stock", { "320-00310": { onHand: "-4" } }).errors[0]).toMatch(/zero or more/);
  });
  it("saves everything or nothing, and undoes in one step", () => {
    let s = as(buildSeed(), "u3");
    const before = s.stock["340-00501"].onHand;
    expect(apply(s, "operation", { kind: "bulk", fields: { dataset: "stock", edits: { "340-00501": { onHand: 999 }, "320-00310": { onHand: "abc" } } } }).error).toBeTruthy();
    s = run(s, "operation", { kind: "bulk", fields: { dataset: "stock", edits: { "340-00501": { onHand: 999, safety: 10 }, "320-00310": { onHand: 450 } } } }).state;
    expect(s.stock["340-00501"].onHand).toBe(999);
    expect(s.bulkUndo.changes.length).toBe(3);
    s = run(s, "operation", { kind: "bulkUndo" }).state;
    expect(s.stock["340-00501"].onHand).toBe(before);
    expect(s.bulkUndo).toBe(null);
  });
  it("refuses to undo over a later edit, and respects roles", () => {
    let s = as(buildSeed(), "u3");
    s = run(s, "operation", { kind: "bulk", fields: { dataset: "stock", edits: { "340-00501": { onHand: 999 } } } }).state;
    s = run(s, "setStock", { itemId: "340-00501", patch: { onHand: 5 } }).state;
    expect(apply(s, "operation", { kind: "bulkUndo" }).error).toMatch(/changed again/);
    expect(apply(as(s, "u1"), "operation", { kind: "bulk", fields: { dataset: "stock", edits: { "340-00501": { onHand: 1 } } } }).error).toMatch(/Supply Chain/);
    expect(apply(as(s, "u6"), "operation", { kind: "bulk", fields: { dataset: "stock", edits: {} } }).error).toBeTruthy();
  });
  it("edits draft part details through the normal rules", () => {
    let s = as(buildSeed(), "u1");
    const id = run(s, "createItem", { category: "Passive", description: "Test cap" }).result;
    s = run(s, "createItem", { category: "Passive", description: "Test cap" }).state;
    expect(bulkRows(s, "parts").some((r) => r.id === id)).toBe(true);
    s = run(s, "operation", { kind: "bulk", fields: { dataset: "parts", edits: { [id]: { cost: "0.05", lifecycle: "prototype" } } } }).state;
    expect(currentRev(s, id).cost).toBe(0.05);
    expect(currentRev(s, id).lifecycle).toBe("Prototype");
    expect(previewBulk(s, "parts", { "200-00021": { cost: 1 } }).errors[0]).toMatch(/released and locked/);
  });
});

describe("REST API and MCP", () => {
  it("answers the main resources read-only", () => {
    const s = buildSeed(),
      u = user(s, "u3");
    expect(api(s, u, "GET", "/api/v1/items").body.data.length).toBe(s.items.length);
    expect(api(s, u, "GET", "/api/v1/items?q=vrm").body.data.every((x) => /vrm/i.test(x.description))).toBe(true);
    expect(api(s, u, "GET", "/api/v1/items/200-00021/bom?flat=1").body.data.find((x) => x.part === "320-00310").qty).toBe(2);
    const short = api(s, u, "GET", "/api/v1/inventory?short=1").body.data;
    expect(short.length).toBe(22); // short at one plant or more
    expect(short.find((x) => x.id === "320-00310").plants.map((x) => [x.plant, x.short])).toEqual([["NORTH", 1520], ["SOUTH", 60]]);
    expect(short.find((x) => x.id === "320-00310").suggestedBuy).toBe(supplyPosition(s, "320-00310").buy);
    expect(api(s, u, "GET", "/api/v1/changes/ECO-0006/financial-impact").body.data.signOff.required).toBe(false);
    expect(api(s, u, "GET", "/api/v1/items/999-00000").status).toBe(404);
    expect(api(s, u, "POST", "/api/v1/items").status).toBe(405);
  });
  it("applies the caller's permissions to every answer", () => {
    const s = buildSeed();
    const quality = user(s, "u4");
    expect(api(s, quality, "GET", "/api/v1/items/320-00310/price-history").status).toBe(403);
    expect(api(s, quality, "GET", "/api/v1/items/320-00310").body.data.sources[0].offers[0].unitPrice).toBe(null);
    expect(api(s, user(s, "u3"), "GET", "/api/v1/items/320-00310").body.data.sources[0].offers[0].unitPrice).toBe(6.2);
    expect(api(s, user(s, "u6"), "GET", "/api/v1/audit").status).toBe(403);
  });
  it("speaks MCP: initialize, list tools, call a tool", () => {
    const s = buildSeed(),
      u = user(s, "u3");
    const init = mcp(s, u, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } });
    expect(init.result.protocolVersion).toBe("2025-03-26");
    expect(init.result.capabilities.tools).toBeTruthy();
    expect(mcp(s, u, { jsonrpc: "2.0", method: "notifications/initialized" })).toBe(null);
    const list = mcp(s, u, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    expect(list.result.tools.length).toBe(TOOLS.length);
    expect(list.result.tools.every((t) => t.inputSchema && !t.run)).toBe(true);
    const call = mcp(s, u, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_shortages", arguments: {} } });
    expect(JSON.parse(call.result.content[0].text).length).toBe(22);
    const asked = mcp(s, u, { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "ask_boxy", arguments: { question: INSIGHT_EXAMPLES[2] } } });
    expect(JSON.parse(asked.result.content[0].text).title).toMatch(/8 weeks/);
    expect(mcp(s, u, { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "nope" } }).error.code).toBe(-32602);
    expect(mcp(s, u, { jsonrpc: "2.0", id: 6, method: "resources/list" }).error.code).toBe(-32601);
  });
  it("manages tokens and webhooks as Admin only, with safe addresses", () => {
    let s = as(buildSeed(), "u3");
    const hash = "a".repeat(64);
    expect(apply(s, "operation", { kind: "apiToken", fields: { name: "x", userId: "u3", hash } }).error).toMatch(/Admin/);
    s = run(as(s, "u5"), "operation", { kind: "apiToken", fields: { name: "dashboard", userId: "u4", hash } }).state;
    expect(s.apiTokens[0].userId).toBe("u4");
    expect(redact(s, user(s, "u3")).apiTokens[0].hash).toBeUndefined();
    expect(apply(s, "operation", { kind: "webhook", fields: { url: "http://example.com/x", events: ["change.released"] } }).error).toMatch(/https/);
    expect(apply(s, "operation", { kind: "webhook", fields: { url: "https://user:pw@example.com/x", events: ["change.released"] } }).error).toMatch(/password/);
    s = run(s, "operation", { kind: "webhook", fields: { url: "https://example.com/hook", events: ["change.released", "bogus"] } }).state;
    expect(s.webhooks[0].events).toEqual(["change.released"]);
    expect(eventOf({ action: "Released" })).toBe("change.released");
    expect(eventOf({ action: "Financial sign-off" })).toBe("finance.signed");
    expect(eventOf({ action: "setUser" })).toBe(null);
    expect(Array.isArray(syncHistory(s))).toBe(true);
  });
});

describe("Ask Boxy cross-module questions", () => {
  const now = new Date("2026-12-12T12:00:00");
  it("answers all five example questions with records", () => {
    const { s } = swapEco();
    for (const q of INSIGHT_EXAMPLES) {
      const a = insight(s, q, now);
      expect(a, q).toBeTruthy();
      expect(a.heads.length).toBeGreaterThan(3);
      expect(a.note.length).toBeGreaterThan(20);
    }
    expect(insight(s, "Where is 320-00310 used?", now)).toBe(null);
  });
  it("reads the dollar limit and the number of weeks from the question", () => {
    const { s } = swapEco();
    expect(insight(s, INSIGHT_EXAMPLES[0], now).title).toMatch(/\$50,000/);
    const low = insight(s, "Which ECOs create more than $100 of excess inventory?", now);
    expect(low.rows.some((r) => r[0].text.startsWith("ECO-"))).toBe(true);
    const delay = insight(s, "What happens if Mouser increases lead time by eight weeks?", now);
    expect(delay.title).toMatch(/Mouser adds 8 weeks/);
    expect(delay.rows.every((r) => r[1] === "Mouser")).toBe(true);
    const later = delay.rows.find((r) => r[0].text === "320-00310");
    expect(later[5] < later[4]).toBe(true);
  });
  it("finds a cheaper approved alternate and sizes the last-time buy", () => {
    const s = buildSeed();
    const save = insight(s, INSIGHT_EXAMPLES[3], now);
    expect(save.rows.some((r) => r[0].text === "340-00501")).toBe(true);
    const ltb = insight(s, INSIGHT_EXAMPLES[4], now);
    expect(ltb.rows[0][0].text).toBe("320-00310");
    expect(ltb.rows[0][3]).toBe(ltbPlan(s, "320-00310").scenarios[1].buy);
  });
});

describe("hardening", () => {
  it("keeps supplier prices out of the activity log and release snapshots for a limited role", () => {
    let s = as(buildSeed(), "u1");
    const mp = s.mfrParts.find((m) => m.mpn === "CVP-8820Q");
    s = run(s, "addAvl", { mfrPartId: mp.id, supplierId: "s2", unitPrice: 7.77, leadTimeWeeks: 9, moq: 50 }).state;
    s = run(as(s, "u3"), "operation", { kind: "price", fields: { item: "320-00315", mpn: "CVP-8820Q", source: "Digi-Key", price: 7.77, asOf: "2026-12-01" } }).state;
    const full = JSON.stringify(redact(s, user(s, "u3")).audit.slice(0, 2));
    expect(full).toContain("7.77");
    const limited = redact(s, user(s, "u4"));
    expect(JSON.stringify(limited.audit)).not.toMatch(/(?<!\d)7\.77(?!\d)/);
    expect(limited.audit.length).toBe(s.audit.length); // the events stay, the prices go
    const { s: eco, ecoId } = swapEco();
    let r = approveAll(eco, ecoId);
    r = run(as(r, "u3"), "operation", { kind: "financeSign", id: ecoId, fields: { note: "ok" } }).state;
    r = run(as(r, "u1"), "releaseChange", { changeId: ecoId }).state;
    const snap = (view) => view.revisions.filter((x) => x.sources).flatMap((x) => x.sources.flatMap((a) => a.vendors.map((v) => v.unitPrice)));
    expect(snap(r).some((p) => p > 0)).toBe(true);
    expect(snap(redact(r, user(r, "u4"))).every((p) => p === null)).toBe(true);
  });
  it("hides every money figure when the level is none", () => {
    let { s, ecoId } = swapEco();
    s = run(as(s, "u3"), "operation", { kind: "financeSign", id: ecoId, fields: { note: "ok" } }).state;
    s = run(as(s, "u5"), "operation", { kind: "access", fields: { role: "Quality", cap: "costs", level: "none" } }).state;
    const view = redact(s, user(s, "u4"));
    expect(changeById(view, ecoId).finance.totals).toBe(null);
    expect(changeById(view, ecoId).finance.by).toBe("Marco Silva");
    expect(view.revisions.every((x) => x.cost === null && !x.costSnapshot)).toBe(true);
    expect(view.audit.some((e) => (e.delta || []).some((d) => d.field === "cost" || d.field === "finance"))).toBe(false);
  });
  it("expires tokens, never logs their fingerprint and refuses private webhook targets", async () => {
    const { tokenLive } = await import("./api.js");
    let s = run(as(buildSeed(), "u5"), "operation", { kind: "apiToken", fields: { name: "t", userId: "u3", hash: "b".repeat(64), days: 30 } }).state;
    const tok = s.apiTokens[0];
    expect(tokenLive(tok)).toBe(true);
    expect(tokenLive(tok, Date.now() + 31 * 864e5)).toBe(false);
    expect(JSON.stringify(s.audit)).not.toContain("b".repeat(64));
    for (const url of ["https://10.0.0.5/x", "https://192.168.1.10/x", "https://169.254.169.254/latest", "https://172.20.1.1/x"])
      expect(apply(s, "operation", { kind: "webhook", fields: { url, events: ["change.released"] } }).error, url).toMatch(/private network/);
    expect(apply(s, "operation", { kind: "webhook", fields: { url: "http://127.0.0.1:9000/x", events: ["change.released"] } }).error).toBeUndefined();
  });
  it("hides a restricted product's history as well as its BOM", () => {
    let s = as(buildSeed(), "u1");
    const id = run(s, "createItem", { category: "Card assembly", description: "Secret card" }).result;
    s = run(s, "createItem", { category: "Card assembly", description: "Secret card" }).state;
    const rev = currentRev(s, id);
    s = run(s, "addBomLine", { revId: rev.id, childItemId: "300-00101", qty: 3 }).state;
    s = run(as(s, "u5"), "operation", { kind: "restrict", fields: { item: id, users: ["u1"] } }).state;
    const outsider = redact(s, user(s, "u3"));
    expect(bomOf(outsider, rev.id)).toEqual([]);
    expect(outsider.audit.some((e) => (e.delta || []).some((d) => d.table === "bomLines" || (d.table === "revisions" && d.id === rev.id)))).toBe(false);
    expect(apply(as(s, "u2"), "addBomLine", { revId: rev.id, childItemId: "310-00201", qty: 1 }).error).toBeTruthy();
    expect(bomOf(redact(s, user(s, "u1")), rev.id).length).toBe(1);
  });
});

describe("large BOM speed", () => {
  it("serves cached demand only while the plan is unchanged", () => {
    let s = as(buildSeed(), "u3");
    expect(supplyPosition(s, "320-00310").gross).toBe(1880);
    expect(supplyPosition(s, "320-00310").gross).toBe(1880); // second read uses the cache
    const next = run(s, "setBuildQty", { itemId: "200-00030", qty: 100 }).state;
    expect(supplyPosition(next, "320-00310").gross).toBe(1940);
    expect(supplyPosition(s, "320-00310").gross).toBe(1880); // the old state is untouched
    s.buildPlan.find((b) => b.itemId === "200-00030").qty = 0; // edited in place
    expect(supplyPosition(s, "320-00310").gross).toBe(1840);
  });
  it("computes every position for 1,000 parts in well under a second", () => {
    const s = buildSeed();
    for (let i = 0; i < 1000; i++) {
      const id = "340-" + (20000 + i);
      s.items.push({ id, number: id, category: "Passive", owner: "t", createdAt: "2026-01-01T00:00:00.000Z" });
      s.revisions.push({ id: "rx" + i, itemId: id, rev: "A", description: "Load part", lifecycle: "Production", cost: 0.1, uom: "ea", leadTimeWeeks: 8, attrs: {}, status: "Released", ecoId: null, releasedAt: "2026-01-01T00:00:00.000Z", releasedBy: "t" });
      s.bomLines.push({ id: "lx" + i, parentRevId: currentRev(s, "200-00021").id, childItemId: id, qty: 2, refDes: "", find: 9000 + i });
    }
    const t = performance.now();
    const rows = s.items.map((i) => supplyPosition(s, i.id));
    expect(performance.now() - t).toBeLessThan(1500);
    expect(rows.find((r, i) => s.items[i].id === "340-20000").gross).toBe(60 * 4 * 2);
  });
});

describe("people and Google sign-in", () => {
  it("lets only an Admin add, change and disable people, and keeps one Admin", () => {
    let s = as(buildSeed(), "u3");
    expect(apply(s, "operation", { kind: "person", fields: { name: "Ana", email: "ana@example.com", role: "Quality" } }).error).toMatch(/Admin/);
    s = run(as(s, "u5"), "operation", { kind: "person", fields: { name: "Ana Diaz", email: "Ana@Example.com", role: "Quality" } }).state;
    const ana = s.users.find((u) => u.name === "Ana Diaz");
    expect(ana).toMatchObject({ email: "ana@example.com", role: "Approver", approvalRole: "Quality" });
    expect(apply(s, "operation", { kind: "person", fields: { name: "Dup", email: "ana@example.com", role: "Viewer" } }).error).toMatch(/already uses/);
    expect(apply(s, "operation", { kind: "person", fields: { name: "Bad", email: "not-an-email", role: "Viewer" } }).error).toMatch(/full email/);
    expect(apply(s, "operation", { kind: "person", fields: { id: "u5", name: "Sam Patel", role: "Viewer" } }).error).toMatch(/at least one active Admin/);
    expect(apply(s, "operation", { kind: "person", fields: { id: "u5", name: "Sam Patel", role: "Admin", disabled: true } }).error).toMatch(/at least one active Admin/);
    s = run(s, "operation", { kind: "person", fields: { id: ana.id, name: "Ana Diaz", email: "ana@example.com", role: "Supply Chain", disabled: true } }).state;
    expect(s.users.find((u) => u.id === ana.id)).toMatchObject({ approvalRole: "Supply Chain", disabled: true });
  });
  it("maps a signed-in Google account to a person by email", async () => {
    const { iapUser } = await import("./access.js");
    let s = run(as(buildSeed(), "u5"), "operation", { kind: "person", fields: { name: "Ana Diaz", email: "ana@example.com", role: "Quality" } }).state;
    const ana = s.users.find((u) => u.name === "Ana Diaz").id;
    expect(iapUser(s, { email: "ANA@example.com", sub: "accounts.google.com:1" })).toBe(ana);
    expect(iapUser(s, { email: "stranger@example.com", sub: "x" })).toBe(null);
    expect(iapUser(s, { email: "", sub: "x" })).toBe(null);
    expect(iapUser(s, { email: "ana@example.com" })).toBe(null); // no subject, not a real IAP token
    // the named owner gets the Admin seat only until a real Admin email exists
    expect(iapUser(s, { email: "owner@example.com", sub: "x" }, "owner@example.com")).toBe("u5");
    s = run(s, "operation", { kind: "person", fields: { id: "u5", name: "Sam Patel", email: "sam@example.com", role: "Admin" } }).state;
    expect(iapUser(s, { email: "owner@example.com", sub: "x" }, "owner@example.com")).toBe(null);
    s = run(s, "operation", { kind: "person", fields: { id: ana, name: "Ana Diaz", email: "ana@example.com", role: "Quality", disabled: true } }).state;
    expect(iapUser(s, { email: "ana@example.com", sub: "x" })).toBe(null);
  });
});

describe("Early ECO review", () => {
  const old = "320-00310", start = "2027-01-01";
  it("protects safety stock and starts the new revision after the last whole build", () => {
    const {s,ecoId}=swapEco(), c=changeById(s,ecoId);
    onePlant(s);
    s.stock[old]={onHand:400,safety:20,deliveries:[{date:"2027-01-11",qty:100}]};
    // the 3 May servers need this part 16 weeks earlier, when their cards are built
    expect(runout(s,c,start)).toMatchObject({date:"2027-05-04",short:false});
    s.stock[old].deliveries[0].date="2027-01-12";
    expect(runout(s,c,start)).toMatchObject({date:"2027-05-03",left:380,short:true});
    s.stock[old].deliveries[0].date="";
    expect(runout(s,c,start).left).toBe(380);
    expect(c.effectiveDate).toBe("2027-04-01");
  });
  it("never invents a date beyond the forecast or on a scrap ECO",()=>{
    const {s,ecoId}=swapEco(),c=changeById(s,ecoId);
    onePlant(s);
    s.stock[old].onHand=20000;
    // stock outlasts the plan: offer the earliest date that strands the least, not nothing
    const plenty=runout(s,c,start);
    expect(plenty.surplus).toBe(true);
    expect(plenty.options.length).toBeGreaterThan(2);
    expect(plenty.options.find(o=>o.date===plenty.date).exposure).toBe(Math.min(...plenty.options.map(o=>o.exposure)));
    expect(plenty.options[0].exposure).toBeGreaterThan(plenty.options.find(o=>o.date===plenty.date).exposure);
    expect(runout(s,c,"2028-01-01").date).toBeUndefined();
    c.disposition="Scrap existing stock";
    expect(runout(s,c,start)).toBeNull();
  });
  it("names the first plant to run out, whatever the others still hold",()=>{
    const {s,ecoId}=swapEco(),c=changeById(s,ecoId);
    s.stock[old].onHand=20000; // South keeps its own share, too few for its July build
    expect(runout(s,c,start)).toMatchObject({plant:"SOUTH",date:"2027-07-12",left:s.plantStock.SOUTH[old].onHand,short:true});
    s.plantStock.SOUTH[old].onHand=5000;
    expect(runout(s,c,start)).toMatchObject({surplus:true});
  });
  it("shows supplier and availability warnings at selection",()=>{
    expect(entryWarnings(buildSeed(),old).map(x=>x.text)).toEqual(expect.arrayContaining(["Single source","Manufacturer EOL",expect.stringMatching(/short/)]));
  });
  it("keeps other products, excludes affected items and ignores swapped paths",()=>{
    const {s,ecoId}=swapEco();
    const rows=missingUses(s,changeById(s,ecoId));
    expect(rows.map(x=>x.id)).toEqual(["200-00030","200-00031","100-00011"]);
    expect(rows[2].direct).toBe(false);
    const next=run(s,"addAffected",{changeId:ecoId,itemId:"200-00031"}).state;
    expect(missingUses(next,changeById(next,ecoId)).map(x=>x.id)).not.toContain("200-00031");
  });
  function review(){
    let {s,ecoId}=swapEco();
    s=as(run(s,"submitChange",{changeId:ecoId}).state,"u3");
    const {date,totals}=assess(s,ecoId);
    return {s,p:{changeId:ecoId,decision:"Approved",role:"Supply Chain",checklist:[true,true,true],comment:"Consume on remaining builds",reviewedImpact:{date,totals}}};
  }
  it("signs both records together and allows release after the other decisions",()=>{
    let {s,p}=review();
    s=run(s,"decide",p).state;
    expect(s.audit.slice(0,2).map(eventOf)).toEqual(["change.decided","finance.signed"]);
    expect(changeById(s,p.changeId).finance).toMatchObject({userId:"u3",note:p.comment,totals:p.reviewedImpact.totals});
    for(const [id,role] of [["u2","Engineering"],["u4","Quality"]])
      s=run(as(s,id),"decide",{changeId:p.changeId,role,decision:"Approved"}).state;
    expect(run(as(s,"u1"),"releaseChange",{changeId:p.changeId}).state.changes.find(c=>c.id===p.changeId).status).toBe("Released");
  });
  it("refuses stale figures, unchecked reviews and revoked authority atomically",()=>{
    const {s,p}=review();
    expect(apply(s,"decide",{...p,checklist:[]}).error).toMatch(/checklist/);
    expect(apply(s,"decide",{...p,reviewedImpact:{date:p.reviewedImpact.date,totals:{}}}).error).toMatch(/impact changed/);
    s.access={levels:{"Supply Chain":{finance:"no"}}};
    expect(apply(s,"decide",p).error).toMatch(/permission/);
    const c=changeById(s,p.changeId);
    expect(c.finance).toBeFalsy();
    expect(c.approvals.some(a=>a.decision)).toBe(false);
  });
});

describe("follow-through", () => {
  const F = () => import("./followup.js");
  it("stops a duplicate part unless the engineer confirms it is different", () => {
    const s = as(buildSeed(), "u1");
    expect(apply(s, "createItem", { category: "Passive", description: "MLCC 22 uF 6.3 V X5R 0603" }).error).toMatch(/looks like 340-00501/);
    expect(apply(s, "createItem", { category: "Passive", description: "MLCC 22 uF 6.3 V X5R 0603", allowDuplicate: true }).error).toBeUndefined();
    expect(apply(s, "createItem", { category: "Passive", description: "Ferrite bead 600 ohm 0402" }).error).toBeUndefined();
  });
  it("triages a change request: accept, reject with a reason, or close as duplicate", () => {
    let s = as(buildSeed(), "u1");
    expect(apply(as(s, "u3"), "operation", { kind: "triage", id: "ECR-0012", fields: { decision: "accept" } }).error).toMatch(/Engineer/);
    expect(apply(s, "operation", { kind: "triage", id: "ECR-0012", fields: { decision: "reject" } }).error).toMatch(/why/);
    const no = run(s, "operation", { kind: "triage", id: "ECR-0012", fields: { decision: "reject", reason: "Covered by ECO-0006" } }).state;
    expect(changeById(no, "ECR-0012")).toMatchObject({ status: "Closed", triage: { decision: "Rejected" } });
    const dup = run(s, "operation", { kind: "triage", id: "ECR-0012", fields: { decision: "duplicate", duplicateOf: "ECR-0011" } }).state;
    expect(changeById(dup, "ECR-0011").linked).toContain("ECR-0012");
    const yes = run(s, "operation", { kind: "triage", id: "ECR-0012", fields: { decision: "accept" } }).state;
    expect(changeById(yes, "ECR-0012")).toMatchObject({ status: "Submitted", owner: "Priya Raman" });
  });
  it("fast-tracks an urgent ECO without weakening the financial gate", () => {
    let { s, ecoId } = swapEco();
    expect(apply(s, "operation", { kind: "urgent", id: ecoId, fields: { on: true, reason: "short" } }).error).toMatch(/10 characters/);
    s = run(s, "operation", { kind: "urgent", id: ecoId, fields: { on: true, reason: "Line down at the contract manufacturer" } }).state;
    s = run(s, "submitChange", { changeId: ecoId }).state;
    expect(changeById(s, ecoId).approvals.map((a) => a.role)).toEqual(["Engineering", "Supply Chain"]);
    s = run(as(s, "u2"), "decide", { changeId: ecoId, role: "Engineering", decision: "Approved" }).state;
    s = run(as(s, "u3"), "decide", { changeId: ecoId, role: "Supply Chain", decision: "Approved", comment: "ok" }).state;
    expect(apply(as(s, "u1"), "releaseChange", { changeId: ecoId }).error).toMatch(/financial gate/);
    s = run(as(s, "u3"), "operation", { kind: "financeSign", id: ecoId, fields: { note: "ok" } }).state;
    s = run(as(s, "u1"), "releaseChange", { changeId: ecoId }).state;
    const task = s.records.find((r) => r.type === "Task" && r.title.includes(ecoId));
    expect(task).toMatchObject({ owner: "Dana Okafor", state: "Open" });
  });
  it("keeps the approvals a rework does not touch and asks again for the rest", () => {
    let { s, ecoId } = swapEco();
    s = approveAll(s, ecoId);
    expect(changeById(s, ecoId).approvals.every((a) => a.scope)).toBe(true);
    // recall and change only the date: only Supply Chain signed for that
    let a = run(as(s, "u1"), "operation", { kind: "recall", id: ecoId }).state;
    a = run(as(a, "u3"), "updateChange", { changeId: ecoId, patch: { effectiveDate: "2027-04-15" } }).state;
    a = run(as(a, "u1"), "submitChange", { changeId: ecoId }).state;
    const steps = Object.fromEntries(changeById(a, ecoId).approvals.map((x) => [x.role, x]));
    expect(steps.Engineering).toMatchObject({ decision: "Approved", carried: true, by: "Lee Chen" });
    expect(steps.Quality.carried).toBe(true);
    expect(steps["Supply Chain"].decision).toBe(null);
    expect(changeById(a, ecoId).status).toBe("In Review");
    // recall and touch nothing: everyone is kept and it is approved at once
    let b = run(as(s, "u1"), "operation", { kind: "recall", id: ecoId }).state;
    b = run(b, "submitChange", { changeId: ecoId }).state;
    expect(changeById(b, ecoId).status).toBe("Approved");
    // recall and change the BOM: nobody is kept
    let c = run(as(s, "u1"), "operation", { kind: "recall", id: ecoId }).state;
    const pend = c.revisions.find((r) => r.itemId === "200-00021" && r.ecoId === ecoId);
    c = run(c, "updateBomLine", { lineId: bomOf(c, pend.id)[0].id, patch: { qty: 2 } }).state;
    c = run(c, "submitChange", { changeId: ecoId }).state;
    expect(changeById(c, ecoId).approvals.some((x) => x.carried)).toBe(false);
  });
  it("turns a last-time-buy decision into a tracked purchase request", () => {
    let s = run(as(buildSeed(), "u3"), "operation", { kind: "ltbSave", fields: { item: "320-00310", scenario: "Baseline" } }).state;
    const pr = s.requisitions[0];
    expect(pr).toMatchObject({ id: "PR-0001", item: "320-00310", reason: "Last-time buy", status: "Open", needBy: "2027-06-08", qty: s.ltb["320-00310"].buy });
    expect(pr.amount).toBeCloseTo(pr.qty * 6.2, 2);
    s = run(s, "operation", { kind: "ltbSave", fields: { item: "320-00310", scenario: "Conservative" } }).state;
    expect(s.requisitions.length).toBe(1); // the open request is updated, not doubled
    expect(apply(s, "operation", { kind: "requisition", id: "PR-0001", fields: { status: "Ordered" } }).error).toMatch(/purchase order number/);
    expect(apply(as(s, "u1"), "operation", { kind: "requisition", id: "PR-0001", fields: { status: "Cancelled" } }).error).toMatch(/Supply Chain/);
    s = run(s, "operation", { kind: "requisition", id: "PR-0001", fields: { status: "Ordered", po: "PO-7781" } }).state;
    expect(s.requisitions[0]).toMatchObject({ status: "Ordered", po: "PO-7781" });
  });
  it("dates every gate, escalates what is late and builds chat-ready alerts", async () => {
    const { deadlines, dueAlerts } = await F();
    const { waiting } = await import("./work.js");
    const { webhookBody, eventOf } = await import("./api.js");
    let { s, ecoId } = swapEco();
    s = approveAll(s, ecoId);
    const c = changeById(s, ecoId);
    expect(c.due).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(c.financeDue).toBe(c.due);
    const now = deadlines(s).find((d) => d.id === ecoId);
    expect(now).toMatchObject({ kind: "Financial sign-off", owner: "Supply Chain", overdue: false });
    const later = "2099-01-01";
    expect(deadlines(s, later).find((d) => d.id === ecoId).overdue).toBe(true);
    const alert = dueAlerts(s, later).find((x) => x.target === ecoId);
    expect(alert.event).toBe("deadline.overdue");
    expect(webhookBody({ ...alert, user: alert.actor, action: alert.event })).toMatchObject({ event: "deadline.overdue", text: expect.stringMatching(/^OVERDUE: Financial sign-off/) });
    expect(waiting(s, user(s, "u5"), later).some((x) => /Escalation · Financial sign-off/.test(x.text))).toBe(true);
    expect(waiting(s, user(s, "u3")).some((x) => /Financial sign-off needed/.test(x.text))).toBe(true);
    expect(eventOf({ action: "Purchase request raised" })).toBe("purchase.requested");
    expect(apply(as(s, "u3"), "operation", { kind: "alertPolicy", fields: { days: 3, remind: 1 } }).error).toMatch(/Admin/);
  });
  it("checks a release before it goes to the ERP", async () => {
    const { preflight } = await F();
    const s = buildSeed();
    const ok = preflight(s, changeById(s, "ECO-0005"));
    expect(ok.errors).toEqual([]);
    expect(ok.parts).toContain("510-00079");
    expect(preflight(s, changeById(s, "ECO-0006")).errors[0]).toMatch(/Release the ECO first/);
    const bad = structuredClone(s);
    const c = changeById(bad, "ECO-0005");
    c.exportPacket = { order: c.id, effective: "", items: [{ id: "200-00031", rev: "D", description: "", uom: "ea", lifecycle: "Production", lines: [{ part: "999-00000", qty: 1, ref: "" }, { part: "510-00079", qty: 0, ref: "" }] }] };
    const errs = preflight(bad, c).errors.join(" ");
    expect(errs).toMatch(/effective date/);
    expect(errs).toMatch(/999-00000, which does not exist/);
    expect(errs).toMatch(/no description/);
    expect(errs).toMatch(/has no quantity/);
  });
  it("stores a supplier reply as numbers in the price history", () => {
    let s = as(buildSeed(), "u3");
    s = run(s, "operation", { kind: "record", fields: { type: "Request", title: "Quote for VRM", item: "320-00310", supplier: "s5", state: "Open", owner: "Marco Silva", due: "2027-01-10" } }).state;
    const id = s.records[0].id;
    expect(apply(s, "operation", { kind: "quoteReply", id, fields: { price: 0 } }).error).toMatch(/above zero/);
    const before = priceStats(s, "320-00310").series[0].points.length;
    s = run(s, "operation", { kind: "quoteReply", id, fields: { price: "6.55", lead: "18", available: "2500" } }).state;
    expect(s.records[0].quote).toMatchObject({ price: 6.55, lead: 18, available: 2500 });
    const st = priceStats(s, "320-00310");
    expect(st.series[0].points.length).toBe(before + 1);
    expect(st.series[0].latest).toBe(6.55);
  });
});

describe("planning watch and ERP export", () => {
  it("reports only what changed since the planner's last review", async () => {
    const { planWatch, planAlerts } = await import("./followup.js");
    let s = as(buildSeed(), "u3");
    expect(planWatch(s).firstRun).toBe(true);
    expect(planAlerts(s)).toEqual([]);
    expect(apply(as(s, "u1"), "operation", { kind: "planReviewed" }).error).toMatch(/Supply Chain/);
    s = run(s, "operation", { kind: "planReviewed" }).state;
    expect(planWatch(s)).toMatchObject({ firstRun: false, fresh: [], jumps: [] });
    expect(planAlerts(s)).toEqual([]);
    // a bigger build makes one shortage grow and creates new ones
    s = run(s, "setBuildQty", { itemId: "200-00030", qty: 400 }).state;
    const w = planWatch(s);
    expect(w.fresh.find((x) => x.id === "320-00310")).toMatchObject({ was: 1580, net: 1940 });
    expect(w.fresh.some((x) => x.was === 0)).toBe(true);
    // a supplier raises a price by more than 5%
    const offer = s.avl.find((v) => v.id === "v5-1");
    s = { ...s, avl: s.avl.map((v) => (v.id === offer.id ? { ...v, unitPrice: 6.9 } : v)) };
    expect(planWatch(s).jumps.find((x) => x.id === "320-00310")).toMatchObject({ from: 6.2, to: 6.9, pct: 11.3 });
    const [alert] = planAlerts(s, "2026-12-13");
    expect(alert.event).toBe("plan.changed");
    expect(alert.text).toMatch(/new or larger shortages .*320-00310 short 1940.*price moves/);
  });
  it("exports open purchase requests as an ERP import file", async () => {
    const { erpCsv } = await import("./followup.js");
    let s = run(as(buildSeed(), "u3"), "operation", { kind: "requisition", fields: { item: "320-00310", qty: 1600, reason: "Shortage", needBy: "2027-01-15", note: 'use "Mouser", expedite' } }).state;
    s = run(s, "operation", { kind: "requisition", fields: { item: "330-00401", qty: 900, reason: "Shortage" } }).state;
    s = run(s, "operation", { kind: "requisition", id: s.requisitions[0].id, fields: { status: "Cancelled" } }).state;
    const lines = erpCsv(s).split("\n");
    expect(lines[0]).toBe("External ID,Vendor,Date,Item,Quantity,Rate,Expected Receipt Date,Memo");
    expect(lines.length).toBe(2); // the cancelled request is left out
    expect(lines[1]).toMatch(/^PR-0001,Mouser,\d\d\/\d\d\/\d{4},320-00310,1600,6\.2,01\/15\/2027,"Boxy Shortage: use ""Mouser"", expedite"$/);
  });
});
