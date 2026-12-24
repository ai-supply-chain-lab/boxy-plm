// Follow-through: the steps that stop work from being dropped between people and systems.
// Duplicate check, request triage, fast-track, carried approvals, purchase requests,
// deadlines and alerts, ERP pre-flight and structured supplier quotes.
import { steady } from "./steady.js";
import {
  currentRev,
  changeById,
  itemById,
  isPurchased,
  amlOf,
  todayIso,
  bomOf,
  packet,
  supplyPosition,
  canEdit,
} from "./rules.js";
import { financeState } from "./finance.js";
import { validDate } from "./exchange.js";
import { multiPlant, plantById } from "./plants.js";
import { today, status as controlStatus } from "./controls.js";

const planner = (u) => u?.role === "Admin" || u?.approvalRole === "Supply Chain";
const addDays = (day, n) =>
  new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
const hash = (text) => {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16);
};

// ---------- duplicate parts ----------

const STOP = new Set(["the", "and", "for", "with", "of", "a", "an"]);
const tokens = (text) =>
  new Set(
    String(text || "")
      .toLowerCase()
      .replace(/[^a-z0-9.]+/g, " ")
      .split(" ")
      .filter((w) => w && !STOP.has(w)),
  );

/** Existing items whose description is close to this one. 1 means the same words. */
export function similarItems(s, description, category) {
  const want = tokens(description);
  if (want.size < 2) return [];
  return s.items
    .map((i) => {
      const r = currentRev(s, i.id),
        have = tokens(r?.description);
      const shared = [...want].filter((w) => have.has(w)).length;
      const score = shared / (want.size + have.size - shared || 1);
      return { id: i.id, description: r?.description, category: i.category, score };
    })
    .filter((x) => x.score >= 0.6 && (!category || x.category === category || x.score >= 0.85))
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
}

// ---------- approvals that survive a rework ----------

/** The part of a change that one reviewer signs for. A signature survives while this is unchanged. */
export function scopeOf(s, c, role) {
  const revs = s.revisions.filter((r) => r.ecoId === c.id && r.status === "Pending");
  const ids = new Set(revs.map((r) => r.id));
  const lines = s.bomLines
    .filter((l) => ids.has(l.parentRevId))
    .map((l) => [l.parentRevId, l.childItemId, l.qty, l.refDes]);
  const base = [c.type, c.affected, ...(c.sourceEdits?.length ? [c.sourceEdits] : [])];
  if (c.faulty) base.push(c.faulty);
  if (Object.keys(c.custom || {}).length) base.push(c.custom);
  const parts = {
    Engineering: [revs.map((r) => [r.id, r.description, r.lifecycle, r.attrs, r.cost, r.uom]), lines],
    "Supply Chain": [lines, c.effectiveDate, c.disposition, c.financeInputs || {}, revs.map((r) => [r.id, r.cost, r.lifecycle])],
    Quality: [
      revs.map((r) => [r.id, r.lifecycle, r.attrs]),
      lines,
      s.files.filter((f) => f.ownerId === c.id || ids.has(f.ownerId)).map((f) => f.id),
    ],
  };
  return hash(JSON.stringify([base, parts[role] || [revs, lines, c.effectiveDate, c.disposition]]));
}

/** Leaving review: remember the approvals that could be reused. */
export function remember(c) {
  c.priorApprovals = (c.approvals || [])
    .filter((a) => a.decision === "Approved" && a.scope)
    .map(({ role, by, signerId, at, comment, scope }) => ({ role, by, signerId, at, comment, scope }));
}

/** Back in review: reuse each earlier approval whose part of the change is untouched. */
export function carry(s, c) {
  const prior = c.priorApprovals || [];
  const kept = [];
  for (const a of c.approvals) {
    const p = prior.find(
      (x) => x.role === a.role && (!a.assignee || a.assignee === x.signerId),
    );
    if (p && p.scope === scopeOf(s, c, a.role)) {
      Object.assign(a, { decision: "Approved", by: p.by, signerId: p.signerId, at: p.at, comment: p.comment, scope: p.scope, carried: true });
      kept.push(a.role);
    }
  }
  delete c.priorApprovals;
  return kept;
}

// ---------- purchase requests ----------

export const PR_STATES = ["Open", "Ordered", "Cancelled"];

/** Create or refresh the open purchase request for a part and reason. */
export function raiseRequisition(s, u, { item, qty, reason, needBy = "", note = "", plant = "" }) {
  const p = supplyPosition(s, item);
  const orderBy = (plant && p.plants?.find((x) => x.plant === plant)?.orderBy) || p.orderBy;
  const price = p.offer?.unitPrice ?? currentRev(s, item)?.cost ?? 0;
  s.requisitions ??= [];
  s.seq.pr ??= 1;
  let row = s.requisitions.find((r) => r.item === item && r.reason === reason && r.status === "Open" && (r.plant || "") === plant);
  if (!row) {
    row = { id: "PR-" + String(s.seq.pr++).padStart(4, "0"), item, reason, status: "Open", raisedBy: u.name, raisedAt: new Date().toISOString(), ...(plant && { plant }) };
    s.requisitions.unshift(row);
  }
  Object.assign(row, {
    qty,
    price,
    amount: Math.round(qty * price * 100) / 100,
    supplier: p.offer?.supplier?.name || "",
    needBy: validDate(needBy) ? needBy : orderBy || "",
    note,
    owner: s.users.find((x) => x.approvalRole === "Supply Chain" && !x.disabled)?.name || u.name,
  });
  return row;
}

/** When an order placed today should arrive, from the lead time of the source the plan uses. */
export const expectedArrival = (s, item) => addDays(todayIso(), 7 * (supplyPosition(s, item).lead || 0));

// ---------- deadlines ----------

export const policyOf = (s) => ({ days: 5, remind: 2, escalate:1, ...(s.alertPolicy || {}) });

/** Everything that is waiting on someone and has a date. */
export function deadlines(s, day = today()) {
  const rows = [];
  const add = (id, kind, title, owner, due, page) =>
    due && rows.push({ id, kind, title, owner, due, page, overdue: due < day, days: Math.round((Date.parse(due) - Date.parse(day)) / 864e5) });
  for (const c of s.changes) {
    if (c.status === "In Review")
      add(c.id, "Approval", c.title, c.approvals.filter((a) => !a.decision).map((a) => a.role).join(", "), c.due, "change-" + c.id);
    if (c.type === "ECO" && c.status === "Approved") {
      const st = financeState(s, c);
      if (!st.valid) add(c.id, "Financial sign-off", c.title, "Supply Chain", c.financeDue || c.due, "change-" + c.id);
      else add(c.id, "Release", c.title, "Engineer", c.releaseDue, "change-" + c.id);
    }
    if (c.type === "ECR" && c.status === "Submitted" && !c.triage)
      add(c.id, "Triage", c.title, "Engineer", c.triageDue, "change-" + c.id);
  }
  for (const r of s.requisitions || [])
    if (r.status === "Open") add(r.id, "Purchase request", r.item + " × " + r.qty, r.owner, r.needBy, "due");
  for (const r of s.records || [])
    if (r.due && !["Closed", "Ready"].includes(r.state)) add(r.id, r.type, r.title, r.owner, r.due, null);
  for(const r of s.records||[]){
    if(r.type==="CAPA"&&r.state!=="Closed"&&r.checkDue&&r.effectiveness!=="Effective")add(r.id,"Effectiveness check",r.title,r.owner,r.checkDue,"quality")
    if(r.state==="Closed"&&["Evidence","Qualification"].includes(r.type)&&r.due)add(r.id,r.type==="Evidence"?"Certificate renewal":"Requalification",r.title,r.owner,r.due,r.type==="Evidence"?"compliance":"portal")
  }
  for (const r of s.controls || [])
    if (r.due && controlStatus(r, day) !== "Complete")
      add(r.id, "Release gate", r.title, s.users.find((u) => u.id === r.owner)?.name || r.owner, r.due, "controls");
  return rows.sort((a, b) => a.due.localeCompare(b.due));
}

/** Alerts to send outside the app today: overdue, or due within the reminder window. */
export function dueAlerts(s, day = today()) {
  const { remind } = policyOf(s);
  return deadlines(s, day)
    .filter((r) => r.overdue || r.days <= remind)
    .map((r) => ({
      key: [r.id, r.kind, r.overdue ? "overdue" : "soon", day].join("|"),
      event: r.overdue ? "deadline.overdue" : "deadline.soon",
      at: new Date().toISOString(),
      actor: "Boxy",
      target: r.id,
      detail: r.kind + " · " + r.title + " · owner " + (r.owner || "unassigned") + " · due " + r.due,
      text: (r.overdue ? "OVERDUE: " : "Due soon: ") + r.kind + " for " + r.id + " (" + r.title + "), owner " + (r.owner || "unassigned") + ", due " + r.due,
    }));
}

// ---------- planning watch ----------

const priceOf = (s, id) => supplyPosition(s, id).offer?.unitPrice ?? currentRev(s, id)?.cost ?? 0;

/** What changed in the supply plan since the planner last reviewed it. */
export const planWatch = (s, day = today()) => steady(() => watchPlan(s, day));
function watchPlan(s, day) {
  const base = s.planWatch || null;
  const fresh = [],
    late = [],
    jumps = [];
  for (const i of s.items) {
    if (!isPurchased(s, i.id)) continue;
    const p = supplyPosition(s, i.id),
      was = base?.short?.[i.id] || 0;
    if (p.net > 0 && (!base || p.net > was))
      fresh.push({ id: i.id, net: p.net, was, buy: p.buy, orderBy: p.orderBy || "" });
    if (p.net > 0 && p.orderBy && p.orderBy < day) late.push({ id: i.id, orderBy: p.orderBy, net: p.net });
    const before = base?.price?.[i.id],
      now = priceOf(s, i.id);
    if (before && now && Math.abs(now - before) / before >= 0.05)
      jumps.push({ id: i.id, from: before, to: now, pct: Math.round(((now - before) / before) * 1000) / 10 });
  }
  return { since: base?.at || null, by: base?.by || null, fresh: base ? fresh : [], firstRun: !base, late, jumps, shortNow: fresh.length };
}

/** One message a day for chat or email, only when something changed. */
export function planAlerts(s, day = today()) {
  const w = planWatch(s, day);
  if (w.firstRun || (!w.fresh.length && !w.jumps.length)) return [];
  const parts = [
    w.fresh.length && w.fresh.length + " new or larger shortages (" + w.fresh.slice(0, 5).map((x) => x.id + " short " + x.net).join(", ") + ")",
    w.jumps.length && w.jumps.length + " price moves of 5% or more (" + w.jumps.slice(0, 5).map((x) => x.id + " " + (x.pct > 0 ? "+" : "") + x.pct + "%").join(", ") + ")",
    w.late.length && w.late.length + " parts past their order date",
  ].filter(Boolean);
  const text = "Supply plan changed since " + w.since.slice(0, 10) + ": " + parts.join("; ") + ".";
  return [{ key: "plan|" + day + "|" + hash(text), event: "plan.changed", at: new Date().toISOString(), actor: "Boxy", target: "supply plan", detail: text, text }];
}

/** Open purchase requests as a CSV for ERP's import assistant (purchase order lines). */
export function erpCsv(s, rows = (s.requisitions || []).filter((r) => r.status === "Open")) {
  const us = (d) => (d ? d.slice(5, 7) + "/" + d.slice(8, 10) + "/" + d.slice(0, 4) : "");
  const q = (v) => (/[",\n]/.test(String(v ?? "")) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v ?? ""));
  const head = ["External ID", "Vendor", "Date", "Item", "Quantity", "Rate", "Expected Receipt Date", "Memo"];
  return [head, ...rows.map((r) => [r.id, r.supplier, us(today()), r.item, r.qty, r.price, us(r.needBy), "Boxy " + r.reason + (r.note ? ": " + r.note : "")])]
    .map((row) => row.map(q).join(","))
    .join("\n");
}

// ---------- ERP pre-flight ----------

/** Check a released ECO before it is sent to the ERP. Errors should stop the send. */
export function preflight(s, c) {
  const errors = [],
    warnings = [],
    parts = new Set();
  if (!c || c.type !== "ECO" || c.status !== "Released")
    return { errors: ["Release the ECO first."], warnings, parts: [] };
  const pk = c.exportPacket || packet(s, c);
  if (!validDate(pk.effective)) errors.push("The effective date is missing.");
  for (const it of pk.items) {
    if (it.missing) {
      errors.push(it.id + " has no released revision in the packet.");
      continue;
    }
    parts.add(it.id);
    if (!it.description?.trim()) errors.push(it.id + " has no description.");
    if (!it.uom) errors.push(it.id + " has no unit of measure.");
    const seen = new Set();
    for (const l of it.lines) {
      parts.add(l.part);
      const child = itemById(s, l.part),
        rev = child && currentRev(s, l.part);
      if (!child) errors.push(it.id + " uses " + l.part + ", which does not exist.");
      else if (!["Released", "Superseded"].includes(rev?.status))
        errors.push(it.id + " uses " + l.part + ", which has never been released. The ERP will not know it.");
      else if (rev.lifecycle === "Obsolete" && it.lifecycle === "Production")
        warnings.push(it.id + " is in production but uses obsolete part " + l.part + ".");
      if (!(l.qty > 0) && !(l.qty === 0 && l.ref === "REF")) errors.push(it.id + " line " + l.part + " has no quantity.");
      if (seen.has(l.part)) errors.push(it.id + " lists " + l.part + " twice.");
      seen.add(l.part);
      if (child && isPurchased(s, l.part) && !amlOf(s, l.part).length)
        warnings.push(l.part + " has no approved source, so it cannot be bought.");
    }
  }
  return { errors, warnings, parts: [...parts].sort() };
}

// ---------- structured supplier quotes ----------

/** Save a supplier's reply as numbers and add it to the price history. */
export function applyQuote(s, rec, f, who, fail) {
  const price = Number(f.price),
    lead = f.lead === "" || f.lead == null ? null : Number(f.lead),
    available = f.available === "" || f.available == null ? null : Number(f.available);
  if (!rec || rec.type !== "Request") fail("Choose a supplier request.");
  if (!Number.isFinite(price) || price <= 0) fail("Enter a unit price above zero.");
  if (lead != null && (!Number.isFinite(lead) || lead < 0)) fail("Lead time is a number of weeks.");
  if (available != null && (!Number.isFinite(available) || available < 0)) fail("Available quantity is zero or more.");
  const at = new Date().toISOString();
  rec.quote = { price, lead, available, by: who, at };
  if (rec.state === "Open") rec.state = "In progress";
  const mpn = amlOf(s, rec.item)[0]?.part?.mpn,
    source = s.suppliers.find((x) => x.id === rec.supplier)?.name;
  if (mpn && source) {
    const day = at.slice(0, 10),
      id = [rec.item, mpn, source, day].join("|").toUpperCase();
    s.priceHistory ??= [];
    s.priceHistory = s.priceHistory.filter((p) => p.id !== id);
    s.priceHistory.push({ id, itemId: rec.item, mpn, source, price, lead, available, asOf: day, origin: "supplier reply", by: who });
  }
  return rec.quote;
}

// ---------- operations ----------

export const FOLLOW_KINDS = ["triage", "urgent", "requisition", "alertPolicy", "quoteReply", "planReviewed"];

export function followOps(s, u, { kind, id, fields: f = {} }, fail, log, handlers) {
  if (kind === "triage") {
    const c = changeById(s, id);
    if (!canEdit(u)) fail("An Engineer or Admin triages change requests.");
    if (!c || c.type !== "ECR" || c.status !== "Submitted") fail("Choose a submitted change request.");
    const at = new Date().toISOString();
    if (f.decision === "accept") {
      c.triage = { decision: "Accepted", by: u.name, at };
      c.owner = u.name;
    } else if (f.decision === "reject") {
      if (!f.reason?.trim()) fail("Say why, so the requester knows.");
      c.triage = { decision: "Rejected", by: u.name, at, reason: f.reason.trim() };
      c.status = "Closed";
    } else if (f.decision === "duplicate") {
      const other = changeById(s, f.duplicateOf);
      if (!other || other.id === c.id) fail("Choose the change this one repeats.");
      c.triage = { decision: "Duplicate of " + other.id, by: u.name, at };
      if (!c.linked.includes(other.id)) c.linked.push(other.id);
      if (!other.linked.includes(c.id)) other.linked.push(c.id);
      c.status = "Closed";
    } else fail("Choose accept, reject or duplicate.");
    log(s, u, "Request triaged", c.id, c.triage.decision + (c.triage.reason ? ": " + c.triage.reason : ""));
    return;
  }
  if (kind === "urgent") {
    const c = changeById(s, id);
    if (!canEdit(u)) fail("An Engineer or Admin marks a change as urgent.");
    if (!c || c.type !== "ECO" || c.status !== "Draft") fail("Only a Draft ECO can change its route.");
    if (f.on && (f.reason || "").trim().length < 10) fail("Give the reason in at least 10 characters. It is kept in the record.");
    c.urgent = !!f.on;
    c.urgentReason = f.on ? f.reason.trim() : "";
    log(s, u, f.on ? "Marked urgent" : "Urgent removed", c.id, c.urgentReason);
    return;
  }
  if (kind === "requisition") {
    if (!planner(u)) fail("Supply Chain or an Admin manages purchase requests.");
    if (id) {
      const r = (s.requisitions || []).find((x) => x.id === id) || fail("Purchase request not found.");
      if (!PR_STATES.includes(f.status)) fail("Choose a status.");
      if (f.status === "Ordered" && !f.po?.trim()) fail("Enter the purchase order number from the ERP.");
      if (f.arrival && (!validDate(f.arrival) || f.arrival < todayIso())) fail("The expected arrival must be a real date, today or later.");
      Object.assign(r, { status: f.status, po: f.po?.trim() || r.po, closedBy: u.name, closedAt: new Date().toISOString() });
      delete r.arrival;
      delete r.confirmedAt;
      // From here the order counts as supply until the next on-order update for the part.
      if (f.status === "Ordered") r.arrival = f.arrival || expectedArrival(s, r.item);
      log(s, u, "Purchase request " + f.status.toLowerCase(), r.id, r.item + (r.po ? " · " + r.po : "") + (r.arrival ? " · expected " + r.arrival : ""));
      return;
    }
    const qty = Number(f.qty);
    if (!isPurchased(s, f.item) || !Number.isInteger(qty) || qty <= 0) fail("Choose a bought part and a whole quantity above zero.");
    const plan = supplyPosition(s, f.item);
    if (plan.blocked) fail(plan.blocked + ". Choose an alternate source or part first.");
    if (plan.onTheWay && qty > plan.buy)
      fail(
        plan.onTheWay.toLocaleString() + " units are already ordered and on the way. " +
          (plan.buy ? "The plan needs " + plan.buy.toLocaleString() + " more." : "Expedite that order instead of buying again."),
      );
    if (f.plant && !plantById(s, f.plant)) fail("Choose a plant from the list.");
    const row = raiseRequisition(s, u, { item: f.item, qty, reason: f.reason || "Shortage", needBy: f.needBy, note: f.note || "", plant: f.plant && multiPlant(s) ? f.plant : "" });
    log(s, u, "Purchase request raised", row.id, row.item + " × " + row.qty + " · need by " + (row.needBy || "not set"));
    return row.id;
  }
  if (kind === "alertPolicy") {
    if (u.role !== "Admin") fail("Only an Admin sets deadlines.");
    const days = Number(f.days),
      remind = Number(f.remind);
    if (!Number.isInteger(days) || days < 1 || days > 60 || !Number.isInteger(remind) || remind < 0 || remind > 30)
      fail("Days to decide is 1 to 60. Reminder is 0 to 30 days before.");
    const escalate=Number(f.escalate??1)
    if(!Number.isInteger(escalate)||escalate<1||escalate>30)fail("Escalate after 1 to 30 overdue days.")
    s.alertPolicy = { days, remind, escalate };
    log(s, u, "Deadline policy set", "deadlines", days + " days, remind " + remind + " days before, escalate after "+escalate);
    return;
  }
  if (kind === "planReviewed") {
    if (!planner(u)) fail("Supply Chain or an Admin marks the plan as reviewed.");
    const short = {},
      price = {};
    for (const i of s.items) {
      if (!isPurchased(s, i.id)) continue;
      const p = supplyPosition(s, i.id);
      if (p.net > 0) short[i.id] = p.net;
      price[i.id] = priceOf(s, i.id);
    }
    s.planWatch = { at: new Date().toISOString(), by: u.name, short, price };
    log(s, u, "Supply plan reviewed", "supply plan", Object.keys(short).length + " shortages noted");
    return;
  }
  if (kind === "quoteReply") {
    if (!planner(u)) fail("Supply Chain or an Admin records a supplier quote.");
    const rec = (s.records || []).find((x) => x.id === id);
    const q = applyQuote(s, rec, f, u.name, fail);
    log(s, u, "Supplier quote recorded", rec.id, rec.item + " · " + q.price);
    return;
  }
  fail("Unknown operation.");
}

/** Dates set when a change enters review, and the follow-up task after a fast-track release. */
export function stampDeadlines(s, c) {
  const { days } = policyOf(s);
  c.due ||= addDays(today(), days);
  c.financeDue = c.due;
}
export function afterRelease(s, c, u) {
  // a configured workflow keeps the Quality step even on a fast-track change
  if (!c.urgent || c.approvals.some((a) => a.role === "Quality" && a.decision === "Approved")) return;
  const q = s.users.find((x) => x.approvalRole === "Quality" && !x.disabled);
  s.seq.misc += 1;
  (s.records ??= []).unshift({
    id: "Task-" + s.seq.misc,
    type: "Task",
    title: "Post-release review of " + c.id + " (fast-track)",
    item: c.affected[0]?.itemId || "",
    owner: q?.name || "",
    due: addDays(today(), 5),
    state: "Open",
    notes: "Quality did not sign before release. Reason given: " + c.urgentReason,
    by: u.name,
    at: new Date().toISOString(),
  });
}
