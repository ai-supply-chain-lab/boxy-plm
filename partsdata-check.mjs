// Parts data check on a running team server: the stand-in provider sends an end-of-life notice,
// and a draft ECR with quantity and cost must be there for the planner, with nothing typed.
// Run with: node partsdata-check.mjs   (needs a built dist/index.html)
// Uses a new database in a temporary folder. The real pilot is not touched.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, symlinkSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createProvider, SANDBOX_MAP } from "./partsdata-sandbox.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "boxy-parts-"));
symlinkSync(join(here, "dist"), join(dir, "dist"));
symlinkSync(join(here, "src"), join(dir, "src"));
const PORT = 4197,
  H = "http://127.0.0.1:" + PORT;
const { server: provider, box } = createProvider();
await new Promise((r) => provider.listen(0, "127.0.0.1", r));
// only what the server needs, so settings on this computer cannot point it at a real service
const server = spawn(process.execPath, [join(here, "team.mjs")], {
  cwd: dir,
  env: { PATH: process.env.PATH, HOME: dir, PORT: String(PORT), PARTS_DATA_GATEWAY: "http://127.0.0.1:" + provider.address().port, PARTS_DATA_TOKEN: "sandbox", PARTS_DATA_NAME: "Stand-in", PARTS_DATA_MAP: JSON.stringify(SANDBOX_MAP) },
  stdio: ["ignore", "ignore", "inherit"],
});
const stop = () => {
  server.kill();
  provider.close();
  rmSync(dir, { recursive: true, force: true });
};
process.on("exit", stop);

try {
  for (let i = 0; i < 50; i++)
    try {
      await fetch(H + "/");
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  const codes = Object.fromEntries(readFileSync(join(dir, "access-codes.tsv"), "utf8").split("\n").map((l) => [l.split("\t")[0], l.split("\t")[3]]));
  const login = async (id) => (await fetch(H + "/login", { method: "POST", redirect: "manual", headers: { Origin: H, "Content-Type": "application/x-www-form-urlencoded" }, body: "code=" + codes[id] })).headers.get("set-cookie").split(";")[0];
  const sync = (cookie) => fetch(H + "/live/sync", { method: "POST", headers: { Origin: H, Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify({ source: "parts" }) });

  const planner = await login("u3"),
    quality = await login("u4");
  assert.equal((await sync(quality)).status, 403, "a Quality approver cannot start a refresh");
  assert.equal(box.calls.length, 0);
  const r = await (await sync(planner)).json();
  assert.equal(r.results.parts.ok, true, r.results.parts.detail);
  const ecr = r.state.changes.find((c) => c.notice);
  assert.equal(ecr.status, "Draft");
  assert.ok(ecr.notice.lines[0].buy > 0 && ecr.notice.cash > 0);
  console.log("PASS notice to draft ECR: " + ecr.id + ", buy " + ecr.notice.lines[0].buy + ", cost " + ecr.notice.cash + ", nothing typed");

  const other = await (await fetch(H + "/", { headers: { Cookie: quality } })).text();
  assert.ok(other.includes(ecr.id));
  assert.ok(!other.includes(String(ecr.notice.cash)), "Quality must not receive the cost");
  console.log("PASS the cost never reaches a role that may not see supplier prices");

  const again = await (await sync(planner)).json();
  assert.equal(again.state.changes.filter((c) => c.notice).length, 1);
  console.log("PASS a second refresh drafts nothing twice");
} finally {
  stop();
}
process.exit(0);
