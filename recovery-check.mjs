import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, basename } from "node:path";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { buildSeed } from "./src/data/seed.js";
import { controls } from "./stewardship.mjs";
import { restoreTest } from "./recovery.mjs";
process.umask(0o077);
process.chdir(mkdtempSync(join(tmpdir(), "boxy-drill-")));
process.env.BOXY_BACKUP_KEY = randomBytes(32).toString("hex");
process.env.BOXY_BACKUP_DIR = "mirror";
const db = new DatabaseSync("pilot.sqlite");
db.exec(
  "CREATE TABLE workspace(id INTEGER PRIMARY KEY,body TEXT); CREATE TABLE users(key TEXT PRIMARY KEY,id TEXT)",
);
const store = controls(db),
  s = buildSeed();
s.files.push({ data: "dGVzdA==", size: 4, id: "proof" });
store.save(s, "System", "Initial seed");
// every attachment that carries data is restored, the starter certificates included
const withData = s.files.filter((f) => f.data).length;
const backup =
    "backups/" +
    store.manage(
      s,
      s.users.find((x) => x.role === "Admin"),
      { command: "backup" },
    ).backups[0],
  mirror = "mirror/" + basename(backup) + ".enc";
assert.equal(restoreTest(mirror, "restored.sqlite").files, withData);
assert.deepEqual(readFileSync("restored.sqlite"), readFileSync(backup));
assert.throws(() => restoreTest(backup, "pilot.sqlite"));
assert.equal(
  store.manage(
    s,
    s.users.find((x) => x.role === "Admin"),
    { command: "drill" },
  ).drill.files,
  withData,
);
const bytes = readFileSync(mirror);
bytes[90] ^= 1;
writeFileSync("broken.enc", bytes);
assert.throws(() => restoreTest("broken.enc"));
db.close();
console.log(
  "PASS encrypted mirror, restore to new database, attachment, overwrite refusal, tamper rejection",
);
