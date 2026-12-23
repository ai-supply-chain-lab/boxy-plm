// What one company's server process does differently in shared hosting:
// it answers its directory's provisioning calls and signs people in by directory id.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { scim, scimError, ScimError, signInUser, roleMap } from "../src/lib/scim.js";

const MAX_BODY = 2000000;
const TOKEN_SECONDS = 600;

export function scimSettings(env = process.env) {
  if (!env.BOXY_TENANT) return null;
  const tokens = String(env.BOXY_SCIM_TOKENS || "").split(",").filter((x) => /^[a-f0-9]{64}$/.test(x));
  const roles = JSON.parse(env.BOXY_SCIM_ROLES || "{}");
  roleMap(roles); // a wrong role name stops the start, not a later sign-in
  return { tokens, roles, host: new URL(env.PUBLIC_ORIGIN).host, base: env.PUBLIC_ORIGIN + "/scim/v2" };
}

/** The /scim/v2 addresses. `server` is what team.mjs lends: storage, sessions and its failed-attempt counter. */
export function directoryEndpoint(settings, server) {
  if (!settings) return null;
  const { read, save, sessions, exclusive, blocked, tooMany, broadcast } = server;
  // compare against every accepted token, in constant time
  const accepted = (token) => {
    if (!/^scim_[a-f0-9]{48}$/.test(token || "")) return false;
    const digest = createHash("sha256").update(token).digest();
    return settings.tokens.map((x) => timingSafeEqual(Buffer.from(x, "hex"), digest)).some(Boolean);
  };
  // Some directories, new Microsoft Entra apps among them, first swap a client id
  // and secret for a short-lived token (OAuth 2.0 client credentials). The secret
  // is the provisioning token. The signing key lives only in this process.
  const signing = randomBytes(32),
    sign = (until) => createHmac("sha256", signing).update("scim " + until).digest();
  const issued = (token) => {
    const m = token?.match(/^scimat_(\d{13})_([a-f0-9]{64})$/);
    return !!m && Number(m[1]) > Date.now() && timingSafeEqual(Buffer.from(m[2], "hex"), sign(m[1]));
  };
  const known = (header) => {
    const token = header?.match(/^Bearer (\S{1,200})$/i)?.[1];
    return accepted(token) || issued(token);
  };
  /** The client secret, from the form or from a Basic header. The client id is checked too. */
  const secretFrom = (req, form) => {
    let id = form.get("client_id"),
      secret = form.get("client_secret");
    const basic = req.headers.authorization?.match(/^Basic ([A-Za-z0-9+/=]{1,1000})$/i)?.[1];
    if (basic) {
      const plain = Buffer.from(basic, "base64").toString("utf8"),
        at = plain.indexOf(":");
      [id, secret] = [plain.slice(0, at), plain.slice(at + 1)].map((x) => new URLSearchParams("x=" + x).get("x"));
    }
    return id === settings.host ? secret : null;
  };
  return async (req, res) => {
    const send = ({ status, body }) => {
      res.writeHead(status, { "Content-Type": "application/scim+json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...(status === 401 ? { "WWW-Authenticate": "Bearer" } : {}) });
      res.end(body ? JSON.stringify(body) : undefined);
    };
    const refuse = (status, detail, type) => send(scimError(new ScimError(status, detail, type)));
    if (req.headers.host !== settings.host) return refuse(403, "Address mismatch.");
    if (blocked(req)) return refuse(429, "Too many failed attempts. Wait a minute.");
    const wantsToken = req.url === "/scim/v2/token" && req.method === "POST";
    if (!wantsToken && !known(req.headers.authorization)) return tooMany(req) ? refuse(429, "Too many failed attempts. Wait a minute.") : refuse(401, "Send the provisioning token created for this company.");
    let text = "",
      size = 0;
    req.setEncoding("utf8");
    for await (const part of req) {
      size += Buffer.byteLength(part);
      if (size > MAX_BODY) return refuse(413, "The request is too large.");
      text += part;
    }
    if (wantsToken) {
      const form = new URLSearchParams(text),
        json = (status, body) => {
          res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          res.end(JSON.stringify(body));
        };
      if (!accepted(secretFrom(req, form))) return json(tooMany(req) ? 429 : 401, { error: "invalid_client" });
      if (form.get("grant_type") !== "client_credentials") return json(400, { error: "unsupported_grant_type" });
      const until = String(Date.now() + TOKEN_SECONDS * 1000);
      return json(200, { access_token: "scimat_" + until + "_" + sign(until).toString("hex"), token_type: "Bearer", expires_in: TOKEN_SECONDS });
    }
    let body;
    if (text)
      try {
        body = JSON.parse(text);
      } catch {
        return refuse(400, "The request is not valid JSON.", "invalidSyntax");
      }
    const ask = { method: req.method, path: req.url, body, base: settings.base };
    if (req.method === "GET") return send(scim(await read(), ask, settings.roles));
    // One change at a time, in the same queue as changes made on screen.
    await exclusive(async () => {
      const out = scim(await read(), ask, settings.roles);
      if (out.state) {
        await save(out.state, "directory", out.action);
        for (const [key, v] of sessions) if (out.off.includes(v.id)) sessions.delete(key);
        broadcast({ type: "workspace.updated", serial: out.state.serial, actor: "Company directory", action: out.action });
      }
      send(out);
    });
  };
}

/** Sign-in for one company: MFA is required, then the directory id decides who it is.
 *  A refusal is answered here with a page that says what to do. */
export function tenantIdentity(claims, state, env, res) {
  const mfa = (Array.isArray(claims?.amr) && claims.amr.includes("mfa")) || (env.OIDC_MFA_ACR && claims?.acr === env.OIDC_MFA_ACR);
  const id = mfa && signInUser(state, claims, env.OIDC_CLAIM || "sub");
  if (id) return id;
  console.error(new Date().toISOString(), "Sign-in refused:", mfa ? "no active person has this directory id" : "no MFA in the sign-in");
  const [title, text] = mfa
    ? ["No access to this workspace yet", "Your company sign-in worked, but Boxy does not have you on its People list, or your account is switched off. Ask your IT team or a Boxy Admin to add you."]
    : ["A second sign-in step is needed", "Boxy needs a sign-in with a second step, such as a code or a security key. Ask your IT team to turn it on for Boxy, then sign in again."];
  res.writeHead(403, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff" });
  res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:15vh auto;padding:0 1rem}</style><h1>${title}</h1><p>${text}</p><p><a href="/">Back to sign-in</a></p></html>`);
  return null;
}
