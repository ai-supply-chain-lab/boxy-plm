import { it, expect } from "vitest";
import { buildSeed } from "../data/seed.js";
import { apply } from "./actions.js";
import { level, redact } from "./access.js";
import { downloadFor } from "./sharing.js";
import { baseRecord, mayApply } from "./concurrency.js";
import { releaseHealth } from "./syncHealth.js";
const seed = () => ({ ...buildSeed(), currentUserId: "u5" });
it("limits a single account without expanding role permissions", () => {
  const s = seed();
  const limit = (s, cap, level) =>
    apply(s, "operation", {
      kind: "access",
      fields: { userId: "u1", cap, level },
    }).state;
  const user = s.users.find((x) => x.id === "u1");
  s.erpCosts = { part: 20 };
  const restricted = limit(s, "costs", "none");
  expect(level(restricted, user, "costs")).toBe("none");
  expect(redact(restricted, user).erpCosts).toEqual({});
  expect(level(limit(s, "finance", "yes"), user, "finance")).toBe("no");
  expect(level(limit(restricted, "costs", "inherit"), user, "costs")).toBe(
    "full",
  );
});
it("enforces supplier, expiry, version, product visibility, closure and revocation", () => {
  const s = seed(),
    rev = s.revisions.find((x) => x.status === "Released");
  const r = {
    id: "R1",
    item: rev.itemId,
    supplier: "V1",
    type: "Request",
    state: "Open",
  };
  s.records = [r];
  s.files = [
    { id: "f0", data: "YQ==", ownerType: "revision", ownerId: rev.id },
  ];
  const share = (s, fields) =>
    apply(s, "operation", { kind: "shareFile", id: r.id, fields });
  const granted = share(s, { file: "f0", days: 1 }).state;
  expect(downloadFor(granted, r, "V1").id).toBe("f0");
  expect(downloadFor(granted, r, "V2")).toBeUndefined();
  expect(downloadFor(granted, { ...r, state: "Closed" }, "V1")).toBeUndefined();
  expect(downloadFor(granted, r, "V1", Date.now() + 90000000)).toBeUndefined();
  expect(
    downloadFor(
      { ...granted, access: { restricted: { [r.item]: [] } } },
      r,
      "V1",
    ),
  ).toBeUndefined();
  expect(
    downloadFor(share(granted, { revoke: true }).state, r, "V1"),
  ).toBeUndefined();
  granted.files[0].supersededBy = "f1";
  expect(downloadFor(granted, r, "V1")).toBeUndefined();
});
it("rejects stale edits on the same row and accepts independent quantities", () => {
  const s = seed(),
    [itemId, b] = Object.keys(s.stock),
    name = "setStock",
    payload = { itemId, patch: { onHand: 39 } };
  const p = {
    serial: s.serial || 0,
    name,
    payload,
    baseRecord: baseRecord(s, name, payload),
  };
  s.serial = p.serial + 1;
  s.stock[b].onHand++;
  expect(mayApply(s, p)).toBe(true);
  s.stock[itemId].onHand++;
  expect(mayApply(s, p)).toBe(false);
  expect(mayApply(s, { ...p, name: "releaseChange" })).toBe(false);
});
it("moves a rule without deleting or re-creating it", () => {
  const s = seed();
  s.routes = [{ id: "a" }, { id: "b" }];
  const reorder = (s) =>
    apply(s, "operation", {
      kind: "moveRoute",
      id: "b",
      fields: { direction: -1 },
    });
  expect(reorder(s).state.routes.map((x) => x.id)).toEqual(["b", "a"]);
  expect(reorder({ ...s, currentUserId: "u1" }).error).toMatch(/Admin/);
});
it("keeps simulated orders out of verified deliveries", () => {
  const s = seed();
  s.changes.find((c) => c.status === "Released").receipt = {
    status: "Simulation matched",
  };
  expect(releaseHealth(s)[0].state).toBe("waiting");
});
