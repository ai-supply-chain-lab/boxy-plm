// Two companies, one Boxy. This check plays the first company attacking the
// second at every layer, then runs provisioning, restore and deletion.
// It uses a real local PostgreSQL with TLS, the real gateway and the real server
// processes. Only the company sign-in system is a stand-in.
// Run with: npx vite build && node saas-check.mjs
import assert from "node:assert/strict";
import http from "node:http";
import tls from "node:tls";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, chmodSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { certificates } from "./test-support/tls.mjs";
import { signInStandIn } from "./test-support/sign-in.mjs";
import { postgresServer } from "./test-support/postgres.mjs";
import { gateway } from "./saas/gateway.mjs";
import { open, tenantPool, masterKey, quiet } from "./saas/control.mjs";

const dir = mkdtempSync(path.join(tmpdir(), "boxy-saas-"));
chmodSync(dir, 0o755);
const clean = [];
const pass = (x) => console.log("PASS " + x);
const wait = async (what, test, ms = 20000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await test()) return;
  throw Error("Timed out: " + what);
};
const sha = (x) => createHash("sha256").update(x).digest("hex");
let failed;
try {
  const cert = certificates(dir);
  tls.setDefaultCACertificates([...tls.getCACertificates(), readFileSync(cert.ca, "utf8")]);
  const db = await postgresServer(dir, cert, randomBytes(12).toString("hex"));
  clean.push(() => db.stop());
  const idA = await signInStandIn({ key: readFileSync(cert.key), cert: readFileSync(cert.cert) }),
    idB = await signInStandIn({ key: readFileSync(cert.key), cert: readFileSync(cert.cert) });
  clean.push(idA.close, idB.close);
  // A decoy inside the hosting network. Nothing a company configures may reach it.
  let decoy = 0;
  const inside = http.createServer((_, r) => (decoy++, r.end("{}")));
  await new Promise((r) => inside.listen(0, "127.0.0.1", r));
  clean.push(() => inside.close());

  const env = {
    PATH: process.env.PATH,
    BOXY_CONTROL_URL: db.url,
    BOXY_MASTER_KEY: randomBytes(32).toString("hex"),
    BOXY_GATEWAY_PASSWORD: randomBytes(24).toString("hex"),
    BOXY_OPERATOR: "local check",
    BOXY_EGRESS_ALLOW: [idA.issuer, idB.issuer].map((x) => new URL(x).host).join(","),
    BOXY_REFRESH_SECONDS: "0.3",
    NODE_EXTRA_CA_CERTS: cert.ca,
  };
  const cli = (...args) => {
    const r = spawnSync(process.execPath, ["saas/tenants.mjs", ...args], { env, encoding: "utf8" });
    return { ok: r.status === 0, out: r.stdout + r.stderr };
  };
  const must = (...args) => {
    const r = cli(...args);
    assert.ok(r.ok, args.join(" ") + ": " + r.out);
    return r.out;
  };

  // ---------- 1. two companies ----------
  must("setup");
  must("setup"); // safe to repeat
  const spec = (slug, id, more = {}) => {
    const file = path.join(dir, slug + ".json");
    writeFileSync(file, JSON.stringify({ slug, name: slug + " company", host: slug + ".boxy.test", admin: { name: slug + " admin", email: "admin@" + slug + ".example", externalId: slug + "-dir-admin" }, signIn: { issuer: id.issuer, clientId: "boxy-" + slug, clientSecret: "secret-" + slug }, ...more }));
    return file;
  };
  const tokenIn = (text) => text.match(/scim_[a-f0-9]{48}/)[0];
  // Alpha has a parts feed and the practice AI agent, Bravo a real AI connection. Both addresses point inside.
  const inwards = "http://localhost:" + inside.address().port,
    alphaSettings = { PARTS_DATA_GATEWAY: inwards, PARTS_DATA_TOKEN: "alpha-parts-secret", BOXY_AGENT: "stand-in" };
  const scimA = tokenIn(must("create", spec("alpha", idA, { settings: alphaSettings }), "--demo"));
  const scimB = tokenIn(must("create", spec("bravo", idB, { settings: { ERP_TOKEN: "bravo-erp-secret", BOXY_AGENT: "claude", ANTHROPIC_API_KEY: "bravo-ai-secret", ANTHROPIC_BASE_URL: inwards } })));
  assert.match(cli("create", spec("alpha", idA)).out, /unique|duplicate/i);
  assert.ok(!cli("create", spec("bad", idA, { settings: { DATABASE_URL: "postgres://x" } })).ok);
  assert.ok(!cli("create", spec("bad", idA, { settings: { NODE_OPTIONS: "--import x" } })).ok);
  assert.ok(!cli("create", spec("bad", idA, { signIn: { issuer: "http://x.example", clientId: "a", clientSecret: "b" } })).ok);
  pass("two companies created; duplicate names and unsafe settings refused");

  // ---------- 2. the database refuses, whatever the application does ----------
  const key = masterKey(env),
    owner = quiet(new pg.Pool({ connectionString: db.url, ssl: { rejectUnauthorized: true }, max: 2 }));
  clean.push(() => owner.end());
  const rows = (await owner.query("SELECT * FROM boxy_control.tenants ORDER BY slug")).rows,
    [A, B] = rows,
    secretA = open(key, A.id, A.sealed),
    asA = tenantPool(env, A, secretA);
  clean.push(() => asA.end());
  assert.equal(rows.length, 2, "failed creations leave nothing behind");
  assert.equal((await owner.query("SELECT count(*)::int n FROM pg_roles WHERE rolname LIKE 't\\_%'")).rows[0].n, 2);
  assert.ok((await asA.query("SELECT count(*)::int n FROM boxy_records")).rows[0].n > 40);
  for (const [what, sql] of [
    ["read another company", `SELECT * FROM "${B.id}".boxy_workspace`],
    ["change another company", `UPDATE "${B.id}".boxy_workspace SET serial=0`],
    ["add a table to another company", `CREATE TABLE "${B.id}".x(a int)`],
    ["become another company", `SET ROLE "${B.id}"`],
    ["become the operator", "SET ROLE owner"],
    ["become the gateway", "SET ROLE boxy_gateway"],
    ["read the company list", "SELECT * FROM boxy_control.tenants"],
    ["write the operator log", "INSERT INTO boxy_control.events(operator,tenant,action) VALUES('x','x','x')"],
    ["use the shared schema", "CREATE TABLE public.x(a int)"],
    ["create a role", "CREATE ROLE sneaky"],
    ["read server files", "SELECT pg_read_file('/etc/passwd')"],
    ["run a program", "COPY (SELECT 1) TO PROGRAM 'true'"],
    ["stop another company's connections", "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename='owner'"],
  ])
    await assert.rejects(asA.query(sql), /permission denied|must be|Only roles|denied to set role/i, what);
  // changing the search path reaches nothing either
  const c = await asA.connect();
  await c.query(`SET search_path="${B.id}"`);
  await assert.rejects(c.query("SELECT * FROM boxy_workspace"), /does not exist|permission denied/);
  c.release(true);
  assert.throws(() => open(key, B.id, A.sealed), "a sealed value copied to another company does not open");
  assert.ok(!JSON.stringify(rows).includes("secret-alpha") && !JSON.stringify(rows).includes("bravo-erp-secret"), "secrets are not stored in clear text");
  const front = quiet(new pg.Pool({ connectionString: db.url.replace(/owner:[^@]+/, "boxy_gateway:" + env.BOXY_GATEWAY_PASSWORD), ssl: { rejectUnauthorized: true }, max: 1 }));
  clean.push(() => front.end());
  assert.equal((await front.query("SELECT count(*)::int n FROM boxy_control.tenants")).rows[0].n, 2);
  await assert.rejects(front.query("UPDATE boxy_control.tenants SET status='active'"), /permission denied/);
  await assert.rejects(front.query(`SELECT * FROM "${A.id}".boxy_workspace`), /permission denied/);
  await assert.rejects(owner.query("DELETE FROM boxy_control.events"), /append only/);
  pass("PostgreSQL itself refuses 14 ways of reaching another company, the company list or the server");

  // ---------- 3. the gateway ----------
  const g = await gateway(env);
  clean.push(() => g.close());
  await new Promise((r) => g.server.listen(0, "127.0.0.1", r));
  const port = g.server.address().port;
  const ask = (host, url, { method = "GET", headers = {}, body, p = port, raw } = {}) =>
    new Promise((ok, no) => {
      const data = body === undefined || raw ? body : JSON.stringify(body);
      const r = http.request({ host: "127.0.0.1", port: p, method, path: url, headers: { host, ...Object.fromEntries(Object.entries({ ...(method !== "GET" ? { origin: "https://" + host, "content-type": "application/json" } : {}), ...headers }).filter(([, v]) => v)) } }, (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (x) => (text += x));
        res.on("end", () => ok({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) }));
      });
      r.on("error", no);
      r.setTimeout(20000, () => r.destroy(Error("no answer " + url)));
      r.end(data);
    });
  const hostA = A.host, hostB = B.host;
  const up = (h) => wait(h + " ready", async () => (await ask(h, "/")).status === 200);
  await Promise.all([up(hostA), up(hostB)]);
  assert.equal((await ask("nobody.boxy.test", "/")).status, 404);
  assert.equal((await ask(hostA + ".evil.test", "/")).status, 404);
  assert.equal((await ask(hostA, "/", { headers: { "x-forwarded-host": hostB } })).status, 200);
  assert.equal((await ask(hostA, "//" + hostB + "/")).status, 400);
  const portB = g.workers.list.get(B.id).port;
  assert.equal((await ask(hostA, "/", { p: portB })).status, 403, "a process answers only to its own address");
  pass("each address reaches only its own server; unknown and forged addresses get nothing");

  // ---------- 4. sign-in ----------
  const cookieOf = (r, name) => [].concat(r.headers["set-cookie"] || []).map((x) => x.split(";")[0]).find((x) => x.startsWith(name + "=") && x.length > name.length + 1);
  async function signIn(host, id, subject, amr = ["mfa"]) {
    Object.assign(id.state, { subject, amr });
    const start = await ask(host, "/signin"),
      flow = cookieOf(start, "__Host-flow");
    const back = await fetch(start.headers.location, { redirect: "manual" }),
      to = new URL(back.headers.get("location"));
    assert.equal(to.host, host);
    const end = await ask(host, to.pathname + to.search, { headers: { cookie: flow } });
    return { status: end.status, cookie: cookieOf(end, "__Host-lp"), callback: to, flow };
  }
  const adminA = await signIn(hostA, idA, "alpha-dir-admin"),
    adminB = await signIn(hostB, idB, "bravo-dir-admin");
  assert.ok(adminA.cookie && adminB.cookie, "both first Admins signed in");
  const stateOf = async (host, cookie) => (await ask(host, "/live/state", { headers: { cookie } })).json().state;
  const sA = await stateOf(hostA, adminA.cookie),
    sB = await stateOf(hostB, adminB.cookie);
  assert.equal(sA.items.length > 30, true);
  assert.equal(sB.items.length, 0, "a new company starts empty");
  assert.equal(sB.users.length, 1);
  assert.equal((await signIn(hostA, idA, "stranger")).cookie, undefined, "not in the workspace");
  assert.equal((await signIn(hostA, idA, "bravo-dir-admin")).cookie, undefined, "an id from another company");
  assert.equal((await signIn(hostA, idA, "alpha-dir-admin", ["pwd"])).cookie, undefined, "no MFA");
  // finish A's sign-in at B's address
  Object.assign(idA.state, { subject: "alpha-dir-admin", amr: ["mfa"] });
  const half = await ask(hostA, "/signin"),
    ret = new URL((await fetch(half.headers.location, { redirect: "manual" })).headers.get("location"));
  assert.equal(cookieOf(await ask(hostB, ret.pathname + ret.search, { headers: { cookie: cookieOf(half, "__Host-flow") } }), "__Host-lp"), undefined);
  pass("each company signs in with its own system; strangers, wrong company, no MFA and swapped sign-ins refused");

  // ---------- 5. one company's keys at the other company's door ----------
  for (const url of ["/live/state", "/live/status", "/events"]) assert.equal((await ask(hostB, url, { headers: { cookie: adminA.cookie } })).status, 401, url);
  const act = async (host, cookie, name, payload) => {
    const s = await stateOf(host, cookie);
    return ask(host, "/action", { method: "POST", headers: { cookie }, body: { name, payload, serial: s.serial || 0 } });
  };
  assert.equal((await ask(hostB, "/action", { method: "POST", headers: { cookie: adminA.cookie }, body: { name: "createItem", payload: {}, serial: 0 } })).status, 401);
  const apiA = "lat_" + randomBytes(24).toString("hex");
  let r = await act(hostA, adminA.cookie, "operation", { kind: "apiToken", fields: { name: "check", userId: "p1", hash: sha(apiA) } });
  assert.equal(r.status, 200, r.text);
  assert.ok(!r.json().error, r.text);
  const bearer = (t) => ({ authorization: "Bearer " + t });
  assert.equal((await ask(hostA, "/api/v1/items", { headers: bearer(apiA) })).status, 200);
  assert.equal((await ask(hostB, "/api/v1/items", { headers: bearer(apiA) })).status, 401);
  assert.equal((await ask(hostB, "/mcp", { method: "POST", headers: bearer(apiA), body: { jsonrpc: "2.0", id: 1, method: "tools/list" } })).status, 401);
  assert.equal((await ask(hostA, "/scim/v2/Users", { headers: bearer(scimA) })).status, 200);
  assert.equal((await ask(hostB, "/scim/v2/Users", { headers: bearer(scimA) })).status, 401);
  assert.equal((await ask(hostA, "/scim/v2/Users", { headers: bearer(apiA) })).status, 401);
  assert.equal((await ask(hostA, "/scim/v2/Users", { headers: { cookie: adminA.cookie } })).status, 401);
  pass("a session, API token, AI assistant token or directory token from one company is refused by the other");

  // ---------- 6. live updates stay inside ----------
  const listen = (host, cookie) => {
    const seen = { text: "", ended: false };
    const q = http.get({ host: "127.0.0.1", port, path: "/events", headers: { host, cookie } }, (res) => {
      res.on("data", (x) => (seen.text += x));
      res.on("close", () => (seen.ended = true));
    });
    q.on("error", () => (seen.ended = true));
    seen.stop = () => q.destroy();
    clean.push(seen.stop);
    return seen;
  };
  const feedA = listen(hostA, adminA.cookie), feedB = listen(hostB, adminB.cookie);
  await wait("live feeds", () => feedA.text && feedB.text);
  const before = (await stateOf(hostB, adminB.cookie)).serial || 0;
  const plan = sA.buildPlan[0];
  r = await act(hostA, adminA.cookie, "setBuildQty", { itemId: plan.itemId, qty: 77 });
  assert.equal(r.status, 200, r.text);
  await wait("A hears its own change", () => feedA.text.includes("workspace.updated"));
  await new Promise((x) => setTimeout(x, 500));
  assert.ok(!feedB.text.includes("workspace.updated"));
  assert.equal((await stateOf(hostB, adminB.cookie)).serial || 0, before);
  pass("a change in one company is not seen, announced or counted in the other");

  // ---------- 7. provisioning ----------
  const dirB = async (method, url, body) => {
    const x = await ask(hostB, "/scim/v2" + url, { method, body, headers: { ...bearer(scimB), "content-type": "application/scim+json", origin: "" } }); // a directory sends no browser origin
    return { status: x.status, body: x.text ? x.json() : null };
  };
  const make = (n) => ({ schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"], userName: n + "@bravo.example", externalId: "bravo-" + n, name: { givenName: n, familyName: "Tester" }, active: true });
  const ana = await dirB("POST", "/Users", make("ana"));
  assert.equal(ana.status, 201, JSON.stringify(ana.body));
  assert.equal((await dirB("POST", "/Users", make("ana"))).status, 409);
  const grp = await dirB("POST", "/Groups", { displayName: "Boxy Quality", members: [{ value: ana.body.id }] });
  assert.equal(grp.status, 201);
  const anaIn = await signIn(hostB, idB, "bravo-ana");
  assert.ok(anaIn.cookie, "a provisioned person can sign in");
  assert.equal((await stateOf(hostB, anaIn.cookie)).users.find((u) => u.id === ana.body.id).approvalRole, "Quality");
  assert.equal((await ask(hostA, "/scim/v2/Users/" + ana.body.id, { headers: bearer(scimA) })).status, 404, "not visible to A");
  const feedAna = listen(hostB, anaIn.cookie);
  await wait("Ana's feed", () => feedAna.text);
  const off = await dirB("PATCH", "/Users/" + ana.body.id, { schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations: [{ op: "Replace", path: "active", value: "False" }] });
  assert.equal(off.body.active, false);
  assert.equal((await ask(hostB, "/live/state", { headers: { cookie: anaIn.cookie } })).status, 401, "signed out at once");
  await wait("live feed closed", () => feedAna.ended);
  assert.equal((await signIn(hostB, idB, "bravo-ana")).cookie, undefined, "cannot come back");
  // a directory that swaps its secret for a short-lived token first
  const swap = (host, client_id, client_secret) => ask(host, "/scim/v2/token", { method: "POST", raw: true, headers: { "content-type": "application/x-www-form-urlencoded", origin: "" }, body: String(new URLSearchParams({ grant_type: "client_credentials", client_id, client_secret })) });
  const short = (await swap(hostB, hostB, scimB)).json().access_token;
  assert.equal((await ask(hostB, "/scim/v2/Users", { headers: bearer(short) })).status, 200);
  assert.equal((await ask(hostA, "/scim/v2/Users", { headers: bearer(short) })).status, 401);
  assert.equal((await ask(hostB, "/scim/v2/Users", { headers: bearer(short.replace(/_\d+/, (x) => "_" + (Number(x.slice(1)) + 9))) })).status, 401);
  assert.equal((await swap(hostB, hostB, scimA)).status, 401);
  assert.equal((await swap(hostB, hostA, scimB)).status, 401);
  // many changes at the same moment, while a person also saves
  const many = await Promise.all([
    ...Array.from({ length: 25 }, (_, i) => dirB("POST", "/Users", make("p" + i))),
    act(hostB, adminB.cookie, "operation", { kind: "restrict", fields: { item: "none" } }),
  ]);
  assert.ok(many.slice(0, 25).every((x) => x.status === 201), JSON.stringify(many.find((x) => x.status !== 201)?.body));
  assert.equal((await dirB("GET", "/Users?count=5")).body.totalResults, 26);
  assert.equal((await stateOf(hostA, adminA.cookie)).users.length, sA.users.length, "A's people did not change");
  const oldToken = scimB, fresh = tokenIn(must("rotate-token", "bravo", "--revoke"));
  await wait("new token works", async () => (await ask(hostB, "/scim/v2/Users", { headers: bearer(fresh) })).status === 200);
  assert.equal((await ask(hostB, "/scim/v2/Users", { headers: bearer(oldToken) })).status, 401);
  pass("provisioning: add, role by group, duplicate refused, switched off means signed out at once, short-lived tokens, 25 at the same time, token change");

  // ---------- 8. the hosting network ----------
  const target = inside.address().port;
  // Plain http to this computer is allowed by the app itself, for local use.
  // "localhost" is a name, so it also proves the check after the name lookup.
  for (const at of ["127.0.0.1", "localhost"]) {
    r = await act(hostA, adminA.cookie, "operation", { kind: "webhook", fields: { url: `http://${at}:${target}/x`, events: ["change.submitted"] } });
    assert.ok(!r.json().error, r.text);
  }
  await act(hostA, adminA.cookie, "setBuildQty", { itemId: plan.itemId, qty: 78 });
  const change = sA.changes.find((x) => x.status === "Draft");
  const sent = await act(hostA, adminA.cookie, "submitChange", { changeId: change.id });
  assert.ok(!sent.json().error, sent.text);
  let log;
  await wait("the webhook was tried", async () => (log = (await ask(hostA, "/integrations", { method: "POST", headers: { cookie: adminA.cookie }, body: {} })).json()).deliveries.length > 1);
  assert.ok(log.deliveries.every((d) => !d.ok), JSON.stringify(log.deliveries));
  assert.equal(decoy, 0, "the decoy inside the network was never reached");
  // the process holds its own secrets only, and can read only the program
  const pidA = g.workers.list.get(A.id).child.pid;
  if (process.platform === "linux") {
    const own = readFileSync(`/proc/${pidA}/environ`, "utf8");
    for (const secret of [env.BOXY_MASTER_KEY, env.BOXY_GATEWAY_PASSWORD, db.url, "bravo-erp-secret", "bravo-ai-secret", "secret-bravo", B.id]) assert.ok(!own.includes(secret));
    assert.ok(own.includes("secret-alpha"));
    const args = readFileSync(`/proc/${pidA}/cmdline`, "utf8");
    console.log("INFO memory of one server process: " + Math.round(Number(readFileSync(`/proc/${pidA}/status`, "utf8").match(/VmRSS:\s+(\d+)/)[1]) / 1024) + " MB");
    assert.ok(args.includes("--permission") && args.includes("--allow-fs-read="));
  }
  pass("a webhook aimed inside the hosting network is stopped; each process holds only its own secrets");

  let added = 0;
  // ---------- 8b. the write API, AI agent and parts feed, once they are merged ----------
  if (existsSync("integrations.mjs") && existsSync("partsdata.mjs")) {
    const [writeA, writeB] = ["lat_" + randomBytes(24).toString("hex"), "lat_" + randomBytes(24).toString("hex")];
    const adminIdB = sB.users[0].id;
    adminB.cookie = (await signIn(hostB, idB, "bravo-dir-admin")).cookie; // the token change restarted Bravo
    for (const [host, cookie, userId, token] of [[hostA, adminA.cookie, "p1", writeA], [hostB, adminB.cookie, adminIdB, writeB]]) {
      r = await act(host, cookie, "operation", { kind: "apiToken", fields: { name: "writer", userId, hash: sha(token), access: "write" } });
      assert.ok(r.status === 200 && !r.json().error, r.text);
    }
    const serials = async () => [(await stateOf(hostA, adminA.cookie)).serial, (await stateOf(hostB, adminB.cookie)).serial];
    const [a0, b0] = await serials();
    const part = { category: sA.items[0].category, unit: "EA" };
    const post = (host, token, url, body) => ask(host, url, { method: "POST", headers: { ...bearer(token), origin: "" }, body });
    assert.equal((await post(hostB, writeA, "/api/v1/items", part)).status, 401, "a write token works at its own company only");
    const made = await Promise.all(["Red bracket", "Coolant hose", "Fan guard", "Rubber foot", "Label sheet", "Torque screw", "Earth strap", "Foam insert", "Cable clip", "Door hinge"].map((description) => post(hostA, writeA, "/api/v1/items", { ...part, description })));
    assert.ok(made.every((x) => x.status === 201), made.find((x) => x.status !== 201)?.text);
    added = made.length;
    const notice = "End of life notice for " + sA.mfrParts.find((m) => /^(?=.*\d)[A-Z0-9-]{5,}$/i.test(m.mpn) && sA.aml.some((x) => x.mfrPartId === m.id)).mpn + ". Last order date 2027-06-30.";
    r = await post(hostA, writeA, "/api/v1/agent/drafts", { notice });
    assert.equal(r.status, 201, r.text);
    const [a1, b1] = await serials();
    assert.ok(a1 >= a0 + 11 && b1 === b0, "ten parts and one draft saved for A, nothing for B");
    r = await post(hostB, writeB, "/api/v1/agent/drafts", { notice });
    assert.ok(r.status >= 500, r.text);
    r = await ask(hostA, "/live/sync", { method: "POST", headers: { cookie: adminA.cookie }, body: { source: "parts" } });
    assert.equal(r.json().results.parts.ok, false, r.text);
    assert.equal(decoy, 0, "neither the parts feed nor the AI connection reached inside the network");
    pass("write API, AI agent and parts feed: saved only in their own company, and stopped at the hosting network");
  }

  // ---------- 9. trouble in one company ----------
  g.workers.list.get(A.id).child.kill("SIGKILL");
  assert.equal((await ask(hostB, "/")).status, 200);
  await up(hostA);
  must("suspend", "alpha");
  await wait("A paused", async () => (await ask(hostA, "/")).status === 403);
  assert.equal((await ask(hostA, "/api/v1/items", { headers: bearer(apiA) })).status, 403);
  assert.equal((await ask(hostB, "/")).status, 200);
  must("resume", "alpha");
  await up(hostA);
  must("rotate-password", "alpha");
  await wait("A restarted with the new password", async () => g.workers.list.get(A.id)?.tenant.version === 4 && (await ask(hostA, "/")).status === 200);
  await assert.rejects((async () => { const old = tenantPool(env, A, secretA); try { await old.query("SELECT 1"); } finally { await old.end(); } })(), /password authentication failed/);
  assert.equal((await ask(hostA, "/api/v1/items", { headers: bearer(apiA) })).status, 200, "data and API tokens survive a restart");
  pass("a crash, a pause and a password change in one company leave the other running");

  // ---------- 10. export, restore, delete ----------
  const file = path.join(dir, "alpha-export.json");
  must("export", "alpha", file);
  assert.ok(!cli("export", "alpha", file).ok, "never overwrites a file");
  const saved = JSON.parse(readFileSync(file, "utf8"));
  assert.ok(!JSON.stringify(saved).includes(ana.body.externalId), "holds nothing from the other company");
  must("create", spec("copy", idA), "--from", file);
  const C = (await owner.query("SELECT * FROM boxy_control.tenants WHERE slug='copy'")).rows[0],
    asC = tenantPool(env, C, open(key, C.id, C.sealed));
  assert.equal((await asC.query("SELECT count(*)::int n FROM boxy_legacy_journal")).rows[0].n, saved.events.length);
  await asC.end();
  await up(C.host);
  const adminC = await signIn(C.host, idA, "alpha-dir-admin");
  assert.equal((await stateOf(C.host, adminC.cookie)).buildPlan[0].qty, 78, "the restored copy has the last change");
  assert.ok(!cli("delete", "alpha", "--confirm", "alpha").ok, "must be suspended first");
  must("suspend", "alpha");
  assert.ok(!cli("delete", "alpha").ok, "must be confirmed");
  await wait("A deleted", () => cli("delete", "alpha", "--confirm", "alpha").ok);
  assert.equal((await owner.query("SELECT count(*)::int n FROM information_schema.schemata WHERE schema_name=$1", [A.id])).rows[0].n, 0);
  assert.equal((await owner.query("SELECT count(*)::int n FROM pg_roles WHERE rolname=$1", [A.id])).rows[0].n, 0);
  assert.equal((await owner.query("SELECT sealed FROM boxy_control.tenants WHERE id=$1", [A.id])).rows[0].sealed, null);
  await wait("A's address is gone", async () => (await ask(hostA, "/")).status === 404);
  assert.equal((await stateOf(C.host, adminC.cookie)).items.length, sA.items.length + added);
  assert.equal((await ask(hostB, "/scim/v2/Users", { headers: bearer(fresh) })).status, 200);
  env.BOXY_NEW_MASTER_KEY = randomBytes(32).toString("hex");
  must("rotate-master-key");
  assert.ok(!cli("suspend", "bravo").ok, "the old key no longer opens anything");
  env.BOXY_MASTER_KEY = env.BOXY_NEW_MASTER_KEY;
  must("suspend", "bravo");
  assert.ok((await owner.query("SELECT count(*)::int n FROM boxy_control.events")).rows[0].n >= 9);
  pass("export, restore into a new company and permanent deletion, with the others untouched; master key change");
} catch (e) {
  failed = e;
  console.error(e);
} finally {
  for (const f of clean.reverse()) try { await f(); } catch {}
  rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
