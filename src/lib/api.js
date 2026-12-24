// Read-only REST API and MCP server. Both are pure functions of (state, user),
// and both see only what redact() allows that user to see.
import { steady } from "./steady.js";
import { redact, can, visible } from "./access.js";
import { assess, financeState, exposures } from "./finance.js";
import { alternates, priceStats, ltbPlan } from "./sourcing.js";
import { insight } from "./insight.js";
import { ask } from "./work.js";
import { deadlines } from "./followup.js";
import { planningFeed, PLANNING_ROUTES } from "./planning.js";
import { planningFeedV2, PLANNING_ROUTES_V2 } from "./planningV2.js";
import { WRITE_ROUTES } from "./apiWrite.js";
import { draftList } from "./changeAgent.js";
import { impact, today } from "./controls.js";
import { runout } from "./review.js";
import { validDate } from "./exchange.js";
import {
  isEditableRev,
  currentRev,
  revsOf,
  bomOf,
  flatBom,
  whereUsed,
  whereUsedTree,
  topAssembliesUsing,
  qtyPer,
  amlOf,
  avlOf,
  supplyPosition,
  effectiveRev,
  planGaps,
  isPurchased,
  sourcingFlags,
  lastTimeBuy,
  rolledCost,
  itemById,
  changeById,
} from "./rules.js";

export const API_VERSION = "v1";

const itemRow = (s, i) => {
  const r = currentRev(s, i.id);
  return {
    id: i.id,
    category: i.category,
    description: r?.description,
    revision: r?.rev,
    lifecycle: r?.lifecycle,
    unitCost: r?.cost ?? null,
    leadTimeWeeks: r?.leadTimeWeeks,
    purchased: isPurchased(s, i.id),
  };
};
const position = (s, id) => {
  const p = supplyPosition(s, id);
  return {
    id,
    description: currentRev(s, id)?.description,
    required: p.gross,
    onHand: p.onHand,
    onOrder: p.onOrder,
    onOrderUnconfirmed: p.unconfirmed,
    safetyStock: p.safety,
    serviceReserve: p.service,
    short: p.net,
    suggestedBuy: p.buy,
    cannotBuy: p.uncovered,
    blockedReason: p.blocked || null,
    orderBy: p.orderBy || null,
    firstShortage: p.firstGap || null,
    leadTimeWeeks: p.lead,
    supplier: p.offer?.supplier?.name || null,
    unitPrice: p.offer?.unitPrice ?? null,
    lastTimeBuy: lastTimeBuy(s, id)?.date || null,
    ...(p.plants && {
      plants: p.plants.map((x) => ({ plant: x.plant, required: x.gross, onHand: x.onHand, onOrder: x.onOrder, short: x.net, orderBy: x.orderBy || null })),
    }),
    risks: sourcingFlags(s, id).map((f) => f.text),
  };
};
const changeRow = (c) => ({
  id: c.id,
  type: c.type,
  title: c.title,
  status: c.status,
  reason: c.reason,
  priority: c.priority,
  effectiveDate: c.effectiveDate || null,
  createdBy: c.createdBy,
  createdAt: c.createdAt,
  affected: c.affected,
  ...(c.faulty && { faulty: c.faulty }),
  ...(c.custom && { custom: c.custom }),
  approvals: (c.approvals || []).map((a) => ({
    role: a.role,
    decision: a.decision,
    by: a.by || null,
    at: a.at || null,
  })),
});

/** Resources of the REST API. [pattern, summary] */
export const ROUTES = [
  ["GET /api/v1/items", "Parts and products, a page at a time. Filter with ?q=text or ?category=name. Page with ?limit=n and ?cursor=."],
  ["GET /api/v1/items/{id}", "One item with its revisions and approved sources."],
  ["GET /api/v1/items/{id}/bom", "Bill of materials. Add ?flat=1 for flattened totals."],
  ["GET /api/v1/items/{id}/where-used", "Parents that use this item."],
  ["GET /api/v1/items/{id}/price-history", "Price points by source, with trend."],
  ["GET /api/v1/items/{id}/alternates", "Ranked substitutes with score ingredients."],
  ["GET /api/v1/items/{id}/last-time-buy", "Three demand scenarios for a final purchase."],
  ["GET /api/v1/suppliers", "Suppliers with the number of offers each holds."],
  ["GET /api/v1/inventory", "Supply position of bought parts, a page at a time. Add ?short=1 for shortages."],
  ["GET /api/v1/changes", "ECRs and ECOs. Filter with ?status=name or ?type=ECO."],
  ["GET /api/v1/changes/{id}", "One change with its approvals."],
  ["GET /api/v1/changes/{id}/financial-impact", "Stranded stock, open orders, new buys and sign-off state of an ECO."],
  ["GET /api/v1/purchase-requests", "Purchase requests raised from shortages and last-time buys."],
  ["GET /api/v1/deadlines", "Everything waiting on someone, with its due date. Add ?overdue=1."],
  ["GET /api/v1/audit", "Latest activity. Add ?limit=n (max 200)."],
  ["GET /api/v1/items/{id}/draft", "The draft revision of an item and its BOM."],
  ...PLANNING_ROUTES,
  ...PLANNING_ROUTES_V2,
  ["GET /api/v1/agent/drafts", "Change requests drafted by the AI agent, with the supply impact and the person's decision."],
];

/** Answer one REST request. Returns {status, body}. */
/** Answer a read. Nothing here edits the record, so the plan is checked once for the whole answer. */
export const api = (full, user, method, url) => steady(() => read(full, user, method, url));
function read(full, user, method, url) {
  if (method !== "GET") return { status: 405, body: { error: "This API is read-only. Use GET." } };
  const s = redact(full, user);
  const [path, query = ""] = url.split("?");
  const qs = new URLSearchParams(query);
  const seg = path.replace(/^\/api\/v[12]\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  const ok = (data, page) => ({ status: 200, body: page ? { data, page } : { data } });
  // Lists are returned a page at a time: ?limit=n (1 to 1000, default 500) and ?cursor= from page.next.
  const limit = Math.min(1000, Math.max(1, parseInt(qs.get("limit"), 10) || 500));
  const offset = Math.max(0, parseInt(qs.get("cursor"), 10) || 0);
  const slice = (rows) =>
    ok(rows.slice(offset, offset + limit), {
      limit,
      total: rows.length,
      next: offset + limit < rows.length ? String(offset + limit) : null,
    });
  const miss = (what) => ({ status: 404, body: { error: what + " not found." } });
  // Version 2 holds only the planning feed. Everything else is version 1.
  if (/^\/api\/v2\/planning(\/|$)/.test(path)) return planningFeedV2(s, seg, qs, eventOf);
  if (!path.startsWith("/api/v1")) return miss("Resource");
  if (!seg.length) return ok({ name: "Boxy PLM API", version: API_VERSION, routes: [...ROUTES, ...WRITE_ROUTES].map(([r, about]) => ({ route: r, about })) });

  if (seg[0] === "items") {
    if (!seg[1]) {
      const q = (qs.get("q") || "").toLowerCase(),
        cat = qs.get("category");
      return slice(
        s.items
          .map((i) => itemRow(s, i))
          .filter((x) => (!cat || x.category === cat) && (!q || (x.id + " " + x.description).toLowerCase().includes(q))),
      );
    }
    const item = itemById(s, seg[1]);
    if (!item) return miss("Item " + seg[1]);
    if (!visible(full, user, item.id)) return { status: 403, body: { error: item.id + " is a restricted product." } };
    if (!seg[2])
      return ok({
        ...itemRow(s, item),
        revisions: revsOf(s, item.id).map((r) => ({ rev: r.rev, status: r.status, inUse: r.id === effectiveRev(s, item.id)?.id, effectiveFrom: r.effective || r.releasedAt?.slice(0, 10) || null, lifecycle: r.lifecycle, releasedAt: r.releasedAt, change: r.ecoId })),
        sources: amlOf(s, item.id).map((a) => ({
          manufacturer: a.mfr?.name,
          mpn: a.part?.mpn,
          lifecycle: a.part?.lifecycle,
          preference: a.preference,
          offers: avlOf(s, a.part.id).map((v) => ({ supplier: v.supplier?.name, unitPrice: v.unitPrice, leadTimeWeeks: v.leadTimeWeeks, moq: v.moq })),
        })),
        rolledCost: s.hidden?.costs === "none" ? null : rolledCost(s, item.id),
      });
    if (seg[2] === "bom") {
      const r = currentRev(s, item.id);
      return ok(
        qs.get("flat")
          ? flatBom(s, item.id).map((x) => ({ part: x.item.id, description: x.rev?.description, qty: x.qty }))
          : bomOf(s, r.id).map((l) => ({ part: l.childItemId, description: currentRev(s, l.childItemId)?.description, qty: l.qty, refDes: l.refDes })),
      );
    }
    if (seg[2] === "draft") {
      const r = revsOf(s, item.id).find(isEditableRev);
      if (!r) return miss("A draft revision of " + item.id);
      return ok({ id: item.id, revision: r.rev, status: r.status, change: r.ecoId, description: r.description, lifecycle: r.lifecycle, unit: r.uom, unitCost: r.cost ?? null, leadTimeWeeks: r.leadTimeWeeks, bom: bomOf(s, r.id).map((l) => ({ part: l.childItemId, qty: l.qty, refDes: l.refDes })) });
    }
    if (seg[2] === "where-used")
      return ok(whereUsed(s, item.id).map((x) => ({ parent: x.item.id, description: x.rev?.description, qty: x.qty })));
    if (seg[2] === "price-history") {
      if (!can(full, user, "costs")) return { status: 403, body: { error: "Your role cannot see supplier prices." } };
      return ok(priceStats(s, item.id));
    }
    if (seg[2] === "alternates") return ok(alternates(s, item.id));
    if (seg[2] === "last-time-buy") return ok(ltbPlan(s, item.id));
    return miss("Resource");
  }
  if (seg[0] === "planning") return planningFeed(s, seg, qs, eventOf);
  if (seg[0] === "agent" && seg[1] === "drafts") return ok(draftList(s));
  if (seg[0] === "suppliers")
    return ok(s.suppliers.map((x) => ({ ...x, offers: s.avl.filter((v) => v.supplierId === x.id).length })));
  if (seg[0] === "inventory") {
    const ids = s.items.filter((i) => isPurchased(s, i.id)).map((i) => i.id);
    // Work out supply only for the page asked for, so a 20,000 part library answers quickly.
    if (!qs.get("short"))
      return ok(ids.slice(offset, offset + limit).map((id) => position(s, id)), {
        limit,
        total: ids.length,
        next: offset + limit < ids.length ? String(offset + limit) : null,
      });
    const data = [];
    let skipped = 0,
      more = false;
    for (const id of ids) {
      const p = position(s, id);
      if (p.short <= 0) continue;
      if (skipped < offset) skipped++;
      else if (data.length < limit) data.push(p);
      else {
        more = true;
        break;
      }
    }
    return ok(data, { limit, total: null, next: more ? String(offset + limit) : null });
  }
  if (seg[0] === "plan-gaps") return ok(planGaps(s));
  if (seg[0] === "changes") {
    if (!seg[1])
      return slice(
        s.changes
          .filter((c) => (!qs.get("status") || c.status === qs.get("status")) && (!qs.get("type") || c.type === qs.get("type")))
          .map(changeRow),
      );
    const c = changeById(s, seg[1]);
    if (!c) return miss("Change " + seg[1]);
    if (!seg[2]) return ok(changeRow(c));
    if (seg[2] === "financial-impact") {
      const a = assess(s, c.id);
      if (!a) return { status: 400, body: { error: "Only an ECO has a financial impact." } };
      const st = financeState(s, c, a);
      return ok({ ...a, signOff: { required: st.required, valid: st.valid, reason: st.reason || null, by: st.signed?.by || null, at: st.signed?.at || null } });
    }
    return miss("Resource");
  }
  if (seg[0] === "purchase-requests") return ok(s.hidden?.costs === "none" ? (s.requisitions || []).map(({ price, amount, ...r }) => r) : s.requisitions || []);
  if (seg[0] === "deadlines") return ok(deadlines(s).filter((r) => !qs.get("overdue") || r.overdue));
  if (seg[0] === "audit") {
    if (!can(full, user, "audit")) return { status: 403, body: { error: "Your role cannot read the audit trail." } };
    const limit = Math.min(200, Math.max(1, Number(qs.get("limit")) || 50));
    return ok(s.audit.slice(0, limit).map((e) => ({ at: e.at, user: e.user, action: e.action, target: e.target, detail: e.detail, changes: (e.delta || []).length })));
  }
  return miss("Resource");
}

// ---------- MCP ----------

const str = (description) => ({ type: "string", description });

// An empty answer reads as "no impact" to an assistant, so anything that could not be
// worked out comes back as an error that says why.
const MAX_PARENTS = 500;
const noCosts = (s) => s.hidden?.costs === "none";
const limitedCosts = (s) => s.hidden?.costs === "limited";
const HIDDEN_PRODUCTS = "Some products are restricted for this user, so this answer may be incomplete. Ask someone with full access to confirm it.";
const badDate = (name, v) => ({ error: `${name} must be a real date written as YYYY-MM-DD. Got "${v}".` });

/** The ECO to work on, or an error when there is nothing to compare. */
function openEco(s, id) {
  const c = changeById(s, id);
  if (!c) return { error: "Change " + id + " not found." };
  if (c.type !== "ECO") return { error: c.id + " is an " + c.type + ". Only an ECO changes a BOM." };
  if (["Released", "Closed", "Cancelled"].includes(c.status))
    return { error: `${c.id} is ${c.status.toLowerCase()}, so there is no before and after to compare.` };
  if (!s.revisions.some((r) => r.ecoId === c.id && r.status === "Pending"))
    return { error: c.id + " has no pending revisions yet, so there is nothing to compare." };
  return { c };
}

function whereUsedTool(s, u, full, a) {
  const item = itemById(s, a.item);
  if (!item) return { error: "Item " + a.item + " not found." };
  if (!visible(full, u, item.id)) return { error: item.id + " is a restricted product." };
  const parents = [];
  let truncated = false;
  const walk = (nodes, via) => {
    for (const n of nodes) {
      if (parents.length >= MAX_PARENTS) {
        truncated = true;
        return;
      }
      parents.push({ parent: n.item.id, description: n.rev?.description, revision: n.rev?.rev, qty: n.qty, refDes: n.refDes, level: n.depth + 1, uses: via });
      if (a.allLevels) walk(n.parents, n.item.id);
    }
  };
  walk(whereUsedTree(s, item.id), item.id);
  return {
    data: {
      item: item.id,
      parents,
      topProducts: topAssembliesUsing(s, item.id).map((id) => ({ id, description: currentRev(s, id)?.description, qtyPerUnit: qtyPer(s, id, item.id) })),
      ...(truncated && { truncated: `Only the first ${MAX_PARENTS} parents are listed.` }),
      ...(s.hidden?.items.length && { warning: HIDDEN_PRODUCTS }),
    },
  };
}

function changeImpactTool(s, u, full, a) {
  const { c, error } = openEco(s, a.change);
  if (error) return { error };
  const date = a.cutover || c.effectiveDate;
  if (!date) return { error: c.id + " has no effective date. Give a cutover date." };
  if (!validDate(date)) return badDate("cutover", date);
  const money = !noCosts(s);
  const side = (x) => ({ demand: x.gross, buy: x.buy, ...(money && { buyCost: x.amount, excessCost: x.excess }) });
  const warnings = [
    s.hidden?.items.length && HIDDEN_PRODUCTS,
    c.sites?.length && "This ECO sets its own dates for some plants. This answer uses one cutover date for the whole company.",
    limitedCosts(s) && "Costs use the standard unit cost because this user cannot see supplier prices.",
  ].filter(Boolean);
  return {
    data: {
      change: c.id,
      title: c.title,
      status: c.status,
      cutover: date,
      disposition: c.disposition,
      parts: impact(s, c.id, date).map((x) => ({
        part: x.id,
        description: x.description,
        madeInHouse: !!x.made,
        onHand: x.onHand,
        onOrder: x.onOrder,
        safetyStock: x.safety,
        serviceReserve: x.service,
        scrapQty: x.scrapped || 0,
        ...(x.faulty && { scrapsServiceReserve: true }),
        before: side(x.old),
        after: side(x),
      })),
      ...(warnings.length && { warnings }),
    },
  };
}

function runoutTool(s, u, full, a) {
  const { c, error } = openEco(s, a.change);
  if (error) return { error };
  if (c.status !== "Draft") return { error: `${c.id} is ${c.status}. The run-out date is worked out only while an ECO is a draft.` };
  if (c.disposition !== "Use up existing stock")
    return { error: `${c.id} is set to "${c.disposition || "no disposition"}". A run-out date applies only to "Use up existing stock".` };
  const start = a.start || today();
  if (!validDate(start)) return badDate("start", start);
  const r = runout(s, c, start);
  if (!r?.date) return { error: r?.message || "No run-out date could be worked out." };
  // When stock outlasts the plan the date is the one that strands the least money, so it needs costs.
  if (r.surplus && noCosts(s))
    return { error: "Stock outlasts the build plan, so the best date depends on costs this user cannot see. Ask someone with cost access." };
  return {
    data: {
      change: c.id,
      start,
      currentEffectiveDate: c.effectiveDate || null,
      suggestedCutover: r.date,
      part: r.id,
      ...(r.plant && { plant: r.plant }),
      basis: r.surplus
        ? "Stock outlasts the build plan. This is the earliest date that leaves the least stock and open orders without demand." + (limitedCosts(s) ? " Costs use the standard unit cost." : "")
        : r.short
          ? "The next build needs more of this part than is free above its safety stock and service reserve."
          : "The build before this date uses the last free stock. Safety stock and service reserve are kept.",
      stockLeft: r.left,
      // parts the new design needs that a new order can no longer deliver in time for the suggested date
      lateReplacements: (r.late || []).map((x) => ({ part: x.id, ...(x.plant && { plant: x.plant }), neededOn: x.shortOn, orderBy: x.orderBy, leadTimeWeeks: x.leadTimeWeeks, arrivesIfOrderedToday: x.arrives })),
      ...(r.late && { earliestDateReplacementsArrive: r.inTime || null }),
      options: (r.options || []).map((o) => ({ date: o.date, ...(!noCosts(s) && { exposure: o.exposure, newBuys: o.newBuys }) })),
    },
  };
}

export const TOOLS = [
  {
    name: "search_items",
    description: "Find parts and products by number or description.",
    inputSchema: { type: "object", properties: { query: str("Text to look for, for example 'VRM' or '320-00310'") }, required: ["query"] },
    run: (s, u, full, a) => api(full, u, "GET", "/api/v1/items?q=" + encodeURIComponent(a.query || "")).body,
  },
  {
    name: "get_bom",
    description: "Bill of materials of an assembly. Set flat to true for total quantity of every part.",
    inputSchema: { type: "object", properties: { item: str("Item number"), flat: { type: "boolean" } }, required: ["item"] },
    run: (s, u, full, a) => api(full, u, "GET", "/api/v1/items/" + encodeURIComponent(a.item) + "/bom" + (a.flat ? "?flat=1" : "")).body,
  },
  {
    name: "where_used",
    description: "Assemblies that use a part, and the top-level products it ends up in with the quantity per unit. Set allLevels to true to list every parent up to the product.",
    inputSchema: { type: "object", properties: { item: str("Item number"), allLevels: { type: "boolean" } }, required: ["item"] },
    run: whereUsedTool,
  },
  {
    name: "change_impact",
    description: "What an open ECO does to each part if it takes effect on a given date: demand, purchases, excess and scrap, before and after. Use it to compare cutover dates. An empty parts list means the date changes nothing in the plan.",
    inputSchema: { type: "object", properties: { change: str("ECO id such as ECO-0006"), cutover: str("Cutover date as YYYY-MM-DD. Leave out to use the ECO's own effective date.") }, required: ["change"] },
    run: changeImpactTool,
  },
  {
    name: "runout_date",
    description: "Suggested cutover date for a draft ECO that uses up existing stock, with the part that sets the date and the stock left. Safety stock and the service reserve are never spent.",
    inputSchema: { type: "object", properties: { change: str("ECO id"), start: str("First day to consider as YYYY-MM-DD. Leave out for today.") }, required: ["change"] },
    run: runoutTool,
  },
  {
    name: "list_shortages",
    description: "Bought parts that the build plan needs more of than stock and open orders cover, with the date each must be ordered by.",
    inputSchema: { type: "object", properties: {} },
    run: (s, u, full) => api(full, u, "GET", "/api/v1/inventory?short=1").body,
  },
  {
    name: "eco_financial_impact",
    description: "Stranded stock, non-cancellable orders, new purchases and sign-off state of one ECO, or of every open ECO when no id is given.",
    inputSchema: { type: "object", properties: { change: str("ECO id such as ECO-0006. Leave out for all open ECOs.") } },
    run: (s, u, full, a) =>
      a.change
        ? api(full, u, "GET", "/api/v1/changes/" + encodeURIComponent(a.change) + "/financial-impact").body
        : { data: exposures(s).map((x) => ({ change: x.change.id, title: x.change.title, status: x.change.status, stranded: x.stranded, committed: x.committed, exposure: x.exposure, newBuys: x.newBuys, signOffValid: x.state.valid })) },
  },
  {
    name: "rank_alternates",
    description: "Ranked substitutes for a part with the score and its four ingredients: qualification, availability, lead time and price.",
    inputSchema: { type: "object", properties: { item: str("Item number") }, required: ["item"] },
    run: (s, u, full, a) => api(full, u, "GET", "/api/v1/items/" + encodeURIComponent(a.item) + "/alternates").body,
  },
  {
    name: "last_time_buy",
    description: "Recommended final purchase of a part that is going end of life, in conservative, baseline and aggressive demand scenarios.",
    inputSchema: { type: "object", properties: { item: str("Item number"), months: { type: "number", description: "Months of demand to cover after the build plan" } }, required: ["item"] },
    run: (s, u, full, a) => ({ data: itemById(s, a.item) ? ltbPlan(s, a.item, { months: a.months }) : null }),
  },
  {
    name: "ask_boxy",
    description: "Ask a planning question in plain words, for example 'Which components threaten next quarter's production?' or 'What happens if Mouser increases lead time by eight weeks?'",
    inputSchema: { type: "object", properties: { question: str("The question") }, required: ["question"] },
    run: (s, u, full, a) => {
      const x = insight(s, a.question);
      if (x)
        return {
          data: {
            title: x.title,
            summary: x.summary,
            columns: x.heads,
            rows: x.rows.map((r) => r.map((c) => (c && typeof c === "object" ? (c.text ?? c.money) : c))),
            basis: x.note,
          },
        };
      return { data: ask(s, a.question) || { message: "Try a part number, a change id or a question about shortages, lead time, alternates or last-time buy." } };
    },
  },
];

const MCP_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

/** Answer one MCP JSON-RPC message. Returns the reply, or null for a notification. */
export function mcp(full, user, msg) {
  const reply = (result) => ({ jsonrpc: "2.0", id: msg.id, result });
  const error = (code, message) => ({ jsonrpc: "2.0", id: msg?.id ?? null, error: { code, message } });
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return error(-32600, "Invalid request");
  if (msg.id === undefined) return null; // notifications need no answer
  switch (msg.method) {
    case "initialize":
      return reply({
        protocolVersion: MCP_VERSIONS.includes(msg.params?.protocolVersion) ? msg.params.protocolVersion : MCP_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: "boxy-plm", version: "1.0.0" },
        instructions: "Read-only access to Boxy PLM. Results are limited to what the token's user may see.",
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS.map(({ run, ...t }) => t) });
    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === msg.params?.name);
      if (!tool) return error(-32602, "Unknown tool " + msg.params?.name);
      try {
        const out = tool.run(redact(full, user), user, full, msg.params.arguments || {});
        return reply({ content: [{ type: "text", text: JSON.stringify(out.data ?? out, null, 1) }], isError: !!out.error });
      } catch {
        return reply({ content: [{ type: "text", text: "The tool could not complete this request." }], isError: true });
      }
    }
    default:
      return error(-32601, "Method not found");
  }
}

// ---------- tokens and webhooks ----------

/** New tokens stop working after this many days unless a shorter life is asked for. */
export const TOKEN_DAYS = 90;
export const tokenLive = (t, now = Date.now()) => !t.expires || Date.parse(t.expires) > now;
/**
 * Is this host on a private, loopback, link-local or cloud-internal network?
 * Checks IP literals by range and a few internal name suffixes. Public names
 * that merely start with "fc" or "10." are not treated as private.
 */
export function privateHost(hostname) {
  const h = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!h) return true;
  if (h === "localhost" || /\.(localhost|local|internal|home\.arpa)$/.test(h)) return true;
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [+v4[1], +v4[2]];
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (h.includes(":")) {
    if (h === "::" || h === "::1") return true;
    if (h.startsWith("::ffff:")) return true; // IPv4-mapped: refuse rather than decode
    return /^(f[cd][0-9a-f]{0,2}|fe[89ab][0-9a-f]?):/.test(h);
  }
  return false;
}

export const EVENTS = ["change.submitted", "change.decided", "change.released", "change.triaged", "finance.signed", "purchase.requested", "deadline.soon", "deadline.overdue", "plan.changed", "item.updated", "supply.updated", "record.saved", "agent.drafted"];

/** Name the event behind an audit entry, or null when no webhook listens for it. */
export function eventOf(entry) {
  const a = entry?.action || "";
  if (a === "Released") return "change.released";
  if (/^Submitted/.test(a)) return "change.submitted";
  if (a === "Approved" || a === "Rejected") return "change.decided";
  if (a === "Financial sign-off") return "finance.signed";
  if (a === "Purchase request raised") return "purchase.requested";
  if (a === "Request triaged") return "change.triaged";
  if (a === "Agent draft ready") return "agent.drafted";
  if (a === "record") return "record.saved";
  if (/^(Edited|BOM line|Created item|Bulk edit)/.test(a)) return "item.updated";
  if (/^(Imported|Stock updated|Build plan updated|terms|schedule)/.test(a)) return "supply.updated";
  return null;
}
export const webhookBody = (entry) => ({
  event: entry.event || eventOf(entry),
  at: entry.at,
  actor: entry.user,
  target: entry.target,
  detail: String(entry.detail || "").slice(0, 500),
  changes: (entry.delta || []).length,
  // "text" lets chat tools such as Slack, Teams or Google Chat show the message as is
  text: entry.text || [entry.user, entry.action, entry.target, String(entry.detail || "").slice(0, 200)].filter(Boolean).join(" · "),
});

export function connectOps(s, u, { kind, fields: f = {} }, fail, log, may) {
  if (!may("api")) fail("Only an Admin manages API tokens and webhooks.");
  if (kind === "apiToken") {
    s.apiTokens ??= [];
    if (f.revoke) {
      s.apiTokens = s.apiTokens.filter((t) => t.id !== f.revoke);
      log(s, u, "API token revoked", f.revoke);
      return;
    }
    if (!f.name?.trim() || !/^[a-f0-9]{64}$/.test(f.hash || "") || !s.users.some((x) => x.id === f.userId))
      fail("Name the token and choose whose permissions it uses.");
    if (f.access === "write" && s.users.find((x) => x.id === f.userId).role === "Viewer") fail("A Viewer cannot make changes, so give this token read access.");
    if (s.apiTokens.length >= 20) fail("Revoke an unused token first. The limit is 20.");
    s.seq.misc += 1;
    const days = Math.min(365, Math.max(1, Number(f.days) || TOKEN_DAYS));
    s.apiTokens.push({ id: "tok" + s.seq.misc, name: f.name.trim(), userId: f.userId, access: f.access === "write" ? "write" : "read", hash: f.hash, created: new Date().toISOString(), expires: new Date(Date.now() + days * 864e5).toISOString(), by: u.name });
    log(s, u, "API token created", f.name.trim(), "acts as " + f.userId + (f.access === "write" ? " · can write" : ""));
    return s.apiTokens.at(-1).id; // log() has moved seq.misc on by now
  }
  if (kind === "webhook") {
    s.webhooks ??= [];
    if (f.remove) {
      s.webhooks = s.webhooks.filter((w) => w.id !== f.remove);
      log(s, u, "Webhook removed", f.remove);
      return;
    }
    let url;
    try {
      url = new URL(f.url);
    } catch {
      fail("Enter a full address starting with https://");
    }
    const local = ["127.0.0.1", "localhost"].includes(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && local))
      fail("Use https. Plain http is allowed only for this computer.");
    if (url.username || url.password) fail("Do not put a password in the address.");
    if (!local && privateHost(url.hostname))
      fail("That address is on a private network. Webhooks may only call public https addresses or this computer.");
    const events = (f.events || []).filter((e) => EVENTS.includes(e));
    if (!events.length) fail("Choose at least one event.");
    if (s.webhooks.length >= 10) fail("Remove an unused webhook first. The limit is 10.");
    s.seq.misc += 1;
    s.webhooks.push({ id: "hook" + s.seq.misc, url: url.href, events, created: new Date().toISOString(), by: u.name });
    log(s, u, "Webhook added", url.host, events.join(", "));
    return;
  }
  fail("Unknown request.");
}

/** Sync history that can be read from the saved state. Works without a server. */
export function syncHistory(s) {
  const rows = [];
  for (const i of s.imports || [])
    rows.push({ at: i.at, system: "CSV import", what: i.type, by: i.by, result: i.count + " rows", ok: true });
  for (const c of s.changes) {
    for (const r of [c.receipt, ...(c.transferHistory || [])].filter(Boolean))
      rows.push({ at: r.at, system: "ERP", what: c.id, by: r.by, result: r.status + (r.detail ? " · " + r.detail : ""), ok: !/failed/i.test(r.status), retry: /failed/i.test(r.status) ? "#erp" : "" });
    if (c.readback)
      rows.push({ at: c.readback.at, system: "ERP read-back", what: c.id, by: c.readback.by, result: c.readback.count + " differences", ok: !c.readback.count, retry: c.readback.count ? "#erp" : "" });
  }
  return rows.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}
