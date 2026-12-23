import { describe, it, expect } from "vitest";
import { buildSeed } from "../data/seed.js";
import { apply } from "./actions.js";
import { api } from "./api.js";
import { apiWrite, PEOPLE_ONLY } from "./apiWrite.js";
import { changeById, pendingRev, releasedRev } from "./rules.js";

const TOKEN = { id: "tok1", name: "MES", access: "write" };
const call = (s, method, path, body, { user = "u1", token = TOKEN, ...opts } = {}) =>
  apiWrite(s, s.users.find((u) => u.id === user), token, method, "/api/v1" + path, body, opts);
const act = (s, user, name, payload) => {
  const r = apply({ ...s, currentUserId: user }, name, payload);
  if (r.error) throw Error(r.error);
  return r;
};

describe("write API: what it can do", () => {
  it("takes a change from draft to review through the API alone", () => {
    let s = buildSeed();
    const made = call(s, "POST", "/changes", { type: "ECR", title: "Second source", reason: "Supply", items: ["320-00315"] });
    expect(made.status).toBe(201);
    const id = made.body.data.id;
    s = made.state;
    expect(changeById(s, id)).toMatchObject({ status: "Draft", createdBy: "Priya Raman", affected: [{ itemId: "320-00315" }] });
    s = call(s, "PATCH", "/changes/" + id, { priority: "High" }).state;
    s = call(s, "POST", "/changes/" + id + "/items", { item: "320-00320" }).state;
    s = call(s, "DELETE", "/changes/" + id + "/items/320-00315").state;
    expect(changeById(s, id)).toMatchObject({ priority: "High", affected: [{ itemId: "320-00320" }] });
    const sent = call(s, "POST", "/changes/" + id + "/submit");
    expect(sent.status).toBe(200);
    expect(changeById(sent.state, id).status).not.toBe("Draft");
  });

  it("does the same thing to the record as the screen does", () => {
    const s = buildSeed();
    const viaApi = call(s, "PUT", "/planning/inventory", { rows: [{ item: "320-00310", onHand: 5 }] }, { user: "u3" }).state;
    const viaScreen = act(s, "u3", "setStock", { itemId: "320-00310", patch: { onHand: 5 } }).state;
    expect(viaApi.stock).toEqual(viaScreen.stock);
    expect(viaApi.audit[0]).toMatchObject({ user: viaScreen.audit[0].user, action: viaScreen.audit[0].action, via: "API" });
    expect(viaApi.audit[0].detail).toContain("by API token MES");
  });

  it("edits a draft BOM and reads it back", () => {
    let s = buildSeed();
    const r = call(s, "POST", "/changes", { type: "ECO", title: "Trial", reason: "Quality", items: ["200-00021"] });
    expect(r.body.error).toBeUndefined();
    s = r.state;
    const id = pendingRev(s, "200-00021").id;
    const part = s.bomLines.find((l) => l.parentRevId === id).childItemId;
    const done = call(s, "PATCH", "/items/200-00021/bom/" + part, { qty: 9 });
    expect(done.body.data.bom.find((l) => l.part === part).qty).toBe(9);
    expect(s.bomLines.filter((l) => l.parentRevId === releasedRev(s, "200-00021").id)).toEqual(
      done.state.bomLines.filter((l) => l.parentRevId === releasedRev(s, "200-00021").id),
    );
  });

  it("saves many rows as one step, or none of them", () => {
    const s = buildSeed();
    const ok = call(s, "PUT", "/planning/inventory", { rows: [{ item: "320-00310", onHand: 1 }, { item: "320-00320", onHand: 2 }] }, { user: "u3" });
    expect(ok.state.serial).toBe((s.serial || 0) + 1);
    const bad = call(s, "PUT", "/planning/inventory", { rows: [{ item: "320-00310", onHand: 1 }, { item: "nope", onHand: 2 }] }, { user: "u3" });
    expect(bad).toMatchObject({ status: 404, body: { error: "Row 2: Item nope not found." } });
    expect(bad.state).toBeUndefined();
  });

  it("sets the build plan and raises a purchase request", () => {
    const s = buildSeed();
    const d = call(s, "PUT", "/planning/demand", { rows: [{ item: "100-00010", quantity: 75, date: "2027-04-01" }] }, { user: "u3" });
    expect(d.body.error).toBeUndefined();
    expect(d.state.buildPlan.find((b) => b.itemId === "100-00010")).toMatchObject({ qty: 75, date: "2027-04-01" });
    const p = call(s, "POST", "/purchase-requests", { item: "320-00310", qty: 1600 }, { user: "u3" });
    expect(p.status).toBe(201);
    expect(p.state.requisitions.at(0)).toMatchObject({ item: "320-00310", qty: 1600 });
  });
});

describe("write API: what it refuses", () => {
  it("never lets a token approve, sign or release, even an Admin's", () => {
    const s = buildSeed();
    for (const step of PEOPLE_ONLY)
      for (const user of ["u1", "u2", "u5"]) {
        const r = call(s, "POST", "/changes/ECO-0006/" + step, {}, { user });
        expect(r.status).toBe(403);
        expect(r.state).toBeUndefined();
      }
  });

  it("has no address that reaches approve, release, permissions, tokens or users", () => {
    const s = buildSeed();
    for (const [m, p] of [["PATCH", "/changes/ECO-0006"], ["PUT", "/changes/ECO-0006"]])
      for (const body of [{ status: "Released" }, { approvals: [] }, { agentDraft: "x" }]) expect(call(s, m, p, body, { user: "u5" }).state).toBeUndefined();
    for (const p of ["/users", "/tokens", "/access", "/operation", "/agent/accept"]) expect(call(s, "POST", p, {}, { user: "u5" }).status).toBe(404);
  });

  it("refuses a read token, an old token with no access field, and a Viewer", () => {
    const s = buildSeed();
    const body = { type: "ECR", title: "x", reason: "Supply" };
    expect(call(s, "POST", "/changes", body, { token: { ...TOKEN, access: "read" } }).status).toBe(403);
    expect(call(s, "POST", "/changes", body, { token: { id: "t", name: "old" } }).status).toBe(403);
    expect(call(s, "POST", "/changes", body, { user: "u6" }).status).toBe(403);
    const r = apply({ ...s, currentUserId: "u5" }, "operation", { kind: "apiToken", fields: { name: "t", userId: "u6", access: "write", hash: "a".repeat(64) } });
    expect(r.error).toMatch(/Viewer/);
  });

  it("gives the screen's own reason when a rule refuses", () => {
    const s = buildSeed();
    const screen = apply({ ...s, currentUserId: "u4" }, "setStock", { itemId: "320-00310", patch: { onHand: 5 } });
    const r = call(s, "PUT", "/planning/inventory", { rows: [{ item: "320-00310", onHand: 5 }] }, { user: "u4" });
    expect(screen.error).toBeTruthy();
    expect(r).toMatchObject({ status: 422, body: { error: "Row 1: " + screen.error } });
  });

  it("keeps released revisions locked", () => {
    const r = call(buildSeed(), "PATCH", "/items/200-00022", { cost: 1 });
    expect(r.status).toBe(409);
  });

  it("hides and protects restricted products", () => {
    const s = buildSeed();
    s.access = { levels: {}, restricted: { "320-00315": ["u5"] } };
    expect(call(s, "POST", "/changes", { type: "ECR", title: "x", reason: "Supply", items: ["320-00315"] }).status).toBe(403);
    expect(call(s, "PUT", "/planning/inventory", { rows: [{ item: "320-00315", onHand: 1 }] }, { user: "u3" }).status).toBe(403);
  });

  it("refuses unknown fields, wrong types and bad dates with a clear reason", () => {
    const s = buildSeed();
    const base = { type: "ECR", title: "x", reason: "Supply" };
    for (const body of [{ ...base, status: "Released" }, { ...base, title: 5 }, { ...base, reason: "Because" }, { ...base, effectiveDate: "2027-02-31" }, { ...base, items: "a" }, [], null, undefined, { type: "ECR" }])
      expect(call(s, "POST", "/changes", body).status).toBe(400);
    expect(call(s, "PUT", "/planning/inventory", { rows: [{ item: "320-00310", onHand: -1 }] }, { user: "u3" }).status).toBe(400);
  });
});

describe("write API: safe to retry", () => {
  const body = { type: "ECR", title: "Once", reason: "Supply" };
  it("does the work once for one Idempotency-Key", () => {
    const s = buildSeed();
    const one = call(s, "POST", "/changes", body, { key: "order-0001" });
    const two = call(one.state, "POST", "/changes", body, { key: "order-0001" });
    expect(two).toMatchObject({ status: 201, body: { replayed: true, data: { id: one.body.data.id } } });
    expect(two.state).toBeUndefined();
    expect(call(one.state, "POST", "/changes", { ...body, title: "Other" }, { key: "order-0001" }).status).toBe(422);
    expect(call(one.state, "POST", "/changes", body, { key: "order-0001", token: { ...TOKEN, id: "tok2" } }).state).toBeTruthy();
  });

  it("refuses when the record moved since it was read", () => {
    const s = { ...buildSeed(), serial: 12 };
    expect(call(s, "POST", "/changes", body, { ifMatch: '"11"' })).toMatchObject({ status: 412, body: { serial: 12 } });
    expect(call(s, "POST", "/changes", body, { ifMatch: '"12"' }).status).toBe(201);
  });

  it("checks without saving on ?dryRun=1", () => {
    const s = buildSeed(),
      before = JSON.stringify(s);
    const r = call(s, "POST", "/changes?dryRun=1", body);
    expect(r).toMatchObject({ status: 200, body: { dryRun: true } });
    expect(r.state).toBeUndefined();
    expect(JSON.stringify(s)).toBe(before);
  });

  it("does not change what a plain read answers", () => {
    const s = buildSeed();
    expect(api(s, s.users[0], "POST", "/api/v1/changes").status).toBe(405);
    expect(api(s, s.users[0], "GET", "/api/v1").body.data.routes.some((r) => r.route.startsWith("PUT "))).toBe(true);
  });
});
