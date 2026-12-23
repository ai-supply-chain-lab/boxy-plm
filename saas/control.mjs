// The control database: which companies exist, where each one's data lives, and
// the settings each company's server process needs. No product data is in here.
//
// Each company gets its own PostgreSQL schema and its own login role. The role
// can use only that schema, so PostgreSQL itself refuses a query that reaches
// for another company's tables, whatever the application code does.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import pg from "pg";
import { initialize, postgres } from "../hosted.mjs";
import { roleMap } from "../src/lib/scim.js";

export const hash = (x) => createHash("sha256").update(x).digest("hex");
const TLS = { rejectUnauthorized: true };

/** Connection settings from a URL (TLS required) or from the Cloud SQL socket. */
export function connection(env, user, password) {
  if (env.CLOUD_SQL_INSTANCE)
    return {
      host: "/cloudsql/" + env.CLOUD_SQL_INSTANCE,
      database: env.DB_NAME,
      user: user || env.DB_USER,
      password: password || env.DB_PASSWORD,
    };
  const url = new URL(env.BOXY_CONTROL_URL);
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.search)
    throw Error("BOXY_CONTROL_URL must be a PostgreSQL address with no options.");
  if (user) {
    url.username = user;
    url.password = password;
  }
  return { connectionString: url.href, ssl: TLS };
}
/** A dropped idle connection must not end the program. The next query reports a real problem. */
export const quiet = (pool) => pool.on("error", () => {});
export const controlPool = (env = process.env) =>
  quiet(new pg.Pool({ ...connection(env), max: 4, connectionTimeoutMillis: 10000 }));

// ---------- secrets at rest ----------
export function masterKey(env = process.env) {
  if (!/^[a-f0-9]{64}$/.test(env.BOXY_MASTER_KEY || ""))
    throw Error("BOXY_MASTER_KEY must be 64 hex characters. Create one with: openssl rand -hex 32");
  return Buffer.from(env.BOXY_MASTER_KEY, "hex");
}
/** Encrypt a company's secrets. The company id is bound in, so one company's
 *  sealed value cannot be copied into another company's row. */
export function seal(key, tenantId, value) {
  const iv = randomBytes(12),
    c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(tenantId));
  const body = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}
export function open(key, tenantId, sealed) {
  const raw = Buffer.from(sealed, "base64"),
    d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12), { authTagLength: 16 });
  d.setAAD(Buffer.from(tenantId));
  d.setAuthTag(raw.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8"));
}

// ---------- checks on what an operator types ----------
export function checkHost(host) {
  if (!/^(?=.{1,253}(:|$))[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:\d{2,5})?$/.test(host || ""))
    throw Error("Enter the web address without https://, for example acme.boxy.example.com");
  return host;
}
const RESERVED =
  /^(NODE_|LD_|DYLD_|PG|DB_|OIDC_|CLOUD_SQL|DATABASE_URL$|PUBLIC_ORIGIN$|PORT$|PATH$|HOME$|SSL_|OPENSSL_|IAP_|BOXY_(TENANT|HOSTED|AUTH|TEST|BOOTSTRAP|SCIM|MASTER|CONTROL|GATEWAY|ADMIN))/;
/** Integration settings for one company, such as ERP_TOKEN. Isolation settings cannot be overridden. */
export function checkSettings(settings = {}) {
  for (const [name, value] of Object.entries(settings)) {
    if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(name) || RESERVED.test(name))
      throw Error("The setting " + name + " cannot be set for a company.");
    if (typeof value !== "string" || value.length > 8000 || value.includes("\0"))
      throw Error("The setting " + name + " must be text.");
  }
  return settings;
}
export function checkSignIn(o = {}) {
  let issuer;
  try {
    issuer = new URL(o.issuer);
  } catch {}
  if (issuer?.protocol !== "https:" || !o.clientId || !o.clientSecret)
    throw Error("Sign-in needs an https issuer, a client id and a client secret.");
  if (!["sub", "oid"].includes(o.claim || "sub"))
    throw Error("The sign-in id must be sub or oid. An email address is not safe to match on.");
  return { issuer: o.issuer, clientId: o.clientId, clientSecret: o.clientSecret, acr: o.acr || "", claim: o.claim || "sub" };
}

const quote = (name) => {
  if (!/^[a-z][a-z0-9_]{2,40}$/.test(name)) throw Error("Unexpected database name");
  return '"' + name + '"';
};
const literal = (text) => {
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(text)) throw Error("Unexpected password format");
  return "'" + text + "'";
};
async function inTransaction(pool, fn) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const out = await fn(db);
    await db.query("COMMIT");
    return out;
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    db.release();
  }
}

/** Create the control tables and close the doors PostgreSQL leaves open by default. */
export async function setup(pool, gatewayPassword) {
  return inTransaction(pool, async (db) => {
    const { rows } = await db.query("SELECT current_database() AS name");
    const database = '"' + rows[0].name.replaceAll('"', '""') + '"';
    await db.query(`REVOKE ALL ON DATABASE ${database} FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA IF NOT EXISTS boxy_control;
REVOKE ALL ON SCHEMA boxy_control FROM PUBLIC;
CREATE TABLE IF NOT EXISTS boxy_control.tenants(
 id text PRIMARY KEY, slug text NOT NULL UNIQUE, name text NOT NULL, host text NOT NULL UNIQUE,
 status text NOT NULL CHECK(status IN ('active','suspended','deleted')),
 version integer NOT NULL DEFAULT 1, sealed text, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS boxy_control.events(
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(),
 operator text NOT NULL, tenant text NOT NULL, action text NOT NULL, detail text NOT NULL DEFAULT '');
CREATE OR REPLACE FUNCTION boxy_control.locked() RETURNS trigger LANGUAGE plpgsql AS
 $$ BEGIN RAISE EXCEPTION 'The operator log is append only'; END $$;
DROP TRIGGER IF EXISTS events_locked ON boxy_control.events;
CREATE TRIGGER events_locked BEFORE UPDATE OR DELETE OR TRUNCATE ON boxy_control.events
 FOR EACH STATEMENT EXECUTE FUNCTION boxy_control.locked();`);
    // The internet-facing gateway can read the company list and nothing else.
    const has = await db.query("SELECT 1 FROM pg_roles WHERE rolname='boxy_gateway'");
    await db.query(
      `${has.rowCount ? "ALTER" : "CREATE"} ROLE boxy_gateway LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD ${literal(gatewayPassword)}`,
    );
    await db.query(`GRANT CONNECT ON DATABASE ${database} TO boxy_gateway;
GRANT USAGE ON SCHEMA boxy_control TO boxy_gateway;
GRANT SELECT ON boxy_control.tenants TO boxy_gateway`);
  });
}

const note = (db, operator, tenant, action, detail = "") =>
  db.query("INSERT INTO boxy_control.events(operator,tenant,action,detail) VALUES($1,$2,$3,$4)", [
    operator,
    tenant,
    action,
    detail,
  ]);

const COLUMNS = "id,slug,name,host,status,version,sealed";
export async function tenants(pool) {
  return (await pool.query(`SELECT ${COLUMNS} FROM boxy_control.tenants WHERE status<>'deleted' ORDER BY slug`)).rows;
}
async function find(db, slug, lock = true) {
  const row = (
    await db.query(`SELECT ${COLUMNS} FROM boxy_control.tenants WHERE slug=$1 AND status<>'deleted'${lock ? " FOR UPDATE" : ""}`, [slug])
  ).rows[0];
  if (!row) throw Error("No company called " + slug);
  return row;
}

/** A connection that signs in as the company's own role, exactly as its server does. */
export function tenantPool(env, tenant, secrets) {
  return quiet(new pg.Pool({ ...connection(env, tenant.id, secrets.dbPassword), max: 2, connectionTimeoutMillis: 10000 }));
}

/**
 * Create a company: a locked schema, a login role that can use only that schema,
 * and a starting workspace. Everything is undone if a step fails.
 */
export async function createTenant(pool, env, key, spec, state, journal = []) {
  const slug = spec.slug;
  if (!/^[a-z][a-z0-9-]{1,30}$/.test(slug || "")) throw Error("The short name needs 2 to 31 lowercase letters, numbers or dashes.");
  if (!spec.name?.trim()) throw Error("Enter the company name.");
  const host = checkHost(spec.host),
    id = "t_" + randomBytes(10).toString("hex"), // random, so a schema name never reveals a customer
    scimToken = "scim_" + randomBytes(24).toString("hex"),
    secrets = {
      dbPassword: randomBytes(32).toString("base64url"),
      signIn: checkSignIn(spec.signIn),
      settings: checkSettings(spec.settings),
      roles: spec.roles || {},
      scim: [hash(scimToken)],
    };
  roleMap(secrets.roles);
  await inTransaction(pool, async (db) => {
    await db.query("INSERT INTO boxy_control.tenants(id,slug,name,host,status,sealed) VALUES($1,$2,$3,$4,'active',$5)", [
      id,
      slug,
      spec.name.trim(),
      host,
      seal(key, id, secrets),
    ]);
    const role = quote(id);
    const { rows } = await db.query("SELECT current_database() AS name");
    await db.query(`CREATE ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT CONNECTION LIMIT 12 PASSWORD ${literal(secrets.dbPassword)};
ALTER ROLE ${role} SET search_path = ${role};
ALTER ROLE ${role} SET statement_timeout = '60s';
ALTER ROLE ${role} SET idle_in_transaction_session_timeout = '60s';
CREATE SCHEMA ${role};
REVOKE ALL ON SCHEMA ${role} FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA ${role} TO ${role};
GRANT CONNECT ON DATABASE "${rows[0].name.replaceAll('"', '""')}" TO ${role}`);
    await note(db, spec.operator || "operator", slug, "Company created", host);
  });
  const own = tenantPool(env, { id }, secrets);
  try {
    await initialize(own, state, journal);
    await postgres(own).read();
  } catch (e) {
    await own.end();
    await dropTenant(pool, id, true);
    throw e;
  }
  await own.end();
  return { id, slug, host, scimToken };
}

async function dropTenant(pool, id, forget) {
  await inTransaction(pool, async (db) => {
    const role = quote(id);
    const { rows } = await db.query("SELECT current_database() AS name");
    // The role owns its tables, so the operator joins it for the length of this step.
    await db.query(`GRANT ${role} TO CURRENT_USER`);
    await db.query(`DROP OWNED BY ${role} CASCADE;
DROP SCHEMA ${role} CASCADE;
REVOKE ALL ON DATABASE "${rows[0].name.replaceAll('"', '""')}" FROM ${role};
DROP ROLE ${role}`);
    if (forget) await db.query("DELETE FROM boxy_control.tenants WHERE id=$1", [id]);
  });
}

async function change(pool, key, slug, operator, action, edit) {
  return inTransaction(pool, async (db) => {
    const row = await find(db, slug),
      secrets = open(key, row.id, row.sealed),
      out = await edit(secrets, row, db);
    await db.query("UPDATE boxy_control.tenants SET sealed=$2,status=$3,version=version+1 WHERE id=$1", [
      row.id,
      seal(key, row.id, secrets),
      row.status,
    ]);
    await note(db, operator, slug, action, out?.detail || "");
    return out;
  });
}
export const setStatus = (pool, key, slug, status, operator) =>
  change(pool, key, slug, operator, status === "active" ? "Company resumed" : "Company suspended", (_, row) => {
    if (!["active", "suspended"].includes(status)) throw Error("Unknown status");
    row.status = status;
  });
/** Give the company a new directory token. The old one keeps working until the next rotation unless revoke is set. */
export const rotateScim = (pool, key, slug, operator, revoke = false) =>
  change(pool, key, slug, operator, "Directory token changed", (secrets) => {
    const token = "scim_" + randomBytes(24).toString("hex");
    secrets.scim = [hash(token), ...(revoke ? [] : secrets.scim.slice(0, 1))];
    return { token, detail: revoke ? "Old token revoked" : "Old token still accepted" };
  });
export const rotatePassword = (pool, key, slug, operator) =>
  change(pool, key, slug, operator, "Database password changed", async (secrets, row, db) => {
    secrets.dbPassword = randomBytes(32).toString("base64url");
    await db.query(`ALTER ROLE ${quote(row.id)} PASSWORD ${literal(secrets.dbPassword)}`);
  });
/** Seal every company's secrets with a new master key, all of them or none. */
export async function rotateMaster(pool, oldKey, newKey, operator) {
  return inTransaction(pool, async (db) => {
    const { rows } = await db.query("SELECT id,sealed FROM boxy_control.tenants WHERE sealed IS NOT NULL FOR UPDATE");
    for (const r of rows)
      await db.query("UPDATE boxy_control.tenants SET sealed=$2 WHERE id=$1", [r.id, seal(newKey, r.id, open(oldKey, r.id, r.sealed))]);
    await note(db, operator, "all", "Master key changed", rows.length + " companies");
    return rows.length;
  });
}
export const setSettings = (pool, key, slug, settings, operator) =>
  change(pool, key, slug, operator, "Company settings changed", (secrets) => {
    for (const [k, v] of Object.entries(settings)) {
      checkSettings({ [k]: v ?? "" });
      if (v === null) delete secrets.settings[k];
      else secrets.settings[k] = v;
    }
    return { detail: Object.keys(settings).join(", ") }; // names only, never the values
  });

/** Everything held for one company, read with that company's own login. */
export async function exportTenant(pool, env, key, slug, operator) {
  const row = await find(pool, slug, false),
    own = tenantPool(env, row, open(key, row.id, row.sealed));
  try {
    const state = await postgres(own).read(),
      events = (await own.query("SELECT serial,actor,action,at,digest FROM boxy_events ORDER BY serial")).rows,
      journal = (await own.query("SELECT seq,event,digest FROM boxy_legacy_journal ORDER BY seq")).rows;
    await note(pool, operator, slug, "Company exported");
    return { format: "boxy-export-v1", company: { slug: row.slug, name: row.name }, exportedAt: new Date().toISOString(), state, events, journal };
  } finally {
    await own.end();
  }
}
/** Turn an export back into a starting workspace. Earlier history is kept as the read-only journal. */
export function fromExport(file) {
  if (file?.format !== "boxy-export-v1" || !file.state?.users) throw Error("This is not a Boxy company export.");
  const old = file.journal || [];
  const from = old.reduce((n, x) => Math.max(n, Number(x.seq)), 0);
  return {
    state: file.state,
    journal: [...old, ...file.events.map((e, i) => ({ seq: from + i + 1, event: JSON.stringify(e), digest: e.digest }))],
  };
}
/** Delete a company for good. It must be suspended first, and the name typed again. */
export async function deleteTenant(pool, key, slug, confirm, operator) {
  if (confirm !== slug) throw Error("Type the short name again to confirm the deletion.");
  const row = await find(pool, slug, false);
  if (row.status !== "suspended") throw Error("Suspend the company before deleting it.");
  const live = await pool.query("SELECT 1 FROM pg_stat_activity WHERE usename=$1", [row.id]);
  if (live.rowCount) throw Error("The company's server is still stopping. Try again in a few seconds.");
  await dropTenant(pool, row.id, false);
  await inTransaction(pool, async (db) => {
    // Free the name and address for reuse, and drop the sealed secrets.
    await db.query("UPDATE boxy_control.tenants SET status='deleted',sealed=NULL,slug=id,host=id,name='Deleted company' WHERE id=$1", [row.id]);
    await note(db, operator, slug, "Company deleted", row.id);
  });
}
