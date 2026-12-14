import { columns, schedule } from "./exchange.js";
// Pure PLM rules: no React, no storage. Every function takes the state and returns data.

export const LIFECYCLES = [
  "In Design",
  "Prototype",
  "Production",
  "Not for New Design",
  "Obsolete",
];
export const REASONS = [
  "Cost",
  "Quality",
  "Supply",
  "Compliance",
  "Performance",
];
export const PRIORITIES = ["Low", "Medium", "High"];
export const DISPOSITIONS = [
  "Use up existing stock",
  "Scrap existing stock",
  "Rework existing stock",
  "Field update",
  "Not applicable",
];
export const APPROVAL_ROUTE = ["Engineering", "Supply Chain", "Quality"];

export const CATEGORIES = [
  { name: "Top assembly", prefix: "100", make: true, fields: ["cards", "use"] },
  {
    name: "Card assembly",
    prefix: "200",
    make: true,
    fields: ["memory", "cooling", "network", "formFactor"],
  },
  { name: "ASIC", prefix: "300", fields: ["process", "package", "tdp"] },
  { name: "Memory", prefix: "310", fields: ["density", "interface", "speed"] },
  { name: "Power IC", prefix: "320", fields: ["function", "package"] },
  { name: "Connector", prefix: "330", fields: ["type", "speed", "positions"] },
  { name: "Passive", prefix: "340", fields: ["value", "package", "tolerance"] },
  { name: "Timing", prefix: "360", fields: ["frequency", "output"] },
  { name: "Flash", prefix: "370", fields: ["density", "interface"] },
  { name: "Microcontroller", prefix: "380", fields: ["core", "flash"] },
  { name: "PCB", prefix: "410", fields: ["layers", "finish"] },
  { name: "Mechanical", prefix: "510", fields: ["material"] },
  { name: "Software", prefix: "600", make: true, fields: ["format"] },
  { name: "Chassis", prefix: "700", fields: ["form"] },
  { name: "Document", prefix: "800", make: true, fields: ["format"] },
];

export const categoryOf = (name) =>
  CATEGORIES.find((c) => c.name === name) || CATEGORIES[0];

export function nextNumber(items, category) {
  const { prefix } = categoryOf(category);
  const max = items
    .filter((i) => i.number.startsWith(prefix + "-"))
    .reduce((m, i) => Math.max(m, Number(i.number.split("-")[1]) || 0), 0);
  return `${prefix}-${String(max + 1).padStart(5, "0")}`;
}

export function nextRev(rev) {
  if (!rev) return "A";
  const chars = rev.split("");
  let i = chars.length - 1;
  while (i >= 0) {
    if (chars[i] !== "Z") {
      chars[i] = String.fromCharCode(chars[i].charCodeAt(0) + 1);
      return chars.join("");
    }
    chars[i] = "A";
    i--;
  }
  return "A" + chars.join("");
}

// ---------- revisions ----------
// Lookups by id used to scan whole arrays, so listing N parts took N x N steps (8,000 parts: over a second).
// One index per state turns each lookup into a map read. It is rebuilt when a list changes length or
// apply() calls touch(); statuses are read from the live revision objects, so an edit made in place
// is still seen.
const lookupCache = new WeakMap();
function lookups(s) {
  const sign =
    epoch + "|" + s.items.length + "|" + s.revisions.length + "|" + s.bomLines.length + "|" +
    (s.aml?.length || 0) + "|" + (s.mfrParts?.length || 0) + "|" + (s.avl?.length || 0);
  const hit = lookupCache.get(s);
  if (hit && hit.sign === sign) return hit;
  const items = new Map(),
    revs = new Map(),
    byItem = new Map(),
    lines = new Map(),
    aml = new Map(),
    used = new Map(),
    parts = new Map(),
    mfrs = new Map(),
    sups = new Map(),
    offers = new Map();
  for (const i of s.items) if (!items.has(i.id)) items.set(i.id, i);
  for (const r of s.revisions) {
    if (!revs.has(r.id)) revs.set(r.id, r);
    if (!byItem.has(r.itemId)) byItem.set(r.itemId, []);
    byItem.get(r.itemId).push(r);
  }
  for (const l of s.bomLines) {
    if (!lines.has(l.parentRevId)) lines.set(l.parentRevId, []);
    lines.get(l.parentRevId).push(l);
  }
  for (const l of s.bomLines) {
    if (!used.has(l.childItemId)) used.set(l.childItemId, []);
    used.get(l.childItemId).push(l);
  }
  for (const a of s.aml || []) {
    if (!aml.has(a.itemId)) aml.set(a.itemId, []);
    aml.get(a.itemId).push(a);
  }
  for (const m of s.mfrParts || []) if (!parts.has(m.id)) parts.set(m.id, m);
  for (const m of s.manufacturers || []) if (!mfrs.has(m.id)) mfrs.set(m.id, m);
  for (const m of s.suppliers || []) if (!sups.has(m.id)) sups.set(m.id, m);
  for (const v of s.avl || []) {
    if (!offers.has(v.mfrPartId)) offers.set(v.mfrPartId, []);
    offers.get(v.mfrPartId).push(v);
  }
  const made = { sign, items, revs, byItem, lines, aml, used, parts, mfrs, sups, offers };
  lookupCache.set(s, made);
  return made;
}
export const itemById = (s, id) => lookups(s).items.get(id);
export const revById = (s, id) => lookups(s).revs.get(id);
export const revsOf = (s, itemId) => (lookups(s).byItem.get(itemId) || []).slice();
const ofItem = (s, itemId, status) =>
  (lookups(s).byItem.get(itemId) || []).find((r) => r.status === status);
export const releasedRev = (s, itemId) => ofItem(s, itemId, "Released");
export const pendingRev = (s, itemId) => ofItem(s, itemId, "Pending");
export const workingRev = (s, itemId) => ofItem(s, itemId, "Working");
/** The revision everyone builds from: released if there is one, otherwise the working or pending draft. */
export const currentRev = (s, itemId) =>
  releasedRev(s, itemId) || workingRev(s, itemId) || pendingRev(s, itemId);
export const isEditableRev = (r) =>
  !!r && (r.status === "Working" || r.status === "Pending");

// ---------- BOM ----------
export const bomOf = (s, revId) =>
  (lookups(s).lines.get(revId) || []).slice().sort((a, b) => a.find - b.find);

/** Multi-level tree from an item's current revision (or a given revision at the top). */
export function bomTree(s, itemId, opts = {}) {
  const { topRevId, maxDepth = 12 } = opts;
  const walk = (id, qty, extQty, depth, line, seen, revId) => {
    const rev = revId ? revById(s, revId) : currentRev(s, id);
    const node = {
      item: itemById(s, id),
      rev,
      qty,
      extQty,
      depth,
      line,
      children: [],
      cycle: seen.has(id),
    };
    if (
      !rev ||
      node.cycle ||
      depth >= maxDepth ||
      (!opts.engineering && isPurchased(s, id))
    )
      return node;
    const next = new Set(seen).add(id);
    node.children = bomOf(s, rev.id).map((l) =>
      walk(l.childItemId, l.qty, extQty * l.qty, depth + 1, l, next),
    );
    return node;
  };
  return walk(itemId, 1, 1, 0, null, new Set(), topRevId);
}

export function flattenTree(node, out = []) {
  out.push(node);
  node.children.forEach((c) => flattenTree(c, out));
  return out;
}

/** Rolled-up unit cost: own cost (assembly labour) plus children x qty. */
export function rolledCost(
  s,
  itemId,
  revId,
  memo = new Map(),
  seen = new Set(),
) {
  const key = revId || itemId;
  if (memo.has(key)) return memo.get(key);
  const rev = revId ? revById(s, revId) : currentRev(s, itemId);
  if (!rev || seen.has(itemId)) return 0;
  const next = new Set(seen).add(itemId);
  const kids = isPurchased(s, itemId) ? [] : bomOf(s, rev.id);
  const total =
    (Number(rev.cost) || 0) +
    kids.reduce(
      (sum, l) => sum + l.qty * rolledCost(s, l.childItemId, null, memo, next),
      0,
    );
  memo.set(key, total);
  return total;
}

/** Lowest-level parts and their total quantity for one top assembly. */
export function flatBom(s, itemId) {
  const totals = new Map();
  const walk = (node) => {
    if (!node.children.length && node.depth > 0)
      totals.set(node.item.id, (totals.get(node.item.id) || 0) + node.extQty);
    node.children.forEach(walk);
  };
  walk(bomTree(s, itemId));
  return [...totals.entries()]
    .map(([id, qty]) => ({
      item: itemById(s, id),
      rev: currentRev(s, id),
      qty,
    }))
    .sort((a, b) => a.item.number.localeCompare(b.item.number));
}

// ---------- where-used ----------
/** Parents whose current revision lists this item. Computed, never stored. */
export function whereUsed(s, itemId) {
  const out = [];
  for (const l of lookups(s).used.get(itemId) || []) {
    const parentRev = revById(s, l.parentRevId);
    if (!parentRev) continue;
    if (currentRev(s, parentRev.itemId)?.id !== parentRev.id) continue;
    out.push({
      item: itemById(s, parentRev.itemId),
      rev: parentRev,
      qty: l.qty,
      refDes: l.refDes,
    });
  }
  return out.sort((a, b) => a.item.number.localeCompare(b.item.number));
}

export function whereUsedTree(s, itemId, depth = 0, seen = new Set()) {
  if (seen.has(itemId) || depth > 12) return [];
  const next = new Set(seen).add(itemId);
  return whereUsed(s, itemId).map((p) => ({
    ...p,
    depth,
    parents: whereUsedTree(s, p.item.id, depth + 1, next),
  }));
}

export function topAssembliesUsing(s, itemId) {
  const tops = new Set();
  const walk = (nodes) =>
    nodes.forEach((n) =>
      n.parents.length ? walk(n.parents) : tops.add(n.item.id),
    );
  walk(whereUsedTree(s, itemId));
  return [...tops];
}

// ---------- lifecycle rules ----------
const BLOCKED_IN_PRODUCTION = ["In Design", "Obsolete"];

export function lineWarning(parentRev, childRev) {
  if (!parentRev || !childRev) return null;
  if (
    parentRev.lifecycle === "Production" &&
    BLOCKED_IN_PRODUCTION.includes(childRev.lifecycle)
  )
    return {
      level: "error",
      text: `${childRev.lifecycle} part inside a Production assembly`,
    };
  if (
    parentRev.lifecycle === "Production" &&
    childRev.lifecycle === "Not for New Design"
  )
    return {
      level: "warn",
      text: "Not for New Design part in a Production assembly",
    };
  return null;
}

// ---------- sourcing ----------
export const amlOf = (s, itemId) => {
  const ix = lookups(s);
  return (ix.aml.get(itemId) || []).map((a) => {
    const part = ix.parts.get(a.mfrPartId);
    return { ...a, part, mfr: ix.mfrs.get(part?.mfrId) };
  });
};
export const avlOf = (s, mfrPartId) => {
  const ix = lookups(s);
  return (ix.offers.get(mfrPartId) || []).map((v) => ({ ...v, supplier: ix.sups.get(v.supplierId) }));
};

const SOLE_BY_DESIGN = ["ASIC", "PCB", "Mechanical", "Chassis"];

export function sourcingFlags(s, itemId) {
  const item = itemById(s, itemId);
  if (!item || categoryOf(item.category).make) return [];
  const list = amlOf(s, itemId);
  const flags = [];
  if (list.length === 0)
    flags.push({ level: "error", text: "No approved source" });
  if (list.length === 1)
    flags.push(
      SOLE_BY_DESIGN.includes(item.category)
        ? { level: "info", text: "Sole source by design" }
        : { level: "warn", text: "Single source" },
    );
  if (list.some((a) => ["EOL", "Obsolete"].includes(a.part?.lifecycle)))
    flags.push({ level: "error", text: "Manufacturer EOL" });
  else if (list.some((a) => a.part?.lifecycle === "NRND"))
    flags.push({ level: "warn", text: "Manufacturer NRND" });
  return flags;
}

// ---------- changes ----------
export const changeById = (s, id) => s.changes.find((c) => c.id === id);
export const changesForItem = (s, itemId) =>
  s.changes.filter((c) => c.affected.some((a) => a.itemId === itemId));

/** For an ECO: the revision each affected item will have after release. */
export function afterReleaseRev(s, change, itemId) {
  const a = change.affected.find((x) => x.itemId === itemId);
  if (a) {
    const r = s.revisions.find(
      (x) =>
        x.itemId === itemId && x.ecoId === change.id && x.status === "Pending",
    );
    if (r) return r;
  }
  return currentRev(s, itemId);
}

/** Rules checked before an ECO may release. Returns a list of plain-language problems. */
export function releaseProblems(s, change) {
  const problems = [];
  if (change.type !== "ECO") return ["Only an ECO can be released."];
  if (!change.affected.length) problems.push("The ECO has no affected items.");
  if (!change.effectiveDate)
    problems.push(
      "Set an effective date in the Summary. Planning needs to know when orders and builds switch.",
    );
  if (!change.disposition)
    problems.push(
      "Choose a disposition in the Summary: what happens to the old stock.",
    );
  const inEco = new Set(change.affected.map((a) => a.itemId));
  for (const a of change.affected) {
    const rev = afterReleaseRev(s, change, a.itemId);
    if (!rev || rev.status !== "Pending") {
      problems.push(`${a.itemId} has no pending revision in this ECO.`);
      continue;
    }
    if (!rev.description?.trim())
      problems.push(`${a.itemId} Rev ${rev.rev} has no description.`);
    // children of this item, as they will be after release
    if (rev.lifecycle === "Production") {
      for (const l of bomOf(s, rev.id)) {
        const childRev = afterReleaseRev(s, change, l.childItemId);
        if (childRev && BLOCKED_IN_PRODUCTION.includes(childRev.lifecycle))
          problems.push(
            `${a.itemId} will be Production but uses ${l.childItemId}, which will be ${childRev.lifecycle}.`,
          );
      }
    }
    // parents of this item that are not part of the ECO
    if (BLOCKED_IN_PRODUCTION.includes(rev.lifecycle)) {
      for (const p of whereUsed(s, a.itemId)) {
        if (inEco.has(p.item.id)) continue;
        if (p.rev.lifecycle === "Production")
          problems.push(
            `${a.itemId} will be ${rev.lifecycle} but Production assembly ${p.item.number} still uses it.`,
          );
      }
    }
  }
  // a parent in the ECO that still lists a child which becomes Obsolete is caught above via its own BOM
  return problems;
}

export function diffBom(s, fromRevId, toRevId) {
  const from = fromRevId ? bomOf(s, fromRevId) : [];
  const to = toRevId ? bomOf(s, toRevId) : [];
  const keys = [
    ...new Set([
      ...from.map((l) => l.childItemId),
      ...to.map((l) => l.childItemId),
    ]),
  ];
  return keys
    .map((k) => {
      const f = from.find((l) => l.childItemId === k);
      const t = to.find((l) => l.childItemId === k);
      let type = "same";
      if (!f) type = "added";
      else if (!t) type = "removed";
      else if (f.qty !== t.qty || (f.refDes || "") !== (t.refDes || ""))
        type = "changed";
      return {
        childItemId: k,
        type,
        fromQty: f?.qty,
        toQty: t?.qty,
        fromRef: f?.refDes,
        toRef: t?.refDes,
        find: (t || f).find,
      };
    })
    .sort((a, b) => a.find - b.find);
}

const FIELD_LABELS = {
  description: "Description",
  lifecycle: "Lifecycle",
  cost: "Unit cost",
  uom: "Unit",
  leadTimeWeeks: "Lead time (weeks)",
};
export function diffAttrs(fromRev, toRev) {
  const out = [];
  for (const k of Object.keys(FIELD_LABELS)) {
    const a = fromRev?.[k];
    const b = toRev?.[k];
    if (String(a ?? "") !== String(b ?? ""))
      out.push({ field: FIELD_LABELS[k], from: a, to: b });
  }
  const keys = new Set([
    ...Object.keys(fromRev?.attrs || {}),
    ...Object.keys(toRev?.attrs || {}),
  ]);
  for (const k of keys) {
    const a = fromRev?.attrs?.[k];
    const b = toRev?.attrs?.[k];
    if (String(a ?? "") !== String(b ?? ""))
      out.push({ field: k, from: a, to: b });
  }
  return out;
}

export function approvalState(change) {
  if (!change.approvals.length) return "none";
  if (change.approvals.some((a) => a.decision === "Rejected"))
    return "rejected";
  if (change.approvals.every((a) => a.decision === "Approved"))
    return "approved";
  return "pending";
}

// ---------- permissions ----------
export const canEdit = (user) =>
  user && (user.role === "Engineer" || user.role === "Admin");
export const canApproveAs = (user, role) =>
  user &&
  (user.role === "Admin" ||
    (user.role === "Approver" && user.approvalRole === role));

// ---------- CSV ----------
const esc = (v) => {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (rows) => rows.map((r) => r.map(esc).join(",")).join("\n");

/** "part number, qty, ref des" per line. Returns {lines, errors}. */
export function parseBomCsv(s, text, mapping = null) {
  const lines = [];
  const errors = [];
  const raw = text
    .trim()
    .split(/\r?\n/)
    .filter((x) => x.trim());
  const sep = raw[0]?.includes("\t") ? "\t" : ",";
  const key = (x) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
  let part = 0,
    quantity = 1,
    revision = -1,ref = 2,
    header = false;
  raw.forEach((line, i) => {
    try {
      const cells = columns(line, sep);
      if (!i) {
        const names = cells.map(key);
        const index = (...keys) => names.findIndex((n) => keys.includes(n));
        const q = index("quantity", "qty", "count");
        if (mapping) {
          part = +mapping.part;
          quantity = +mapping.quantity;
          ref = +mapping.ref;
          revision=Number(mapping.revision??-1)
          const active=[part,quantity,ref,revision].filter(v=>v!==-1)
          if(active.some(v=>!Number.isInteger(v)||v<0||v>=names.length)||new Set(active).size!==active.length)throw Error("Choose distinct CAD columns.")
          header = true;
          if (
            new Set([part, quantity, ref]).size !== 3 ||
            part < 0 ||
            quantity < 0
          )
            throw Error("Choose different columns.");
          return;
        }
        if (q >= 0) {
          header = true;
          quantity = q;
          revision=index("revision","rev","partrevision","componentrevision");
          part = index("part", "partnumber", "internalpartnumber", "boxyid");
          if (part < 0)
            part = index(
              "mpn",
              "manufacturerpartnumber",
              "manufacturerpartnumber1",
              "manufacturerpartno",
            );
          ref = index(
            "designator",
            "designators",
            "refdes",
            "referencedesignators",
            "reference",
            "ref",
            "componentreference",
          );
          return;
        }
      }
      const code = cells[part]?.toUpperCase();
      const ids = [
        ...new Set(
          s.items
            .filter(
              (x) =>
                x.id === code ||
                amlOf(s, x.id).some((a) => a.part?.mpn?.toUpperCase() === code),
            )
            .map((x) => x.id),
        ),
      ];
      if (!code || ids.length !== 1)
        throw Error("Unknown or ambiguous part " + (code || "(missing)"));
      if (lines.some((x) => x.childItemId === ids[0]))
        throw Error(
          "Duplicate part " +
            ids[0] +
            ". Consolidate quantities and references.",
        );
      const qty = Number(cells[quantity]);
      if (!Number.isFinite(qty) || qty <= 0) throw Error("Invalid quantity");
      lines.push({
        childItemId: ids[0],
        ...(cells[revision]?{cadRevision:cells[revision]}:{}),
        qty,
        refDes: header ? cells[ref] || "" : cells.slice(2).join(","),
      });
    } catch (e) {
      errors.push("Line " + (i + 1) + ": " + e.message);
    }
  });
  if (!lines.length && !errors.length) errors.push("No BOM rows found.");
  return { lines, errors };
}

// null means the value is hidden from this role (see access.js)
export const money = (n) =>
  n === null ? "Hidden" :
  (Number(n) || 0).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    // three decimals only for real sub-dollar prices, never for negative amounts
    minimumFractionDigits: n && Math.abs(n) < 1 ? 3 : 2,
    maximumFractionDigits: n && Math.abs(n) < 1 ? 3 : 2,
  });
export const shortDate = (iso) =>
  iso
    ? new Date(
        /^\d{4}-\d\d-\d\d$/.test(iso) ? iso + "T12:00:00" : iso,
      ).toLocaleDateString("en-CA", {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : "";
export const fileSize = (b) =>
  b > 1e6
    ? `${(b / 1e6).toFixed(1)} MB`
    : `${Math.max(1, Math.round(b / 1e3))} KB`;

// ---------- supply planning ----------
/** How many of itemId go into one unit of topId, through every level of the released BOMs. */
export function qtyPer(s, topId, itemId) {
  let total = 0;
  const walk = (n) => {
    if (n.depth > 0 && n.item.id === itemId) total += n.extQty;
    n.children.forEach(walk);
  };
  walk(bomTree(s, topId));
  return total;
}

// Per-unit quantities of every part in every planned build, worked out once per
// state and shared by all parts. Without it each part re-walked every BOM, which
// took minutes at a few thousand parts. apply() calls touch() around each change,
// and the signature below catches a state edited in place, so a stale index is
// never served.
let epoch = 0;
export const touch = () => {
  epoch += 1;
};
const planCache = new WeakMap();
function planIndex(s) {
  const sign =
    epoch +
    "|" +
    s.revisions.length +
    "|" +
    s.bomLines.length +
    "|" +
    s.items.length +
    "|" +
    JSON.stringify(s.buildPlan || []);
  const hit = planCache.get(s);
  if (hit && hit.sign === sign) return hit.builds;
  const items = new Map(s.items.map((i) => [i.id, i]));
  const lines = new Map();
  for (const l of s.bomLines) {
    if (!lines.has(l.parentRevId)) lines.set(l.parentRevId, []);
    lines.get(l.parentRevId).push(l);
  }
  const bought = (id) => {
    const i = items.get(id);
    return !!i && !categoryOf(i.category).make;
  };
  const builds = (s.buildPlan || []).map((p) => {
    const plan = dated(s, p.date);
    const known = new Map();
    // a dated plan holds exactly one released revision per item
    if (plan !== s) for (const r of plan.revisions) known.set(r.itemId, r);
    const cur = (id) => {
      if (!known.has(id)) known.set(id, currentRev(plan, id));
      return known.get(id);
    };
    const per = new Map();
    const walk = (id, ext, depth, seen) => {
      const rev = cur(id);
      if (depth > 0) per.set(id, (per.get(id) || 0) + ext);
      if (!rev || seen.has(id) || depth >= 12 || bought(id)) return;
      const next = new Set(seen).add(id);
      for (const l of lines.get(rev.id) || [])
        walk(l.childItemId, ext * l.qty, depth + 1, next);
    };
    walk(p.itemId, 1, 0, new Set());
    return {
      item: items.get(p.itemId),
      rev: cur(p.itemId),
      date: p.date,
      builds: p.qty,
      per,
    };
  });
  planCache.set(s, { sign, builds });
  return builds;
}

/** Demand, stock and the buy that covers the gap for one part. */
export function supplyPosition(s, itemId, extraDemand = []) {
  const byProduct = planIndex(s)
    .map((b) => {
      const per = b.per.get(itemId) || 0;
      return {
        item: b.item,
        rev: b.rev,
        date: b.date,
        builds: b.builds,
        per,
        need: per * b.builds,
      };
    })
    .filter((r) => r.per > 0);
  const gross = [...byProduct, ...extraDemand].reduce((a, r) => a + r.need, 0);
  const st = (s.stock || {})[itemId] || { onHand: 0, onOrder: 0 };
  const offers = amlOf(s, itemId).flatMap((a) => avlOf(s, a.part.id));
  const offer = offers.find((o) => o.id === st.offer) || offers[0];
  const moq = offer?.moq || 1,
    lead = offer?.leadTimeWeeks || 0,
    pack = offer?.pack || 1;
  const projection = schedule(st, [...byProduct, ...extraDemand], lead);
  const { net } = projection;
  const roundBuy = (n) =>
    n > 0 ? Math.ceil(Math.max(n, moq) / pack) * pack : 0;
  const buy = roundBuy(net);
  // Compare a new buy with a receipt pulled forward to the first gap.
  const purchasesAfterRush = roundBuy(
    Math.max(0, projection.reserve - projection.balance),
  );
  const expedite = Math.max(0, net - purchasesAfterRush);
  let pending = expedite;
  const moves = [];
  for (const receipt of (
    st.deliveries ?? [{ qty: st.onOrder, date: st.eta, line: "Open order" }]
  )
    .slice()
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))) {
    if (!pending || !(receipt.date > projection.firstGap)) continue;
    const qty = Math.min(pending, receipt.qty);
    moves.push({ ...receipt, qty });
    pending -= qty;
  }
  return {
    offer,
    pack,
    ...projection,
    expedite,
    purchasesAfterRush,
    moves,
    byProduct,
    gross,
    onHand: st.onHand,

    net,
    moq,
    lead,
    buy,
    surplus: Math.max(0, projection.balance),
  };
}

/** The last-time-buy deadline for a part whose manufacturer is stopping it, if one is recorded. */
export function lastTimeBuy(s, itemId, today = new Date()) {
  const part = amlOf(s, itemId)
    .map((a) => a.part)
    .find((p) => ["EOL", "Obsolete"].includes(p?.lifecycle) && p.ltbDate);
  if (!part) return null;
  const days = Math.ceil(
    (Date.parse(part.ltbDate + "T23:59:59") - today.getTime()) / 864e5,
  );
  return { date: part.ltbDate, days, passed: days < 0, mpn: part.mpn };
}

export const isPurchased = (s, itemId) => {
  const i = itemById(s, itemId);
  return !!i && !categoryOf(i.category).make;
};

export function dated(s, date) {
  if (!date) return s;
  const best = new Map();
  for (const r of s.revisions) {
    if (!["Released", "Superseded"].includes(r.status)) continue;
    const start = r.effective || r.releasedAt?.slice(0, 10) || "";
    if (start > date) continue;
    const prev = best.get(r.itemId);
    if (!prev || start >= prev.start) best.set(r.itemId, { start, r });
  }
  return {
    ...s,
    revisions: Array.from(best.values(), (x) => ({
      ...x.r,
      status: "Released",
    })),
  };
}
export function checkTree(s, r, stop, path = []) {
  if (path.includes(r.itemId))
    stop("BOM loop: " + [...path, r.itemId].join(" / "));
  const ids = new Set();
  for (const line of bomOf(s, r.id)) {
    const id = line.childItemId;
    if (
      !Number.isFinite(line.qty) ||
      (line.qty <= 0 &&
        !(
          line.qty === 0 &&
          line.refDes === "REF" &&
          itemById(s, id)?.category === "Document"
        ))
    )
      stop(id + " needs a positive quantity.");
    if (ids.has(id)) stop(id + " is already on this BOM.");
    ids.add(id);
    const p = pendingRev(s, id),
      child = p && p.ecoId === r.ecoId ? p : currentRev(s, id);
    if (!child) stop("Missing part " + id);
    checkTree(s, child, stop, [...path, r.itemId]);
  }
}
export function packet(s, c) {
  return {
    order: c.id,
    effective: c.effectiveDate,
    disposition: c.disposition,
    items: c.affected.map((a) => {
      const r = s.revisions.find(
        (x) =>
          x.itemId === a.itemId && x.rev === a.toRev && x.status !== "Pending",
      );
      if (!r) return { id: a.itemId, missing: true };
      return {
        id: a.itemId,
        rev: r.rev,
        description: r.description,
        uom: r.uom,
        lifecycle: r.lifecycle,
        lines: bomOf(s, r.id).map((l) => ({
          part: l.childItemId,
          qty: l.qty,
          ref: l.refDes,
        })),
      };
    }),
  };
}
