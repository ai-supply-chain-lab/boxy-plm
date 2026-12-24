import { describe, it, expect } from "vitest";
import { buildSeed } from "../data/seed.js";
import { apply } from "./actions.js";
import { api } from "./api.js";
import { assess } from "./finance.js";
import { assessPlant, plantPlan } from "./plantplan.js";
import { plantsOf, splitProblems } from "./plants.js";
import { runout } from "./review.js";
import { onePlant } from "./onePlant.fixture.js";
import { bomOf, isPurchased, supplyPosition, todayIso } from "./rules.js";
import { PLANNING_TABLES_V2 } from "./planningV2.js";

const user = (s, id) => s.users.find((u) => u.id === id);
const get = (s, path = "", id = "u3") => api(s, user(s, id), "GET", "/api/v2/planning" + path);
const op = (s, kind, id, fields, who = "u3") => apply({ ...s, currentUserId: who }, "operation", { kind, id, fields });
const ok = (r) => {
  expect(r.error).toBeUndefined();
  return r.state;
};

/** Everything a planning system receives: the JSON of each table and nothing else. */
function load(s) {
  const out = {};
  for (const { name, rows } of get(s).body.data.tables) {
    out[name] = [];
    for (let cursor = "0"; cursor; ) {
      const { data, page } = JSON.parse(JSON.stringify(get(s, `/${name}?limit=5000&cursor=${cursor}`).body));
      out[name].push(...data);
      cursor = page.next;
    }
    expect(out[name]).toHaveLength(rows);
  }
  return out;
}

/**
 * A small MRP written from the rules in API-AGENT.md. It must not import Boxy's own engine: its
 * job is to prove that the feed alone is enough.
 */
function shortages(t, plant, today) {
  const here = (name) => t[name].filter((r) => r.plant === plant);
  const make = new Set(t.items.filter((i) => i.makeOrBuy === "Make").map((i) => i.item));
  const covers = (r, date) => (r.effectiveFrom || "") <= date && (!r.effectiveTo || date < r.effectiveTo);
  const back = (date, weeks) => new Date(Date.parse(date) - (weeks || 0) * 7 * 864e5).toISOString().slice(0, 10);
  const group = (rows, key) => rows.reduce((m, r) => m.set(r[key], [...(m.get(r[key]) || []), r]), new Map());
  const revs = group(here("item-plants"), "item"), boms = group(here("bom"), "parent");
  const stock = new Map(here("inventory").map((r) => [r.item, r])), due = group(here("receipts"), "item");
  const rev = (item, date) => (revs.get(item) || []).find((r) => covers(r, date));
  const lines = (item, date) => (rev(item, date) ? (boms.get(item) || []).filter((r) => covers(r, date)) : []);
  const builds = here("demand");

  const depth = new Map();
  const walk = (item, date, d) => {
    if (depth.get(item) >= d) return;
    depth.set(item, d);
    if (make.has(item)) for (const l of lines(item, date)) walk(l.component, date, d + 1);
  };
  for (const b of builds) walk(b.item, b.date, 0);

  const needs = new Map(); // item -> [{ build date, date, qty }]
  const ask = (item, build, date, qty) => needs.set(item, [...(needs.get(item) || []), { build, date, qty }]);
  const issue = (item, build, date, qty) => {
    const start = back(date, rev(item, build)?.leadTimeWeeks);
    for (const l of lines(item, build)) ask(l.component, build, start, qty * l.quantity * (1 + l.scrapPercent / 100));
  };
  const scraps = (item) => [
    ...here("cutovers").filter((c) => c.item === item && c.fromRevision !== null && /^scrap/i.test(c.stockDisposition)),
    ...here("cutover-lines").filter((c) => c.component === item && c.action === "Removed" && c.scrapServiceReserve),
  ].filter((c) => c.firm && c.effectiveDate > today);
  const scrapFrom = (item) => scraps(item).map((c) => c.effectiveDate).sort()[0];
  for (const b of builds) issue(b.item, b.date, b.date, b.quantity);

  const bought = new Map(); // item -> what its position needs
  for (const item of [...depth.keys()].sort((a, b) => depth.get(a) - depth.get(b))) {
    const rows = (needs.get(item) || []).sort((a, b) => a.date.localeCompare(b.date) || a.build.localeCompare(b.build));
    if (!rows.length) continue;
    const st = stock.get(item) || { onHand: 0, safetyStock: 0, serviceReserve: 0 };
    const keep = st.safetyStock + st.serviceReserve;
    const arrivals = (due.get(item) || []).filter((r) => r.dueDate && r.dueDate >= today);
    const cut = scrapFrom(item), faulty = scraps(item).some((c) => c.scrapServiceReserve);
    const lost = cut ? Math.max(0, st.onHand - (faulty ? 0 : st.serviceReserve) - rows.filter((r) => r.build < cut).reduce((n, r) => n + r.qty, 0)) : 0;
    const after = rows.filter((r) => cut && r.build >= cut && r.qty > 0).map((r) => r.date).sort();
    const from = after[0] || cut, gone = lost ? from : "";
    const got = (date) => arrivals.filter((r) => r.dueDate <= date).reduce((n, r) => n + r.quantity, 0);
    if (make.has(item)) {
      let used = 0, built = 0;
      for (const r of rows) {
        const free = st.onHand + got(r.date) - (cut && r.build >= cut ? lost : 0) + built - used;
        const qty = Math.max(0, r.qty + (faulty && r.build < cut ? st.safetyStock : keep) - free);
        built += r.qty > 0 ? qty : 0;
        used += r.qty;
        issue(item, r.build, r.date, r.qty > 0 ? qty : 0);
      }
      continue;
    }
    bought.set(item, { rows, st, keep, lost, gone, arrivals, faulty, cut, from, after });
  }

  // The gap below the reserve on every day with need. `cover` and `extra` come from substitutions.
  const cover = new Map(), extra = new Map();
  const position = (item, more = []) => {
    const st = stock.get(item) || { onHand: 0, safetyStock: 0, serviceReserve: 0 };
    const p = bought.get(item) || { rows: [], st, keep: st.safetyStock + st.serviceReserve, lost: 0, gone: "", arrivals: (due.get(item) || []).filter((r) => r.dueDate && r.dueDate >= today) };
    const rows = [...p.rows, ...more].filter((r) => r.qty > 0);
    const into = [...p.arrivals.map((r) => [r.dueDate, r.quantity]), ...(cover.get(item) || []).filter(([d]) => d >= today)];
    const days = [...new Set([...rows.map((r) => r.date), ...(p.gone ? [p.gone] : [])])].sort();
    const later = p.after?.length || more.some((r) => r.qty > 0 && r.date >= p.cut);
    const keepOn = (date) => {
      if (!p.cut || (later && date >= p.from)) return p.keep;
      if (date < p.from) return p.faulty ? p.st.safetyStock : p.keep;
      return p.faulty ? 0 : p.st.serviceReserve;
    };
    return days.map((date) => {
      const out = rows.filter((r) => r.date <= date).reduce((n, r) => n + r.qty, 0) + (p.gone && p.gone <= date ? p.lost : 0);
      const inn = into.filter(([d]) => d <= date).reduce((n, [, q]) => n + q, 0);
      const need = rows.filter((r) => r.date === date).reduce((n, r) => n + r.qty, 0) + (p.gone === date ? p.lost : 0);
      return { date, need, gap: Math.max(0, keepOn(date) - (p.st.onHand + inn - out)) };
    });
  };
  const up = (n) => Math.ceil(n - 1e-6) + 0;
  for (const d of here("deviations")) {
    const days = position(d.item), open = days.filter((x) => x.date >= d.from && x.date <= d.to);
    if (!open.length) continue;
    const worst = Math.max(...days.filter((x) => x.date <= open.at(-1).date).map((x) => x.gap));
    const qty = Math.min(d.remainingQuantity, up(open.reduce((n, x) => n + x.need, 0)), up(worst));
    if (!qty) continue;
    const date = (open.find((x) => x.gap > 0) || open[0]).date;
    cover.set(d.item, [...(cover.get(d.item) || []), [date, qty]]);
    extra.set(d.substitute, [...(extra.get(d.substitute) || []), { build: date, date, qty }]);
  }
  const answer = new Map();
  for (const item of new Set([...bought.keys(), ...extra.keys()])) {
    const more = extra.get(item) || [], days = position(item, more);
    const gross = [...(bought.get(item)?.rows || []), ...more].reduce((n, r) => n + r.qty, 0);
    answer.set(item, { gross: up(gross), net: up(Math.max(0, ...days.map((x) => x.gap))), firstGap: days.find((x) => x.gap > 0)?.date || "" });
  }
  return answer;
}

/** Compare every bought part at every plant. Returns how many parts were short, so a test can prove it was not empty. */
function sameAsPlantsPage(s) {
  const t = load(s);
  let short = 0;
  for (const { id: plant } of plantsOf(s)) {
    const mine = shortages(t, plant, todayIso());
    for (const { id } of s.items.filter((i) => isPurchased(s, i.id))) {
      const feed = mine.get(id) || { gross: 0, net: 0, firstGap: "" };
      const row = rowsOf(s, plant).get(id) || { gross: 0, net: 0, firstGap: "" };
      expect({ plant, id, ...feed }).toEqual({ plant, id, gross: row.gross, net: row.net, firstGap: row.firstGap });
      if (row.net) short += 1;
    }
  }
  return short;
}
const seen = new WeakMap();
function rowsOf(s, plant) {
  if (!seen.has(s)) seen.set(s, {});
  return (seen.get(s)[plant] ??= new Map(plantPlan(s, plant).rows.map((x) => [x.id, x])));
}

/** A small repeatable random source, so a failure can be run again. */
const dice = (seed) => () => ((seed = (seed * 48271) % 2147483647) - 1) / 2147483646;

/** ECR-0012 released as an ECO that swaps 320-00310, on its own date at South, scrapping the old part at North. */
function withPlantDates(s, north = "2027-04-20", south = "2027-08-01") {
  const run = (state, name, payload) => apply({ ...state, currentUserId: "u1" }, name, payload);
  const made = run(s, "createEcoFromEcr", { ecrId: "ECR-0012" });
  s = made.state;
  for (const card of ["200-00021", "200-00022"]) {
    const pend = s.revisions.find((r) => r.itemId === card && r.ecoId === made.result);
    const line = bomOf(s, pend.id).find((l) => l.childItemId === "320-00310");
    s = ok(run(s, "updateBomLine", { lineId: line.id, patch: { childItemId: "320-00315" } }));
  }
  s = structuredClone(s);
  const c = s.changes.find((x) => x.id === made.result);
  Object.assign(c, {
    status: "Released", effectiveDate: north, disposition: "Use up existing stock",
    sites: [{ plant: "SOUTH", date: south }],
    dispositions: [{ item: "320-00310", plant: "NORTH", action: "Scrap existing stock", unitCost: 0 }],
  });
  for (const r of s.revisions) {
    if (r.ecoId === c.id && r.status === "Pending") Object.assign(r, { status: "Released", effective: north, releasedAt: "2026-12-20T00:00:00.000Z" });
    else if (r.status === "Released" && c.affected.some((a) => a.itemId === r.itemId)) r.status = "Superseded";
  }
  return { s, id: c.id };
}

describe("planning feed, version 2", () => {
  it("lists every table, and each row has exactly the listed columns", () => {
    const { s } = withPlantDates(buildSeed());
    const { data } = get(s).body;
    expect(data.tables.map((t) => t.name)).toEqual(Object.keys(PLANNING_TABLES_V2));
    for (const t of data.tables) for (const row of load(s)[t.name]) expect(Object.keys(row).sort()).toEqual([...t.columns].sort());
    expect(get(s, "/nope").body.error).toMatch(/api\/v2\/planning lists/);
    expect(get(s, "/bom?format=csv").body.split("\n")[0]).toMatch(/^plant,parent/);
  });

  it("gives the same shortages as the Plants page for every bought part on the demo data", () => {
    const s = buildSeed();
    expect(sameAsPlantsPage(s)).toBe(25); // 21 at North and 4 at South
  });

  it("still matches when an ECO starts on different days per plant and scraps stock at one of them", () => {
    const { s, id } = withPlantDates(buildSeed());
    expect(sameAsPlantsPage(s)).toBeGreaterThan(0);
    const t = load(s);
    const at = (plant) => t.cutovers.find((r) => r.change === id && r.item === "320-00310" && r.plant === plant);
    expect(at("NORTH")).toMatchObject({ effectiveDate: "2027-04-20", stockDisposition: "Scrap existing stock" });
    expect(at("SOUTH")).toMatchObject({ effectiveDate: "2027-08-01", stockDisposition: "Use up existing stock" });
    const starts = t["item-plants"].filter((r) => r.item === "200-00022" && r.effectiveTo === null);
    expect(starts.map((r) => [r.plant, r.effectiveFrom])).toEqual([["NORTH", "2027-04-20"], ["SOUTH", "2027-08-01"]]);
  });

  it("still matches when the scrapped part is faulty, so its spares go too", () => {
    const { s, id } = withPlantDates(buildSeed());
    const c = s.changes.find((x) => x.id === id);
    s.stock["320-00310"].service = 40;
    c.faulty = { "320-00310": true };
    expect(sameAsPlantsPage(s)).toBeGreaterThan(0);
    const t = load(s);
    const flags = (name, plant) => t[name].filter((r) => r.change === id && r.plant === plant && r.scrapServiceReserve).map((r) => r.item || r.component);
    // The part is on the ECO itself and is taken off both cards. Only North scraps it.
    expect(new Set([...flags("cutovers", "NORTH"), ...flags("cutover-lines", "NORTH")])).toEqual(new Set(["320-00310"]));
    expect([...flags("cutovers", "SOUTH"), ...flags("cutover-lines", "SOUTH")]).toEqual([]);
  });

  it("still matches on 30 mixed cases of stock, reserves, orders, splits, dates, substitutions and shares above the total", () => {
    let short = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const roll = dice(seed * 7919), upTo = (n) => Math.floor(roll() * n);
      const s = structuredClone(seed % 2 ? withPlantDates(buildSeed(), `2027-0${1 + upTo(8)}-10`, `2027-0${1 + upTo(8)}-20`).s : buildSeed());
      for (const { id } of s.items) {
        if (roll() < 0.4) continue;
        const onHand = upTo(900);
        s.stock[id] = { onHand, onOrder: 0, safety: upTo(60), service: upTo(30) };
        if (roll() < 0.6)
          s.stock[id].deliveries = Array.from({ length: 1 + upTo(3) }, (_, k) => ({
            line: `${id}-${k}`, qty: 1 + upTo(500), date: ["", "2026-01-05", `2027-0${1 + upTo(9)}-1${upTo(9)}`][Math.min(2, upTo(6))],
          }));
        s.plantStock.SOUTH[id] = { onHand: upTo(roll() < 0.2 ? 2000 : onHand), onOrder: 0, safety: upTo(80), service: 0 }; // some shares claim too much
        for (const d of s.stock[id].deliveries || []) if (roll() < 0.5) (s.receiptPlants ??= {})[d.line] = "SOUTH";
      }
      for (const m of s.mboms) for (const l of m.lines) l.scrapPct = upTo(8);
      for (const b of s.buildPlan) b.sites = [{ plant: "SOUTH", qty: upTo(b.qty), date: `2027-0${1 + upTo(9)}-15` }];
      if (roll() < 0.3) s.buildPlan[0].sites[0].qty += 500;
      if (seed % 4 === 1) {
        // a faulty part: North scraps everything the ECO replaces, spares included
        const c = s.changes.find((x) => x.dispositions?.length);
        c.dispositions.push({ item: "", plant: "NORTH", action: "Scrap existing stock", unitCost: 0 });
        c.faulty = Object.fromEntries([...c.affected.map((a) => a.itemId), "320-00310"].map((x) => [x, true]));
      }
      const parts = s.items.filter((i) => isPurchased(s, i.id)).map((i) => i.id), pick = () => parts[upTo(parts.length)];
      for (let k = 0; k < 12; k++) {
        const item = pick(), substitute = pick();
        if (item !== substitute)
          s.deviations.push({ id: "DEV-X" + k, type: "Deviation", item, substitute, plant: roll() < 0.6 ? "NORTH" : "SOUTH", qty: 1 + upTo(800), status: "Approved", from: `2026-1${upTo(3)}-01`, to: `2027-0${1 + upTo(9)}-28`, uses: roll() < 0.3 ? [{ qty: 20 }] : [] });
      }
      short += sameAsPlantsPage(s);
    }
    expect(short).toBeGreaterThan(500);
  });

  it("moves need to the substitute the same way when a deviation is approved", () => {
    const s = buildSeed();
    s.deviations.find((d) => d.id === "DEV-102").status = "Approved";
    expect(sameAsPlantsPage(s)).toBeGreaterThan(0);
    expect(rowsOf(s, "NORTH").get("330-00405").gross).toBe(1160); // 960 for builds and 200 as the substitute
    expect(shortages(load(s), "NORTH", todayIso()).get("330-00405").gross).toBe(1160);
  });

  it("matches with one plant and no plant records at all", () => {
    const s = onePlant(buildSeed());
    expect(load(s).plants).toEqual([{ plant: "MAIN", name: "Main plant", country: "", main: true }]);
    expect(sameAsPlantsPage(s)).toBeGreaterThan(0);
  });

  it("carries the plant BOM with its scrap allowance, and the engineering BOM elsewhere", () => {
    const rows = load(buildSeed()).bom.filter((r) => r.parent === "200-00022" && r.component === "510-00090" && r.effectiveTo === null);
    expect(rows.map((r) => [r.plant, r.quantity, r.source])).toEqual([["NORTH", 1, "Engineering"], ["SOUTH", 2, "Plant"]]);
    expect(load(buildSeed()).bom.some((r) => r.source === "Plant" && r.scrapPercent === 2)).toBe(true);
  });

  it("adds up to the company totals", () => {
    const s = buildSeed(), t = load(s);
    const total = (id, k) => t.inventory.filter((r) => r.item === id).reduce((n, r) => n + r[k], 0);
    for (const { id } of s.items.filter((i) => s.stock[i.id])) expect(total(id, "onHand")).toBe(s.stock[id].onHand);
    for (const b of s.buildPlan) expect(t.demand.filter((r) => r.item === b.itemId).reduce((n, r) => n + r.quantity, 0)).toBe(b.qty);
  });

  it("says which tables to load again when plant records move", () => {
    let s = ok(op(buildSeed(), "feed", undefined, { type: "deliveries", text: "part,po_line,quantity,arrival\n320-00310,PO9-1,40,2027-05-01" }));
    const at = get(s).body.data.position;
    s = ok(op(s, "plantReceipt", "PO9-1", { plant: "SOUTH" }));
    expect(get(s, "/events?after=" + at).body.data).toMatchObject([{ tables: ["inventory", "receipts"] }]);
    expect(load(s).receipts.find((r) => r.order === "PO9-1").plant).toBe("SOUTH");
    const next = get(s).body.data.position;
    s = ok(op(s, "plantStock", "320-00310", { plant: "SOUTH", onHand: 5 }));
    expect(get(s, "/events?after=" + next).body.data).toMatchObject([{ items: ["320-00310"], tables: ["inventory", "receipts"] }]);
  });

  it("hides restricted products and leaves version 1 without a plant column", () => {
    const s = buildSeed();
    s.access = { ...(s.access || {}), restricted: { "200-00022": ["u1"] } };
    expect(JSON.stringify(load(s).bom)).not.toContain('"parent":"200-00022"');
    const v1 = api(s, user(s, "u3"), "GET", "/api/v1/planning").body.data.tables;
    expect(v1.some((t) => t.columns.includes("plant"))).toBe(false);
    expect(api(s, user(s, "u3"), "GET", "/api/v2/items").status).toBe(404);
    expect(api(s, user(s, "u3"), "PUT", "/api/v2/planning/demand").status).toBe(405);
  });
});

describe("the company plan is the sum of its plants", () => {
  it("shows a shortage that another plant's stock used to hide", () => {
    const s = buildSeed();
    const gone = onePlant(buildSeed());
    for (const id of ["320-00320", "340-00503", "410-00013"]) {
      expect(supplyPosition(gone, id).net).toBe(0);
      expect(supplyPosition(s, id).net).toBeGreaterThan(0);
    }
    const p = supplyPosition(s, "320-00310");
    expect(p.plants.map((x) => [x.plant, x.net])).toEqual([["NORTH", 1520], ["SOUTH", 60]]);
    expect([p.net, p.buy]).toEqual([1580, 1600]); // one order of 1,600 serves both, so the minimum applies once
  });
  it("matches the Plants page added up, for every bought part", () => {
    const s = buildSeed();
    for (const { id } of s.items.filter((i) => isPurchased(s, i.id))) {
      const p = supplyPosition(s, id), rows = plantsOf(s).map((x) => rowsOf(s, x.id).get(id)).filter(Boolean);
      for (const k of ["gross", "net", "onHand", "onOrder"]) expect([id, k, p[k]]).toEqual([id, k, rows.reduce((n, x) => n + x[k], 0)]);
      expect(p.onHand).toBe(s.stock[id]?.onHand || 0);
      if (p.timeline.length) expect(p.timeline.at(-1).balance).toBeCloseTo(p.balance, 6);
    }
  });
  it("never plans with more than the company total when a plant share claims too much", () => {
    const ID = "320-00310", CARD = "200-00022";
    let s = ok(apply({ ...buildSeed(), currentUserId: "u3" }, "setStock", { itemId: ID, patch: { onHand: 1 } }));
    s = ok(apply({ ...s, currentUserId: "u3" }, "setBuildQty", { itemId: CARD, qty: 50 }));
    s.plantStock.SOUTH["320-00315"] = { onHand: 500, onOrder: 40 };
    delete s.stock["320-00315"];
    const t = load(s), total = (name, id, k) => t[name].filter((r) => r.item === id).reduce((n, r) => n + r[k], 0);
    expect(s.plantStock.SOUTH[ID].onHand).toBe(100);
    expect([supplyPosition(s, ID).onHand, total("inventory", ID, "onHand")]).toEqual([1, 1]);
    expect(total("demand", CARD, "quantity")).toBe(50);
    expect([supplyPosition(s, "320-00315").onHand, total("inventory", "320-00315", "onOrder")]).toEqual([0, 0]);
    expect(splitProblems(s).map((w) => w.item)).toEqual(expect.arrayContaining([ID, CARD]));
  });
  it("counts one minimum order, not one per plant, before asking to pull receipts forward", () => {
    const ID = "320-00310", s = buildSeed(), date = "2027-06-30";
    s.avl.find((v) => v.id === supplyPosition(s, ID).offer.id).moq = 1000;
    s.stock[ID] = { onHand: 100, onOrder: 1620, deliveries: [{ line: "A-1", qty: 1520, date }, { line: "B-1", qty: 100, date }] };
    s.plantStock.SOUTH[ID] = { onHand: 0 };
    s.receiptPlants = { "B-1": "SOUTH" };
    const p = supplyPosition(s, ID);
    // short 1,780 in all; one new order of 1,000 leaves 780 to pull forward
    expect([p.net, p.purchasesAfterRush, p.expedite]).toEqual([1780, 1000, 780]);
    expect(p.moves.reduce((n, m) => n + m.qty, 0)).toBe(780);
  });
  it("keeps an order at its plant when the ERP reports it as one number", () => {
    const ID = "320-00310";
    const stock = (s, onOrder) => ok(apply({ ...s, currentUserId: "u3" }, "setStock", { itemId: ID, patch: { onOrder } }));
    const at = (s) => supplyPosition(s, ID).plants.map((p) => p.onOrder);
    let s = ok(op(buildSeed(), "requisition", undefined, { item: ID, qty: 60, reason: "Shortage", plant: "SOUTH" }));
    s = ok(op(s, "requisition", s.requisitions[0].id, { status: "Ordered", po: "PO-S", arrival: todayIso() }));
    s = stock(s, 100);
    expect(at(s)).toEqual([40, 60]);
    s = stock(s, 0); // it arrived
    expect(at(stock(s, 80))).toEqual([80, 0]); // so a later order is not South's
  });
  it("covers a shortage at one plant only with an order sent to that plant", () => {
    let s = buildSeed();
    const order = (qty, plant) => {
      s = ok(op(s, "requisition", undefined, { item: "320-00310", qty, reason: "Shortage", plant }));
      s = ok(op(s, "requisition", s.requisitions[0].id, { status: "Ordered", po: "PO-" + plant, arrival: todayIso() }));
    };
    order(1520, "NORTH");
    expect(supplyPosition(s, "320-00310").net).toBe(60);
    order(60, "SOUTH");
    expect(supplyPosition(s, "320-00310").net).toBe(0);
    expect(op(s, "requisition", undefined, { item: "320-00310", qty: 1, plant: "NOPE" }).error).toBeTruthy();
  });
  it("does not let a redacted or edited record serve an old plan", () => {
    const s = buildSeed();
    const before = supplyPosition(s, "320-00310").net;
    s.plantStock.SOUTH["320-00310"] = { onHand: 0, onOrder: 0 };
    s.stock["320-00310"].onHand = 0;
    expect(supplyPosition(s, "320-00310").net).toBeGreaterThan(before);
  });
  it("keeps the plant BOM's quantity and scrap for the part an ECO retires", () => {
    // South uses 6 per card with 10% scrap: 80 x 6 x 1.1 = 528, and holds 200.
    const ID = "320-00310";
    let s = buildSeed();
    const made = apply({ ...s, currentUserId: "u1" }, "createEcoFromEcr", { ecrId: "ECR-0012" });
    s = made.state;
    for (const card of ["200-00021", "200-00022"]) {
      const pend = s.revisions.find((r) => r.itemId === card && r.ecoId === made.result);
      const line = bomOf(s, pend.id).find((l) => l.childItemId === ID);
      s = ok(apply({ ...s, currentUserId: "u1" }, "updateBomLine", { lineId: line.id, patch: { childItemId: "320-00315" } }));
    }
    s = structuredClone(s);
    const c = s.changes.find((x) => x.id === made.result);
    Object.assign(c, { disposition: "Use up existing stock", effectiveDate: "2027-04-01" });
    s.stock[ID] = { onHand: 3000, onOrder: 0 };
    s.plantStock.SOUTH[ID] = { onHand: 200 };
    Object.assign(s.mboms[0].lines.find((l) => l.childItemId === ID), { qty: 6, scrapPct: 10 });
    const line = assessPlant(s, c.id, "SOUTH").lines.find((l) => l.id === ID);
    expect(line).toMatchObject({ demandBefore: 528, demandAfter: 0, stranded: 1240 }); // 200 x $6.20
    expect(assess(s, c.id, "2027-04-01").lines.find((l) => l.id === ID).stranded).toBe(5704); // and the 720 North no longer needs
    expect(runout(s, c, "2027-01-01")).toMatchObject({ plant: "SOUTH", date: "2027-07-12", left: 200, short: true });
  });
  it("does not blame a draft ECO for the plant's own BOM extras", () => {
    // South fits a second pad set. The ECO never touches it, so it must not show as stranded or saved.
    let s = buildSeed();
    const made = apply({ ...s, currentUserId: "u1" }, "createEcoFromEcr", { ecrId: "ECR-0012" });
    s = made.state;
    const c = s.changes.find((x) => x.id === made.result);
    expect(c.affected.some((a) => a.itemId === "200-00022")).toBe(true);
    const pads = (x) => x.lines.filter((l) => l.id === "510-00090");
    expect(pads(assess(s, c.id, "2027-04-01"))).toEqual([]);
    expect(pads(assessPlant(s, c.id, "SOUTH"))).toEqual([]);
  });
});
