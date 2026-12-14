import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  createHash,
} from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  copyFileSync,
  unlinkSync,
  rmdirSync,
} from "node:fs";
import { join, basename, resolve } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
function key() {
  if (!/^[a-f0-9]{64}$/i.test(process.env.BOXY_BACKUP_KEY || ""))
    throw Error("Expected BOXY_BACKUP_KEY as 64 hex digits");
  return Buffer.from(process.env.BOXY_BACKUP_KEY, "hex");
}
function decode(data) {
  const d = createDecipheriv("aes-256-gcm", key(), data.subarray(0, 12));
  d.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([d.update(data.subarray(28)), d.final()]);
}
export function mirror(file) {
  const folder = process.env.BOXY_BACKUP_DIR;
  if (!folder) return;
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key(), iv);
  const plain = readFileSync(file);
  const payload = Buffer.concat([cipher.update(plain), cipher.final()]);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const dest = join(folder, basename(file) + ".enc");
  writeFileSync(dest, Buffer.concat([iv, cipher.getAuthTag(), payload]), {
    flag: "wx",
    mode: 0o600,
  });
  if (!decode(readFileSync(dest)).equals(plain))
    throw Error("Backup check failed");
}
const digest = (x) => createHash("sha256").update(x).digest("hex");
export function restoreTest(file, dest) {
  const data = readFileSync(file),
    bytes = file.endsWith(".enc") ? decode(data) : data;
  const dir = mkdtempSync(join(tmpdir(), "boxy-check-")),
    path = join(dir, "copy.sqlite");
  let db;
  try {
    writeFileSync(path, bytes, { mode: 0o600 });
    db = new DatabaseSync(path, { readOnly: true });
    if (db.prepare("PRAGMA integrity_check").get().integrity_check !== "ok")
      throw Error("SQLite check failed");
    let count = 0,
      head = "",
      event;
    for (const row of db
      .prepare("SELECT * FROM journal ORDER BY seq")
      .iterate()) {
      if (row.seq !== ++count || digest(head + row.event) !== row.digest)
        throw Error("Invalid journal");
      head = row.digest;
      event = JSON.parse(row.event);
    }
    const raw = db.prepare("SELECT body FROM workspace WHERE id=1").get().body;
    if (event?.workspace !== digest(raw)) throw Error("Workspace mismatch");
    const s = JSON.parse(raw);
    const users = db.prepare("SELECT id FROM users").all();
    const files = s.files.filter((f) => f.data);
    for (const f of files)
      if (Buffer.from(f.data, "base64").length !== f.size)
        throw Error("Attachment length mismatch " + f.id);
    if (dest) writeFileSync(dest, bytes, { mode: 0o600, flag: "wx" });
    return {
      head,
      count,
      files: files.length,
      items: s.items.length,
      accounts: users.length,
      changes: s.changes.length,
    };
  } finally {
    db?.close();
    unlinkSync(path);
    rmdirSync(dir);
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  if (!process.argv[2])
    throw Error("Specify a backup file and optionally a new destination");
  console.log(restoreTest(process.argv[2], process.argv[3]));
}
