// Server side of the parts data feed: ask the provider about the parts we use, then hand the
// answer to the same action a file import uses. Which provider is a matter of settings.
import { apply } from "./src/lib/actions.js";
import { readFeed } from "./src/lib/partsFeed.js";

const BATCH = 100,
  MAX_PAGES = 200;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Read and check the settings. Throws on a bad value, so a mistake shows at start, not at night. */
export function partsConfig(env) {
  const address = env.PARTS_DATA_GATEWAY;
  if (!address) return null;
  let url;
  try {
    url = new URL(address);
  } catch {
    throw Error("PARTS_DATA_GATEWAY must be a full address.");
  }
  const local = ["127.0.0.1", "localhost"].includes(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) throw Error("PARTS_DATA_GATEWAY must use https.");
  if (url.username || url.password) throw Error("Put the key in PARTS_DATA_TOKEN, not in the address.");
  if (!env.PARTS_DATA_TOKEN) throw Error("PARTS_DATA_TOKEN is missing.");
  let map = null;
  if (env.PARTS_DATA_MAP)
    try {
      map = JSON.parse(env.PARTS_DATA_MAP);
    } catch {
      throw Error("PARTS_DATA_MAP is not valid JSON.");
    }
  const hours = Number(env.PARTS_DATA_INTERVAL_HOURS || 0);
  if (!Number.isInteger(hours) || hours < 0 || hours > 168) throw Error("PARTS_DATA_INTERVAL_HOURS is a whole number from 0 (manual) to 168.");
  return { url: url.href, token: env.PARTS_DATA_TOKEN, header: env.PARTS_DATA_AUTH_HEADER || "Authorization", source: env.PARTS_DATA_NAME || "Parts data provider", map, hours };
}

/** The parts to ask about. Parts an Admin has restricted are never sent outside. */
export function partsToAsk(s) {
  const locked = new Set(Object.keys(s.access?.restricted || {})),
    uses = new Map();
  for (const a of s.aml) uses.set(a.mfrPartId, [...(uses.get(a.mfrPartId) || []), a.itemId]);
  const list = [];
  let held = 0;
  for (const m of s.mfrParts) {
    const items = uses.get(m.id);
    if (!items) continue;
    if (items.some((id) => locked.has(id))) held++;
    else list.push({ id: m.id, mpn: m.mpn, manufacturer: s.manufacturers.find((x) => x.id === m.mfrId)?.name || "" });
  }
  return { list, held };
}

async function ask(cfg, body, request) {
  for (let attempt = 1; ; attempt++) {
    const res = await request(cfg.url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(20000),
      headers: { "Content-Type": "application/json", Accept: "application/json", [cfg.header]: cfg.header === "Authorization" ? "Bearer " + cfg.token : cfg.token },
      body: JSON.stringify(body),
    });
    if (res.ok) return res.json();
    const busy = res.status === 429 || res.status >= 500;
    if (!busy || attempt === 3) throw Error(res.status === 401 || res.status === 403 ? "The provider refused the key (HTTP " + res.status + ")." : "The provider answered HTTP " + res.status + ".");
    const after = Number(res.headers.get("retry-after"));
    await wait(Math.min(30000, Number.isFinite(after) && res.headers.has("retry-after") ? after * 1000 : 1000 * 2 ** attempt));
  }
}

/** Every page of every batch, in our own shape. Nothing is saved if any call fails. */
export async function fetchParts(s, cfg, request = fetch) {
  const { list, held } = partsToAsk(s);
  // look back a week further than the last good run, so a late notice is not missed
  const last = s.partsData?.syncs?.find((x) => x.source === cfg.source)?.at;
  const since = last ? new Date(Date.parse(last) - 7 * 864e5).toISOString().slice(0, 10) : undefined;
  const out = { source: cfg.source, parts: [], notices: [], problems: [], held };
  const notices = new Map();
  // A part we have no data for may have an old notice, so ask for its whole history.
  const known = (p) => !!since && !!s.partsData.facts?.[p.id];
  const batches = [];
  for (const group of [list.filter(known), list.filter((p) => !known(p))])
    for (let i = 0; i < group.length; i += BATCH) batches.push({ parts: group.slice(i, i + BATCH).map(({ mpn, manufacturer }) => ({ mpn, manufacturer })), since: known(group[i]) ? since : undefined });
  for (const batch of batches) {
    let cursor;
    for (let page = 0; ; page++) {
      if (page === MAX_PAGES) throw Error("The provider kept sending pages. Stopped after " + MAX_PAGES + ".");
      const raw = await ask(cfg, { ...batch, cursor }, request);
      const feed = readFeed(raw, cfg.source, cfg.map);
      out.parts.push(...feed.facts);
      out.problems.push(...feed.problems);
      for (const n of feed.notices) {
        // a notice can cover parts from two batches: keep one notice with every part
        const seen = notices.get(n.key);
        if (seen) seen.parts.push(...n.parts.filter((p) => !seen.parts.some((q) => q.mpn === p.mpn && q.manufacturer === p.manufacturer)));
        else notices.set(n.key, n);
      }
      const next = cfg.map?.next ? cfg.map.next.split(".").reduce((v, k) => v?.[k], raw) : raw?.next;
      if (!next || next === cursor) break;
      cursor = next;
    }
  }
  out.notices = [...notices.values()];
  return out;
}

export function scheduleParts(read, save, env, onSync, request = fetch) {
  const cfg = partsConfig(env);
  const info = { enabled: !!cfg, hours: cfg?.hours || 0, name: cfg?.source || "", lastSync: null, ok: null, detail: cfg ? "Ready" : "Not configured" };
  let busy = false;
  async function refresh() {
    if (!cfg) return { ...info };
    if (busy) return { ...info, detail: "A refresh is already running." };
    busy = true;
    try {
      const feed = await fetchParts(await read(), cfg, request);
      const id = "service-parts",
        person = { id, name: "Parts data feed", role: "Approver", approvalRole: "Supply Chain" };
      let done;
      for (let attempt = 1; !done; attempt++) {
        const s = await read();
        const r = apply({ ...s, users: [...s.users, person], currentUserId: id }, "operation", { kind: "partsFeed", fields: { source: cfg.source, feed } });
        if (r.error) throw Error(r.error);
        r.state.users = s.users;
        r.state.currentUserId = s.currentUserId;
        try {
          await save(r.state, id, "Parts data refresh");
          done = r;
        } catch (e) {
          // someone saved while we were working: start again from their version
          if (attempt === 3 || !/stale/i.test(e?.message || "")) throw e;
        }
      }
      const t = done.result,
        bad = feed.problems.length + t.problems.length;
      info.ok = true;
      info.detail = [t.facts + " parts updated", t.received + " new notices", t.drafted.length + " draft ECRs", bad && bad + " rows skipped", feed.held && feed.held + " restricted parts not sent"].filter(Boolean).join(", ");
      info.problems = [...feed.problems, ...t.problems].slice(0, 20);
      info.lastSync = new Date().toISOString();
      onSync?.({ source: "parts", ...info, state: done.state });
    } catch (e) {
      info.ok = false;
      info.detail = e?.name === "TimeoutError" ? "The provider did not answer in 20 seconds." : e?.message || "The refresh failed.";
      info.lastSync = new Date().toISOString();
      onSync?.({ source: "parts", ...info });
      console.warn("Parts data refresh failed: " + info.detail);
    } finally {
      busy = false;
    }
    return { ...info };
  }
  if (cfg?.hours) setInterval(refresh, cfg.hours * 3600000).unref();
  return { enabled: !!cfg, hours: cfg?.hours || 0, refresh, status: () => ({ ...info }) };
}
