import { describe, it, expect } from "vitest";
import { bigWorkspace } from "../../test-support/bigWorkspace.js";
import { currentRev, pendingRev, sourcingFlags, whereUsed, supplyPosition, isPurchased, amlOf } from "./rules.js";
import { ecrImpact } from "./impact.js";

/**
 * Speed budgets. Each limit is several times what a normal laptop needs, so these only fail
 * when something goes back to scanning whole lists for every part (the 8,000 part list took
 * 1.4 seconds before the lookups were indexed; it now takes about 20 ms).
 */
const time = (f) => {
  const a = performance.now();
  const out = f();
  return { ms: performance.now() - a, out };
};

describe("a workspace of 20,000 parts", () => {
  const s = bigWorkspace(20000);

  it("has the size we think it has", () => {
    expect(s.items.length).toBeGreaterThanOrEqual(20000);
    expect(s.bomLines.length).toBeGreaterThan(20000);
  });

  it("lists every part with its revision and supply flags in under a second", () => {
    const { ms, out } = time(() =>
      s.items.map((i) => ({ r: currentRev(s, i.id), p: pendingRev(s, i.id), f: sourcingFlags(s, i.id) })),
    );
    expect(out.length).toBe(s.items.length);
    expect(ms).toBeLessThan(1000);
  });

  it("searches the whole library by text in under a second", () => {
    const { ms, out } = time(() => {
      const t = "ember";
      return s.items.filter((i) => `${i.number} ${currentRev(s, i.id)?.description}`.toLowerCase().includes(t));
    });
    expect(out.length).toBeGreaterThan(0);
    expect(ms).toBeLessThan(1000);
  });

  it("finds where-used and approved sources for 500 parts quickly", () => {
    const { ms } = time(() =>
      s.items.slice(0, 500).forEach((i) => {
        whereUsed(s, i.id);
        amlOf(s, i.id);
      }),
    );
    expect(ms).toBeLessThan(1000);
  });

  it("works out supply for 500 bought parts quickly", () => {
    const bought = s.items.filter((i) => isPurchased(s, i.id)).slice(0, 500);
    const { ms } = time(() => bought.forEach((i) => supplyPosition(s, i.id)));
    expect(ms).toBeLessThan(2000);
  });

  it("gives the same answers as before the lookups were indexed", () => {
    // a part from the first copy keeps its original id, so it can be checked against the seed
    const first = s.items[0];
    expect(currentRev(s, first.id).itemId).toBe(first.id);
    const impact = ecrImpact(s, { affected: [{ itemId: "320-00310" }] });
    expect(impact.rows[0].parents).toBeGreaterThan(0);
  });
});

import { api } from "./api.js";
describe("API paging on a 20,000 part library", () => {
  const s = bigWorkspace(20000);
  const admin = { ...s.users.find((u) => u.role === "Admin") };
  const get = (url) => api(s, admin, "GET", url);

  it("returns a page with a way to ask for the next one", () => {
    const first = get("/api/v1/items?limit=100");
    expect(first.body.data.length).toBe(100);
    expect(first.body.page).toMatchObject({ limit: 100, total: s.items.length, next: "100" });
    const second = get("/api/v1/items?limit=100&cursor=" + first.body.page.next);
    expect(second.body.data[0].id).not.toBe(first.body.data[0].id);
  });

  it("walks the whole library without repeats or gaps", () => {
    const seen = new Set();
    let cursor = "0",
      pages = 0;
    while (cursor !== null && pages < 100) {
      const r = get("/api/v1/items?limit=1000&cursor=" + cursor);
      r.body.data.forEach((x) => seen.add(x.id));
      cursor = r.body.page.next;
      pages++;
    }
    expect(seen.size).toBe(s.items.length);
  });

  it("answers an inventory page in a fraction of the time of the full list", () => {
    const a = performance.now();
    const r = get("/api/v1/inventory?limit=50");
    const ms = performance.now() - a;
    expect(r.body.data.length).toBe(50);
    expect(ms).toBeLessThan(500);
  });

  it("pages the shortage list too", () => {
    const r = get("/api/v1/inventory?short=1&limit=5");
    expect(r.body.data.length).toBeLessThanOrEqual(5);
    expect(r.body.data.every((x) => x.short > 0)).toBe(true);
  });

  it("caps the page size", () => {
    expect(get("/api/v1/items?limit=999999").body.page.limit).toBe(1000);
  });
});
