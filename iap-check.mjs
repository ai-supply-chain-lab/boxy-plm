// Check Google IAP sign-in without Google: a locally generated signing key stands
// in for Google's, and an in-memory PostgreSQL stands in for Cloud SQL.
// Run with: node iap-check.mjs
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { generateKeyPair, exportJWK, SignJWT, createLocalJWKSet } from "jose";
import { postgres, bootstrap, iapMode, IAP_ISSUER } from "./hosted.mjs";
import { buildSeed } from "./src/data/seed.js";
import { apply } from "./src/lib/actions.js";

const db = new PGlite();
await db.waitReady;
const adapter = {
  query: (sql, params) =>
    params ? db.query(sql, params) : sql.includes("CREATE TABLE") ? db.exec(sql) : db.query(sql),
};
const AUD = "/projects/123456789012/locations/us-central1/services/boxy";
const env = {
  PUBLIC_ORIGIN: "https://boxy-123456789012.us-central1.run.app",
  IAP_AUDIENCE: AUD,
  BOXY_ADMIN_EMAIL: "owner@example.com",
};
try {
  // 1. first start on an empty database creates the tables once
  assert.equal(await bootstrap(adapter, buildSeed), true);
  assert.equal(await bootstrap(adapter, buildSeed), false);
  const store = postgres(adapter);
  assert.equal((await store.read()).users.length, 6);
  console.log("PASS empty database: tables and starting workspace created once, never overwritten");

  // 2. signed header
  const google = await generateKeyPair("ES256"),
    other = await generateKeyPair("ES256"),
    weak = await generateKeyPair("RS256");
  const jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(google.publicKey)), kid: "k1", alg: "ES256" }] });
  const cloud = await iapMode(env, store, jwks);
  const sign = (claims, key = google.privateKey, alg = "ES256", when = Math.floor(Date.now() / 1000)) =>
    new SignJWT({ email: "owner@example.com", sub: "accounts.google.com:1", ...claims })
      .setProtectedHeader({ alg, kid: "k1" })
      .setIssuer(claims.iss ?? IAP_ISSUER)
      .setAudience(claims.aud ?? AUD)
      .setIssuedAt(when)
      .setExpirationTime(when + 600)
      .sign(key);
  const ask = async (token) => cloud.session({ headers: token ? { "x-goog-iap-jwt-assertion": token } : {} }, await store.read());

  assert.equal(await ask(), null, "no header");
  assert.equal(await ask("not.a.token"), null);
  assert.equal(await ask(await sign({}, other.privateKey)), null, "signed by someone else");
  assert.equal(await ask(await sign({}, weak.privateKey, "RS256")), null, "wrong algorithm");
  assert.equal(await ask(await sign({ aud: "/projects/999/locations/us-central1/services/other" })), null, "token for another service");
  assert.equal(await ask(await sign({ iss: "https://evil.example" })), null, "wrong issuer");
  assert.equal(await ask(await sign({}, google.privateKey, "ES256", Math.floor(Date.now() / 1000) - 3600)), null, "expired");
  console.log("PASS forged, expired, wrong-service and unsigned sign-ins are all refused");

  // 3. the owner bootstraps, then people get roles by email
  const owner = await ask(await sign({}));
  assert.equal(owner.id, "u5");
  const stranger = await ask(await sign({ email: "new.person@example.com", sub: "accounts.google.com:2" }));
  assert.deepEqual([stranger.id, stranger.email], [null, "new.person@example.com"]);
  let s = await store.read();
  s.currentUserId = owner.id;
  let r = apply(s, "operation", { kind: "person", fields: { name: "New Person", email: "new.person@example.com", role: "Supply Chain" } });
  assert.ok(!r.error, r.error);
  await store.save(r.state);
  const planner = await ask(await sign({ email: "New.Person@example.com", sub: "accounts.google.com:2" }));
  const who = (await store.read()).users.find((u) => u.id === planner.id);
  assert.equal(who.approvalRole, "Supply Chain");
  console.log("PASS owner starts as Admin, an unlisted account gets no role, a listed email gets its role");

  // 4. disabling takes effect on the next request
  s = await store.read();
  s.currentUserId = owner.id;
  r = apply(s, "operation", { kind: "person", fields: { id: who.id, name: who.name, email: who.email, role: "Supply Chain", disabled: true } });
  await store.save(r.state);
  assert.equal((await ask(await sign({ email: "new.person@example.com", sub: "accounts.google.com:2" }))).id, null);
  console.log("PASS a disabled person loses access on the next request");

  // 5. optional company-domain lock and configuration checks
  const locked = await iapMode({ ...env, IAP_DOMAIN: "example.com" }, store, jwks);
  assert.equal(await locked.session({ headers: { "x-goog-iap-jwt-assertion": await sign({ hd: "elsewhere.com" }) } }, await store.read()), null);
  assert.ok(await locked.session({ headers: { "x-goog-iap-jwt-assertion": await sign({ hd: "example.com" }) } }, await store.read()));
  await assert.rejects(iapMode({ ...env, IAP_AUDIENCE: "boxy" }, store, jwks), /IAP_AUDIENCE/);
  await assert.rejects(iapMode({ ...env, PUBLIC_ORIGIN: "http://boxy.example" }, store, jwks), /https/);
  console.log("PASS domain lock and start-up configuration checks");
} finally {
  await db.close();
}
