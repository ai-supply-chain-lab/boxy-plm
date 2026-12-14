import { translate, fieldMap } from "./src/lib/erpMapping.js";
import { headers, validateFeed } from "./src/lib/exchange.js";
import { apply } from "./src/lib/actions.js";
export function connectorEndpoint(env) {
  fieldMap(env);
  if (!env.ERP_CONNECTOR_URL) return null;
  const url = new URL(env.ERP_CONNECTOR_URL);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.hash ||
    !env.ERP_TOKEN ||
    env.ERP_GATEWAY ||
    !["sandbox", "live"].includes(env.ERP_MODE)
  )
    throw Error("Check ERP mode, HTTPS connector and token");
  return url.href;
}
export async function inventoryPreview(s, env, request = fetch) {
  const endpoint = connectorEndpoint(env);
  if (!endpoint) throw Error("ERP connector disabled");
  const parts = Object.keys(s.stock);
  if (!parts.length || parts.length > 3000) throw Error("Check inventory size");
  const items = [];
  for (let i = 0; i < parts.length; i += 100) {
    const batch = parts.slice(i, i + 100);
    const r = await request(endpoint, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + env.ERP_TOKEN,
      },
      body: JSON.stringify({ action: "inventory", parts: batch }),
    });
    if (!r.ok) throw Error("ERP unavailable");
    const { rows } = translate(await r.json(), env, true);
    if (
      !Array.isArray(rows) ||
      !rows.length ||
      rows.some(
        (x) =>
          !batch.includes(x.part) ||
          (x.averageCost != null &&
            (!Number.isFinite(x.averageCost) || x.averageCost < 0)) ||
          !Number.isSafeInteger(x.onHand) ||
          x.onHand < 0,
      )
    )
      throw Error("Invalid inventory response");
    if (new Set(rows.map((x) => x.part)).size !== rows.length)
      throw Error("Duplicate inventory part");
    items.push(...rows);
  }
  const text = [
    headers.stock,
    ...items.map((x) =>
      [x.part, x.onHand, s.stock[x.part].safety || 0].join(","),
    ),
  ].join("\n");
  const preview = validateFeed(s, "stock", text);
  if (preview.errors.length) throw Error(preview.errors[0]);
  return {
    text,
    costs: items
      .filter((x) => x.averageCost != null)
      .map((x) => ({ id: x.part, cost: x.averageCost })),
    missing: parts.filter((id) => !items.some((x) => x.part === id)),
    syncedAt: new Date().toISOString(),
  };
}
export async function openPosPreview(s, env, request = fetch) {
  const endpoint = connectorEndpoint(env);
  if (!endpoint) throw Error("ERP connector disabled");
  const parts = Object.keys(s.stock);
  if (!parts.length || parts.length > 3000) throw Error("Check inventory size");
  const rows = [];
  for (let i = 0; i < parts.length; i += 100) {
    const batch = parts.slice(i, i + 100);
    const r = await request(endpoint, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + env.ERP_TOKEN,
      },
      body: JSON.stringify({ action: "open_pos", parts: batch }),
    });
    if (!r.ok) throw Error("ERP unavailable");
    const data = translate(await r.json(), env, true);
    if (
      !Array.isArray(data.rows) ||
      data.complete !== true ||
      data.rows.some(
        (x) =>
          !batch.includes(x.part) ||
          typeof x.poLine !== "string" ||
          !x.poLine.trim() ||
          /[,\r\n]/.test(x.poLine) ||
          !Number.isSafeInteger(x.quantity) ||
          x.quantity < 0 ||
          !/^\d{4}-\d{2}-\d{2}$/.test(x.arrival),
      )
    )
      throw Error("Expected a complete ERP open PO snapshot");
    rows.push(...data.rows);
  }
  const text = rows.length
    ? [
        headers.deliveries,
        ...rows.map((x) => [x.part, x.poLine, x.quantity, x.arrival].join(",")),
      ].join("\n")
    : "";
  if (text) {
    const preview = validateFeed(s, "deliveries", text);
    if (preview.errors.length) throw Error(preview.errors[0]);
  }
  return { text, count: rows.length, syncedAt: new Date().toISOString() };
}
export function scheduleERP(read, save, env, onSync) {
  const enabled = !!connectorEndpoint(env),
    pollSeconds = Number(env.ERP_POLL_SECONDS || 0);
  if (
    !Number.isSafeInteger(pollSeconds) ||
    pollSeconds < 0 ||
    pollSeconds > 86400
  )
    throw Error("Invalid ERP poll interval");
  let busy = false;
  const state = {
    enabled,
    pollSeconds,
    lastSync: null,
    ok: null,
    detail: enabled ? "Ready" : "Not configured",
  };
  async function syncNow() {
    if (!enabled) throw Error("ERP connector disabled");
    if (busy) throw Error("ERP sync already running");
    busy = true;
    try {
      const current = await read();
      const inv = await inventoryPreview(current, env);
      const id = "service-erp";
      let next = current;
      const runService = (s, type, text) => {
        const res = apply(
          {
            ...s,
            users: [
              ...s.users,
              {
                id,
                name: "ERP live sync",
                role: "Approver",
                approvalRole: "Supply Chain",
              },
            ],
            currentUserId: id,
          },
          "operation",
          { kind: "feed", fields: { type, text } },
        );
        if (res.error) throw Error(res.error);
        res.state.users = s.users;
        res.state.currentUserId = s.currentUserId;
        return res.state;
      };
      next = runService(next, "stock", inv.text);
      let poCount = null;
      if (env.ERP_SYNC_PO === "1") {
        if (inv.missing.length)
          throw Error(
            "Map all inventory parts before replacing open purchase orders",
          );
        const pos = await openPosPreview(current, env);
        for (const st of Object.values(next.stock))
          Object.assign(st, { onOrder: 0, deliveries: [], eta: "" });
        if (pos.text) next = runService(next, "deliveries", pos.text);
        poCount = pos.count;
      }
      next.erpCosts = Object.fromEntries(
        inv.costs.map((x) => [x.id, { cost: x.cost, at: inv.syncedAt }]),
      );
      next.serial = (current.serial || 0) + 1;
      next.audit[0].detail +=
        " · " +
        inv.costs.length +
        " ERP costs · " +
        inv.missing.length +
        " unmapped";
      await save(next, id, "ERP live sync");
      state.lastSync = new Date().toISOString();
      state.ok = true;
      state.detail =
        "Stock synced" +
        (poCount !== null ? " · " + poCount + " open PO lines" : "");
      onSync?.({ source: "erp", ...state, state: next });
      return { ...state, missing: inv.missing, costs: inv.costs };
    } catch (e) {
      state.lastSync = new Date().toISOString();
      state.ok = false;
      state.detail = e?.message || "ERP sync failed";
      onSync?.({ source: "erp", ...state });
      throw e;
    } finally {
      busy = false;
    }
  }
  if (pollSeconds) {
    if (
      !enabled ||
      !Number.isInteger(pollSeconds) ||
      pollSeconds < 60 ||
      pollSeconds > 86400
    )
      throw Error("Check ERP credentials and poll interval (60–86400s)");
    setInterval(() => {
      syncNow().catch(() => {});
    }, pollSeconds * 1000).unref();
  }
  return { enabled, pollSeconds, syncNow, status: () => ({ ...state }) };
}

import { preflight } from "./src/lib/followup.js";
import { comparePacket } from "./src/lib/exchange.js";
import { packet } from "./src/lib/rules.js";
import { can, visible } from "./src/lib/access.js";

// Only orders explicitly queued at release are eligible. Never sweep historic orders.
export async function deliverQueued({
  read,
  save,
  env,
  pending,
  notify,
  request = fetch,
  wait = (ms) => new Promise((done) => setTimeout(done, ms)),
}) {
  if (env.ERP_AUTO_RELEASE !== "1") return;
  const endpoint = connectorEndpoint(env);
  if (!endpoint) throw Error("Automatic release requires an ERP connector");
  const state = await read();
  const c = state.changes.find(
    (x) =>
      x.erpQueue &&
      !x.receipt &&
      x.type === "ECO" &&
      x.status === "Released" &&
      !pending.has(x.id),
  );
  if (!c) return;
  const user = state.users.find((x) => x.id === c.erpQueue.by);
  const payload = c.exportPacket || packet(state, c);
  const errors = preflight(state, c).errors;
  if (
    !user ||
    user.disabled ||
    !can(state, user, "erpSend") ||
    !["Engineer", "Admin"].includes(user.role) ||
    c.affected.some((a) => !visible(state, user, a.itemId))
  )
    errors.push("Review release permissions");
  if (
    c.erpQueue.endpoint !== new URL(endpoint).origin ||
    c.erpQueue.mode !== env.ERP_MODE
  )
    errors.push("ERP target changed. Review before sending.");
  pending.add(c.id);
  try {
    let detail = errors.join(" · "),
      ok = false;
    if (!errors.length) {
      try {
        for (let attempt = 0; attempt < 3; attempt++) {
          const response = await request(endpoint, {
            method: "POST",
            redirect: "error",
            signal: AbortSignal.timeout(15000),
            headers: {
              "Content-Type": "application/json",
              Authorization: "Bearer " + env.ERP_TOKEN,
              "Idempotency-Key": c.id,
            },
            body: JSON.stringify(translate(payload, env)),
          });
          if ([429, 503].includes(response.status) && attempt < 2) {
            await wait(1000 * 2 ** attempt);
            continue;
          }
          if (!response.ok) throw Error();
          const differences = comparePacket(
            payload,
            translate(await response.json(), env, true),
          );
          ok = !differences.length;
          detail = ok
            ? "All rows matched"
            : differences.slice(0, 10).join(" · ");
          break;
        }
      } catch {
        detail =
          "Delivery unconfirmed. Check ERP before retrying with the same order ID.";
      }
    }
    const latest = await read(),
      order = latest.changes.find((x) => x.id === c.id);
    if (!order?.erpQueue || order.receipt) return;
    delete order.erpQueue;
    const at = new Date().toISOString(),
      status = ok ? "Gateway matched" : "Gateway failed";
    order.receipt = { at, by: "ERP service", status, detail };
    latest.serial = (latest.serial || 0) + 1;
    latest.audit.unshift({
      id: "erp-" + latest.serial,
      user: "service-erp",
      at,
      target: c.id,
      action: status,
      detail,
    });
    await save(latest, "service-erp", status);
    notify?.({
      type: "workspace.updated",
      serial: latest.serial,
      actor: "ERP service",
      action: status,
      at,
    });
    return order.receipt;
  } finally {
    pending.delete(c.id);
  }
}
