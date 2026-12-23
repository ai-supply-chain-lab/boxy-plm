// Write API, planning feed and change agent on the running team server.
// Run with: node api-agent-check.mjs   (needs a built dist/index.html)
// Uses an in-memory server in a temporary folder, and the scripted stand-in for Claude,
// so no real record is touched and nothing leaves this computer.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, symlinkSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomBytes } from "node:crypto";
import { SAMPLE_NOTICE } from "./src/lib/agentStandIn.js";

const here = dirname(fileURLToPath(import.meta.url)),
  dir = mkdtempSync(join(tmpdir(), "boxy-api-")),
  PORT = 4197,
  H = "http://127.0.0.1:" + PORT;
for (const f of ["dist", "src"]) symlinkSync(join(here, f), join(dir, f));
const server = spawn(process.execPath, [join(here, "team.mjs")], {
  cwd: dir,
  env: { ...process.env, BOXY_TEST: "1", PORT: String(PORT), BOXY_HOSTED: "", ERP_GATEWAY: "", AI_GATEWAY: "", MARKET_GATEWAY: "", BOXY_AGENT: "stand-in", ANTHROPIC_API_KEY: "", ANTHROPIC_BASE_URL: "" },
  stdio: ["ignore", "ignore", "inherit"],
});
process.on("exit", () => {
  server.kill();
  rmSync(dir, { recursive: true, force: true });
});
for (let i = 0; i < 80; i++) {
  if (await fetch(H).then(() => true, () => false)) break;
  await new Promise((r) => setTimeout(r, 100));
}

const codes = Object.fromEntries(readFileSync(join(dir, "test-codes.tsv"), "utf8").split("\n").map((l) => [l.split("\t")[0], l.split("\t")[3]]));
const login = async (id) => {
  const r = await fetch(H + "/login", { method: "POST", redirect: "manual", headers: { Origin: H, "Content-Type": "application/x-www-form-urlencoded" }, body: "code=" + codes[id] });
  return r.headers.get("set-cookie").split(";")[0];
};
const post = async (cookie, path, body, origin = H) => {
  const r = await fetch(H + path, { method: "POST", headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const live = async (cookie) => (await fetch(H + "/live/state", { headers: { Cookie: cookie } })).json();
const act = async (cookie, name, payload) => post(cookie, "/action", { name, payload, serial: (await live(cookie)).serial });
const call = async (token, method, path, body, headers = {}) => {
  const r = await fetch(H + "/api/v1" + path, { method, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, type: r.headers.get("content-type"), body: /json/.test(r.headers.get("content-type")) ? JSON.parse(text) : text };
};
const done = (x) => console.log("ok  " + x);

const admin = await login("u5"),
  planner = await login("u3"),
  quality = await login("u4");
const token = async (userId, access) => {
  const raw = "lat_" + randomBytes(24).toString("hex");
  const r = await act(admin, "operation", { kind: "apiToken", fields: { name: userId + " " + access, userId, access, hash: createHash("sha256").update(raw).digest("hex") } });
  assert.ok(r.body.result, JSON.stringify(r.body).slice(0, 200));
  return { raw, id: r.body.result };
};
const reader = await token("u3", "read"),
  plan = await token("u3", "write"),
  eng = await token("u1", "write"),
  boss = await token("u5", "write");

// 1. feed
const feed = await call(reader.raw, "GET", "/planning");
assert.equal(feed.status, 200);
const csv = await call(reader.raw, "GET", "/planning/bom?format=csv");
assert.match(csv.type, /^text\/csv/);
assert.match(csv.body, /^parent,parentRevision/);
done("planning feed as JSON and CSV, " + feed.body.data.tables.length + " tables");
const v2 = async (path, opt = {}) => {
  const r = await fetch(H + "/api/v2" + path, { ...opt, headers: { Authorization: "Bearer " + reader.raw } });
  return { status: r.status, text: await r.text() };
};
const sites = JSON.parse((await v2("/planning/inventory?limit=5000")).text).data;
assert.ok(new Set(sites.map((r) => r.plant)).size > 1);
assert.match((await v2("/planning/bom?format=csv")).text, /^plant,parent,parentRevision/);
assert.equal((await v2("/planning/demand", { method: "PUT" })).status, 405);
done("version 2 of the feed names the plant on every row and is read only");

// 2. a write, seen by the feed
assert.equal((await call(reader.raw, "PUT", "/planning/inventory", { rows: [{ item: "320-00310", onHand: 1 }] })).status, 403);
assert.equal((await call("lat_" + "0".repeat(48), "POST", "/changes", {})).status, 401);
const put = await call(plan.raw, "PUT", "/planning/inventory", { rows: [{ item: "320-00310", onHand: 222 }] });
assert.equal(put.status, 200, JSON.stringify(put.body));
assert.equal((await live(planner)).state.stock["320-00310"].onHand, 222);
const moved = await call(reader.raw, "GET", "/planning/events?after=" + feed.body.data.position);
assert.ok(moved.body.data.some((e) => e.items.includes("320-00310") && e.tables.includes("inventory")));
done("a stock update through the API shows on screen and in the event list");

// 3. retries and stale reads
const ecr = { type: "ECR", title: "From the API", reason: "Supply", items: ["320-00315"] };
const both = await Promise.all([1, 2, 3].map(() => call(eng.raw, "POST", "/changes", ecr, { "Idempotency-Key": "check-00001" })));
assert.deepEqual(both.map((r) => r.status), [201, 201, 201]);
assert.equal(new Set(both.map((r) => r.body.data.id)).size, 1);
assert.equal((await call(eng.raw, "POST", "/changes", ecr, { "If-Match": "0" })).status, 412);
done("three identical requests at once made one change");

// 4. many writers at once: API and screens, nothing lost
const before = await live(planner);
const mixed = await Promise.all([
  ...Array.from({ length: 20 }, (_, i) => call(eng.raw, "POST", "/changes/" + both[0].body.data.id + "/comments", { text: "note " + i })),
  act(planner, "setBuildQty", { itemId: "100-00010", qty: 61 }),
]);
assert.ok(mixed.slice(0, 20).every((r) => r.status === 200), JSON.stringify(mixed.map((r) => r.status)));
const after = await live(planner);
assert.equal(after.state.changes.find((c) => c.id === both[0].body.data.id).comments.length, 20);
assert.equal(after.serial, before.serial + 20 + (mixed[20].status === 200 ? 1 : 0));
done("20 API writes and a screen edit at the same moment, none lost");

// 5. people only
for (const step of ["approve", "sign", "release", "decide"]) assert.equal((await call(boss.raw, "POST", "/changes/ECO-0006/" + step, {})).status, 403);
assert.equal((await live(admin)).state.changes.find((c) => c.id === "ECO-0006").status, "In Review");
assert.equal((await fetch(H + "/action", { method: "POST", headers: { Origin: H, Authorization: "Bearer " + boss.raw, "Content-Type": "application/json" }, body: "{}" })).status, 401);
done("no token can approve, sign or release");

// 6. bad input
assert.equal((await call(eng.raw, "POST", "/changes", "{oops")).status, 400);
assert.equal((await call(eng.raw, "POST", "/changes", '{"title":"' + "x".repeat(1100000) + '"}')).status, 413);
assert.equal((await call(eng.raw, "DELETE", "/changes/ECO-0006")).status, 405);
done("broken and oversized requests are refused");

// 7. the agent
assert.equal((await post(planner, "/agent/draft", { notice: SAMPLE_NOTICE }, "http://evil.example")).status, 403);
assert.equal((await post(quality, "/agent/draft", { notice: SAMPLE_NOTICE })).status, 403);
assert.equal((await post(planner, "/agent/draft", { notice: "hi" })).status, 400);
const made = await post(planner, "/agent/draft", { notice: SAMPLE_NOTICE });
assert.equal(made.status, 201, JSON.stringify(made.body).slice(0, 300));
const d = made.body.state.agentDrafts.find((x) => x.id === made.body.id);
assert.ok(d.impact.rows[0].lastTimeBuy.qty > 0 && d.impact.cost > 0);
const fake = await act(planner, "operation", { kind: "agentPropose", fields: { proposal: d.proposal, notice: "x", source: { kind: "claude" } } });
assert.equal(fake.status, 403);
assert.equal((await call(reader.raw, "POST", "/agent/drafts", { notice: SAMPLE_NOTICE })).status, 403);
const byApi = await call(plan.raw, "POST", "/agent/drafts", { notice: SAMPLE_NOTICE });
assert.equal(byApi.status, 201);
assert.equal((await call(plan.raw, "POST", "/agent/drafts/" + byApi.body.data.id + "/accept", {})).status, 404);
const yes = await act(planner, "operation", { kind: "agentAccept", id: made.body.id, fields: {} });
const c = yes.body.state.changes.find((x) => x.id === yes.body.result);
assert.deepEqual([c.type, c.status, c.agentDraft], ["ECR", "Draft", made.body.id]);
assert.match(c.description, /Last-time buy 9,600/);
done("notice to draft " + c.id + ": last-time buy " + d.impact.rows[0].lastTimeBuy.qty + ", cost " + d.impact.cost + " (scripted stand-in, not Claude)");

// 8. a revoked token stops at once
await act(admin, "operation", { kind: "apiToken", fields: { revoke: eng.id } });
assert.equal((await call(eng.raw, "POST", "/changes", ecr)).status, 401);
done("a revoked token stops working");
console.log("Write API, planning feed and change agent checks passed.");
process.exit(0);
