import { describe, it, expect, afterEach } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { controls } from "../../stewardship.mjs";
import { partsConfig, partsToAsk, fetchParts, scheduleParts } from "../../partsdata.mjs";
import { createProvider, SANDBOX_MAP } from "../../partsdata-sandbox.mjs";
import { buildSeed } from "../data/seed.js";
import { apply } from "./actions.js";

const open = [];
afterEach(() => open.splice(0).forEach((x) => x.close()));
const start = async (options) => {
  const p = createProvider(buildSeed(), options);
  await new Promise((r) => p.server.listen(0, "127.0.0.1", r));
  open.push(p.server);
  const env = { PARTS_DATA_GATEWAY: "http://127.0.0.1:" + p.server.address().port, PARTS_DATA_TOKEN: "sandbox", PARTS_DATA_NAME: "Stand-in", PARTS_DATA_MAP: JSON.stringify(SANDBOX_MAP) };
  return { ...p, env };
};
const db = () => {
  const d = new DatabaseSync(":memory:");
  d.exec("CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY, body TEXT)");
  const c = controls(d, true);
  c.save(buildSeed(), "System", "Initial seed");
  open.push(d);
  return c;
};

describe("the connector against the stand-in provider, over real HTTP and a real store", () => {
  it("turns the provider's notice into a saved draft ECR with quantity and cost", async () => {
    const { env, box } = await start(), store = db(), events = [];
    const live = scheduleParts(store.read, store.save, env, (e) => events.push(e));
    const r = await live.refresh();
    expect(r).toMatchObject({ ok: true, enabled: true });
    const s = store.read(), c = s.changes[0];
    expect(c).toMatchObject({ type: "ECR", status: "Draft", createdBy: "Parts data feed" });
    expect(c.notice.lines[0].buy).toBeGreaterThan(0);
    expect(c.notice.cash).toBeGreaterThan(0);
    expect(Object.keys(s.partsData.facts).length).toBe(33);
    expect(box.calls.length).toBe(2); // 33 parts in pages of 25
    expect(s.users.some((u) => u.id === "service-parts")).toBe(false);
    expect(s.currentUserId).toBe("u3");
    expect(events[0]).toMatchObject({ source: "parts", ok: true });
    // second run asks only for recent notices and drafts nothing twice
    await live.refresh();
    expect(box.calls[2].since).toMatch(/^\d{4}-/);
    expect(store.read().changes.filter((x) => x.notice)).toHaveLength(1);
  });
  it("retries a busy provider, then succeeds", async () => {
    const { env, box } = await start(), store = db();
    box.fail = 2;
    expect((await scheduleParts(store.read, store.save, env).refresh()).ok).toBe(true);
  });
  it("saves nothing when a call fails, and says why", async () => {
    const { env, box } = await start(), store = db(), serial = store.read().serial;
    box.fail = 9;
    expect(await scheduleParts(store.read, store.save, env).refresh()).toMatchObject({ ok: false, detail: expect.stringContaining("503") });
    expect(await scheduleParts(store.read, store.save, { ...env, PARTS_DATA_TOKEN: "wrong" }).refresh()).toMatchObject({ ok: false, detail: expect.stringContaining("refused the key") });
    expect(store.read().serial).toBe(serial);
  });
  it("starts again from the newest version when someone saves in between", async () => {
    const { env } = await start(), store = db();
    let raced = false;
    const save = (...a) => {
      if (!raced) {
        raced = true;
        const r = apply(store.read(), "setBuildQty", { itemId: "200-00022", qty: 777 });
        store.save(r.state, "u3", "edit");
      }
      return store.save(...a);
    };
    expect((await scheduleParts(store.read, save, env).refresh()).ok).toBe(true);
    const s = store.read();
    expect(s.buildPlan.find((b) => b.itemId === "200-00022").qty).toBe(777);
    expect(s.changes.filter((c) => c.notice)).toHaveLength(1);
  });
  it("asks for the whole history of a part added since the last run", async () => {
    const { env, box } = await start(), store = db();
    const live = scheduleParts(store.read, store.save, env);
    await live.refresh();
    const s = store.read();
    s.mfrParts.push({ id: "mpNew", mfrId: s.mfrParts[0].mfrId, mpn: "NEW-1", lifecycle: "Active", rohs: "Unknown", reach: "Unknown" });
    s.aml.push({ id: "aNew", itemId: "320-00310", mfrPartId: "mpNew", preference: "Alternate" });
    box.calls.length = 0;
    await fetchParts(s, partsConfig(env));
    const call = box.calls.find((c) => c.parts.some((p) => p.mpn === "NEW-1"));
    expect(call.since).toBeUndefined();
    expect(call.parts).toHaveLength(1);
    expect(box.calls[0].since).toMatch(/^\d{4}-/);
  });
  it("never sends a restricted part outside", async () => {
    const { env, box } = await start(), s = buildSeed();
    s.access = { levels: {}, restricted: { "300-00101": [] } };
    expect(partsToAsk(s).held).toBe(1);
    await fetchParts(s, partsConfig(env));
    expect(JSON.stringify(box.calls)).not.toContain("NBP-HC-FCBGA-B");
  });
  it("sends part numbers and maker names only", async () => {
    const { env, box } = await start();
    await fetchParts(buildSeed(), partsConfig(env));
    expect([...new Set(box.calls[0].parts.flatMap(Object.keys))].sort()).toEqual(["manufacturer", "mpn"]);
  });
});

describe("settings", () => {
  const ok = { PARTS_DATA_GATEWAY: "https://parts.example/api", PARTS_DATA_TOKEN: "t" };
  it("is off without an address", () => expect(partsConfig({})).toBeNull());
  it.each([
    [{ PARTS_DATA_GATEWAY: "http://parts.example" }, /https/],
    [{ PARTS_DATA_GATEWAY: "https://a:b@parts.example" }, /TOKEN/],
    [{ PARTS_DATA_TOKEN: "" }, /missing/],
    [{ PARTS_DATA_MAP: "{" }, /JSON/],
    [{ PARTS_DATA_INTERVAL_HOURS: "0.5" }, /whole number/],
  ])("refuses %j", (x, why) => expect(() => partsConfig({ ...ok, ...x })).toThrow(why));
});
