// The front door for shared hosting. One web address per company:
//   acme.boxy.example.com  ->  Acme's own server process  ->  Acme's own database schema
//
// The gateway only decides which company an address belongs to, and passes the
// request to that company's process. Each process is the ordinary Boxy server
// (team.mjs), started with that company's settings and nobody else's, so every
// feature inside it is separated without having to know about companies.
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import pg from "pg";
import { connection, masterKey, open, tenants } from "./control.mjs";

const APP = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const HOP = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade", "expect"]);
const log = (...x) => console.log(new Date().toISOString(), ...x);

const page = (title, text) =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:15vh auto;padding:0 1rem}</style><h1>${title}</h1><p>${text}</p></html>`;
export const PAGES = {
  // The same answer for a deleted company and one that never existed.
  unknown: [404, "No workspace here", "Check the web address your company gave you."],
  suspended: [403, "This workspace is paused", "Ask your Boxy Admin or your Boxy contact to turn it on again. Nothing has been deleted."],
  starting: [503, "Starting your workspace", "This usually takes a few seconds. Reload the page."],
  busy: [429, "Too many requests", "Wait a minute, then try again."],
  bad: [400, "The request could not be read", "Reload the page and try again."],
  down: [503, "Boxy is not available", "Try again in a few minutes."],
};
function answer(res, kind) {
  const [status, title, text] = PAGES[kind];
  if (res.headersSent) return res.destroy();
  res.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    ...([429, 503].includes(status) ? { "Retry-After": status === 503 ? "5" : "60" } : {}),
  });
  res.end(page(title, text));
}

/** The complete environment of one company's process. Nothing is inherited from the gateway. */
export function workerEnv(env, tenant, secrets, port) {
  const db = connection(env, tenant.id, secrets.dbPassword);
  const out = {
    ...secrets.settings,
    NODE_ENV: "production",
    TZ: env.TZ || "UTC",
    PORT: String(port),
    BOXY_HOSTED: "1",
    BOXY_TENANT: tenant.id,
    PUBLIC_ORIGIN: "https://" + tenant.host,
    OIDC_ISSUER: secrets.signIn.issuer,
    OIDC_CLIENT_ID: secrets.signIn.clientId,
    OIDC_CLIENT_SECRET: secrets.signIn.clientSecret,
    OIDC_MFA_ACR: secrets.signIn.acr,
    OIDC_CLAIM: secrets.signIn.claim,
    BOXY_SCIM_TOKENS: secrets.scim.join(","),
    BOXY_SCIM_ROLES: JSON.stringify(secrets.roles),
  };
  const allow = [secrets.settings.BOXY_EGRESS_ALLOW, env.BOXY_EGRESS_ALLOW];
  if (db.connectionString) {
    const url = new URL(db.connectionString);
    out.DATABASE_URL = url.href;
    allow.push(url.hostname + ":" + (url.port || 5432));
  } else
    Object.assign(out, { CLOUD_SQL_INSTANCE: env.CLOUD_SQL_INSTANCE, DB_USER: tenant.id, DB_PASSWORD: secrets.dbPassword, DB_NAME: env.DB_NAME });
  out.BOXY_EGRESS_ALLOW = allow.filter(Boolean).join(",");
  if (env.NODE_EXTRA_CA_CERTS) out.NODE_EXTRA_CA_CERTS = env.NODE_EXTRA_CA_CERTS;
  return out;
}

const freePort = () =>
  new Promise((ok, no) => {
    const s = net.createServer().once("error", no);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });

/** Starts, watches and stops one server process per company. */
export class Workers {
  constructor(env, key) {
    Object.assign(this, { env, key, list: new Map() });
  }
  /** Match the running processes to the company list. */
  sync(rows) {
    const wanted = new Map(rows.filter((r) => r.status === "active").map((r) => [r.id, r]));
    for (const [id, w] of this.list) if (wanted.get(id)?.version !== w.tenant.version) this.stop(id);
    for (const [id, row] of wanted) if (!this.list.has(id)) this.start(row);
  }
  start(tenant, failures = 0) {
    const w = { tenant, failures, ready: false, stopped: false };
    this.list.set(tenant.id, w);
    this.launch(w).catch((e) => {
      log(tenant.id, "could not start:", e.message);
      this.retry(w);
    });
  }
  async launch(w) {
    const { tenant } = w,
      secrets = open(this.key, tenant.id, tenant.sealed);
    w.port = await freePort();
    if (w.stopped) return;
    // --permission: the process may read the program files and nothing else on
    // this computer. It cannot write files or start other programs.
    // --disable-sigusr1: another process cannot open a debugger on this one.
    // The memory limit keeps one very large company from taking everyone else's.
    w.child = spawn(process.execPath, ["--max-old-space-size=" + (Number(this.env.BOXY_MEMORY_MB) || 768), "--disable-sigusr1", "--permission", "--allow-fs-read=" + APP, "--import", pathToFileURL(path.join(APP, "saas/guard.mjs")).href, path.join(APP, "team.mjs")], {
      cwd: APP,
      env: workerEnv(this.env, tenant, secrets, w.port),
      stdio: ["ignore", "pipe", "pipe"],
    });
    const say = (chunk) => {
      for (const line of String(chunk).split("\n")) if (line.trim()) log(tenant.id, line.slice(0, 2000));
    };
    w.child.stdout.on("data", say);
    w.child.stderr.on("data", say);
    w.child.once("error", (e) => log(tenant.id, e.message));
    w.child.once("exit", (code) => {
      w.ready = false;
      if (w.stopped) return;
      log(tenant.id, "stopped by itself, code " + code);
      this.retry(w);
    });
    const until = Date.now() + 60000;
    while (!w.stopped && w.child.exitCode === null && Date.now() < until) {
      if (await this.answers(w)) {
        w.ready = true;
        w.since = Date.now();
        return log(tenant.id, "ready");
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!w.stopped && w.child.exitCode === null) w.child.kill("SIGKILL");
  }
  /** The process checks the company address itself, so only the right one answers 200. */
  answers(w) {
    return new Promise((done) => {
      const r = http.get({ host: "127.0.0.1", port: w.port, path: "/", headers: { host: w.tenant.host }, timeout: 5000 }, (res) => {
        res.resume();
        done(res.statusCode === 200);
      });
      r.on("error", () => done(false));
      r.on("timeout", () => r.destroy());
    });
  }
  retry(w) {
    if (w.stopped || this.list.get(w.tenant.id) !== w) return;
    const failures = w.since && Date.now() - w.since > 300000 ? 1 : w.failures + 1;
    setTimeout(() => {
      if (!w.stopped && this.list.get(w.tenant.id) === w) this.start(w.tenant, failures);
    }, Math.min(60000, 500 * 2 ** failures)).unref();
  }
  stop(id) {
    const w = this.list.get(id);
    if (!w) return;
    w.stopped = true;
    w.ready = false;
    this.list.delete(id);
    w.child?.kill("SIGTERM");
    if (w.child) setTimeout(() => w.child.exitCode === null && w.child.kill("SIGKILL"), 5000).unref();
  }
  stopAll() {
    for (const id of [...this.list.keys()]) this.stop(id);
  }
}

/** So many requests per minute for each company, so one cannot slow the others down. */
export function limiter(perMinute) {
  const buckets = new Map();
  return (id, now = Date.now()) => {
    const b = buckets.get(id) || { left: perMinute, at: now };
    b.left = Math.min(perMinute, b.left + ((now - b.at) / 60000) * perMinute);
    b.at = now;
    buckets.set(id, b);
    if (b.left < 1) return false;
    b.left -= 1;
    return true;
  };
}

/** The visitor's address. Proxies in front of us each add one entry at the end; anything before that is typed by the visitor. */
export function clientAddress(req, proxies) {
  const chain = String(req.headers["x-forwarded-for"] || "").split(",").map((x) => x.trim()).filter(Boolean);
  chain.push(req.socket.remoteAddress || "unknown");
  return chain[Math.max(0, chain.length - 1 - proxies)];
}

export async function gateway(env = process.env) {
  const key = masterKey(env),
    proxies = Number(env.BOXY_TRUSTED_PROXIES || 0),
    refresh = Number(env.BOXY_REFRESH_SECONDS || 5) * 1000,
    allowed = limiter(Number(env.BOXY_REQUESTS_PER_MINUTE || 1200)),
    db = new pg.Pool({ ...connection(env, "boxy_gateway", env.BOXY_GATEWAY_PASSWORD), max: 2, connectionTimeoutMillis: 10000 }),
    workers = new Workers(env, key);
  db.on("error", (e) => log("control database:", e.message));
  let byHost = new Map(),
    fresh = 0;
  async function reload() {
    try {
      const rows = await tenants(db);
      byHost = new Map(rows.map((r) => [r.host, r]));
      fresh = Date.now();
      workers.sync(rows);
    } catch (e) {
      log("company list unavailable:", e.message);
      if (!fresh) throw e;
    }
  }
  await reload();
  let timer = setTimeout(async function again() {
    await reload().catch(() => {});
    if (timer) timer = setTimeout(again, refresh);
  }, refresh);

  const server = http.createServer((req, res) => {
    if (req.url === "/healthz" && !byHost.has(req.headers.host)) {
      const ok = Date.now() - fresh < 300000;
      res.writeHead(ok ? 200 : 503, { "Content-Type": "text/plain" });
      return res.end(ok ? "ok" : "company list is out of date");
    }
    // Without a current list we cannot know who has been suspended, so stop.
    if (Date.now() - fresh > 300000) return answer(res, "down");
    if (!req.url.startsWith("/") || req.url.startsWith("//")) return answer(res, "bad");
    const tenant = byHost.get(req.headers.host);
    if (!tenant) return answer(res, "unknown");
    if (tenant.status !== "active") return answer(res, "suspended");
    if (!allowed(tenant.id)) return answer(res, "busy");
    const w = workers.list.get(tenant.id);
    if (!w?.ready) return answer(res, "starting");
    const headers = {};
    for (const [k, v] of Object.entries(req.headers))
      if (!HOP.has(k) && k !== "forwarded" && !/^x-(forwarded|real-ip|goog|boxy)/.test(k)) headers[k] = v;
    headers["x-forwarded-for"] = clientAddress(req, proxies);
    const up = http.request({ host: "127.0.0.1", port: w.port, method: req.method, path: req.url, headers }, (back) => {
      const out = {};
      for (const [k, v] of Object.entries(back.headers)) if (!HOP.has(k)) out[k] = v;
      out["strict-transport-security"] = "max-age=31536000";
      out["referrer-policy"] ??= "same-origin";
      out["content-security-policy"] ??= "frame-ancestors 'none'; object-src 'none'; base-uri 'none'";
      res.writeHead(back.statusCode, out);
      back.pipe(res);
      back.on("error", () => res.destroy());
    });
    up.on("error", () => (res.destroyed ? null : answer(res, "starting")));
    res.on("close", () => up.destroy());
    req.on("error", () => up.destroy());
    req.pipe(up);
  });
  // No WebSocket or tunnel is used, so refuse both.
  server.on("upgrade", (_, socket) => socket.destroy());
  server.on("connect", (_, socket) => socket.destroy());
  server.headersTimeout = 15000;
  server.requestTimeout = 120000;
  return {
    server,
    workers,
    reload,
    async close() {
      clearTimeout(timer);
      timer = null;
      workers.stopAll();
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      await db.end();
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const g = await gateway();
  g.server.listen(Number(process.env.PORT || 8080), process.env.BOXY_LISTEN || "127.0.0.1", () => log("Boxy gateway ready for", g.workers.list.size, "companies"));
  for (const signal of ["SIGTERM", "SIGINT"])
    process.once(signal, async () => {
      await g.close();
      process.exit(0);
    });
}
