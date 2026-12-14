import { mirror, restoreTest } from "./recovery.mjs";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, existsSync, renameSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const hash = (x) => createHash("sha256").update(x).digest("hex");
export function controls(db, test = false) {
  db.exec(`CREATE TABLE IF NOT EXISTS journal (seq INTEGER PRIMARY KEY, event TEXT NOT NULL, digest TEXT NOT NULL);
 CREATE TRIGGER IF NOT EXISTS journal_lock_update BEFORE UPDATE ON journal BEGIN SELECT RAISE(ABORT,'Journal is append only'); END;
 CREATE TRIGGER IF NOT EXISTS journal_lock_delete BEFORE DELETE ON journal BEGIN SELECT RAISE(ABORT,'Journal is append only'); END;`);
  const last = () =>
    db.prepare("SELECT * FROM journal ORDER BY seq DESC LIMIT 1").get();
  const read = () =>
    JSON.parse(db.prepare("SELECT body FROM workspace WHERE id=1").get().body);
  const append = (raw, actor, action) => {
    const event = JSON.stringify({
      time: new Date().toISOString(),
      actor,
      action,
      workspace: hash(raw),
    });
    db.prepare("INSERT INTO journal(event,digest) VALUES (?,?)").run(
      event,
      hash((last()?.digest || "") + event),
    );
  };
  function verify(target = db) {
    let prev = "",
      count = 0,
      row;
    for (const item of target
      .prepare("SELECT * FROM journal ORDER BY seq")
      .iterate()) {
      if (item.seq !== ++count || hash(prev + item.event) !== item.digest)
        throw Error("Journal verification failed.");
      row = item;
      prev = item.digest;
    }
    const raw = target
      .prepare("SELECT body FROM workspace WHERE id=1")
      .get()?.body;
    if (!row || !raw || JSON.parse(row.event).workspace !== hash(raw))
      throw Error("Snapshot does not match the journal.");
    return { count, head: prev };
  }
  if (db.prepare("SELECT 1 FROM workspace").get()) {
    if (!last())
      append(
        db.prepare("SELECT body FROM workspace WHERE id=1").get().body,
        "System",
        "Existing pilot baseline",
      );
    verify();
  }
  const backups = () =>
    test || !existsSync("backups")
      ? []
      : readdirSync("backups")
          .filter((x) => /^pilot-[0-9TZ-]+\.sqlite$/.test(x))
          .sort()
          .reverse();
  function snapshot(manual = false) {
    if (test) return;
    const stamp = new Date().toISOString().replace(/[.:]/g, "-");
    if (
      !manual &&
      backups().some((x) => x.startsWith("pilot-" + stamp.slice(0, 10)))
    )
      return;
    mkdirSync("backups", { recursive: true, mode: 0o700 });
    const file = "backups/pilot-" + stamp + ".sqlite";
    db.prepare("VACUUM INTO ?").run(file + ".tmp");
    const check = new DatabaseSync(file + ".tmp", { readOnly: true });
    try {
      if (
        check.prepare("PRAGMA integrity_check").get().integrity_check !== "ok"
      )
        throw Error("Database check failed.");
      verify(check);
    } finally {
      check.close();
    }
    renameSync(file + ".tmp", file);
    if (!test) mirror(file);
    return file;
  }
  let problem = "";
  function auto() {
    try {
      if (snapshot()) problem = "";
    } catch (e) {
      problem =
        "Backup or encrypted mirror failed. Check destination, key and available space.";
      console.error(problem);
    }
  }
  function save(
    s,
    actor = s.currentUserId,
    action = s.audit[0]?.action,
    extra,
  ) {
    const raw = JSON.stringify(s);
    db.exec("BEGIN IMMEDIATE");
    try {
      const old = db
        .prepare("SELECT body FROM workspace WHERE id=1")
        .get()?.body;
      if (
        old &&
        ((JSON.parse(old).serial || 0) + 1 !== s.serial ||
          JSON.parse(last().event).workspace !== hash(old))
      )
        throw Error("Stale update");
      if (extra) extra();
      db.prepare("INSERT OR REPLACE INTO workspace VALUES (1,?)").run(raw);
      append(raw, actor, action);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    if (action !== "Initial seed") auto();
  }
  function manage(s, actor, p, sessions) {
    if (actor.role !== "Admin") return { error: "Admin required." };
    if (p.command === "drill") {
      const file = backups()[0];
      if (!file) return { error: "Create a backup first." };
      try {
        return { drill: restoreTest("backups/" + file), file };
      } catch {
        return {
          error: "Recovery check failed. Preserve backup and inspect offline.",
        };
      }
    }
    if (p.command === "inspect" || p.command === "backup") {
      const journal = verify();
      if (p.command === "backup") {
        snapshot(true);
        problem = "";
      }
      const enabled = new Set(
        db
          .prepare("SELECT id FROM users")
          .all()
          .map((x) => x.id),
      );
      const accounts = [
        ...s.users,
        ...s.suppliers.map((x) => ({
          id: "vendor-" + x.id,
          name: x.name,
          role: "Supplier",
        })),
      ].map((x) => ({ ...x, active: enabled.has(x.id) }));
      return { accounts, journal, backups: backups().slice(0, 10), problem };
    }
    if (!["create", "issue", "disable"].includes(p.command))
      return { error: "Unknown account operation." };
    let id = p.id;
    if (p.command === "create") {
      const name = String(p.name || "").trim();
      if (
        !name ||
        name.length > 65 ||
        /[\r\n\t]/.test(name) ||
        s.users.some((x) => x.name.toLowerCase() === name.toLowerCase())
      )
        return { error: "Enter a unique staff name." };
      if (
        ![
          "Engineer",
          "Viewer",
          "Engineering",
          "Quality",
          "Supply Chain",
          "Admin",
        ].includes(p.role)
      )
        return { error: "Choose a role." };
      const reviewer = ["Engineering", "Quality", "Supply Chain"].includes(
        p.role,
      );
      id = "staff-" + randomBytes(8).toString("hex");
      s.users.push({
        name,
        id,
        title: p.role,
        role: reviewer ? "Approver" : p.role,
        ...(reviewer ? { approvalRole: p.role } : {}),
      });
    }
    if (
      id === actor.id ||
      (!s.users.some((x) => x.id === id) &&
        !s.suppliers.some((x) => "vendor-" + x.id === id))
    )
      return { error: "Choose another existing account." };
    const code =
      p.command === "disable" ? null : randomBytes(24).toString("hex");
    s.audit.unshift({
      id: "a" + ++s.seq.misc,
      user: actor.name,
      at: new Date().toISOString(),
      target: id,
      action: "Account " + p.command,
      detail: p.command === "create" ? p.role : "",
    });
    s.serial = (s.serial || 0) + 1;
    save(s, actor.id, "Account " + p.command, () => {
      db.prepare("DELETE FROM users WHERE id=?").run(id);
      if (code)
        db.prepare("INSERT INTO users VALUES (?,?)").run(hash(code), id);
    });
    for (const [token, v] of sessions) if (v.id === id) sessions.delete(token);
    return { code, id };
  }
  return { save, verify, manage, auto, read };
}
