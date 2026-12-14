import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { PGlite } from "@electric-sql/pglite";
import { controls } from "../../stewardship.mjs";
import { postgres, initialize } from "../../hosted.mjs";
import { buildSeed } from "../data/seed.js";
import { apply } from "./actions.js";



/**
 * One contract, two stores. The app talks to storage through read() and save(state);
 * the local team server (SQLite) and the hosted server (PostgreSQL) must behave the same.
 * Any new store has to pass this file before it can be used.
 */
const sqliteStore = () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY, body TEXT)");
  const c = controls(db, true);
  c.save(buildSeed(), "System", "Initial seed");
  return {
    name: "SQLite (team server)",
    read: async () => c.read(),
    save: async (s, who, note) => c.save(s, who, note),
    history: async () => c.verify().count,
    close: async () => db.close(),
  };
};
const postgresStore = async () => {
  const pg = new PGlite();
  await pg.waitReady;
  const adapter = {
    query: (sql, params) =>
      params ? pg.query(sql, params) : sql.includes("CREATE TABLE") ? pg.exec(sql) : pg.query(sql),
  };
  await initialize(adapter, buildSeed());
  const store = postgres(adapter);
  return {
    name: "PostgreSQL (hosted)",
    read: () => store.read(),
    save: (s, who, note) => store.save(s, who, note),
    history: async () => (await pg.query("SELECT * FROM boxy_events")).rows.length,
    close: () => pg.close(),
  };
};

const makers = [
  ["SQLite (team server)", async () => sqliteStore()],
  ["PostgreSQL (hosted)", postgresStore],
];

describe.each(makers)("storage contract: %s", (_name, make) => {
  let store;
  beforeAll(async () => {
    store = await make();
  }, 30000);
  afterAll(async () => {
    await store?.close();
  });

  it("returns exactly what was seeded", async () => {
    expect(await store.read()).toEqual(JSON.parse(JSON.stringify(buildSeed())));
  });

  it("saves a change made by a real action and reads it back", async () => {
    const s = await store.read();
    const done = apply({ ...s, currentUserId: "u3" }, "setBuildQty", {
      itemId: s.buildPlan[0].itemId,
      qty: 321,
    });
    expect(done.error).toBeUndefined();
    await store.save(done.state, "u3", "Build plan updated");
    const again = await store.read();
    expect(again.buildPlan[0].qty).toBe(321);
    expect(again.serial).toBe(done.state.serial);
  });

  it("rejects a stale save, so two people cannot overwrite each other", async () => {
    const s = await store.read();
    const a = apply({ ...s, currentUserId: "u3" }, "setBuildQty", { itemId: s.buildPlan[0].itemId, qty: 10 });
    const b = apply({ ...s, currentUserId: "u3" }, "setBuildQty", { itemId: s.buildPlan[0].itemId, qty: 20 });
    await store.save(a.state, "u3", "first");
    await expect(store.save(b.state, "u3", "second")).rejects.toThrow(/Stale/);
    expect((await store.read()).buildPlan[0].qty).toBe(10);
  });

  it("rejects a save that skips a version", async () => {
    const s = await store.read();
    await expect(store.save({ ...s, serial: s.serial + 5 }, "u3", "skip")).rejects.toThrow(/Stale/);
  });

  it("keeps a history entry for every accepted save and none for rejected ones", async () => {
    const before = await store.history();
    const s = await store.read();
    const done = apply({ ...s, currentUserId: "u3" }, "setBuildQty", { itemId: s.buildPlan[0].itemId, qty: 11 });
    await store.save(done.state, "u3", "history check");
    await expect(store.save(done.state, "u3", "again")).rejects.toThrow();
    expect(await store.history()).toBe(before + 1);
  });
});
