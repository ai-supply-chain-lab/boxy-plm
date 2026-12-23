import pg from "pg";
import * as oidc from "openid-client";
import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { controls } from "./stewardship.mjs";
import { pathToFileURL } from "node:url";
const hash = (body) => createHash("sha256").update(body).digest("hex");
export function pool() {
  // Google Cloud Run reaches Cloud SQL through a local socket that the platform
  // provides and encrypts. Set CLOUD_SQL_INSTANCE to project:region:instance.
  if (process.env.CLOUD_SQL_INSTANCE) {
    for (const k of ["DB_USER", "DB_PASSWORD", "DB_NAME"])
      if (!process.env[k])
        throw Error("Set " + k + " for the Cloud SQL connection.");
    if (
      !/^[a-z0-9-]+:[a-z0-9-]+:[a-z0-9-]+$/.test(process.env.CLOUD_SQL_INSTANCE)
    )
      throw Error("CLOUD_SQL_INSTANCE must look like project:region:instance.");
    return new pg.Pool({
      host: "/cloudsql/" + process.env.CLOUD_SQL_INSTANCE,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      max: 5,
      connectionTimeoutMillis: 10000,
    });
  }
  const url = new URL(process.env.DATABASE_URL);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.search ||
    !url.hostname
  )
    throw Error("Use a PostgreSQL URL without query overrides.");
  return new pg.Pool({
    connectionString: url.href,
    ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: 10000,
  });
}
import { transaction, persist, hydrate } from "./src/lib/pgRecords.js";
// Seal the ordered actor, action, timestamp and workspace digest for each event.
async function eventHead(db) {
  const events = (
    await db.query(
      "SELECT serial,actor,action,extract(epoch from at)::text AS time,digest FROM boxy_events ORDER BY serial",
    )
  ).rows;
  let prev = "",
    serial = null;
  for (const event of events) {
    if (serial !== null && Number(event.serial) !== serial + 1)
      throw Error("Audit sequence mismatch");
    serial = Number(event.serial);
    prev = hash(prev + JSON.stringify(event));
  }
  return { prev, serial, digest: events.at(-1)?.digest };
}
async function verifyHistory(db, row) {
  const seal = JSON.parse(row.body).auditHead;
  const { prev, serial, digest } = await eventHead(db);
  if (
    serial !== Number(row.serial) ||
    digest !== row.digest ||
    (seal !== undefined && seal !== prev)
  )
    throw Error("Audit history mismatch");
}
async function sealHistory(db) {
  const { prev } = await eventHead(db);
  const { body } = (
    await db.query("SELECT body FROM boxy_workspace WHERE id=1")
  ).rows[0];
  await db.query("UPDATE boxy_workspace SET body=$1 WHERE id=1", [
    JSON.stringify({ ...JSON.parse(body), auditHead: prev }),
  ]);
}
export async function initialize(pool, state, journal = []) {
  const raw = JSON.stringify(state);
  return transaction(pool, async (db) => {
    await db.query(`CREATE TABLE boxy_workspace(id integer primary key check(id=1),serial bigint not null, body text not null,digest text not null);
 CREATE TABLE boxy_events(serial bigint primary key, actor text not null, action text not null, at timestamptz default now(),digest text not null);
 CREATE TABLE boxy_legacy_journal(seq bigint primary key,event text not null,digest text not null)`);
    for (const row of journal)
      await db.query("INSERT INTO boxy_legacy_journal VALUES($1,$2,$3)", [
        row.seq,
        row.event,
        row.digest,
      ]);
    await db.query("INSERT INTO boxy_workspace VALUES(1,$1,$2,$3)", [
      state.serial || 0,
      await persist(db, state, true),
      hash(raw),
    ]);
    await db.query(
      "INSERT INTO boxy_events(serial,actor,action,digest) VALUES($1,'system','Migration',$2)",
      [state.serial || 0, hash(raw)],
    );
    await sealHistory(db);
  });
}
export function postgres(pool) {
  return {
    read: () =>
      transaction(
        pool,
        async (db) => {
          const row = (
            await db.query("SELECT * FROM boxy_workspace WHERE id=1")
          ).rows[0];
          if (!row) throw Error("Check migrated workspace");
          await verifyHistory(db, row);
          const state = await hydrate(db, row.body);
          if (
            hash(JSON.stringify(state)) !== row.digest ||
            (state.serial || 0) !== Number(row.serial)
          )
            throw Error("Check migrated workspace");
          return state;
        },
        true,
      ),
    save: (
      s,
      actor = s.currentUserId,
      action = s.audit[0]?.action || "Update",
    ) =>
      transaction(pool, async (db) => {
        const row = (
          await db.query(
            "SELECT serial,body,digest FROM boxy_workspace WHERE id=1 FOR UPDATE",
          )
        ).rows[0];
        if (!row || Number(row.serial) !== s.serial - 1)
          throw Error("Stale update");
        await verifyHistory(db, row);
        const body = await persist(
          db,
          s,
          JSON.parse(row.body).format !== "records-v1",
        );
        const digest = hash(JSON.stringify(s));
        await db.query(
          "UPDATE boxy_workspace SET serial=$1,body=$2,digest=$3 WHERE id=1",
          [s.serial, body, digest],
        );
        await db.query(
          "INSERT INTO boxy_events(serial,actor,action,digest) VALUES($1,$2,$3,$4)",
          [s.serial, actor, action, digest],
        );
        await sealHistory(db);
      }),
  };
}
// ---------- Google Identity-Aware Proxy (IAP) ----------
// IAP signs people in with their Google account before a request reaches this
// server, then adds a signed header saying who they are. We check the signature
// and match the email to a person in the workspace.
import { createRemoteJWKSet, jwtVerify } from "jose";
import { iapUser } from "./src/lib/access.js";
export const IAP_KEYS = "https://www.gstatic.com/iap/verify/public_key-jwk";
export const IAP_ISSUER = "https://cloud.google.com/iap";

export { iapUser };

/** Create the tables and the starting workspace in an empty database. */
export async function bootstrap(db, makeState) {
  const exists = await db.query("SELECT to_regclass('boxy_workspace') AS t");
  if (exists.rows[0].t) return false;
  await initialize(db, makeState());
  return true;
}

export async function iapMode(
  env = process.env,
  storage = postgres(pool()),
  keys,
) {
  const origin = new URL(env.PUBLIC_ORIGIN);
  if (origin.protocol !== "https:" || origin.origin !== env.PUBLIC_ORIGIN)
    throw Error("PUBLIC_ORIGIN must be the exact https address, with no path.");
  if (
    !/^\/projects\/\d+\/(locations\/[a-z0-9-]+\/services\/[a-z0-9-]+|global\/backendServices\/\d+)$/.test(
      env.IAP_AUDIENCE || "",
    )
  )
    throw Error(
      "IAP_AUDIENCE must be /projects/NUMBER/locations/REGION/services/NAME.",
    );
  const jwks = keys || createRemoteJWKSet(new URL(IAP_KEYS));
  return {
    ...storage,
    origin,
    iap: true,
    async auth() {
      return false; // IAP owns sign-in. There is no sign-in page here.
    },
    /** Verify the IAP header on one request. Returns {id, email} or {email} when unassigned, or null. */
    async session(req, state) {
      const token = req.headers["x-goog-iap-jwt-assertion"];
      if (!token || typeof token !== "string") return null;
      let claims;
      try {
        ({ payload: claims } = await jwtVerify(token, jwks, {
          issuer: IAP_ISSUER,
          audience: env.IAP_AUDIENCE,
          algorithms: ["ES256"],
          clockTolerance: 30,
        }));
      } catch {
        return null;
      }
      if (env.IAP_DOMAIN && claims.hd !== env.IAP_DOMAIN) return null;
      const id = iapUser(state, claims, env.BOXY_ADMIN_EMAIL);
      return {
        id,
        email: String(claims.email || "").toLowerCase(),
        expires: Date.now() + 600000,
        auth: Date.now(), // re-authentication is set as an IAP policy, not here
      };
    },
  };
}

export function identity(claims, map, acr) {
  if (
    !claims?.sub ||
    !Object.hasOwn(map, claims.sub) ||
    typeof map[claims.sub] !== "string"
  )
    throw Error("Unassigned identity");
  if (
    !(Array.isArray(claims.amr) && claims.amr.includes("mfa")) &&
    !(acr && claims.acr === acr)
  )
    throw Error("MFA required");
  return map[claims.sub];
}
export async function hosted(env = process.env, storage, transport) {
  if (env.BOXY_AUTH === "iap") return iapMode(env, storage);
  if (!storage) {
    const db = pool();
    // An idle connection the database closes is replaced, not a reason to stop.
    db.on("error", (e) => console.error("Database connection lost:", e.message));
    storage = postgres(db);
  }
  const origin = new URL(env.PUBLIC_ORIGIN);
  const issuer = new URL(env.OIDC_ISSUER);
  if (
    origin.protocol !== "https:" ||
    issuer.protocol !== "https:" ||
    origin.origin !== env.PUBLIC_ORIGIN ||
    !env.OIDC_CLIENT_SECRET ||
    !env.OIDC_CLIENT_ID
  )
    throw Error("Check HTTPS and SSO configuration");
  // Shared hosting finds people by directory id instead of a fixed list.
  const tenant = env.BOXY_TENANT ? await import("./saas/tenant.mjs") : null;
  const mapping = tenant ? {} : JSON.parse(env.OIDC_SUBJECTS);
  if (
    !tenant &&
    (!Object.keys(mapping).length ||
    new Set(Object.values(mapping)).size !== Object.keys(mapping).length)
  )
    throw Error("Use one identity per account");
  const state = await storage.read();
  if (
    Object.values(mapping).some((id) => !state.users.some((u) => u.id === id))
  )
    throw Error("Unknown PLM user");
  const client = await oidc.discovery(
    issuer,
    env.OIDC_CLIENT_ID,
    env.OIDC_CLIENT_SECRET,
    undefined,
    transport ? { [oidc.customFetch]: transport } : undefined,
  );
  oidc.enableNonRepudiationChecks(client);
  const requests = new Map(),
    callback = origin.origin + "/callback";
  const key = () => randomBytes(32).toString("hex");
  return {
    ...storage,
    origin,
    async auth(req, res, sessions) {
      const url = new URL(req.url, origin);
      if (url.origin !== origin.origin) throw Error("Origin mismatch");
      if (!["/signin", "/callback"].includes(url.pathname)) return false;
      if (req.method !== "GET") throw Error("GET required");
      const now = Date.now();
      for (const map of [requests, sessions])
        for (const [k, v] of map) if (v.expires <= now) map.delete(k);
      const cookie = (name, value, age) =>
        name +
        "=" +
        value +
        "; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=" +
        age;
      const redirect = (location, cookies) => {
        res.writeHead(303, {
          Location: location,
          "Set-Cookie": cookies,
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
        });
        res.end();
        return true;
      };
      if (url.pathname === "/signin") {
        const id = key(),
          verifier = oidc.randomPKCECodeVerifier(),
          nonce = oidc.randomNonce(),
          state = oidc.randomState();
        if (requests.size >= 1000) throw Error("Too many requests");
        requests.set(id, { state, nonce, verifier, expires: now + 300000 });
        const target = oidc.buildAuthorizationUrl(client, {
          redirect_uri: callback,
          scope: env.OIDC_CLAIM === "oid" ? "openid profile" : "openid",
          state,
          nonce,
          code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
          code_challenge_method: "S256",
          prompt: "login",
          max_age: "300",
          ...(env.OIDC_MFA_ACR ? { acr_values: env.OIDC_MFA_ACR } : {}),
        });
        return redirect(target.href, [cookie("__Host-flow", id, 300)]);
      }
      const id = req.headers.cookie?.match(
          /(?:^|; )__Host-flow=([a-f0-9]+)/,
        )?.[1],
        flow = requests.get(id);
      requests.delete(id);
      if (!flow) throw Error("Login expired");
      const result = await oidc.authorizationCodeGrant(client, url, {
        expectedNonce: flow.nonce,
        expectedState: flow.state,
        pkceCodeVerifier: flow.verifier,
        maxAge: 300,
        idTokenExpected: true,
      });
      const claims = result.claims(),
        user = tenant
          ? tenant.tenantIdentity(claims, await storage.read(), env, res)
          : identity(claims, mapping, env.OIDC_MFA_ACR);
      if (!user) return true; // refused, with a page that says why
      const token = key();
      sessions.set(token, {
        id: user,
        expires: Math.min(now + 8 * 3600000, claims.exp * 1000),
        // auth_time is optional in OIDC; without it treat sign-in as not recent,
        // so signing an approval asks for a fresh sign-in (fails closed, not NaN)
        auth: Number.isFinite(claims.auth_time) ? claims.auth_time * 1000 : 0,
      });
      return redirect("/", [
        cookie("__Host-flow", "", 0),
        cookie("__Host-lp", token, 28800),
      ]);
    },
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.argv[2] === "--init") {
    // Fresh cloud database: create the tables and load the demo workspace once.
    const { buildSeed } = await import("./src/data/seed.js");
    const db = pool();
    try {
      console.log(
        (await bootstrap(db, buildSeed))
          ? "Created the Boxy tables and the starting workspace"
          : "Tables already exist. Nothing was changed",
      );
    } finally {
      await db.end();
    }
    process.exit(0);
  }
  if (process.argv[2] !== "--migrate" || !process.argv[3])
    throw Error("Specify --init, or --migrate <verified SQLite backup>");
  const source = new DatabaseSync(process.argv[3], { readOnly: true });
  if (!source.prepare("SELECT seq FROM journal LIMIT 1").get())
    throw Error("Verified snapshot required");
  const tools = controls(source, true);
  tools.verify();
  const db = pool(),
    client = await db.connect();
  try {
    await initialize(
      client,
      tools.read(),
      source.prepare("SELECT * FROM journal ORDER BY seq").all(),
    );
    await postgres(client).read();
    console.log("Migrated workspace and verified PostgreSQL snapshot");
  } finally {
    client.release();
    await db.end();
    source.close();
  }
}
