// Onshape connector (team server only). The browser never sees the keys: it sends an assembly link,
// the server fetches the BOM and returns plain rows. Nothing is saved here. The rows go through the
// same preview and Draft change order as a KiCad file.
//
// Settings: ONSHAPE_ACCESS_KEY and ONSHAPE_SECRET_KEY (an API key with read scope only), and
// ONSHAPE_BASE_URL for an enterprise address such as https://yourcompany.onshape.com.
import { createHmac, randomBytes } from "node:crypto";
import { can, visible } from "../lib/access.js";
import { onshapeRows } from "../lib/cad.js";
import { canEdit } from "../lib/rules.js";

const API = "/api/v10";
const ID = "[0-9a-f]{24}";
class OnshapeError extends Error {}
const stop = (message) => {
  throw new OnshapeError(message);
};

export function onshapeConfig(env) {
  const { ONSHAPE_ACCESS_KEY: access, ONSHAPE_SECRET_KEY: secret } = env;
  if (!access && !secret) return null;
  if (!access || !secret) throw Error("Set both ONSHAPE_ACCESS_KEY and ONSHAPE_SECRET_KEY");
  const base = new URL(env.ONSHAPE_BASE_URL || "https://cad.onshape.com");
  if (!allowed(base, env)) throw Error("ONSHAPE_BASE_URL must be an https address at onshape.com");
  return { access, secret, base: base.origin, env };
}
/** Keys only ever go to Onshape. The local stand-in is allowed in test mode alone. */
function allowed(url, env) {
  if (url.username || url.password) return false;
  if (env.BOXY_TEST === "1" && url.hostname === "127.0.0.1") return true;
  return url.protocol === "https:" && !url.port && /(^|\.)onshape\.com$/.test(url.hostname);
}

/** The address of an assembly tab, as copied from the browser. */
export function parseLink(text, config) {
  let url;
  try {
    url = new URL(String(text).trim());
  } catch {
    stop("Paste the full address of the assembly from your browser.");
  }
  if (url.origin !== config.base) stop("This link is not on " + new URL(config.base).host + ", the Onshape address this server is set up for.");
  const m = url.pathname.match(new RegExp("^/documents/(" + ID + ")/([wvm])/(" + ID + ")/e/(" + ID + ")/?$"));
  if (!m) stop("Open the assembly tab in Onshape and copy the whole address. It contains /documents/ and /e/.");
  return { did: m[1], wvm: m[2], wvmid: m[3], eid: m[4], configuration: url.searchParams.get("configuration") || "" };
}

/** Onshape's request signature: every request is signed, so the secret itself is never sent. */
export function sign(config, method, url, date = new Date().toUTCString(), nonce = randomBytes(13).toString("hex").slice(0, 25)) {
  const type = "application/json";
  const text = [method, nonce, date, type, url.pathname, url.search.slice(1), ""].join("\n").toLowerCase();
  return {
    Accept: "application/json;charset=UTF-8;qs=0.09",
    "Content-Type": type,
    Date: date,
    "On-Nonce": nonce,
    Authorization: "On " + config.access + ":HmacSHA256:" + createHmac("sha256", config.secret).update(text).digest("base64"),
  };
}

const REASONS = {
  401: "Onshape did not accept the API key. Check the key, and that it was made on this Onshape address.",
  402: "The Onshape account has used its yearly API allowance.",
  403: "The API key may not read this document. Share the document with the key's owner, and give the key read scope.",
  404: "Onshape could not find this assembly. Check that the link opens an assembly tab, not a part studio or drawing.",
};
async function get(config, path, query = {}, request = fetch) {
  let url = new URL(config.base + API + path);
  for (const [k, v] of Object.entries(query)) if (v !== "") url.searchParams.set(k, String(v));
  for (let hop = 0; hop < 4; hop++) {
    let r;
    try {
      r = await request(url, { redirect: "manual", signal: AbortSignal.timeout(20000), headers: sign(config, "GET", url) });
    } catch {
      stop("Onshape did not answer. Try again in a minute.");
    }
    if (r.status === 307) {
      // Onshape may move a request to another of its servers. The new address needs a new signature.
      url = new URL(r.headers.get("location") || "", url);
      if (!allowed(url, config.env)) stop("Onshape redirected to an unexpected address. The key was not sent there.");
      continue;
    }
    if (r.status === 429) {
      const wait = Number(r.headers.get("retry-after"));
      stop("Onshape is limiting requests. Try again " + (wait > 0 ? "in " + wait + " seconds." : "in a minute."));
    }
    if (!r.ok) stop(REASONS[r.status] || "Onshape answered with an error (HTTP " + r.status + "). Try again later.");
    try {
      return await r.json();
    } catch {
      stop("Onshape sent an answer Boxy could not read.");
    }
  }
  stop("Onshape redirected too many times.");
}

/** Read one assembly, pinned to an exact point in its history so the source of an import never moves. */
export async function fetchAssembly(config, text, request = fetch) {
  const link = parseLink(text, config);
  const doc = await get(config, "/documents/" + link.did, {}, request);
  let version = "";
  let point = { wvm: link.wvm, id: link.wvmid };
  if (link.wvm === "v") version = (await get(config, "/documents/d/" + link.did + "/versions/" + link.wvmid, {}, request)).name || "";
  if (link.wvm === "w") {
    const { microversion } = await get(config, "/documents/d/" + link.did + "/w/" + link.wvmid + "/currentmicroversion", {}, request);
    if (!new RegExp("^" + ID + "$").test(microversion || "")) stop("Onshape did not say which state of the document this is.");
    point = { wvm: "m", id: microversion };
  }
  const bom = await get(config, "/assemblies/d/" + link.did + "/" + point.wvm + "/" + point.id + "/e/" + link.eid + "/bom", { indented: true, multiLevel: false, generateIfAbsent: true, configuration: link.configuration }, request);
  let read;
  try {
    read = onshapeRows(bom);
  } catch (e) {
    stop(e.message);
  }
  const { rows, notes } = read;
  if (link.wvm === "w") notes.unshift("This link is a working copy that can still change. The import is pinned to its state right now. For a release, create a version in Onshape and use its link.");
  const name = bom.bomSource?.element?.name;
  return {
    rows,
    notes,
    notFitted: [],
    project: {
      key: "onshape:" + [link.did, link.eid, link.configuration].filter(Boolean).join("/"),
      title: [doc.name, name].filter(Boolean).join(", ") || "Onshape assembly",
      label: version ? "Version " + version : "Microversion " + point.id,
      // the link as given, so "read it again" sees later work. The label says which state was imported.
      url: config.base + "/documents/" + link.did + "/" + link.wvm + "/" + link.wvmid + "/e/" + link.eid + (link.configuration ? "?configuration=" + encodeURIComponent(link.configuration) : ""),
    },
  };
}

/** POST /cad/onshape { link } on the team server. Returns { status, body }. */
export async function onshapeRoute(state, user, payload, env, request = fetch) {
  if (!canEdit(user) || !can(state, user, "cad")) return { status: 403, body: { error: "CAD import permission required." } };
  let config;
  try {
    config = onshapeConfig(env);
  } catch (e) {
    return { status: 500, body: { error: "Onshape is not set up correctly: " + e.message + "." } };
  }
  if (!config) return { status: 200, body: { enabled: false } };
  if (payload?.status) return { status: 200, body: { enabled: true, host: new URL(config.base).host } };
  if (typeof payload?.link !== "string" || payload.link.length > 2000) return { status: 400, body: { error: "Paste an Onshape link." } };
  try {
    const out = await fetchAssembly(config, payload.link, request);
    const linked = (state.cadLinks || []).find((l) => l.id === out.project.key);
    if (linked && !visible(state, user, linked.itemId)) return { status: 403, body: { error: "This assembly belongs to a restricted product. Ask an Admin for access." } };
    return { status: 200, body: out };
  } catch (e) {
    if (e instanceof OnshapeError) return { status: 502, body: { error: e.message } };
    throw e; // a fault here, not at Onshape: the server logs it
  }
}
