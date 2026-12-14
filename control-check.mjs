import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { controls } from "./stewardship.mjs";
import { buildSeed } from "./src/data/seed.js";
process.umask(0o077);
process.chdir(mkdtempSync(join(tmpdir(), "boxy-qa-")));
const db = new DatabaseSync("pilot.sqlite");
db.exec(
  "CREATE TABLE workspace(id INTEGER PRIMARY KEY, body TEXT); CREATE TABLE users(key TEXT PRIMARY KEY,id TEXT)",
);
const m = controls(db),
  s = buildSeed(),
  admin = s.users.find((u) => u.role === "Admin"),
  sessions = new Map();
m.save(s, "System", "Initial seed");
m.auto();
assert.equal(readdirSync("backups").length, 1);
const staff = m.manage(
  m.read(),
  admin,
  { command: "create", name: "Pilot reviewer", role: "Viewer" },
  sessions,
);
assert.ok(staff.code);
sessions.set("trial", { id: staff.id });
m.manage(m.read(), admin, { command: "disable", id: staff.id }, sessions);
assert.equal(sessions.size, 0);
assert.ok(
  m.manage(m.read(), s.users[0], { command: "backup" }, sessions).error,
);
const result = m.manage(m.read(), admin, { command: "backup" }, sessions);
assert.equal(result.journal.count, 3);
assert.equal(result.backups.length, 2);
const restored = new DatabaseSync("backups/" + result.backups[0], {
  readOnly: true,
});
assert.equal(m.verify(restored).head, result.journal.head);
assert.throws(() => db.exec("DELETE FROM journal"));
db.exec("UPDATE workspace SET body='{}'");
assert.throws(() => m.verify());
db.close();
restored.close();
console.log(
  "PASS backup creation, snapshot integrity, independent permissions, session revocation and journal checks",
);
