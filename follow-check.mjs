// Follow-through check on a running team server: deadline alerts, the daily plan
// alert, purchase-request events and the supplier reply page.
// Run with: node follow-check.mjs   (needs a built dist/index.html)
// Uses an in-memory server in a temporary folder. The real pilot is not touched.
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, symlinkSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHmac } from "node:crypto";

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "boxy-follow-"));
symlinkSync(join(here, "dist"), join(dir, "dist"));
symlinkSync(join(here, "src"), join(dir, "src"));
const PORT = 4194,
  HOOK = 4193,
  H = "http://127.0.0.1:" + PORT,
  SECRET = "check-secret";

// a stand-in for a chat tool's incoming webhook
const got = [];
const sink = http
  .createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    got.push({ event: req.headers["x-boxy-event"], sig: req.headers["x-boxy-signature"], raw: body, body: JSON.parse(body) });
    res.writeHead(200);
    res.end("ok");
  })
  .listen(HOOK, "127.0.0.1");

const server = spawn(process.execPath, [join(here, "team.mjs")], {
  cwd: dir,
  env: { ...process.env, BOXY_TEST: "1", PORT: String(PORT), BOXY_ALERT_SECONDS: "1", BOXY_WEBHOOK_SECRET: SECRET, ERP_GATEWAY: "", AI_GATEWAY: "", MARKET_GATEWAY: "", BOXY_HOSTED: "" },
  stdio: ["ignore", "ignore", "inherit"],
});
const stop = () => {
  server.kill();
  sink.close();
  rmSync(dir, { recursive: true, force: true });
};
process.on("exit", stop);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (test, label, ms = 8000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(150)) {
    const hit = test();
    if (hit) return hit;
  }
  assert.fail("timed out waiting for " + label);
};

try {
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(H + "/");
      break;
    } catch {
      await sleep(200);
    }
  }
  const codes = Object.fromEntries(readFileSync(join(dir, "test-codes.tsv"), "utf8").split("\n").map((l) => [l.split("\t")[0], l.split("\t")[3]]));
  const login = async (id) => {
    const r = await fetch(H + "/login", { method: "POST", redirect: "manual", headers: { Origin: H, "Content-Type": "application/x-www-form-urlencoded" }, body: "code=" + codes[id] });
    return r.headers.get("set-cookie").split(";")[0];
  };
  const jar = {};
  for (const id of ["u3", "u5", "vendor-s5", "vendor-s2"]) jar[id] = await login(id);
  const page = async (id) => (await fetch(H + "/", { headers: { Cookie: jar[id] } })).text();
  const serial = async (id) => Number((await page(id)).match(/"serial":(\d+)/)?.[1] || 0);
  const act = async (id, name, payload) => {
    const r = await fetch(H + "/action", { method: "POST", headers: { Origin: H, Cookie: jar[id], "Content-Type": "application/json" }, body: JSON.stringify({ serial: await serial(id), name, payload }) });
    const body = await r.json();
    assert.ok(!body.error, name + ": " + body.error);
    return body;
  };

  // 1. the Admin points a webhook at the stand-in chat tool
  await act("u5", "operation", { kind: "webhook", fields: { url: "http://127.0.0.1:" + HOOK + "/chat", events: ["deadline.overdue", "deadline.soon", "plan.changed", "purchase.requested"] } });

  // 2. an overdue task triggers a deadline alert without anyone touching the app
  await act("u3", "operation", { kind: "record", fields: { type: "Task", title: "Confirm VRM allocation", owner: "Marco Silva", due: "2026-01-05", state: "Open" } });
  const late = await until(() => got.find((g) => g.event === "deadline.overdue"), "the overdue alert");
  assert.match(late.body.text, /^OVERDUE: Task for Task-\d+ \(Confirm VRM allocation\), owner Marco Silva, due 2026-01-05$/);
  assert.equal(late.sig, "sha256=" + createHmac("sha256", SECRET).update(late.raw).digest("hex"));
  await sleep(2500);
  assert.equal(got.filter((g) => g.event === "deadline.overdue" && g.body.target === late.body.target).length, 1, "the same alert must be sent once a day, not every tick");
  console.log("PASS deadline alert: sent on its own, signed, chat-ready text, not repeated");

  // 3. the daily plan alert fires only after a review and only when something changed
  await act("u3", "operation", { kind: "planReviewed" });
  await sleep(1500);
  assert.equal(got.filter((g) => g.event === "plan.changed").length, 0, "no plan alert when nothing changed");
  await act("u3", "setBuildQty", { itemId: "200-00030", qty: 400 });
  const plan = await until(() => got.find((g) => g.event === "plan.changed"), "the plan alert");
  assert.match(plan.body.text, /^Supply plan changed since \d{4}-\d\d-\d\d: \d+ new or larger shortages \(.*320-00310 short 1940/);
  console.log("PASS plan alert: silent until the plan changes, then lists the new shortages");

  // 4. a purchase request announces itself
  await act("u3", "operation", { kind: "requisition", fields: { item: "320-00310", qty: 2000, reason: "Shortage", needBy: "2027-01-15" } });
  const pr = await until(() => got.find((g) => g.event === "purchase.requested"), "the purchase request event");
  assert.match(pr.body.text, /Purchase request raised · PR-0001 · 320-00310 × 2000/);
  console.log("PASS purchase request: raised and announced");

  // 5. the supplier reply page: structured numbers reach the price history
  await act("u3", "operation", { kind: "record", fields: { type: "Request", title: "Quote for 2000 VRM controllers", item: "320-00310", supplier: "s5", state: "Open", owner: "Marco Silva", due: "2027-01-10" } });
  const form = await page("vendor-s5");
  assert.match(form, /Quote for 2000 VRM controllers/);
  for (const field of ["price", "lead", "available"]) assert.match(form, new RegExp('name="' + field + '"'));
  assert.doesNotMatch(form, /unitPrice|"avl"/, "a supplier must not receive the workspace");
  assert.doesNotMatch(await page("vendor-s2"), /Quote for 2000 VRM controllers/, "another supplier must not see the request");
  const reqId = form.match(/name="id" value="([^"]+)"/)[1];
  const reply = (id, body) => fetch(H + "/reply", { method: "POST", redirect: "manual", headers: { Origin: H, Cookie: jar[id], "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body).toString() });
  assert.equal((await reply("vendor-s2", { id: reqId, response: "ours", price: "1" })).status, 409, "another supplier cannot answer it");
  assert.ok((await reply("vendor-s5", { id: reqId, response: "Can ship in two lots", price: "-4" })).status >= 400, "a negative price is refused");
  assert.equal((await reply("vendor-s5", { id: reqId, response: "Can ship in two lots", price: "6.55", lead: "18", available: "2500" })).status, 303);
  const state = await page("u3");
  assert.match(state, /"quote":\{"price":6\.55,"lead":18,"available":2500/);
  assert.match(state, /"price":6\.55,"lead":18,"available":2500,"asOf":"\d{4}-\d\d-\d\d","origin":"supplier reply"/);
  assert.match(await page("vendor-s5"), /value="6\.55"/);
  console.log("PASS supplier reply page: numbers saved to the request and the price history, other suppliers shut out");
} finally {
  stop();
}
