// A throwaway PostgreSQL server with TLS, for local checks. Needs the PostgreSQL programs installed.
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, chownSync, existsSync, mkdirSync, readdirSync, copyFileSync, chmodSync } from "node:fs";
import path from "node:path";
import net from "node:net";
const port = () => new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
export async function postgresServer(dir, tls, password) {
  const root = "/usr/lib/postgresql",
    places = [process.env.PG_BIN, ...(existsSync(root) ? readdirSync(root).sort().reverse().map((v) => path.join(root, v, "bin")) : []), "/opt/homebrew/opt/postgresql@17/bin", "/opt/homebrew/opt/postgresql@16/bin"],
    bin = places.find((x) => x && existsSync(path.join(x, "initdb")));
  if (!bin) throw Error("PostgreSQL programs not found. Install PostgreSQL 16 or later, or set PG_BIN to its bin folder.");
  // PostgreSQL refuses to run as root, so step down to its own user when needed.
  const as = process.getuid() === 0 ? { uid: Number(execFileSync("id", ["-u", "postgres"])), gid: Number(execFileSync("id", ["-g", "postgres"])) } : {};
  const data = path.join(dir, "pg");
  mkdirSync(data);
  for (const f of ["key", "cert"]) { copyFileSync(tls[f], path.join(data + "-" + f)); chmodSync(data + "-" + f, 0o600); if (as.uid) chownSync(data + "-" + f, as.uid, as.gid); }
  const pw = data + "-pw";
  appendFileSync(pw, password, { mode: 0o600 });
  if (as.uid) for (const f of [data, pw]) chownSync(f, as.uid, as.gid);
  execFileSync(path.join(bin, "initdb"), ["-D", data, "-U", "owner", "-A", "scram-sha-256", "--pwfile", pw, "-E", "UTF8"], { ...as, cwd: "/", stdio: "pipe" });
  const p = await port();
  // Only TLS connections are accepted, as on the hosted database.
  const child = spawn(path.join(bin, "postgres"), ["-D", data, "-p", p, "-c", "listen_addresses=127.0.0.1", "-c", "unix_socket_directories=", "-c", "ssl=on", "-c", "ssl_key_file=" + data + "-key", "-c", "ssl_cert_file=" + data + "-cert", "-c", "fsync=off"], { ...as, cwd: "/", stdio: "pipe" });
  let out = "";
  child.stderr.on("data", (x) => (out += x));
  for (let i = 0; !out.includes("ready to accept connections"); i++) {
    if (i > 100 || child.exitCode !== null) throw Error("PostgreSQL did not start: " + out);
    await new Promise((r) => setTimeout(r, 100));
  }
  return { port: p, bin, url: `postgres://owner:${password}@localhost:${p}/postgres`, stop: () => new Promise((r) => { child.once("exit", r); child.kill("SIGINT"); }) };
}
