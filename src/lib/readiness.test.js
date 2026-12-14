import { it, expect } from "vitest";
import { apply } from "./actions.js";
import { buildSeed } from "../data/seed.js";
import {
  blockers,
  executive,
  stress,
  capaStage,
  qualification,
  replyRate,
} from "./readiness.js";
import { translate, fieldMap } from "./erpMapping.js";
import { active, idleWindow } from "./sessionPolicy.js";
import { parseBomCsv, currentRev, bomOf } from "./rules.js";
import { redact } from "./access.js";
import { deadlines } from "./followup.js";
const op = (s, who, kind, fields, id) =>
  apply({ ...s, currentUserId: who }, "operation", { kind, id, fields });
it("blocks unresolved CAPAs even with investigation text", () => {
  const s = buildSeed();
  const fields = {
    title: "Check",
    type: "CAPA",
    owner: "Marco",
    item: "320-00310",
    state: "Open",
    due: "2025-12-30",
    fix: "sort",
    verify: "test",
    cause: "lot",
    prevent: "inspect",
    checkDue: "2025-04-01",
  };
  const a = op(s, "u1", "record", fields);
  const r = a.state.records[0];
  expect(capaStage(r)).toBe("Containment");
  expect(deadlines(a.state).some((x) => x.kind === "Effectiveness check")).toBe(
    true,
  );
  expect(
    op(a.state, "u4", "record", { ...r, state: "Closed" }, r.id).error,
  ).toMatch(/Containment/);
  expect(
    capaStage({
      ...r,
      analysisMethod: "5 Whys",
      implemented: "2025-03-01",
      containment: "hold",
      effectiveness: "Ineffective",
    }),
  ).toBe("Rework");
});
it("applies release gates on purchased leaves only and refuses non-admin edits", () => {
  const s = buildSeed(),
    fields = { standards: ["RoHS"] };
  expect(op(s, "u1", "releaseStandards", fields).error).toBeTruthy();
  const a = op(s, "u5", "releaseStandards", fields).state;
  const c = { id: "new", type: "ECO", affected: [{ itemId: "700-00500" }] };
  expect(blockers(s, c)).toEqual([]);
  expect([...new Set(blockers(a, c).map((row) => row[2]))]).toEqual([
    "700-00500",
  ]);
  const eco = a.changes.find((x) => x.type === "ECO");
  eco.affected = c.affected;
  expect(apply(a, "releaseChange", { changeId: eco.id }).error).toMatch(
    /declarations/,
  );
});
it("requires independent supplier approval and expires it", () => {
  const s = buildSeed(),
    supplier = s.suppliers[0].id;
  const a = op(s, "u5", "record", {
    type: "Qualification",
    title: "Review",
    supplier,
    owner: "u1",
    state: "Open",
    rating: 90,
    result: "Approved",
    notes: "Pass",
    due: "2099-01-01",
  });
  const r = a.state.records[0];
  expect(
    op(a.state, "u5", "record", { ...r, state: "Closed" }, r.id).error,
  ).toMatch(/independent/);
  const b = op(a.state, "u4", "record", { ...r, state: "Closed" }, r.id);
  expect(qualification(b.state, supplier)).toBe("Approved");
  expect(qualification(b.state, supplier, "2099-01-02")).toBe("Expired");
  expect(
    replyRate(
      [
        { type: "Request", due: "2026-01-01", ack: "2025-12-29" },
        { type: "Request", due: "2026-01-02" },
      ],
      "2026-02-01",
    ),
  ).toMatch(/^50%/);
});
it("keeps supplier files out of unauthorized views", () => {
  const s = buildSeed();
  s.files.push({ id: "uploaded", ownerType: "supplier", data: "sample" });
  expect(
    redact(
      s,
      s.users.find((x) => x.id === "u1"),
    ).files.some((x) => x.id === "uploaded"),
  ).toBe(false);
  expect(
    redact(
      s,
      s.users.find((x) => x.id === "u4"),
    ).files.some((x) => x.id === "uploaded"),
  ).toBe(true);
});
it("maps CAD revisions and requires an explicit row decision", () => {
  const a = apply({ ...buildSeed(), currentUserId: "u1" }, "createEcoFromEcr", {
    ecrId: "ECR-0012",
  }).state;
  const rev = a.revisions.find(
    (x) => x.ecoId === "ECO-0007" && bomOf(a, x.id).length,
  );
  const id = bomOf(a, rev.id)[0].childItemId;
  const lines = parseBomCsv(a, "Part,Rev,Qty\n" + id + ",Z999,5").lines;
  expect(lines[0].cadRevision).toBe("Z999");
  const run = () =>
    apply(a, "importLines", { revId: rev.id, lines, merge: true });
  expect(run().error).toMatch(/conflict/);
  lines[0].useRevision = currentRev(a, id).rev;
  expect(run().error).toBeFalsy();
  a.access = { limits: { u1: { cad: "no" } } };
  expect(run().error).toMatch(/permission/);
});
it("maps partner names both ways and blocks collisions", () => {
  const env = {
    ERP_FIELD_MAP: JSON.stringify({
      part: "sku",
      onHand: "available",
      order: "change",
      items: "assemblies",
    }),
  };
  const data = { order: "A", items: [{ lines: [{ part: "P", onHand: 10 }] }] };
  const mapped = translate(data, env);
  expect(mapped.assemblies[0].lines[0].sku).toBe("P");
  expect(translate(mapped, env, true)).toEqual(data);
  expect(() => fieldMap({ ERP_FIELD_MAP: '{"part":"order"}' })).toThrow();
  expect(() => translate({ sku: "A", part: "B" }, env, true)).toThrow();
});
it("enforces idle and absolute session limits", () => {
  const ms = idleWindow("15");
  expect(active({ expires: ms * 3, lastSeen: 1 }, ms, ms)).toBe(true);
  expect(active({ expires: ms * 3, lastSeen: 1 }, ms, ms + 1)).toBe(false);
  expect(active({ expires: ms, lastSeen: 10 }, ms, ms)).toBe(false);
  expect(() => idleWindow(0)).toThrow();
});
it("isolates delayed-receipt scenarios from the saved plan", () => {
  const rows = [
    {
      id: "A",
      lead: 1,
      net: 0,
      onHand: 0,
      byProduct: [{ need: 10, date: "2026-12-10" }],
      timeline: [{ received: 10, date: "2026-12-10" }],
    },
  ];
  expect(stress(rows, 0, 0)).toEqual([]);
  expect(stress(rows, 7, 10)[0].extra).toBe(11);
  expect(rows[0].net).toBe(0);
  const out = executive(
    { changes: [] },
    [{ net: 10, orderBy: "2026-12-12" }],
    "2026-12-01",
  );
  expect(out.windows.map((x) => x.count)).toEqual([0, 1, 1]);
});
