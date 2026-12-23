// Onshape import through the real team server, against the stand-in in onshape-sandbox.mjs.
// Run with: node onshape-check.mjs   (needs a built dist/index.html)
// This proves Boxy's side only. It does not prove that a real Onshape account answers the same way.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { IDS, startOnshapeSandbox } from "./onshape-sandbox.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "boxy-onshape-"));
for (const x of ["dist", "src"]) symlinkSync(join(here, x), join(dir, x));
const PORT = 4197, H = "http://127.0.0.1:" + PORT;
const onshape = await startOnshapeSandbox();
const boot = (keys) =>
  spawn(process.execPath, [join(here, "team.mjs")], {
    cwd: dir,
    env: { ...process.env, BOXY_TEST: "1", PORT: String(PORT), ERP_GATEWAY: "", AI_GATEWAY: "", MARKET_GATEWAY: "", BOXY_HOSTED: "", ...keys },
    stdio: ["ignore", "ignore", "inherit"],
  });
const server = boot({ ONSHAPE_ACCESS_KEY: "sandbox-access", ONSHAPE_SECRET_KEY: "sandbox-secret", ONSHAPE_BASE_URL: onshape.url });
process.on("exit", () => {
  server.kill();
  onshape.close();
  rmSync(dir, { recursive: true, force: true });
});
for (let i = 0; ; i++) {
  try {
    if ((await fetch(H + "/")).status) break;
  } catch {
    assert.ok(i < 60, "the server did not start");
    await new Promise((r) => setTimeout(r, 150));
  }
}
const codes = Object.fromEntries(readFileSync(join(dir, "test-codes.tsv"), "utf8").split("\n").map((l) => [l.split("\t")[0], l.split("\t")[3]]));
const login = async (id) => (await fetch(H + "/login", { method: "POST", redirect: "manual", headers: { Origin: H, "Content-Type": "application/x-www-form-urlencoded" }, body: "code=" + codes[id] })).headers.get("set-cookie").split(";")[0];
const engineer = await login("u1"), viewer = await login("u6");
const page = async (cookie) => (await fetch(H + "/", { headers: { Cookie: cookie } })).text();
const post = async (cookie, path, body, headers = {}) => {
  const r = await fetch(H + path, { method: "POST", headers: { Origin: H, Cookie: cookie, "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const link = onshape.url + "/documents/" + IDS.did + "/v/" + IDS.vid + "/e/" + IDS.eid;

assert.ok((await post(viewer, "/cad/onshape", { link })).status === 403, "a viewer may not read from Onshape");
assert.ok((await post("", "/cad/onshape", { link })).status >= 300, "nobody without a login");
assert.ok((await post(engineer, "/cad/onshape", { link }, { Origin: "https://example.test" })).status >= 400, "not from another site");
assert.equal(onshape.calls.length, 0, "a refused person must not cause a call to Onshape");
console.log("PASS access: only a signed-in person with the CAD right reaches Onshape");

const read = await post(engineer, "/cad/onshape", { link });
assert.equal(read.status, 200, JSON.stringify(read.body));
assert.deepEqual(read.body.rows.map((r) => r.qty), [4, 1, 1, 2]);
onshape.set(403);
const refused = await post(engineer, "/cad/onshape", { link });
assert.match(refused.body.error, /may not read this document/);
onshape.set("ok");
console.log("PASS reading: signed requests, redirect followed, plain reason on refusal");

const { rows, project } = read.body;
const by = (pn) => rows.find((r) => r.partNumber === pn).key;
const choices = { [by("700-00501")]: { useRevision: "B" }, [rows.find((r) => !r.partNumber).key]: { create: { category: "Mechanical", description: "Card support bracket, sheet steel" } } };
const serial = Number((await page(engineer)).match(/"serial":(\d+)/)?.[1] || 0); // a new server starts at 0
const done = await post(engineer, "/action", { serial, name: "operation", payload: { kind: "cadImport", fields: { source: "onshape", project: project.key, title: project.title, label: project.label, url: project.url, item: "100-00011", rows, choices } } });
assert.ok(!done.body.error, done.body.error);
const html = await page(engineer);
assert.match(html, /"cadImports":\[\{[^\]]*"source":"onshape"[^\]]*"label":"Version V3 pilot build"/);
assert.match(html, /Update 100-00011 BOM from Onshape/);
assert.doesNotMatch(html, /sandbox-(access|secret)/, "the key must never reach the browser");
console.log("PASS import: the BOM is on a Draft change order, saved by the server, and no key left it");
process.exit(0);
