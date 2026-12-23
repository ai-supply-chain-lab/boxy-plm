import { active, idleWindow, revocable } from "./src/lib/sessionPolicy.js";
const idle = idleWindow(process.env.BOXY_IDLE_MINUTES);

import { translate, fieldMap } from "./src/lib/erpMapping.js";
import { downloadFor } from "./src/lib/sharing.js";
import { mayApply } from "./src/lib/concurrency.js";
import { visible, level as permissionLevel } from "./src/lib/access.js";
let actionTail = Promise.resolve();
import { scheduleMarket } from "./market.mjs";
import { scheduleParts } from "./partsdata.mjs";
import {
  deliverQueued,
  connectorEndpoint,
  erpRequest,
  failureOf,
  inventoryPreview,
  openPosPreview,
  scheduleERP,
} from "./erp.mjs";
import { controls } from "./stewardship.mjs";
import { integrations } from "./integrations.mjs";
import { onshapeRoute } from "./src/server/onshape.mjs";
import { comparePacket } from "./src/lib/exchange.js";
import http from "node:http";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { randomBytes, createHash } from "node:crypto";
import { apply } from "./src/lib/actions.js";
import { buildSeed } from "./src/data/seed.js";
import { packet } from "./src/lib/rules.js";
import { redact, can } from "./src/lib/access.js";
import { api, mcp, eventOf, webhookBody, tokenLive } from "./src/lib/api.js";
import {
  applyQuote,
  preflight,
  dueAlerts,
  planAlerts,
} from "./src/lib/followup.js";
import { createHmac } from "node:crypto";
import { renameDemoValues } from "./src/lib/storage.js";
import { scimSettings, directoryEndpoint } from "./saas/tenant.mjs";
process.umask(0o077);
const port = Number(process.env.PORT || 4179),
  host = "127.0.0.1:" + port;
if (
  process.env.BOXY_HOSTED === "1" &&
  process.argv.some((x) => ["--verify", "--rotate"].includes(x))
)
  throw Error("Local SQLite commands are unavailable in hosted mode");
const cloud =
  process.env.BOXY_HOSTED === "1"
    ? await (await import("./hosted.mjs")).hosted()
    : null;
if (cloud?.iap && process.env.BOXY_BOOTSTRAP === "1") {
  // first start on an empty cloud database
  const { bootstrap, pool } = await import("./hosted.mjs");
  const db = pool();
  if (await bootstrap(db, buildSeed))
    console.log("Created the starting workspace");
  await db.end();
}
const connector = connectorEndpoint(process.env);
const db = cloud
  ? null
  : new DatabaseSync(
      process.env.BOXY_TEST === "1" ? ":memory:" : "pilot.sqlite",
    );
db?.exec(
  "CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY, body TEXT); CREATE TABLE IF NOT EXISTS users (key TEXT PRIMARY KEY, id TEXT);",
);
const random = () => randomBytes(24).toString("hex"),
  hash = (x) => createHash("sha256").update(x).digest("hex");
const test = process.env.BOXY_TEST === "1";
const fresh = !cloud && !db.prepare("SELECT 1 FROM workspace").get();
const { read, save, verify, manage, auto } = cloud || controls(db, test);
if (!cloud && !db.prepare("SELECT 1 FROM workspace").get())
  save(buildSeed(), "System", "Initial seed");
// A team database created before the demo names changed is brought up to date once.
if (!cloud && !fresh) {
  const kept = read(), renamed = renameDemoValues(kept);
  if (JSON.stringify(renamed) !== JSON.stringify(kept)) save({ ...renamed, serial: (kept.serial || 0) + 1 }, "System", "Demo names updated");
}
if (!cloud && (fresh || process.argv.includes("--rotate"))) {
  const accounts = [
    ...read().users,
    ...read().suppliers.map((v) => ({
      ...v,
      id: "vendor-" + v.id,
      role: "Supplier",
    })),
  ].filter(
    (a) => fresh || db.prepare("SELECT 1 FROM users WHERE id=?").get(a.id),
  );
  db.exec("BEGIN IMMEDIATE; DELETE FROM users");
  const codes = accounts.map((u) => {
    const code = random();
    db.prepare("INSERT INTO users VALUES (?,?)").run(hash(code), u.id);
    return [u.id, u.name, u.role, code].join("\t");
  });
  writeFileSync(
    process.env.BOXY_TEST === "1" ? "test-codes.tsv" : "access-codes.tsv",
    codes.join("\n"),
    { mode: 0o600 },
  );
  db.exec("COMMIT");
}
auto?.();
if (process.argv.includes("--verify")) {
  console.log(verify());
  process.exit(0);
}
const pending = new Set();
// Wrong codes and wrong tokens are counted per client address. After ten in a
// minute, that address is refused for the rest of the minute, even with a
// valid code. Other addresses are unaffected, so one client cannot lock the
// team out.
const misses = new Map();
const clientOf = (req) =>
  (cloud && req.headers["x-forwarded-for"]?.split(",")[0].trim()) ||
  req.socket.remoteAddress ||
  "unknown";
const recent = (req) => {
  const key = clientOf(req),
    now = Date.now(),
    list = (misses.get(key) || []).filter((x) => x > now - 60000);
  if (list.length) misses.set(key, list);
  else misses.delete(key);
  return list;
};
const blocked = (req) => recent(req).length >= 10;
const tooMany = (req) => {
  const list = recent(req);
  list.push(Date.now());
  misses.set(clientOf(req), list);
  if (misses.size > 10000) misses.delete(misses.keys().next().value);
  return list.length > 10;
};
// Webhook deliveries and token use live in memory: they are status, not records.
const deliveries = [],
  tokenUse = {};
async function deliver(hook, body, attempts = 1, id = random().slice(0, 12)) {
  const text = JSON.stringify(body),
    secret = process.env.BOXY_WEBHOOK_SECRET,
    row = {
      id,
      hookId: hook.id,
      url: hook.url,
      event: body.event,
      at: new Date().toISOString(),
      attempts,
      body,
    };
  try {
    const r = await fetch(hook.url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: {
        "Content-Type": "application/json",
        "X-Boxy-Event": body.event,
        ...(secret
          ? {
              "X-Boxy-Signature":
                "sha256=" +
                createHmac("sha256", secret).update(text).digest("hex"),
            }
          : {}),
      },
      body: text,
    });
    Object.assign(row, { ok: r.ok, status: "HTTP " + r.status });
  } catch (e) {
    Object.assign(row, {
      ok: false,
      status: "No answer" + (e?.message ? " · " + e.message : ""),
    });
  }
  const old = deliveries.findIndex((d) => d.id === id);
  if (old >= 0) deliveries.splice(old, 1);
  deliveries.unshift(row);
  deliveries.length = Math.min(deliveries.length, 200);
}
// Deadline alerts: look every ten minutes, send each alert once a day.
const alerted = new Set();
async function remind() {
  try {
    const state = await read();
    if (!state.webhooks?.length) return;
    // alert keys carry the day, so yesterday's keys can never match again
    const day = new Date().toLocaleDateString("sv-SE"); // same local day as followup.js
    for (const k of alerted) if (!k.includes(day)) alerted.delete(k);
    for (const a of [...dueAlerts(state), ...planAlerts(state)]) {
      if (alerted.has(a.key)) continue;
      alerted.add(a.key);
      for (const hook of state.webhooks)
        if (hook.events.includes(a.event))
          deliver(hook, webhookBody({ ...a, user: a.actor, action: a.event }));
    }
  } catch (e) {
    // try again on the next tick, but leave a trace for the operator
    console.error(new Date().toISOString(), "Deadline alerts failed:", e);
  }
}
// Every ten minutes. BOXY_ALERT_SECONDS shortens it for testing.
const alertEvery = Number(process.env.BOXY_ALERT_SECONDS) || 600;
if (process.env.BOXY_TEST !== "1" || process.env.BOXY_ALERT_SECONDS)
  setInterval(remind, alertEvery * 1000).unref();
function announce(state, entry) {
  const event = eventOf(entry);
  if (!event) return;
  for (const hook of state.webhooks || [])
    if (hook.events.includes(event)) deliver(hook, webhookBody(entry));
}
// One writer at a time: API writes and agent drafts wait in the same line as /action.
async function takeTurn(work) {
  const previous = actionTail;
  let unlock;
  actionTail = new Promise((done) => {
    unlock = done;
  });
  await previous;
  try {
    return await work();
  } finally {
    unlock();
  }
}
const connect = await integrations({
  read,
  save,
  hash,
  takeTurn,
  announce,
  broadcast: (event) => broadcast(event),
});
const sessions = new Map(),
  html = readFileSync("dist/index.html", "utf8");
const escape = (x) =>
  String(x ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
/** Only the fields the app itself sends to the AI and market gateways, bounded in size. */
function gatewayPayload(name, p) {
  if (name === "ai") {
    if (typeof p?.question !== "string" || p.question.length > 2000) return null;
    const context = p.context ?? null;
    if (JSON.stringify(context).length > 50000) return null;
    return { question: p.question, context };
  }
  if (name === "market") {
    const parts = p?.parts;
    if (
      !Array.isArray(parts) ||
      parts.length > 200 ||
      !parts.every((x) => typeof x === "string" && x.length <= 80)
    )
      return null;
    return { parts };
  }
  return null;
}
const photo = readFileSync("src/processor.jpg").toString("base64");
const frame = (
  x,
) => `<!doctype html><html lang="en"><meta charset=utf-8><meta name="viewport" content="width=device-width,initial-scale=1"><title>Boxy PLM · Team workspace</title>
<style>
:root{color-scheme:light dark;--panel:light-dark(#fffefa,#1d2124);--edge:light-dark(#dcdcd4,#383f43);--text:light-dark(#191c1d,#f3f4f1);--focus:light-dark(#006682,#77dbf5)}
*{box-sizing:border-box}
body{width:min(100%,630px);margin:clamp(18px,9vh,96px) auto 45px;color:var(--text);font:15px/1.5 system-ui,sans-serif;padding:0 17px;background:radial-gradient(circle,#91a3a544 1px,transparent 1px) 0 0/16px 16px light-dark(#f6f5ef,#121517);overflow-wrap:anywhere}
header,form{background:var(--panel);border:1px solid var(--edge);border-radius:15px}
header{width:90%;position:relative;margin:auto;display:flex;align-items:center;gap:9px;padding:11px 17px;border-radius:10px;box-shadow:0 4px 10px #1016190e;font-size:21px;letter-spacing:-1px;font-weight:650}
header small{font:12px ui-monospace,monospace;letter-spacing:0}
h1{background:linear-gradient(90deg,#05080ad9,transparent 75%),url(data:image/jpeg;base64,${photo}) center 40%/cover;color:white;padding:57px 6% 39px;font-size:clamp(25px,5vw,36px);letter-spacing:-.05em;font-weight:450;line-height:1.07;margin:-16px 0 16px;border-radius:18px}
form{padding:clamp(16px,4vw,29px);margin:14px 0}
input,textarea,button{padding:12px 14px;font:inherit;border:1px solid var(--edge);color:var(--text);border-radius:8px}
input:not([type=hidden]),textarea{display:block;margin:8px 0 16px;width:100%;background:var(--panel)}
textarea{min-height:100px}
button{background:#ffcb60;color:#171a1c;border-color:#252521;font:600 14px ui-monospace,monospace;cursor:pointer}
button:hover{background:#ffda86}
a{color:var(--focus)}
:focus-visible{outline:3px solid var(--focus);outline-offset:3px}
</style>
<header><svg width="27" height="27" viewBox="0 0 36 36" fill="none" stroke="#35b7db" stroke-width="3" stroke-linejoin="round" aria-hidden="true"><path d="M18 2 34 10 18 18 2 10Z M10 14 2 18 18 26 34 18 26 14 M10 22 2 26 18 34 34 26 26 22"/></svg>Boxy <small>PLM</small></header>
${x}</html>`;
const login = (error = false) =>
  frame(
    '<h1>Team sign-in</h1><form method="post" action="/login"><label>Team or supplier access code<input name="code" autocomplete="current-password" type="password" required></label>' +
      (error
        ? '<p role="alert">Invalid code. Check your access code and try again.</p>'
        : "") +
      "<button>Sign in</button></form>",
  );
const sseClients = new Set();
function broadcast(event) {
  const payload = "data: " + JSON.stringify(event) + "\n\n";
  for (const res of sseClients) {
    if (!res.validSession()) {
      sseClients.delete(res);
      res.end();
      continue;
    }
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}
const onFeedSync = (info) =>
  broadcast({
    type: "feed.synced",
    source: info.source,
    ok: info.ok,
    syncedAt: info.lastSync,
    detail: info.detail,
    serial: info.state?.serial,
  });
const digi = test
  ? {
      enabled: false,
      hours: 0,
      status: () => ({
        enabled: false,
        hours: 0,
        lastSync: null,
        ok: null,
        detail: "Test mode",
      }),
    }
  : scheduleMarket(read, save, process.env, onFeedSync);
const partsLive = scheduleParts(read, save, test ? {} : process.env, onFeedSync);
const erpLive = test
  ? {
      enabled: false,
      pollSeconds: 0,
      status: () => ({
        enabled: false,
        pollSeconds: 0,
        lastSync: null,
        ok: null,
        detail: "Test mode",
      }),
    }
  : scheduleERP(read, save, process.env, onFeedSync);
setInterval(() => {
  for (const res of sseClients) {
    if (!res.validSession()) {
      sseClients.delete(res);
      res.end();
      continue;
    }
    try {
      res.write(": keepalive\n\n");
    } catch {
      sseClients.delete(res);
    }
  }
}, 25000).unref();
const endpoints = {
  erp: connector || process.env.ERP_GATEWAY,
  ai: process.env.AI_GATEWAY,
  market: process.env.MARKET_GATEWAY,
};
const automatic = !test && process.env.ERP_AUTO_RELEASE === "1";
if (automatic && !connector)
  throw Error("Configure the ERP connector before enabling automatic release.");
// Company directory provisioning, in shared hosting only. See saas/README.md.
const directory = directoryEndpoint(scimSettings(), {
  read,
  save,
  sessions,
  blocked,
  tooMany,
  broadcast,
  exclusive: (work) => {
    const mine = actionTail.then(work);
    actionTail = mine.catch(() => {});
    return mine;
  },
});
let draining = false;
async function drain() {
  if (draining || !automatic) return;
  draining = true;
  try {
    await deliverQueued({
      read,
      save,
      env: process.env,
      pending,
      notify: broadcast,
    });
  } catch {
    console.error(
      "ERP queue unavailable. Check storage and reconcile the order before manual retry.",
    );
  } finally {
    draining = false;
  }
}
if (automatic) setInterval(drain, 30000).unref();
http
  .createServer(async (req, res) => {
    const send = (obj, status = 200, type) => {
      res.writeHead(status, {
        "Content-Type":
          type ||
          (typeof obj === "string"
            ? "text/html; charset=utf-8"
            : "application/json"),
        "Cache-Control": "no-store",
        "X-Frame-Options": "DENY",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(typeof obj === "string" ? obj : JSON.stringify(obj));
    };
    const redirect = () => {
      res.writeHead(303, { Location: "/" });
      res.end();
    };
    try {
      if (directory && /^\/scim\/v2(\/|\?|$)/.test(req.url))
        return await directory(req, res);
      const bearer =
        /^\/(mcp$|api\/v[12](\/|\?|$))/.test(req.url) &&
        req.headers.authorization?.match(/^Bearer (lat_[a-f0-9]{48})$/)?.[1];
      if (
        req.headers.host !== (cloud?.origin.host || host) ||
        (req.method === "POST" &&
          !bearer &&
          req.headers.origin !== (cloud?.origin.origin || "http://" + host))
      )
        return send({ error: "Origin mismatch" }, 403);
      if (/^\/(mcp$|api\/v[12](\/|\?|$))/.test(req.url)) {
        // Programs sign in with a token. A browser cannot send this header across
        // sites, so these two paths need no origin check.
        if (blocked(req))
          return send({ error: "Too many failed attempts. Wait a minute." }, 429);
        const state = await read(),
          token =
            bearer && state.apiTokens?.find((x) => x.hash === hash(bearer)),
          actor =
            token &&
            tokenLive(token) &&
            state.users.find((x) => x.id === token.userId && !x.disabled);
        if (!actor)
          return tooMany(req)
            ? send({ error: "Too many failed attempts. Wait a minute." }, 429)
            : send(
                {
                  error: token
                    ? "This token has expired. Ask an Admin for a new one."
                    : "Send a valid token: Authorization: Bearer lat_...",
                },
                401,
              );
        tokenUse[token.id] = new Date().toISOString();
        if (req.url === "/mcp") {
          if (req.method !== "POST") return send({ error: "Use POST." }, 405);
          let text = "";
          for await (const buf of req) {
            text += buf;
            if (text.length > 200000) return send({ error: "Too large" }, 413);
          }
          let msg;
          try {
            msg = JSON.parse(text);
          } catch {
            return send(
              {
                jsonrpc: "2.0",
                id: null,
                error: { code: -32700, message: "Parse error" },
              },
              400,
            );
          }
          const reply = mcp(state, actor, msg);
          if (reply) return send(reply);
          res.writeHead(202);
          return res.end();
        }
        const out =
          req.method === "GET" || req.url.startsWith("/api/v2") // version 2 is read only
            ? api(state, actor, req.method, req.url)
            : await connect.write(req, bearer);
        return send(out.body, out.status, out.type);
      }
      if (cloud && (await cloud.auth(req, res, sessions))) return;
      const url = req.url,
        token = cloud
          ? req.headers.cookie?.match(/(?:^|; )__Host-lp=([a-f0-9]+)/)?.[1]
          : req.headers.cookie?.match(/(?:^|; )lp=([a-f0-9]+)/)?.[1];
      let body = "",
        size = 0;
      const upload =
        url === "/reply" &&
        req.headers["content-type"]?.startsWith("multipart/form-data");
      const chunks = [];
      if (!upload) req.setEncoding("utf8");
      for await (const buf of req) {
        size += Buffer.byteLength(buf);
        if (size > (url === "/action" ? 23000000 : 6000000))
          return send({ error: "File too large" }, 413);
        if (upload) chunks.push(buf);
        else body += buf.toString();
      }
      const form = upload
        ? await new Response(Buffer.concat(chunks), {
            headers: { "content-type": req.headers["content-type"] },
          }).formData()
        : new URLSearchParams(url === "/login" || url === "/reply" ? body : "");
      if (!cloud && url === "/login" && req.method === "POST") {
        if (blocked(req))
          return send(
            frame(
              "<h1>Too many attempts</h1><p>Wait a minute, then try again.</p>",
            ),
            429,
          );
        const account = db
          .prepare("SELECT id FROM users WHERE key=?")
          .get(hash(form.get("code") || ""));
        if (!account)
          return tooMany(req)
            ? send(
                frame(
                  "<h1>Too many attempts</h1><p>Wait a minute, then try again.</p>",
                ),
                429,
              )
            : send(login(true), 401);
        const key = random();
        sessions.set(key, {
          id: account.id,
          lastSeen: Date.now(),
          expires: Date.now() + 28800000,
        });
        res.setHeader(
          "Set-Cookie",
          "lp=" + key + "; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800",
        );
        return redirect();
      }
      if (url === "/logout") {
        sessions.delete(token);
        return redirect();
      }
      let who = null;
      if (cloud?.iap) {
        // Google IAP has already signed this person in. Check its signed header.
        who = await cloud.session(req, await read());
        if (!who)
          return send(
            frame(
              "<h1>Sign-in could not be verified</h1><p>Open Boxy through its normal address so Google sign-in runs first.</p>",
            ),
            401,
          );
        if (!who.id)
          return send(
            frame(
              "<h1>No Boxy role yet</h1><p>You are signed in as <b>" +
                escape(who.email) +
                "</b>, but no one has given this account a role. Ask a Boxy Admin to add you under Permissions, People.</p>",
            ),
            403,
          );
      }
      const session = cloud?.iap ? who : sessions.get(token);
      if (!cloud?.iap && session && !active(session, idle))
        sessions.delete(token);
      if (!active(session, idle))
        return url === "/"
          ? send(
              cloud
                ? frame(
                    '<h1>Team sign-in</h1><form action="/signin"><button>Company sign-in with MFA</button></form>',
                  )
                : login(),
            )
          : send({ error: "Sign in again." }, 401);
      if (
        !cloud?.iap &&
        (!session.lastSeen ||
          !["/events", "/live/state", "/live/status"].includes(url))
      )
        session.lastSeen = Date.now();
      if (url === "/action") {
        const previous = actionTail;
        let unlock;
        actionTail = new Promise((done) => {
          unlock = done;
        });
        await previous;
        if (res.destroyed) {
          unlock();
          return;
        }
        res.once("finish", unlock);
        res.once("close", unlock);
      }
      const s = await read(),
        id = session.id;
      if (id.startsWith("vendor-")) {
        const list = (s.records || []).filter(
          (x) => x.type === "Request" && x.supplier === id.slice(7),
        );
        if (url.startsWith("/supplier-file/") && req.method === "GET") {
          const r = list.find(
            (x) => url === "/supplier-file/" + encodeURIComponent(x.id),
          );
          const f = r && downloadFor(s, r, id.slice(7));
          if (!f) return send("File unavailable.", 404);
          res.writeHead(200, {
            "Content-Type": "application/octet-stream",
            "Content-Disposition":
              'attachment; filename="' +
              f.name.replace(/[^a-zA-Z0-9._-]/g, "_") +
              '"',
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          });
          return res.end(Buffer.from(f.data, "base64"));
        }
        if (url === "/reply" && req.method === "POST") {
          const r = list.find(
            (x) => x.id === form.get("id") && x.state !== "Closed",
          );
          if (!r || !form.get("response")?.trim())
            return send("Request unavailable.", 409);
          const at = new Date().toISOString();
          const doc = form.get("declaration");
          if (doc?.size) {
            if (
              !r.item ||
              s.access?.restricted?.[r.item] ||
              doc.size > 2000000 ||
              !doc.name?.toLowerCase().endsWith(".pdf")
            )
              return send(
                "Choose an unrestricted item request and a PDF under 2 MB.",
                400,
              );
            const bytes = Buffer.from(await doc.arrayBuffer());
            if (bytes.subarray(0, 5).toString() !== "%PDF-")
              return send("Invalid PDF header.", 400);
            const earlier = s.files.filter(
              (f) => f.ownerType === "supplier" && f.ownerId === r.id,
            );
            if (earlier.length >= 5)
              return send(
                "Five submissions received. Request a new review.",
                409,
              );
            const file = {
              id: random(),
              ownerType: "supplier",
              ownerId: r.id,
              item: r.item,
              supplier: r.supplier,
              name: "Declaration-" + r.id + "-" + (earlier.length + 1) + ".pdf",
              version: earlier.length + 1,
              data: bytes.toString("base64"),
              type: "application/octet-stream",
              size: bytes.length,
              addedAt: at,
              addedBy: id,
            };
            s.files.push(file);
            s.audit.unshift({
              id: random(),
              at,
              user: id,
              action: "Supplier declaration received",
              target: r.id,
              detail: file.id,
            });
          }
          r.response = form.get("response").slice(0, 5000);
          if (form.get("price"))
            // numbers go straight into the price history, no re-typing by the planner
            applyQuote(
              s,
              r,
              {
                price: form.get("price"),
                lead: form.get("lead"),
                available: form.get("available"),
              },
              id,
              (m) => {
                throw Error(m);
              },
            );
          r.ack = at.slice(0, 10);
          r.state = "In progress";
          s.audit.unshift({
            id: random(),
            at,
            user: id,
            target: r.id,
            action: "Supplier response",
            detail: r.response,
          });
          s.serial = (s.serial || 0) + 1;
          await save(s, id, "Supplier response");
          broadcast({
            type: "workspace.updated",
            serial: s.serial,
            actor: id,
            action: "Supplier response",
            at,
          });
          return redirect();
        }
        return send(
          frame(
            "<h1>Supplier requests</h1>" +
              (!list.length ? "<p>No requests assigned.</p>" : "") +
              list
                .map(
                  (x) =>
                    '<form method="post" action="/reply" enctype="multipart/form-data"><b>' +
                    escape(x.title) +
                    "</b><p>" +
                    escape(x.item) +
                    " · " +
                    escape(x.due) +
                    "</p><p>" +
                    escape(x.notes) +
                    (downloadFor(s, x, id.slice(7))
                      ? '<br><a href="/supplier-file/' +
                        encodeURIComponent(x.id) +
                        '">Download released file</a>'
                      : "") +
                    '</p><input type="hidden" name="id" value="' +
                    escape(x.id) +
                    '"><label>Response<textarea required name="response">' +
                    escape(x.response) +
                    "</textarea></label>" +
                    '<label>Unit price in USD<input name="price" type="number" step="any" min="0" value="' +
                    escape(x.quote?.price ?? "") +
                    '"></label>' +
                    '<label>Lead time in weeks<input name="lead" type="number" min="0" value="' +
                    escape(x.quote?.lead ?? "") +
                    '"></label>' +
                    '<label>Quantity you can supply<input name="available" type="number" min="0" value="' +
                    escape(x.quote?.available ?? "") +
                    '"></label>' +
                    (x.state === "Closed"
                      ? "Closed"
                      : (x.item && !s.access?.restricted?.[x.item]
                          ? '<label>Declaration PDF · 2 MB maximum<input name="declaration" type="file" accept=".pdf"></label>'
                          : "") + "<button>Respond and acknowledge</button>") +
                    "</form>",
                )
                .join("") +
              '<a href="/logout">Sign out</a>',
          ),
        );
      }
      s.currentUserId = id;
      const user = s.users.find((x) => x.id === id);
      if (
        !user ||
        user.disabled ||
        (!cloud?.iap && !active(sessions.get(token), idle))
      )
        return send({ error: "Account unavailable." }, 403);
      if (url === "/events" && req.method === "GET") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        });
        res.write(
          "data: " +
            JSON.stringify({
              type: "connected",
              serial: s.serial || 0,
              live: {
                erp: erpLive.status(),
                digikey: digi.status(),
                parts: partsLive.status(),
              },
            }) +
            "\n\n",
        );
        res.validSession = () =>
          cloud?.iap
            ? session.expires > Date.now()
            : active(sessions.get(token), idle);
        sseClients.add(res);
        req.on("close", () => sseClients.delete(res));
        return;
      }
      if (url === "/live/state" && req.method === "GET") {
        return send({
          serial: s.serial || 0,
          state: redact(s, user),
          live: {
            erp: erpLive.status(),
            digikey: digi.status(),
            parts: partsLive.status(),
            clients: sseClients.size,
          },
        });
      }
      if (url === "/live/status" && req.method === "GET") {
        return send({
          serial: s.serial || 0,
          erp: erpLive.status(),
          digikey: digi.status(),
          parts: partsLive.status(),
          erpOutbound: !!endpoints.erp,
          market: !!endpoints.market,
          clients: sseClients.size,
        });
      }
      if (url === "/") {
        const settings = {
          state: redact(s, user),
          sso: !!cloud,
          iap: !!cloud?.iap,
          directory: scimSettings()?.roles,
          sandbox: !!connector && process.env.ERP_MODE === "sandbox",
          automatic,
          erpConnector: !!connector,
          erpMapping: fieldMap(process.env),
          digikey: digi.enabled,
          marketHours: digi.hours,
          erpPoll: erpLive.pollSeconds,
          live: {
            erp: erpLive.status(),
            digikey: digi.status(),
            parts: partsLive.status(),
          },
          erp: !!endpoints.erp,
          ai: !!endpoints.ai,
          market: !!endpoints.market,
          agent: connect.agent,
        };
        return send(
          html.replace(
            "<head>",
            () =>
              "<head><script>window.team=" +
              JSON.stringify(settings).replaceAll("<", "\\u003c") +
              "</script>",
          ),
        );
      }
      if (
        req.method !== "POST" ||
        req.headers["content-type"] !== "application/json"
      )
        return send({ error: "Unknown request" }, 400);
      const p = JSON.parse(body);
      if (url === "/agent/draft") {
        const out = await connect.fromScreen(id, p);
        return send(out.body, out.status);
      }
      // A draft that says "AI agent" may only come from the agent itself.
      if (url === "/action" && p.payload?.kind === "agentPropose")
        return send({ error: "Drafts are made by the agent on the server." }, 403);
      if (url === "/sessions") {
        if (cloud?.iap || user.role !== "Admin")
          return send({ error: "Admin only." }, 403);
        for (const [key, v] of sessions)
          if (!active(v, idle)) sessions.delete(key);
        let ended = 0;
        if (p.id) {
          const keys = revocable(sessions, token, p.id);
          if (keys.length) {
            s.serial = (s.serial || 0) + 1;
            s.audit.unshift({
              id: random(),
              at: new Date().toISOString(),
              user: id,
              action: "Sessions revoked",
              target: p.id,
              detail: String(keys.length),
            });
            await save(s, id, "Sessions revoked");
            for (const key of keys) if (sessions.delete(key)) ended++;
            broadcast({
              type: "workspace.updated",
              serial: s.serial,
              actor: user.name,
              action: "Sessions revoked",
            });
          }
        }
        const people = [
          ...new Set([...sessions.values()].map((v) => v.id)),
        ].map((k) => ({
          id: k,
          name: s.users.find((x) => x.id === k)?.name || k,
          count: [...sessions.values()].filter((v) => v.id === k).length,
          other: revocable(sessions, token, k).length,
        }));
        return send({ people, ended, minutes: idle / 60000 });
      }
      if (url === "/integrations") {
        const retry = p.retry && deliveries.find((d) => d.id === p.retry);
        if (retry) {
          if (!can(s, user, "api"))
            return send({ error: "Admin required." }, 403);
          const hook = (s.webhooks || []).find((h) => h.id === retry.hookId);
          if (hook)
            await deliver(hook, retry.body, retry.attempts + 1, retry.id);
        }
        return send({
          deliveries: can(s, user, "api")
            ? deliveries.map(({ body, ...d }) => d)
            : deliveries.map(({ body, url, ...d }) => ({
                ...d,
                url: new URL(url).host,
              })),
          tokens: can(s, user, "api") ? tokenUse : {},
          signed: !!process.env.BOXY_WEBHOOK_SECRET,
        });
      }
      if (url === "/digikey" && digi.enabled) {
        if (user.role !== "Admin" && user.approvalRole !== "Supply Chain")
          return send({ error: "Planner required" }, 403);
        if (permissionLevel(s, user, "costs") !== "full")
          return send({ error: "Full cost access required." }, 403);
        return send(await digi.preview());
      }
      if (url === "/erp-inventory" && connector) {
        if (user.role !== "Admin" && user.approvalRole !== "Supply Chain")
          return send({ error: "Supply Chain or Admin required." }, 403);
        if (permissionLevel(s, user, "costs") !== "full")
          return send({ error: "Full cost access required." }, 403);
        return send(await inventoryPreview(s, process.env));
      }
      if (url === "/erp-open-pos" && connector) {
        if (user.role !== "Admin" && user.approvalRole !== "Supply Chain")
          return send({ error: "Supply Chain or Admin required." }, 403);
        return send(await openPosPreview(s, process.env));
      }
      if (url === "/live/sync") {
        if (user.role !== "Admin" && user.approvalRole !== "Supply Chain")
          return send({ error: "Supply Chain or Admin required." }, 403);
        if (permissionLevel(s, user, "costs") !== "full")
          return send({ error: "Full cost access required." }, 403);
        const source = p.source || "all";
        const out = {};
        if ((source === "all" || source === "erp") && erpLive.enabled) {
          try {
            out.erp = await erpLive.syncNow();
          } catch (e) {
            out.erp = { ok: false, detail: e?.message || "Sync failed" };
          }
        }
        if ((source === "all" || source === "digikey") && digi.enabled) {
          out.digikey = await digi.refresh();
        }
        if ((source === "all" || source === "parts") && partsLive.enabled)
          out.parts = await partsLive.refresh();
        const latest = await read();
        latest.currentUserId = id;
        return send({
          results: out,
          serial: latest.serial || 0,
          state: redact(latest, user),
          live: { erp: erpLive.status(), digikey: digi.status(), parts: partsLive.status() },
        });
      }
      if (url === "/cad/onshape") {
        const out = await onshapeRoute(s, user, p, process.env);
        return send(out.body, out.status);
      }
      if (url === "/admin") {
        if (cloud)
          return send(
            { error: "Manage hosted identities and backups outside Boxy." },
            403,
          );
        const result = manage(s, user, p, sessions);
        return send(result, result.error ? 400 : 200);
      }
      if (url === "/action") {
        if (!mayApply(s, p)) {
          const last = s.audit?.[0];
          const actorName =
            s.users.find((u) => u.id === last?.user)?.name ||
            last?.user ||
            "Another teammate";
          return send(
            {
              error:
                "Another person saved a change. Review the latest state before editing.",
              conflict: true,
              latestSerial: s.serial || 0,
              changedBy: actorName,
              changedAt: last?.at || null,
              changedAction: last?.action || "Workspace updated",
              latestState: redact(s, user),
            },
            409,
          );
        }
        if (
          p.name === "setUser" ||
          user.role === "Viewer" ||
          (p.name === "operation" &&
            p.payload.kind === "receipt" &&
            endpoints.erp)
        )
          return send({ error: "Role restricted." }, 403);
        if (
          p.name === "decide" &&
          (user.role !== "Approver" || user.approvalRole !== p.payload.role)
        )
          return send(
            {
              error:
                "Use a separate assigned approver account for this signature.",
            },
            403,
          );
        if (
          p.name === "operation" &&
          p.payload.kind === "record" &&
          p.payload.fields?.type === "Request" &&
          ["response", "ack"].some(
            (k) =>
              p.payload.fields[k] !==
              (s.records || []).find((x) => x.id === p.payload.id)?.[k],
          )
        )
          return send(
            { error: "Supplier replies must come from the supplier account." },
            403,
          );
        if (
          p.name === "decide" &&
          p.payload.role === "Supply Chain" &&
          p.payload.decision === "Approved" &&
          (!p.payload.comment?.trim() ||
            !Array.isArray(p.payload.checklist) ||
            p.payload.checklist.length !== 3 ||
            !p.payload.checklist.every((x) => x === true))
        )
          return send(
            { error: "Complete the supply review and comment first." },
            400,
          );
        if (
          p.name === "decide" &&
          !cloud &&
          !db
            .prepare("SELECT 1 FROM users WHERE id=? AND key=?")
            .get(id, hash(String(p.proof || "")))
        )
          return send(
            {
              error: "Re-enter your own access code to confirm this decision.",
            },
            403,
          );
        if (
          p.name === "operation" &&
          p.payload.kind === "receipt" &&
          !["Simulation matched", "Simulation failed"].includes(
            p.payload.fields?.status,
          )
        )
          return send({ error: "Simulation receipts only." }, 403);
        if (
          cloud &&
          p.name === "decide" &&
          !(session.auth >= Date.now() - 300000)
        )
          return send(
            { error: "Refresh company sign-in before signing." },
            403,
          );
        const r = apply(s, p.name, p.payload);
        // on a refusal send only the reason, never the record
        if (r.error) return send({ error: r.error });
        if (automatic && p.name === "releaseChange") {
          const order = r.state.changes.find(
            (x) =>
              x.id === p.payload.changeId &&
              x.status === "Released" &&
              x.type === "ECO",
          );
          if (order)
            order.erpQueue = {
              by: id,
              mode: process.env.ERP_MODE,
              endpoint: new URL(connector).origin,
            };
        }
        await save(r.state);
        if (
          p.name === "operation" &&
          p.payload.kind === "person" &&
          p.payload.fields?.id
        ) {
          for (const key of revocable(sessions, null, p.payload.fields.id))
            sessions.delete(key);
        }
        if (automatic && p.name === "releaseChange") setImmediate(drain);
        // A combined signature writes two distinct audit events.
        for (const entry of r.state.audit) {
          if (entry.id === s.audit[0]?.id) break;
          announce(r.state, entry);
        }
        broadcast({
          type: "workspace.updated",
          serial: r.state.serial || 0,
          actor: user?.name || id,
          action: r.state.audit?.[0]?.action || p.name,
          at: r.state.audit?.[0]?.at || new Date().toISOString(),
        });
        // the browser only ever receives what this person may see
        return send({
          ...r,
          state: redact(
            r.state,
            r.state.users.find((x) => x.id === id),
          ),
        });
      }
      if (url === "/erp-readback" && connector) {
        const c = s.changes.find(
          (x) => x.id === p.id && x.type === "ECO" && x.status === "Released",
        );
        if (
          !c ||
          !can(s, user, "erpSend") ||
          (!["Admin", "Engineer"].includes(user.role) &&
            user.approvalRole !== "Supply Chain") ||
          c.affected.some((a) => !visible(s, user, a.itemId))
        )
          return send({ error: "Release access required." }, 403);
        const response = await erpRequest(process.env)(connector, {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(15000),
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + process.env.ERP_TOKEN,
          },
          body: JSON.stringify(
            translate(
              {
                action: "readback",
                order: c.id,
              },
              process.env,
            ),
          ),
        });
        if (!response.ok)
          return send({ error: "ERP read-back unavailable." }, 502);
        const actual = translate(await response.json(), process.env, true);
        const latest = await read();
        latest.currentUserId = id;
        const result = apply(latest, "operation", {
          kind: "readback",
          id: c.id,
          fields: actual,
        });
        if (result.error) return send({ error: result.error }, 400);
        await save(result.state);
        const count = result.state.changes.find((x) => x.id === c.id).readback
          .count;
        broadcast({
          type: "workspace.updated",
          serial: result.state.serial,
          actor: user.name,
          action: "ERP read-back",
        });
        return send({
          state: redact(
            result.state,
            result.state.users.find((x) => x.id === id),
          ),
          detail: count + " ERP differences",
          status: count ? "Comparison failed" : "Compared",
        });
      }
      const name = url.slice(1),
        endpoint = endpoints[name];
      if (
        !Object.hasOwn(endpoints, name) ||
        !endpoint?.startsWith("https://") ||
        user.role === "Viewer"
      )
        return send({ error: "Gateway unavailable." }, 403);
      const c = s.changes.find(
        (x) => x.id === p.id && x.type === "ECO" && x.status === "Released",
      );
      if (
        name === "erp" &&
        (!c ||
          !can(s, user, "erpSend") ||
          (!["Admin", "Engineer"].includes(user.role) &&
            user.approvalRole !== "Supply Chain"))
      )
        return send({ error: "Release required." }, 403);
      if (name === "erp" && c.affected.some((a) => !visible(s, user, a.itemId)))
        return send({ error: "Restricted product." }, 403);
      if (name === "erp" && c.erpQueue && automatic)
        return send({ error: "Automatic transfer queued." }, 409);
      if (name === "erp" && c.receipt?.status === "Gateway matched")
        return send(
          { error: "Release already matched. Use read-back to reconcile." },
          409,
        );
      let data = name === "erp" ? c.exportPacket || packet(s, c) : null;
      if (name !== "erp") {
        // The AI and market gateways run on the server's own key, so they need
        // their own permission and only receive the fields the app sends.
        if (!can(s, user, "gateways"))
          return send({ error: "Gateway permission required." }, 403);
        data = gatewayPayload(name, p);
        if (!data) return send({ error: "Unexpected gateway request." }, 400);
      }
      if (name === "erp") {
        const check = preflight(s, c);
        if (check.errors.length)
          return send(
            { error: "Pre-flight check failed: " + check.errors[0] },
            409,
          );
      }
      if (name === "erp" && pending.has(c.id))
        return send({ error: "A transfer is already pending." }, 409);
      if (name === "erp") pending.add(c.id);
      try {
        const response = await (name === "erp" ? erpRequest(process.env) : fetch)(endpoint, {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(15000),
          headers: {
            "Content-Type": "application/json",
            Authorization:
              name === "erp" && connector
                ? "Bearer " + process.env.ERP_TOKEN
                : "Bearer " +
                  (process.env[name.toUpperCase() + "_TOKEN"] || ""),
            ...(name === "erp" ? { "Idempotency-Key": c.id } : {}),
          },
          body: JSON.stringify(
            name === "erp" ? translate(data, process.env) : data,
          ),
        });
        if (!response.ok)
          throw Object.assign(Error("HTTP " + response.status), {
            why: name === "erp" ? await failureOf(response) : null,
          });
        const rawReply = await response.json();
        const reply =
          name === "erp" ? translate(rawReply, process.env, true) : rawReply;
        if (name === "erp") {
          const latest = await read();
          latest.currentUserId = id;
          const differences = comparePacket(data, reply);
          const ok = !differences.length;
          const saved = apply(latest, "operation", {
            kind: "receipt",
            id: c.id,
            fields: {
              status: ok ? "Gateway matched" : "Gateway failed",
              detail: ok
                ? "All rows matched"
                : differences.slice(0, 10).join(" · "),
              steps: reply.done,
            },
          });
          if (!saved.error) {
            await save(saved.state);
            broadcast({
              type: "workspace.updated",
              serial: saved.state.serial || 0,
              actor: user?.name || id,
              action: "ERP sync " + c.id,
              at: new Date().toISOString(),
            });
            return send({
              ...(typeof reply === "object" && reply ? reply : {}),
              status: ok ? "Gateway matched" : "Gateway failed",
              detail: ok
                ? "All rows matched"
                : differences.slice(0, 10).join(" · "),
              state: redact(saved.state, user),
            });
          }
        }
        return send(
          typeof reply === "object" && reply
            ? reply
            : { error: "Invalid gateway reply" },
        );
      } catch (e) {
        if (name !== "erp") {
          console.error(
            new Date().toISOString(),
            "Gateway " + name + " failed:",
            e?.message || e,
          );
          return send({ error: "The " + name + " gateway did not answer." }, 502);
        }
        const latest = await read();
        latest.currentUserId = id;
        const result = apply(latest, "operation", {
          kind: "receipt",
          id: c.id,
          fields: {
            status: "Gateway failed",
            detail:
              e.why?.message ||
              "Delivery unconfirmed. Check ERP before retrying with the same order ID.",
            steps: e.why?.steps,
          },
        });
        if (!result.error) {
          await save(result.state);
          broadcast({
            type: "workspace.updated",
            serial: result.state.serial || 0,
            actor: user?.name || id,
            action: "ERP sync failed " + c.id,
            at: new Date().toISOString(),
          });
        }
        return send(
          {
            error: e.why?.message || "Delivery unconfirmed. Check ERP before retrying.",
            ...(result.state ? { state: redact(result.state, user) } : {}),
          },
          502,
        );
      } finally {
        if (name === "erp") pending.delete(c.id);
      }
    } catch (e) {
      // A malformed request body is the caller's mistake; anything else is a
      // fault here, so log it for the operator and say so honestly.
      const bad = e instanceof SyntaxError;
      if (!bad)
        console.error(
          new Date().toISOString(),
          "Request failed:",
          req.method,
          req.url.split("?")[0],
          e,
        );
      if (res.headersSent) return res.end();
      send(
        bad
          ? { error: "The request could not be read. Check the inputs." }
          : { error: "Something went wrong on the server. It has been logged." },
        bad ? 400 : 500,
      );
    }
  })
  .listen(port, cloud?.iap ? "0.0.0.0" : "127.0.0.1", () =>
    console.log(
      cloud
        ? "Boxy hosted on loopback behind " + cloud.origin.origin
        : "Boxy pilot at http://" +
            host +
            " · local codes in access-codes.tsv",
    ),
  );
