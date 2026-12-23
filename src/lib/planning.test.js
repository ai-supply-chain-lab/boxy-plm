import { describe, it, expect } from "vitest";
import { buildSeed } from "../data/seed.js";
import { apply } from "./actions.js";
import { api } from "./api.js";
import { PLANNING_TABLES, effectivity, planningEvents } from "./planning.js";
import { bomOf, releasedRev } from "./rules.js";

const user = (s, id) => s.users.find((u) => u.id === id);
const get = (s, path, id = "u3") => api(s, user(s, id), "GET", "/api/v1/planning" + path);

describe("planning feed", () => {
  it("lists every table with its columns and row count, and each row has exactly those columns", () => {
    const s = buildSeed();
    const { data } = get(s, "").body;
    expect(data.position).toBe(s.audit.length);
    expect(data.tables.map((t) => t.name)).toEqual(Object.keys(PLANNING_TABLES));
    for (const t of data.tables) {
      const r = get(s, "/" + t.name + "?limit=5000").body;
      expect(r.data).toHaveLength(t.rows);
      for (const row of r.data) expect(Object.keys(row)).toEqual(t.columns);
    }
  });

  it("gives the released BOM as it is on screen", () => {
    const s = buildSeed();
    const rows = get(s, "/bom?limit=5000").body.data.filter((r) => r.parent === "200-00021" && r.effectiveTo === null);
    const lines = bomOf(s, releasedRev(s, "200-00021").id).filter((l) => l.qty > 0); // drawings and other reference lines have no quantity
    expect(rows.map((r) => [r.component, r.quantity])).toEqual(lines.map((l) => [l.childItemId, l.qty]));
  });

  it("closes the old revision on the day the new one starts, with no gap and no overlap", () => {
    const s = buildSeed();
    const base = s.revisions.find((r) => r.itemId === "200-00021" && r.status === "Released");
    s.revisions = s.revisions.map((r) => (r === base ? { ...r, status: "Superseded" } : r)).concat({ ...base, id: "rx", rev: "Z", status: "Released", effective: "2027-05-01" });
    const mine = effectivity(s).filter((x) => x.rev.itemId === "200-00021");
    expect(mine.at(-1)).toMatchObject({ from: "2027-05-01", to: null });
    expect(mine.at(-2).to).toBe("2027-05-01");
  });

  it("follows the same permissions as the screens", () => {
    const s = buildSeed();
    expect(get(s, "/sources", "u3").body.data.some((r) => r.unitPrice > 0)).toBe(true);
    expect(get(s, "/sources", "u4").body.data.every((r) => r.unitPrice === null)).toBe(true);
    s.access = { levels: {}, restricted: { "100-00010": [] } };
    const text = ["items", "demand", "bom", "inventory", "cutovers"].map((t) => JSON.stringify(get(s, "/" + t + "?limit=5000").body.data)).join("");
    expect(text).not.toContain("100-00010");
  });

  it("reads page by page, and as CSV that cannot run a formula", () => {
    const s = buildSeed();
    const one = get(s, "/items?limit=3").body;
    expect(one.page.next).toBe("3");
    expect(get(s, "/items?limit=3&cursor=3").body.data[0].item).not.toBe(one.data[0].item);
    s.revisions.find((r) => r.itemId === "320-00310").description = "=HYPERLINK(1)";
    const csv = get(s, "/items?format=csv");
    expect(csv.type).toMatch(/^text\/csv/);
    expect(csv.body.split("\n")[0]).toBe(PLANNING_TABLES.items[1].join(","));
    expect(csv.body).toContain("'=HYPERLINK(1)");
  });

  it("says what moved since a position, and only that", () => {
    const s = buildSeed();
    s.currentUserId = "u3";
    const start = get(s, "").body.data.position;
    expect(get(s, "/events?after=" + start).body).toMatchObject({ data: [], more: false, reset: false });
    const after = apply(s, "setStock", { itemId: "320-00310", patch: { onHand: 7 } }).state;
    const r = get(after, "/events?after=" + start).body;
    expect(r.data).toHaveLength(1);
    expect(r.data[0]).toMatchObject({ items: ["320-00310"], tables: ["inventory", "receipts"] });
    expect(JSON.stringify(r.data)).not.toMatch(/"by"|"user"|before/);
    expect(r.next).toBe(after.audit.length);
    expect(get(after, "/events?after=99999").body.reset).toBe(true);
  });

  it("walks the whole log in small steps without missing or repeating an entry", () => {
    const s = buildSeed();
    const all = planningEvents(s, 0, 1000, () => null).events.map((e) => e.position);
    const steps = [];
    for (let at = 0, more = true; more; ) {
      const r = planningEvents(s, at, 2, () => null);
      steps.push(...r.events.map((e) => e.position));
      at = r.next;
      more = r.more;
    }
    expect(steps).toEqual(all);
  });

  it("answers an unknown table with 404", () => {
    expect(get(buildSeed(), "/constructor").status).toBe(404);
  });
});
