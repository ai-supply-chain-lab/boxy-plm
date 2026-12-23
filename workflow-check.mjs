// Custom fields and workflows on a running team server, with separate accounts over HTTP.
// Run with: node workflow-check.mjs   (needs a built dist/index.html)
// Uses a server in a temporary folder. The real pilot is not touched.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, symlinkSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "boxy-workflow-"));
for (const x of ["dist", "src"]) symlinkSync(join(here, x), join(dir, x));
const PORT = 4188, H = "http://127.0.0.1:" + PORT;
const server = spawn(process.execPath, [join(here, "team.mjs")], {
  cwd: dir,
  env: { ...process.env, BOXY_TEST: "1", PORT: String(PORT), ERP_GATEWAY: "", AI_GATEWAY: "", MARKET_GATEWAY: "", BOXY_HOSTED: "" },
  stdio: ["ignore", "ignore", "inherit"],
});
process.on("exit", () => {
  server.kill();
  rmSync(dir, { recursive: true, force: true });
});
try {
  for (let i = 0; i < 50; i++)
    try { await fetch(H + "/"); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
  const codes = Object.fromEntries(readFileSync(join(dir, "test-codes.tsv"), "utf8").split("\n").map((l) => [l.split("\t")[0], l.split("\t")[3]]));
  const jar = {};
  for (const id of ["u1", "u2", "u3", "u4", "u5", "u6"]) {
    const r = await fetch(H + "/login", { method: "POST", redirect: "manual", headers: { Origin: H, "Content-Type": "application/x-www-form-urlencoded" }, body: "code=" + codes[id] });
    jar[id] = r.headers.get("set-cookie").split(";")[0];
  }
  const state = async (id) => (await (await fetch(H + "/live/state", { headers: { Cookie: jar[id] } })).json()).state;
  const act = async (id, name, payload) => {
    const serial = (await state(id)).serial || 0;
    const r = await fetch(H + "/action", { method: "POST", headers: { Origin: H, Cookie: jar[id], "Content-Type": "application/json" }, body: JSON.stringify({ serial, name, payload, proof: codes[id] }) });
    return r.json();
  };
  const op = (id, kind, fields, target) => act(id, "operation", { kind, id: target, fields });
  const ok = (r) => { assert.ok(!r.error, r.error); return r.state; };
  const no = (r, text) => assert.match(r.error || "", text);
  const flow = (stages) => ({ name: "Regulatory first", type: "ECO", days: 4, when: {}, stages: stages.map((roles, i) => ({ name: "Stage " + (i + 1), steps: roles.map((role) => ({ role })) })) });

  no(await op("u1", "flowSave", flow([["Engineering"]])), /Admin/);
  ok(await op("u5", "fieldSave", { name: "Customer notice", on: "change", type: "yesno", required: true }));
  ok(await op("u5", "deptAdd", { name: "Regulatory" }));
  ok(await op("u5", "deptMember", { department: "Regulatory" }, "u6"));
  let s = ok(await op("u5", "flowSave", flow([["Regulatory"]])));
  const wf = s.workflows[0].id;
  no(await op("u5", "flowState", { on: true }, wf), /Add Engineering/);
  ok(await op("u5", "flowSave", flow([["Regulatory"], ["Engineering", "Supply Chain", "Quality"]]), wf));
  ok(await op("u5", "flowState", { on: true }, wf));
  console.log("PASS setup: Admin only, and an incomplete workflow cannot be switched on");

  s = ok(await act("u1", "createEcoFromEcr", { ecrId: "ECR-0012" }));
  const id = s.changes.find((c) => c.type === "ECO" && c.status === "Draft" && c.linked.includes("ECR-0012")).id;
  ok(await act("u1", "updateChange", { changeId: id, patch: { effectiveDate: "2099-01-01" } }));
  no(await act("u1", "submitChange", { changeId: id }), /Customer notice/);
  ok(await act("u1", "updateChange", { changeId: id, patch: { custom: { "Customer notice": "No" } } }));
  ok(await act("u1", "submitChange", { changeId: id }));
  console.log("PASS custom field: required answer enforced by the server");

  const sign = (u, role) => act(u, "decide", { changeId: id, role, decision: "Approved", comment: "Checked", checklist: [true, true, true] });
  assert.ok((await sign("u4", "Quality")).error, "stage 2 must wait");
  assert.ok((await sign("u5", "Regulatory")).error, "an Admin cannot sign for someone else in team mode");
  no(await act("u1", "releaseChange", { changeId: id }), /approve/);
  ok(await sign("u6", "Regulatory"));
  no(await act("u1", "updateChange", { changeId: id, patch: { custom: { "Customer notice": "Yes" } } }), /Draft/);
  for (const [u, role] of [["u4", "Quality"], ["u2", "Engineering"], ["u3", "Supply Chain"]]) ok(await sign(u, role));
  assert.equal((await state("u1")).changes.find((c) => c.id === id).status, "Approved");
  assert.equal((await state("u6")).hidden.costs, "none");
  console.log("PASS signing: separate accounts, stage order, content lock, costs hidden from the new department");
  process.exit(0);
} catch (e) {
  console.error(e);
  process.exit(1);
}
