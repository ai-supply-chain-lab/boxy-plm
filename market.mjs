import { headers, validateFeed } from "./src/lib/exchange.js";
import { toCsv } from "./src/lib/rules.js";
import { apply } from "./src/lib/actions.js";
export function offerFromProduct(p) {
  const label = p.ProductStatus?.Status?.toLowerCase();
  const lifecycle = p.EndOfLife
    ? "EOL"
    : {
        active: "Active",
        obsolete: "Obsolete",
        "last time buy": "EOL",
        "not for new designs": "NRND",
        "not recommended for new designs": "NRND",
      }[label];
  if (
    !lifecycle ||
    !Number.isSafeInteger(p.QuantityAvailable) ||
    p.QuantityAvailable < 0
  )
    return null;
  const lead = String(p.ManufacturerLeadWeeks ?? "").match(
    /^(\d+)(?:\s+weeks?)?$/i,
  )?.[1];
  return [
    p.QuantityAvailable,
    Number.isFinite(p.UnitPrice) && p.UnitPrice > 0 ? p.UnitPrice : "NA",
    lead || "NA",
    lifecycle,
  ];
}
export async function digiPreview(s, env, request = fetch) {
  const client_id = env.DIGIKEY_CLIENT_ID,
    client_secret = env.DIGIKEY_CLIENT_SECRET;
  if (!client_id || !client_secret) throw Error("Missing client configuration");
  const post = async (path, headers, body) => {
    const res = await request("https://api.digikey.com/" + path, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
      headers,
      body,
    });
    if (!res.ok) throw Error("DigiKey HTTP " + res.status);
    return res.json();
  };
  const { access_token } = await post(
    "v1/oauth2/token",
    { "Content-Type": "application/x-www-form-urlencoded" },
    new URLSearchParams({
      client_id,
      client_secret,
      grant_type: "client_credentials",
    }),
  );
  if (!access_token) throw Error("Token unavailable");
  const rows = [],
    skipped = [];
  const numbers = [
    ...new Set(
      s.aml
        .map((a) => s.mfrParts.find((m) => m.id === a.mfrPartId)?.mpn)
        .filter(Boolean),
    ),
  ];
  const date = new Date().toLocaleDateString("sv-SE");
  for (const mpn of numbers) {
    const result = await post(
      "products/v4/search/keyword",
      {
        "Content-Type": "application/json",
        Authorization: "Bearer " + access_token,
        "X-DIGIKEY-Client-Id": client_id,
        "X-DIGIKEY-Locale-Currency": "USD",
        "X-DIGIKEY-Locale-Site": "US",
        "X-DIGIKEY-Locale-Language": "en",
      },
      JSON.stringify({ Keywords: mpn, Limit: 20, Offset: 0 }),
    );
    const hits =
      result.Products?.filter(
        (x) => x.ManufacturerProductNumber?.toUpperCase() === mpn.toUpperCase(),
      ) || [];
    const offer = hits.length === 1 && offerFromProduct(hits[0]);
    if (!offer) {
      skipped.push(mpn);
      continue;
    }
    for (const link of s.aml.filter((a) =>
      s.mfrParts.some((m) => m.id === a.mfrPartId && m.mpn === mpn),
    )) {
      const row = [link.itemId, mpn, "DigiKey", ...offer, date];
      const { errors } = validateFeed(
        s,
        "market",
        headers.market + "\n" + toCsv([row]),
      );
      if (errors.length) skipped.push(mpn + " · " + errors[0]);
      else rows.push(row);
    }
  }
  return {
    text: rows.length ? headers.market + "\n" + toCsv(rows) : "",
    skipped,
  };
}
export function scheduleMarket(read, save, env, onSync) {
  const enabled = !!(env.DIGIKEY_CLIENT_ID && env.DIGIKEY_CLIENT_SECRET),
    hours = Number(env.DIGIKEY_INTERVAL_HOURS || 0);
  let busy = false;
  const info = {
    enabled,
    hours,
    lastSync: null,
    ok: null,
    detail: enabled ? "Ready" : "Not configured",
  };
  const preview = async () => {
    if (busy) throw Error("Refresh in progress");
    busy = true;
    try {
      return await digiPreview(await read(), env);
    } finally {
      busy = false;
    }
  };
  async function refresh() {
    try {
      const { text, skipped } = await preview();
      if (skipped.length)
        console.warn("DigiKey skipped", skipped.length, "entries");
      if (!text) throw Error("No validated offers");
      const s = await read(),
        id = "service-digikey";
      const result = apply(
        {
          ...s,
          users: [
            ...s.users,
            {
              id,
              name: "DigiKey refresh",
              role: "Approver",
              approvalRole: "Supply Chain",
            },
          ],
          currentUserId: id,
        },
        "operation",
        { kind: "feed", fields: { type: "market", text } },
      );
      if (result.error) throw Error("Refresh validation failed");
      result.state.users = s.users;
      result.state.currentUserId = s.currentUserId;
      await save(result.state, id, "DigiKey refresh");
      info.lastSync = new Date().toISOString();
      info.ok = true;
      info.detail = skipped.length
        ? "Synced · " + skipped.length + " skipped"
        : "Quotes synced";
      onSync?.({ source: "digikey", ...info, state: result.state });
      return { ...info };
    } catch (e) {
      info.lastSync = new Date().toISOString();
      info.ok = false;
      info.detail = e?.message || "DigiKey refresh failed";
      onSync?.({ source: "digikey", ...info });
      console.warn(
        "DigiKey refresh failed. Review the connection and retry manually.",
      );
      return { ...info };
    }
  }
  if (hours) {
    if (!enabled || !Number.isInteger(hours) || hours < 1 || hours > 168)
      throw Error("Check DigiKey credentials and interval (1–168 hours)");
    setInterval(refresh, hours * 3600000).unref();
  }
  return { enabled, preview, refresh, hours, status: () => ({ ...info }) };
}
