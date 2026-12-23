// A stand-in for a company's sign-in system (OpenID Connect). Local checks only.
import https from "node:https";
import { randomUUID } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
export async function signInStandIn({ key, cert }) {
  const pair = await generateKeyPair("RS256"),
    jwk = { ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256", use: "sig" },
    codes = new Map();
  const state = { subject: "", amr: ["pwd", "mfa"] };
  let issuer;
  const server = https.createServer({ key, cert }, async (req, res) => {
    const url = new URL(req.url, issuer);
    const json = (x) => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(x));
    if (url.pathname === "/.well-known/openid-configuration")
      return json({ issuer, authorization_endpoint: issuer + "/authorize", token_endpoint: issuer + "/token", jwks_uri: issuer + "/keys", response_types_supported: ["code"], subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"], code_challenge_methods_supported: ["S256"] });
    if (url.pathname === "/keys") return json({ keys: [jwk] });
    if (url.pathname === "/authorize") {
      const q = Object.fromEntries(url.searchParams),
        code = randomUUID();
      codes.set(code, { ...q, sub: state.subject, amr: state.amr });
      return res.writeHead(302, { Location: q.redirect_uri + "?code=" + code + "&state=" + q.state }).end();
    }
    if (url.pathname === "/token") {
      let body = "";
      for await (const part of req) body += part;
      const flow = codes.get(new URLSearchParams(body).get("code"));
      codes.clear();
      const now = Math.floor(Date.now() / 1000);
      const id_token = await new SignJWT({ nonce: flow.nonce, auth_time: now, amr: flow.amr })
        .setProtectedHeader({ alg: "RS256", kid: "k1" })
        .setIssuer(issuer)
        .setSubject(flow.sub)
        .setAudience(flow.client_id)
        .setIssuedAt(now)
        .setExpirationTime(now + 3600)
        .sign(pair.privateKey);
      return json({ access_token: "x", token_type: "Bearer", id_token, expires_in: 3600 });
    }
    res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  issuer = "https://localhost:" + server.address().port;
  return { issuer, state, close: () => (server.closeAllConnections(), server.close()) };
}
