import { describe, it, expect } from "vitest";
import { feedHealth, releaseHealth, retryWait, syncSummary } from "./syncHealth.js";

const NOW = Date.parse("2026-12-13T12:00:00Z");
const minsAgo = (m) => new Date(NOW - m * 60000).toISOString();
const eco = (id, extra = {}) => ({ id, title: id + " title", type: "ECO", status: "Released", ...extra });

describe("feed freshness", () => {
  it("is ok when recent, stale after an hour, failing after four", () => {
    const f = (m) => feedHealth({ erp: { enabled: true, ok: true, lastSync: minsAgo(m) } }, NOW)[0];
    expect(f(5).state).toBe("ok");
    expect(f(90).state).toBe("stale");
    expect(f(300).state).toBe("failing");
    expect(f(5).text).toMatch(/5 min ago/);
  });
  it("says so when a feed is not connected", () => {
    expect(feedHealth({}, NOW).every((x) => x.state === "off")).toBe(true);
  });
  it("shows a failed last sync as failing even if it was recent", () => {
    const f = feedHealth({ digikey: { enabled: true, ok: false, detail: "Rate limited", lastSync: minsAgo(1) } }, NOW)[1];
    expect(f.state).toBe("failing");
    expect(f.text).toBe("Rate limited");
  });
});

describe("retry waits", () => {
  it("doubles from 30 seconds and stops at an hour", () => {
    expect([1, 2, 3, 4].map(retryWait)).toEqual([30000, 60000, 120000, 240000]);
    expect(retryWait(20)).toBe(3600000);
  });
});

describe("release health", () => {
  it("classifies each way a release can stand", () => {
    const s = {
      changes: [
        eco("ECO-1"),
        eco("ECO-2", { receipt: { status: "Gateway matched", at: minsAgo(30) } }),
        eco("ECO-3", { receipt: { status: "Gateway failed", detail: "Delivery unconfirmed. Check ERP.", at: minsAgo(10) } }),
        eco("ECO-4", { receipt: { status: "Gateway failed", detail: "Unit missing on 2 rows", at: minsAgo(0) } }),
        eco("ECO-5", { receipt: { status: "Gateway matched", at: minsAgo(30) }, readback: { count: 3 } }),
        { id: "ECR-9", type: "ECR", status: "Released" },
        eco("ECO-6", { status: "Draft" }),
      ],
    };
    const by = Object.fromEntries(releaseHealth(s, NOW).map((r) => [r.id, r.state]));
    expect(by).toEqual({ "ECO-1": "waiting", "ECO-2": "ok", "ECO-3": "unconfirmed", "ECO-4": "failed", "ECO-5": "differences" });
  });
  it("holds a failed release back until the wait is over", () => {
    const s = { changes: [eco("ECO-4", { receipt: { status: "Gateway failed", detail: "Bad unit", at: minsAgo(0) } })] };
    expect(releaseHealth(s, NOW)[0].retryInSeconds).toBe(30);
    const later = releaseHealth(s, NOW + 40000)[0];
    expect(later.retryInSeconds).toBeUndefined();
  });
});

describe("summary", () => {
  it("puts the most dangerous item first and calls it a problem", () => {
    const s = { changes: [eco("A", { receipt: { status: "Gateway matched", at: minsAgo(1) } }), eco("B"), eco("C", { receipt: { status: "Gateway failed", detail: "Delivery unconfirmed", at: minsAgo(1) } })] };
    const r = syncSummary(s, {}, NOW);
    expect(r.overall).toBe("problem");
    expect(r.releases.map((x) => x.id)).toEqual(["C", "B", "A"]);
    expect(r.counts).toEqual({ total: 3, ok: 1 });
  });
  it("is ok when everything matches and nothing is overdue", () => {
    const s = { changes: [eco("A", { receipt: { status: "Gateway matched", at: minsAgo(1) } })] };
    expect(syncSummary(s, { erp: { enabled: true, ok: true, lastSync: minsAgo(2) } }, NOW).overall).toBe("ok");
  });
});
