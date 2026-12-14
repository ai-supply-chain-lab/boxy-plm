import { proof } from "./proof.mjs";
import { PGlite } from "@electric-sql/pglite";
import { postgres, initialize, identity } from "./hosted.mjs";
import { inventoryPreview, connectorEndpoint } from "./erp.mjs";
import { buildSeed } from "./src/data/seed.js";
import { packet } from "./src/lib/rules.js";
import { comparePacket } from "./src/lib/exchange.js";
import { readFileSync } from "node:fs";

import assert from "node:assert/strict";
const db = new PGlite(),
  s = buildSeed();
await db.waitReady;
const adapter = {
  query: (sql, params) =>
    params
      ? db.query(sql, params)
      : sql.includes("CREATE TABLE")
        ? db.exec(sql)
        : db.query(sql),
};
try {
  await initialize(adapter, s, [{ seq: 1, event: "baseline", digest: "hash" }]);
  const store = postgres(adapter),
    next = await store.read();
  assert.deepEqual(next, JSON.parse(JSON.stringify(s)));
  next.serial = (next.serial || 0) + 1;
  const stockId = Object.keys(next.stock)[0];
  next.stock[stockId].onHand++;
  await store.save(next);
  assert.equal(
    (
      await db.query("SELECT id FROM boxy_records WHERE version=$1", [
        next.serial,
      ])
    ).rows.length,
    1,
  );
  assert.equal(
    (await store.read()).stock[stockId].onHand,
    next.stock[stockId].onHand,
  );
  await assert.rejects(store.save(next), /Stale/);
  await assert.rejects(initialize(adapter, s));
  assert.equal((await store.read()).serial, next.serial);
  assert.equal((await db.query("SELECT * FROM boxy_events")).rows.length, 2);
  await proof(store);
  await db.query("BEGIN")
  await db.query("UPDATE boxy_events SET actor='modified' WHERE serial=(SELECT min(serial) FROM boxy_events)")
  await db.query("COMMIT")
  await assert.rejects(store.read(),/Audit history mismatch/)
  await db.query("UPDATE boxy_events SET actor='system' WHERE serial=(SELECT min(serial) FROM boxy_events)")
  const old = await store.read();
  await db.query("UPDATE boxy_workspace SET body=$1", [JSON.stringify(old)]);
  await db.query("DROP TABLE boxy_records");
  assert.deepEqual(await store.read(), old);
  old.serial++;
  await store.save(old);
  assert.deepEqual(await store.read(), old);
  await db.query("UPDATE boxy_workspace SET body='{}'");
  await assert.rejects(store.read());
} finally {
  await db.close();
}
const mapping = { mapped: "u3" };
assert.equal(identity({ sub: "mapped", amr: ["mfa"] }, mapping), "u3");
assert.equal(
  identity({ sub: "mapped", acr: "company" }, mapping, "company"),
  "u3",
);
assert.throws(() => identity({ sub: "mapped", amr: ["pwd"] }, mapping));
assert.throws(() => identity({ sub: "unknown", amr: ["mfa"] }, mapping));
console.log(
  "PASS embedded PostgreSQL migration, duplicate and stale writes, digest, identity mapping and MFA claims",
);
import { createSandbox } from "./erp-sandbox.mjs";
import { scheduleERP } from "./erp.mjs";
const env = {
  ERP_MODE: "sandbox",
  ERP_CONNECTOR_URL: "https://erp.example.test/sync",
  ERP_TOKEN: "dummy",
  ERP_SYNC_PO: "1",
};
assert.throws(() => connectorEndpoint({ ...env, ERP_MODE: "invalid" }));
assert.throws(() =>
  connectorEndpoint({ ...env, ERP_CONNECTOR_URL: "http://erp.example.test" }),
);
const parts = Object.keys(s.stock);
const post = createSandbox(
  parts.map((part) => ({ part, onHand: 123, averageCost: 123 })),
  [{ part: parts[0], poLine: "PO-1", quantity: 9, arrival: "2027-10-01" }],
);
const payload = packet(
  s,
  s.changes.find((x) => x.status === "Released"),
);
assert.deepEqual(comparePacket(payload, post(payload)), []);
assert.deepEqual(comparePacket(payload, post(payload)), []);
assert.throws(() => post({ ...payload, effective: "2030-01-01" }));
const request = async (url, init) => {
  assert.equal(init.headers.Authorization, "Bearer dummy");
  assert.equal(url, connectorEndpoint(env));
  return { ok: true, json: () => post(JSON.parse(init.body)) };
};
const preview = await inventoryPreview(s, env, request);
assert.equal(preview.missing.length, 0);
assert.equal(preview.costs[0].cost, 123);
let saved;
const realFetch = globalThis.fetch;
try {
  globalThis.fetch = request;
  const connector = scheduleERP(
    async () => s,
    async (next) => {
      saved = next;
    },
    env,
  );
  await connector.syncNow();
  assert.equal(saved.serial, (s.serial || 0) + 1);
  assert.equal(saved.stock[parts[0]].onOrder, 9);
  assert.equal(saved.erpCosts[parts[0]].cost, 123);
  const prior = saved;
  const refresh = scheduleERP(
    async () => prior,
    async (next) => {
      saved = next;
    },
    env,
  );
  const snapshot = (complete) => async (url, init) =>
    JSON.parse(init.body).action === "open_pos"
      ? { ok: true, json: () => ({ complete, rows: [] }) }
      : request(url, init);
  globalThis.fetch = snapshot(false);
  await assert.rejects(refresh.syncNow(), /complete/);
  assert.equal(saved, prior);
  globalThis.fetch = snapshot(true);
  await refresh.syncNow();
  assert.equal(saved.stock[parts[0]].onOrder, 0);
  assert.equal(saved.serial, prior.serial + 1);
} finally {
  globalThis.fetch = realFetch;
}
console.log(
  "PASS ERP adapter, idempotent release, BOM read-back, stock, costs and purchase orders",
);

import { deliverQueued } from "./erp.mjs";
let queue = structuredClone(s),
  attempts = 0;
const order = queue.changes.find((c) => c.id === payload.order);
delete order.receipt;
const options = {
  read: async () => structuredClone(queue),
  save: async (state) => {
    queue = state;
  },
  pending: new Set(),
  env: { ...env, ERP_AUTO_RELEASE: "1" },
  wait: async () => {},
  request: async (url, init) => {
    assert.equal(init.headers["Idempotency-Key"], payload.order);
    if (++attempts === 1) return { ok: false, status: 503 };
    return request(url, init);
  },
};
await deliverQueued(options);
assert.equal(attempts, 0);
order.erpQueue = {
  by: "u5",
  mode: "sandbox",
  endpoint: new URL(env.ERP_CONNECTOR_URL).origin,
};
assert.equal((await deliverQueued(options)).status, "Gateway matched");
await deliverQueued(options);
assert.equal(attempts, 2);
console.log(
  "PASS only queued ERP orders sent, transient retry with identical order key and persisted receipt",
);
