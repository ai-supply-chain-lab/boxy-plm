// Proves the cloud image has every file the server needs to start.
// Run with: node image-check.mjs   (needs a built dist/index.html)
// Reads the runtime COPY lines of infra/Dockerfile, applies .dockerignore,
// copies only those files to a temporary folder and starts the server there.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const dockerfile = readFileSync(join(here, "infra/Dockerfile"), "utf8");
const runtime = dockerfile.slice(dockerfile.indexOf("AS runtime"));
const ignored = readFileSync(join(here, ".dockerignore"), "utf8")
  .split("\n")
  .map((x) => x.trim())
  .filter(Boolean)
  .map((p) => new RegExp("^" + p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*") + "$"));
const files = runtime
  .split("\n")
  .filter((l) => /^COPY (?!--from)/.test(l))
  .flatMap((l) => l.split(/\s+/).slice(1, -1));

const dir = mkdtempSync(join(tmpdir(), "boxy-image-"));
let server;
const stop = () => {
  server?.kill();
  rmSync(dir, { recursive: true, force: true });
};
process.on("exit", stop);

for (const f of files) {
  assert.ok(existsSync(join(here, f)), "Dockerfile copies a file that does not exist: " + f);
  assert.ok(!ignored.some((r) => r.test(f)), ".dockerignore removes a file the Dockerfile copies: " + f);
  cpSync(join(here, f), join(dir, f), { recursive: true });
}
symlinkSync(join(here, "node_modules"), join(dir, "node_modules"));
symlinkSync(join(here, "dist"), join(dir, "dist"));

const PORT = 4196;
let errors = "";
server = spawn(process.execPath, ["team.mjs"], {
  cwd: dir,
  env: { ...process.env, BOXY_TEST: "1", PORT: String(PORT), BOXY_HOSTED: "", ERP_GATEWAY: "", AI_GATEWAY: "", MARKET_GATEWAY: "" },
  stdio: ["ignore", "ignore", "pipe"],
});
server.stderr.on("data", (d) => (errors += d));
let status = 0;
for (let i = 0; i < 50 && !status && server.exitCode === null; i++) {
  await new Promise((r) => setTimeout(r, 100));
  status = await fetch("http://127.0.0.1:" + PORT + "/").then((r) => r.status, () => 0);
}
assert.equal(status, 200, "The server did not start from the image file set.\n" + errors.split("\n").filter((l) => /Error|Cannot find/.test(l)).join("\n"));
console.log("PASS image file set: " + files.join(", ") + " start the server");
process.exit(0);
