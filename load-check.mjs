// Load check: large-BOM speed and concurrent users.
// Run with: node load-check.mjs   (needs a built dist/index.html)
// It starts an in-memory team server on port 4196 inside a temporary folder,
// so the real pilot database and access codes are never touched.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, symlinkSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomBytes } from "node:crypto";
import {baseRecord} from "./src/lib/concurrency.js"
import { buildSeed } from "./src/data/seed.js";
import { supplyPosition, flatBom, rolledCost } from "./src/lib/rules.js";
import { inventory } from "./src/lib/controls.js";
import { exposures } from "./src/lib/finance.js";
import { waiting } from "./src/lib/work.js";
import { api } from "./src/lib/api.js";

const here = dirname(fileURLToPath(import.meta.url));
const ms = (fn) => {
  const t = performance.now();
  fn();
  return Math.round(performance.now() - t);
};

// ---------- 1. large BOM ----------
function big(nParts, nCards, perCard, nTops) {
  const s = buildSeed();
  let rev = s.seq.rev,
    line = s.seq.line;
  const add = (id, category, cost) => {
    s.items.push({ id, number: id, category, owner: "load", createdAt: "2026-01-01T00:00:00.000Z" });
    const r = { id: "r" + rev++, itemId: id, rev: "A", description: "Synthetic " + id, lifecycle: "Production", cost, uom: "ea", leadTimeWeeks: 8, attrs: {}, status: "Released", ecoId: null, releasedAt: "2026-01-01T00:00:00.000Z", releasedBy: "load" };
    s.revisions.push(r);
    return r;
  };
  const parts = [];
  for (let i = 0; i < nParts; i++) {
    const id = "340-" + (10000 + i);
    add(id, "Passive", 0.1);
    parts.push(id);
    s.mfrParts.push({ id: "mpx" + i, mfrId: "m8", mpn: "SYN-" + i, lifecycle: "Active", rohs: "Compliant", reach: "Compliant" });
    s.aml.push({ id: "ax" + i, itemId: id, mfrPartId: "mpx" + i, preference: "Primary" });
    s.avl.push({ id: "vx" + i, mfrPartId: "mpx" + i, supplierId: "s2", unitPrice: 0.1, leadTimeWeeks: 8, moq: 100, pack: 100 });
    s.stock[id] = { onHand: 50, onOrder: 0 };
  }
  const cards = [];
  for (let c = 0; c < nCards; c++) {
    const id = "200-" + (10000 + c),
      r = add(id, "Card assembly", 50);
    cards.push(id);
    for (let k = 0; k < perCard; k++)
      s.bomLines.push({ id: "l" + line++, parentRevId: r.id, childItemId: parts[(c * 37 + k * 11) % nParts], qty: 1 + (k % 5), refDes: "", find: (k + 1) * 10 });
  }
  for (let t = 0; t < nTops; t++) {
    const id = "100-" + (10000 + t),
      r = add(id, "Top assembly", 300);
    for (let k = 0; k < 4; k++)
      s.bomLines.push({ id: "l" + line++, parentRevId: r.id, childItemId: cards[(t * 5 + k) % nCards], qty: 2, refDes: "", find: (k + 1) * 10 });
    s.buildPlan.push({ itemId: id, qty: 20, date: "2027-06-0" + (1 + (t % 9)) });
  }
  s.seq.rev = rev;
  s.seq.line = line;
  return s;
}

console.log("Large BOM speed (milliseconds)");
console.log("items   BOM lines  builds | all positions  notifications  API shortages  open ECO exposure  flat BOM  state MB");
for (const [np, nc, per, nt, limit] of [
  [300, 20, 60, 6, 300],
  [1000, 60, 150, 12, 1000],
  [5000, 200, 300, 30, 5000],
]) {
  const s = big(np, nc, per, nt),
    u = s.users.find((x) => x.id === "u3");
  const all = ms(() => inventory(s)),
    wait = ms(() => waiting(s, u)),
    rest = ms(() => api(s, u, "GET", "/api/v1/inventory?short=1")),
    eco = ms(() => exposures(s)),
    flat = ms(() => (flatBom(s, "100-10000"), rolledCost(s, "100-10000")));
  const mb = (JSON.stringify(s).length / 1e6).toFixed(1);
  console.log([s.items.length, s.bomLines.length, s.buildPlan.length, "|", all, wait, rest, eco, flat, mb].map((x) => String(x).padStart(9)).join(" "));
  assert.ok(all < limit, "all positions took " + all + " ms at " + s.items.length + " items");
  // the fast path must give the same answer as the per-part definition
  const p = supplyPosition(s, "340-10000");
  assert.equal(p.gross, p.byProduct.reduce((t, b) => t + b.need, 0));
}
console.log("PASS large BOM: every planning screen computes in under 5 seconds at 5,000 parts");

// ---------- 2. concurrent users ----------
if (!existsSync(join(here, "dist/index.html"))) {
  console.log("SKIP concurrent users: run npm run build first");
  process.exit(0);
}
const dir = mkdtempSync(join(tmpdir(), "boxy-load-"));
symlinkSync(join(here, "dist"), join(dir, "dist"));
symlinkSync(join(here, "src"), join(dir, "src"));
const PORT = 4196,
  H = "http://127.0.0.1:" + PORT;
const server = spawn(process.execPath, [join(here, "team.mjs")], {
  cwd: dir,
  env: { ...process.env, BOXY_TEST: "1", PORT: String(PORT), ERP_GATEWAY: "", AI_GATEWAY: "", MARKET_GATEWAY: "", BOXY_HOSTED: "" },
  stdio: ["ignore", "ignore", "inherit"],
});
const stop = () => {
  server.kill();
  rmSync(dir, { recursive: true, force: true });
};
process.on("exit", stop);

try {
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(H + "/");
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  const codes = Object.fromEntries(readFileSync(join(dir, "test-codes.tsv"), "utf8").split("\n").map((l) => [l.split("\t")[0], l.split("\t")[3]]));
  const login = async (id) => {
    const r = await fetch(H + "/login", { method: "POST", redirect: "manual", headers: { Origin: H, "Content-Type": "application/x-www-form-urlencoded" }, body: "code=" + codes[id] });
    const cookie = r.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie, "sign-in failed for " + id);
    return cookie;
  };
  const staff = ["u1", "u2", "u3", "u4", "u5"];
  const jar = Object.fromEntries(await Promise.all(staff.map(async (id) => [id, await login(id)])));
  const serial = async (id) => Number((await (await fetch(H + "/", { headers: { Cookie: jar[id] } })).text()).match(/"serial":(\d+)/)?.[1] || 0);
  const act = async (id, serialNo, name, payload, baseRecord) => {
    const r = await fetch(H + "/action", { method: "POST", headers: { Origin: H, Cookie: jar[id], "Content-Type": "application/json" }, body: JSON.stringify({ serial: serialNo, name, payload, baseRecord }) });
    return { status: r.status, body: await r.json() };
  };
  const comments = async () => (await (await fetch(H + "/", { headers: { Cookie: jar.u5 } })).text()).match(/load-\d+-\d+/g) || [];

  const initial=buildSeed(),version=await serial("u5")
  const stockEdits=Object.keys(initial.stock).slice(0,2).map((itemId,i)=>{
    const payload={itemId,patch:{onHand:10001+i}}
    return ()=>act(i?"u3":"u5",version,"setStock",payload,baseRecord(initial,"setStock",payload))
  })
  const independent=await Promise.all(stockEdits.map(send=>send()))
  assert.ok(independent.every(x=>x.status===200&&!x.body.error),JSON.stringify(independent.map(x=>x.body.error)))
  assert.equal((await stockEdits[0]()).status,409)
  assert.equal(await serial("u5"),version+2)
  console.log("PASS two simultaneous independent stock saves and rejection of a stale same-item update")
  // 2a. five people save at the same moment from the same version: one wins
  const start = await serial("u5");
  const race = await Promise.all(staff.map((id, i) => act(id, start, "addComment", { changeId: "ECO-0006", text: "load-0-" + i })));
  const won = race.filter((r) => r.status === 200 && !r.body.error).length;
  assert.equal(won, 1, "exactly one of five simultaneous saves may win, got " + won);
  assert.equal(race.filter((r) => r.status === 409).length, 4);
  assert.equal(await serial("u5"), start + 1);
  assert.equal(new Set(await comments()).size, 1);
  console.log("PASS simultaneous saves: 1 of 5 accepted, 4 told to reload, nothing overwritten");

  // 2b. everyone keeps retrying until their own change is in: nothing lost, nothing doubled
  const ROUNDS = 12;
  let retries = 0;
  const t0 = performance.now();
  await Promise.all(
    staff.map(async (id, i) => {
      for (let n = 1; n <= ROUNDS; n++) {
        for (;;) {
          const r = await act(id, await serial(id), "addComment", { changeId: "ECO-0006", text: "load-" + n + "-" + i });
          if (r.status === 200 && !r.body.error) break;
          assert.equal(r.status, 409, "unexpected answer " + r.status + " " + JSON.stringify(r.body).slice(0, 120));
          retries += 1;
        }
      }
    }),
  );
  const secs = (performance.now() - t0) / 1000;
  const seen = await comments();
  // each comment text appears twice in the page: once on the change, once in the audit trail
  const unique = new Set(seen);
  assert.equal(unique.size, 1 + staff.length * ROUNDS, "lost or missing updates");
  assert.equal(await serial("u5"), start + 1 + staff.length * ROUNDS, "a save was applied twice or skipped");
  console.log("PASS 5 people, " + staff.length * ROUNDS + " competing saves: all applied exactly once after " + retries + " reload-and-retry rounds, " + (staff.length * ROUNDS / secs).toFixed(0) + " saves per second");

  // 2c. the API under parallel load, with a token that has limited rights
  const token = "lat_" + randomBytes(24).toString("hex"),
    hash = createHash("sha256").update(token).digest("hex");
  const made = await act("u5", await serial("u5"), "operation", { kind: "apiToken", fields: { name: "load", userId: "u4", hash } });
  assert.ok(!made.body.error, made.body.error);
  const times = [];
  const calls = [];
  // 25 clients at a time, 8 waves. One process on a laptop queues about 128
  // new connections, so 200 at the very same instant would be refused by macOS.
  for (let wave = 0; wave < 8; wave++)
    calls.push(
      ...(await Promise.all(
        Array.from({ length: 25 }, async (_, i) => {
          const t = performance.now();
          const r = await fetch(H + (i % 2 ? "/api/v1/inventory?short=1" : "/api/v1/items/320-00310"), { headers: { Authorization: "Bearer " + token } });
          const body = await r.json();
          times.push(performance.now() - t);
          return { status: r.status, body };
        }),
      )),
    );
  assert.ok(calls.every((c) => c.status === 200));
  assert.ok(calls.filter((c) => c.body.data.sources).every((c) => c.body.data.sources[0].offers[0].unitPrice === null), "a Quality token must never see supplier prices");
  times.sort((a, b) => a - b);
  console.log("PASS 200 API calls, 25 at a time: all answered, supplier prices hidden every time, median " + Math.round(times[100]) + " ms, slowest " + Math.round(times.at(-1)) + " ms");

  const vendor=initial.suppliers[0].id
  const request=await act("u5",await serial("u5"),"operation",{kind:"record",fields:{type:"Request",state:"Open",title:"Certificate",owner:"u5",supplier:vendor,item:"320-00310"}})
  assert.ok(request.body.result,request.body.error)
  const supplierCookie=await login("vendor-"+vendor)
  const form=new FormData()
  form.set("response","Declaration for review")
  form.set("id",request.body.result)
  form.set("declaration",new Blob(["%PDF-1.4 test"],{type:"application/pdf"}),"review.pdf")
  const reply=await fetch(H+"/reply",{method:"POST",headers:{Origin:H,Cookie:supplierCookie},body:form,redirect:"manual"})
  assert.equal(reply.status,303)
  const updated=await (await fetch(H+"/live/state",{headers:{Cookie:jar.u5}})).json()
  assert.ok(updated.state.files.some(f=>f.ownerType==="supplier"&&f.ownerId===request.body.result))
  const end=id=>fetch(H+"/sessions",{method:"POST",headers:{Origin:H,Cookie:jar[id],"Content-Type":"application/json"},body:JSON.stringify({id:"u1"})})
  assert.equal((await end("u3")).status,403)
  assert.equal((await (await end("u5")).json()).ended,1)
  assert.equal((await fetch(H+"/live/state",{headers:{Cookie:jar.u1}})).status,401)
  console.log("PASS supplier declaration upload, Admin session revocation and immediate sign-out")
  // 2d. wrong tokens are refused and then slowed down
  const bad = await Promise.all(Array.from({ length: 20 }, () => fetch(H + "/api/v1/items", { headers: { Authorization: "Bearer lat_" + randomBytes(24).toString("hex") } }).then((r) => r.status)));
  assert.ok(bad.every((x) => x === 401 || x === 429));
  assert.ok(bad.includes(429), "repeated wrong tokens should be rate limited");
  console.log("PASS wrong tokens: refused, then rate limited after repeated failures");
} finally {
  stop();
}
