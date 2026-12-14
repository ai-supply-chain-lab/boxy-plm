import { generateKeyPair, SignJWT, exportJWK } from "jose";
import { hosted } from "./hosted.mjs";
import { apply } from "./src/lib/actions.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
export async function proof(store) {
  const issuer = "https://identity.example",
    client = "boxy-test";
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), alg: "RS256", kid: "test" };
  const sessions = new Map();
  let auth, sub, amr;
  const request = async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/.well-known/openid-configuration")
      return Response.json({
        issuer,
        authorization_endpoint: issuer + "/authorize",
        token_endpoint: issuer + "/token",
        jwks_uri: issuer + "/keys",
        response_types_supported: ["code"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
      });
    if (path === "/keys") return Response.json({ keys: [jwk] });
    assert.equal(path, "/token");
    const verifier = new URLSearchParams(init.body).get("code_verifier");
    assert.equal(
      createHash("sha256").update(verifier).digest("base64url"),
      auth.get("code_challenge"),
    );
    const jwt = await new SignJWT({
      nonce: auth.get("nonce"),
      auth_time: Math.floor(Date.now() / 1000),
      amr,
    })
      .setProtectedHeader({ alg: "RS256", kid: "test" })
      .setSubject(sub)
      .setIssuer(issuer)
      .setAudience(client)
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(privateKey);
    return Response.json({
      id_token: jwt,
      access_token: "test-only",
      token_type: "Bearer",
    });
  };
  const service = await hosted(
    {
      PUBLIC_ORIGIN: "https://boxy.example",
      OIDC_ISSUER: issuer,
      OIDC_CLIENT_ID: client,
      OIDC_CLIENT_SECRET: "local-only",
      OIDC_SUBJECTS: JSON.stringify({ planner: "u3", viewer: "u6" }),
    },
    store,
    request,
  );
  async function login(subject, methods) {
    sub = subject;
    amr = methods;
    let response;
    const res = {
      writeHead(code, h) {
        assert.equal(code, 303);
        response = h;
      },
      end() {},
    };
    await service.auth(
      { method: "GET", url: "/signin", headers: {} },
      res,
      sessions,
    );
    auth = new URL(response.Location).searchParams;
    const callback = {
      method: "GET",
      url: "/callback?code=test&state=" + auth.get("state"),
      headers: { cookie: response["Set-Cookie"][0].split(";")[0] },
    };
    await service.auth(callback, res, sessions);
    await assert.rejects(service.auth(callback, res, sessions), /expired/);
    return sessions.get(response["Set-Cookie"][1].split(";")[0].split("=")[1])
      .id;
  }
  await assert.rejects(login("viewer", ["pwd"]), /MFA/);
  await assert.rejects(login("outsider", ["mfa"]), /Unassigned/);
  const viewer = await login("viewer", ["mfa"]),
    planner = await login("planner", ["pwd", "mfa"]);
  const s = await store.read();
  const update = (id) =>
    apply({ ...s, currentUserId: id }, "setStock", {
      itemId: "700-00500",
      patch: { onHand: 77 },
    });
  assert(update(viewer).error);
  const result = update(planner);
  assert(!result.error, result.error);
  await store.save(result.state);
  const event = (await store.read()).audit[0];
  assert.equal(event.userId, planner);
  assert(
    event.delta.some(
      (d) => d.field === "onHand" && d.before === 0 && d.after === 77,
    ),
  );
  console.log(
    "PASS local signed OIDC code flow, PKCE, MFA, role checks and persistent before/after audit",
  );
}
