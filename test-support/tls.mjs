// A throwaway certificate authority for local checks, so TLS stays switched on.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, chmodSync } from "node:fs";
import path from "node:path";
export function certificates(dir) {
  const at = (x) => path.join(dir, x);
  const ssl = (...a) => execFileSync("openssl", a, { cwd: dir, stdio: "pipe" });
  ssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=Boxy local check", "-keyout", "ca.key", "-out", "ca.crt", "-addext", "basicConstraints=critical,CA:TRUE");
  ssl("req", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=localhost", "-keyout", "server.key", "-out", "server.csr");
  writeFileSync(at("ext"), "subjectAltName=DNS:localhost,IP:127.0.0.1\n");
  ssl("x509", "-req", "-in", "server.csr", "-CA", "ca.crt", "-CAkey", "ca.key", "-CAcreateserial", "-days", "2", "-extfile", "ext", "-out", "server.crt");
  chmodSync(at("server.key"), 0o600);
  return { ca: at("ca.crt"), key: at("server.key"), cert: at("server.crt"), read: (x) => readFileSync(at(x)) };
}
