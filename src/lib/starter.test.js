import { describe, it, expect } from "vitest";
import { buildSeed } from "../data/seed.js";
import { buildManufacturing } from "../data/manufacturing.js";
import { declarations } from "./flow.js";
import { complianceGate, blockers, qualification, capaStage } from "./readiness.js";
import { apply } from "./actions.js";

describe("the starter workspace is not empty", () => {
  const s = buildSeed();
  const day = "2026-12-13";

  it("has a quality history, not just three open items", () => {
    const by = (t) => s.records.filter((r) => r.type === t);
    expect(by("NCR").length).toBeGreaterThanOrEqual(2);
    expect(by("CAPA").length).toBeGreaterThanOrEqual(2);
    expect(by("Complaint").length).toBeGreaterThanOrEqual(1);
    expect(by("Audit").length).toBeGreaterThanOrEqual(1);
    expect(s.records.filter((r) => ["NCR", "CAPA", "Complaint"].includes(r.type) && r.state === "Closed").length).toBeGreaterThanOrEqual(3);
  });

  it("has a finished CAPA that reads end to end", () => {
    const capa = s.records.find((r) => r.id === "CAPA-0002");
    expect(capa.state).toBe("Closed");
    expect(capa.effectiveness).toBe("Effective");
    expect(capa.reviewedBy).not.toBe(capa.owner); // an independent reviewer closed it
    expect(capaStage(capa)).toBe("Closed");
  });

  it("has a rating for every supplier", () => {
    for (const v of s.suppliers) expect(qualification(s, v.id, day)).not.toBe("Unreviewed");
  });

  it("has certificates, with a few real problems to look at", () => {
    const files = s.records.filter((r) => r.type === "Evidence");
    expect(files.length).toBeGreaterThanOrEqual(20);
    for (const r of files) {
      const f = s.files.find((x) => x.id === r.file);
      expect(f.data).toBeTruthy();
      expect(atob(f.data)).toContain("TRAINING ONLY");
    }
    const parts = [...new Set(files.map((r) => r.item))];
    const seen = new Set(["RoHS", "REACH"].flatMap((std) => declarations(s, parts, std, day).map((r) => r[5])));
    for (const status of ["Compliant", "Expired", "Review needed", "Non-compliant", "Missing"]) expect(seen).toContain(status);
  });

  it("does not hold up releases by default (no standard is enforced yet)", () => {
    const eco = s.changes.find((c) => c.type === "ECO");
    expect(complianceGate(s, eco).enforced).toBe(false);
  });

  it("gives the manufacturing demo only its own declarations", () => {
    const d = buildManufacturing();
    expect(d.records.filter((r) => r.type === "Evidence")).toHaveLength(150);
    expect(d.files.some((f) => String(f.id).startsWith("starter-"))).toBe(false);
  });
});

describe("the compliance gate on a change order", () => {
  const demo = buildManufacturing();
  const eco = demo.changes.find((c) => c.id === "ECO-0123");

  it("says before release what release will refuse", () => {
    const g = complianceGate(demo, eco);
    expect(g.enforced).toBe(true);
    expect(g.gaps.length).toBe(blockers(demo, eco).length);
    expect(g.gaps.length).toBeGreaterThan(0);
    expect(Object.keys(g.counts).length).toBeGreaterThan(0);
  });

  it("agrees with the release itself: gaps shown means release refused, and the reverse", () => {
    const refused = apply({ ...demo, currentUserId: "u5" }, "releaseChange", { changeId: "ECO-0123" });
    expect(refused.error).toMatch(/declarations/);
    const clean = { ...demo, releaseStandards: [] };
    expect(complianceGate(clean, eco).enforced).toBe(false);
  });

  it("groups gaps by part so a person can work through them", () => {
    const g = complianceGate(demo, eco);
    expect(g.parts.reduce((n, p) => n + p.rows.length, 0)).toBe(g.gaps.length);
    expect(new Set(g.parts.map((p) => p.part)).size).toBe(g.parts.length);
  });

  it("is quiet for a request, which cannot be released", () => {
    expect(complianceGate(demo, { type: "ECR", affected: [] }).enforced).toBe(false);
  });
});
