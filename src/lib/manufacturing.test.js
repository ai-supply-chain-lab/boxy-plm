import { it, expect, vi } from "vitest";
import { buildManufacturing } from "../data/manufacturing.js";
import { buildSeed } from "../data/seed.js";
import { apply } from "./actions.js";
import { qualification, blockers, capaStage } from "./readiness.js";
import {
  bomOf,
  changeById,
  currentRev,
  releasedRev,
  supplyPosition,
  parseBomCsv,
} from "./rules.js";
import { redact } from "./access.js";
const s = buildManufacturing();
it("isolates a deterministic demo with unique identifiers and connected BOMs", () => {
  expect(buildSeed().items.length).toBe(41);
  expect(s.items).toHaveLength(545);
  expect(s.changes).toHaveLength(100);
  expect(JSON.stringify(s).length).toBeLessThan(2100000);
  for (const table of [
    "items",
    "revisions",
    "bomLines",
    "changes",
    "suppliers",
    "files",
    "records",
    "audit",
    "priceHistory",
    "avl",
    "aml",
  ])
    expect(new Set(s[table].map((x) => x.id)).size, table).toBe(
      s[table].length,
    );
  const parts = new Set(s.items.map((x) => x.id)),
    revs = new Set(s.revisions.map((x) => x.id));
  expect(
    s.bomLines.every(
      (x) => parts.has(x.childItemId) && revs.has(x.parentRevId),
    ),
  ).toBe(true);
  expect(s.items.every((x) => currentRev(s, x.id))).toBe(true);
  expect(
    s.buildPlan
      .slice(4)
      .every((x) => bomOf(s, currentRev(s, x.itemId).id).length === 20),
  ).toBe(true);
  expect(
    s.aml.slice(33).every((x) => supplyPosition(s, x.itemId).gross > 0),
  ).toBe(true);
  expect(s.aml.slice(33).some((x) => supplyPosition(s, x.itemId).net > 0)).toBe(
    true,
  );
});
it("links 150 declarations to actual approved offers and distinct synthetic PDF files", () => {
  const docs = s.records.filter((x) => x.type === "Evidence");
  expect(docs).toHaveLength(150);
  for (const x of docs) {
    expect(s.aml.some((a) => a.itemId === x.item && a.mfrPartId === x.mp)).toBe(
      true,
    );
    expect(
      s.avl.some((v) => v.mfrPartId === x.mp && v.supplierId === x.supplier),
    ).toBe(true);
    const file = s.files.find((f) => f.id === x.file);
    const raw = atob(file.data);
    expect(raw).toContain(x.certificate);
    expect(raw).toContain("SYNTHETIC SAMPLE");
    expect(
      raw.slice(
        +raw.split("startxref\n")[1].split("\n")[0],
        +raw.split("startxref\n")[1].split("\n")[0] + 4,
      ),
    ).toBe("xref");
  }
});
it("reconciles 12 months of receipts to current stock and keeps prices private", () => {
  expect(s.demo.ledger).toHaveLength(600);
  expect(s.suppliers).toHaveLength(25);
  for (const supplier of s.suppliers) {
    expect(qualification(s, supplier.id, s.demo.asOf)).not.toBe("Unreviewed");
    expect(
      s.demo.ledger.filter((x) => x.supplier === supplier.id),
    ).toHaveLength(24);
  }
  for (const item of new Set(s.demo.ledger.map((x) => x.item))) {
    const rows = s.demo.ledger.filter((x) => x.item === item);
    expect(new Set(rows.map((r) => r.arrived.slice(0, 7))).size).toBe(12);
    rows.forEach((r, i) => {
      expect(r.opening + r.received - r.used).toBe(r.closing);
      if (i) expect(r.opening).toBe(rows[i - 1].closing);
    });
    expect(rows[11].closing).toBe(s.stock[item].onHand);
  }
  expect(
    redact(
      s,
      s.users.find((u) => u.id === "u6"),
    ).demo.ledger.every((r) => r.unit === undefined),
  ).toBe(true);
});
it("links 50 investigations to receipts, root causes and effectiveness history", () => {
  const cases = s.records.filter((x) =>
    /^(CAPA|8D|SCAR|Complaint|Audit)-S/.test(x.id),
  );
  expect(cases).toHaveLength(50);
  for (const x of cases) {
    expect(
      s.demo.ledger.some(
        (l) =>
          x.notes.includes(l.po) &&
          l.item === x.item &&
          l.supplier === x.supplier,
      ),
    ).toBe(true);
    if (x.linkedCapa)
      expect(cases.find((y) => y.id === x.linkedCapa).item).toBe(x.item);
  }
  expect(capaStage(cases.find((x) => x.id === "CAPA-S08"))).toBe("Rework");
});
it("reconciles revision conflicts in the demo without mutating released revisions", () => {
  const c = changeById(s, "ECO-0119");
  const r = s.revisions.find((x) => x.ecoId === c.id);
  const { lines } = parseBomCsv(
    s,
    "Part Number,Revision,Quantity,Designator\n330-08001,B,2,J2",
  );
  const run = () =>
    apply({ ...s, currentUserId: "u1" }, "importLines", {
      revId: r.id,
      lines,
      merge: true,
    });
  expect(run().error).toMatch(/conflict/);
  lines[0].useRevision = "A";
  expect(run().error).toBeFalsy();
});
it.each(["ECO-0119", "ECO-0123"])(
  "runs %s through approval and enforces release evidence",
  (changeId) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T12:00:00Z"));
    try {
      let state = s;
      function step(currentUserId, name, payload) {
        const result = apply({ ...state, currentUserId }, name, payload);
        expect(result.error).toBeFalsy();
        state = result.state;
      }
      step("u1", "submitChange", { changeId });
      for (const [u, role] of [
        ["u2", "Engineering"],
        ["u3", "Supply Chain"],
        ["u4", "Quality"],
      ])
        step(u, "decide", {
          changeId,
          role,
          decision: "Approved",
          comment: "Reviewed",
        });
      step("u3", "operation", {
        kind: "financeSign",
        id: changeId,
        fields: { note: "Use up existing stock." },
      });
      const gap = blockers(state, changeById(state, changeId));
      if (changeId === "ECO-0119") {
        expect(gap).toHaveLength(0);
        step("u1", "releaseChange", { changeId });
        expect(releasedRev(state, "200-08000").rev).toBe("E");
        // released today, but production switches on the effective date
        expect(currentRev(state, "200-08000").rev).toBe("D");
      } else {
        expect(gap.length).toBeGreaterThan(0);
        expect(
          apply({ ...state, currentUserId: "u1" }, "releaseChange", {
            changeId,
          }).error,
        ).toMatch(/declarations/);
      }
    } finally {
      vi.useRealTimers();
    }
  },
);
