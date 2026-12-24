import { steady } from "./steady.js";
import { validDate } from "./exchange.js";
import {
  amlOf,
  avlOf,
  canEdit,
  APPROVAL_ROUTE,
  currentRev,
  supplyPosition,
  isPurchased,
  lastTimeBuy,
  sourcingFlags,
  rolledCost,
} from "./rules.js";
import { likeForLike } from "./plantview.js";
export const today = () => new Date().toLocaleDateString("sv-SE");
export const types = ["Requirement", "Training", "FMEA", "Milestone", "Review"];
export function status(row, day = today()) {
  if (row.expires && row.expires < day) return "Expired";
  if (row.completed) return "Complete";
  return row.due < day ? "Overdue" : row.failed ? "Failed" : "Open";
}
export function outstanding(s, id) {
  const rows = s.controls || [];
  return rows.filter((r) => {
    if (r.change !== id) return false;
    let cursor = r;
    const seen = new Set();
    while (cursor) {
      if (seen.has(cursor.id) || status(cursor) !== "Complete") return true;
      seen.add(cursor.id);
      if (!cursor.parent) return false;
      cursor = rows.find((x) => x.id === cursor.parent);
    }
    return true;
  });
}
export function control(s, u, { kind, id, fields: f = {} }, fail, log) {
  const rows = (s.controls ??= []),
    r = rows.find((x) => x.id === id);
  const admin = u.role === "Admin",
    quality = u.approvalRole === "Quality",
    eng = canEdit(u);
  const staff = (who) =>
    s.users.some((x) => x.id === who && x.role !== "Viewer");
  const required = (x) =>
    typeof x === "string" && x.trim().length > 0 && x.length <= 2000;
  const by = u.id,
    at = new Date().toISOString();
  const editable = (change) =>
    !change ||
    s.changes.some(
      (x) => x.id === change && x.type === "ECO" && x.status === "Draft",
    );
  const file = s.files.find((x) => x.id === id);
  if (kind === "rfq") {
    if (!admin && u.approvalRole !== "Supply Chain") fail("Planner required.");
    const part = inventory(s).find((x) => x.id === f.item && x.buy > 0);
    if (
      !part ||
      !validDate(f.due) ||
      f.due < today() ||
      !Array.isArray(f.suppliers) ||
      !f.suppliers.length
    )
      fail("Choose a shortage, suppliers and valid deadline.");
    const vendors = new Set(
      amlOf(s, f.item)
        .flatMap((a) => avlOf(s, a.part.id))
        .map((a) => a.supplier.id),
    );
    const list = (s.records ??= []);
    id = "RFQ-" + ++s.seq.misc;
    for (const supplier of f.suppliers) {
      if (
        !vendors.has(supplier) ||
        list.some(
          (x) =>
            x.type === "Request" &&
            x.rfq &&
            x.supplier === supplier &&
            x.item === f.item &&
            x.state !== "Closed",
        )
      )
        fail(
          "Invalid supplier or open RFQ for this part. No requests created.",
        );
      list.unshift({
        id: "Request-" + ++s.seq.misc,
        title: id + " · Quote " + part.buy + " units",
        rfq: id,
        type: "Request",
        item: f.item,
        supplier,
        notes:
          "Please confirm USD unit price, availability and lead time for " +
          part.buy +
          " units.",
        owner: u.name,
        at,
        by: u.name,
        due: f.due,
        state: "Open",
      });
    }
  } else if (kind === "assign") {
    if (
      !types.includes(f.type) ||
      !required(f.title) ||
      !required(f.criteria) ||
      !staff(f.owner) ||
      !validDate(f.due) ||
      !validDate(f.start) ||
      f.start > f.due
    )
      fail("Enter a title, acceptance criteria, owner and valid dates.");
    if (!s.items.some((x) => x.id === f.item) || !editable(f.change))
      fail("Select a part and a draft ECO.");
    if (f.change && !eng)
      fail("Only Engineering or Admin can add a release gate.");
    const dep = rows.find((x) => x.id === f.parent);
    if (f.parent && (!dep || dep.due > f.due))
      fail("Choose a predecessor due before this task finishes.");
    if (f.file && !s.files.some((x) => x.id === f.file && x.data))
      fail("Use an uploaded document.");
    if (f.type === "Training" && !f.file)
      fail("Training requires an uploaded document.");
    if (f.expires && (!validDate(f.expires) || f.expires <= f.due))
      fail("Expiration must follow the due date.");
    const risk =
      f.type === "FMEA"
        ? [f.severity, f.occurrence, f.detection].map(Number)
        : [];
    if (risk.some((n) => !Number.isInteger(n) || n < 1 || n > 10))
      fail("Risk factors must be 1 to 10.");
    const repeat = Number(f.repeat || 0);
    if (
      ![0, 7, 30, 90, 365].includes(repeat) ||
      (repeat && (f.change || f.expires))
    )
      fail(
        "Recurring work must be separate from release gates and expiry dates.",
      );
    id = "CTL-" + ++s.seq.misc;
    rows.unshift({
      id,
      title: f.title.trim(),
      criteria: f.criteria.trim(),
      type: f.type,
      item: f.item,
      rev: currentRev(s, f.item)?.rev,
      owner: f.owner,
      due: f.due,
      start: f.start,
      change: f.change || "",
      file: f.file || "",
      parent: f.parent || "",
      expires: f.expires || "",
      repeat,
      risk,
      by,
      at,
      events: [],
    });
  } else if (kind === "complete" || kind === "fail") {
    if (!r || status(r) === "Complete" || !required(f.note))
      fail("Choose pending work and record the result.");
    if (
      r.change &&
      !s.changes.some(
        (x) => x.id === r.change && ["Draft", "Rejected"].includes(x.status),
      )
    )
      fail("Recall the change before editing its evidence.");
    if (r.owner !== by) fail("Only the assigned person may record the result.");
    if (r.type === "Requirement" && by === r.by)
      fail("Assign requirements to an independent tester.");
    if (r.parent && status(rows.find((x) => x.id === r.parent)) !== "Complete")
      fail("Complete the predecessor first.");
    if (r.start > today()) fail("The start date is in the future.");
    if (r.expires && r.expires < today())
      fail("Renew the expired assignment first.");
    r.events.push({ by, at, note: f.note.trim(), kind });
    r.failed = kind === "fail";
    if (!r.failed) {
      r.completed = at;
      if (r.repeat) {
        const d = new Date(today() + "T12:00:00Z");
        d.setUTCDate(d.getUTCDate() + r.repeat);
        rows.unshift({
          ...r,
          id: "CTL-" + ++s.seq.misc,
          previous: id,
          start: today(),
          due: d.toISOString().slice(0, 10),
          completed: null,
          events: [],
          at,
        });
      }
    }
  } else if (kind === "delegate") {
    if (
      !r ||
      !editable(r.change) ||
      (!admin && by !== r.by) ||
      !staff(f.owner) ||
      !validDate(f.due) ||
      f.due < r.start ||
      !required(f.note) ||
      status(r) === "Complete"
    )
      fail(
        "Author or Admin must provide a reason, valid deadline and owner on editable work.",
      );
    if (r.type === "Requirement" && f.owner === r.by)
      fail("Choose an independent tester.");
    r.events.push({ kind, at, by, prior: r.owner, note: f.note });
    r.owner = f.owner;
    r.due = f.due;
    if (r.expires && (r.expires <= f.due || r.expires < today())) {
      if (!validDate(f.expires) || f.expires <= f.due || f.expires <= today())
        fail("Enter a later expiry date.");
      r.expires = f.expires;
      r.completed = null;
    }
  } else if (kind === "route") {
    if (
      !admin ||
      !APPROVAL_ROUTE.includes(f.first) ||
      !["High", "Medium", "Low", "All"].includes(f.priority) ||
      ![1, 3, 5, 7, 14].includes(+f.days)
    )
      fail("Admin must select a valid review policy.");
    s.reviewPolicy = { first: f.first, priority: f.priority, days: +f.days };
    id = "ECO";
  } else if (kind === "checkout" || kind === "checkin") {
    if (
      !eng ||
      file?.supersededBy ||
      !file?.data ||
      file.ownerType !== "revision"
    )
      fail("Choose a stored revision file as Engineer or Admin.");
    const rev = s.revisions.find((x) => x.id === file.ownerId);
    if (
      !rev ||
      !(
        rev.status === "Working" ||
        (rev.status === "Pending" && editable(rev.ecoId))
      )
    )
      fail("Use a working revision or draft ECO.");
    if (kind === "checkout") {
      if (file.lock) fail("Already checked out.");
      file.lock = { by, at };
    } else {
      if (!file.lock || (file.lock.by !== by && !admin) || !required(f.note))
        fail("The lock owner or Admin must record a check-in note.");
      (file.checkins ??= []).push({ at, by, note: f.note });
      delete file.lock;
    }
  } else fail("Unknown control.");
  log(s, u, kind, id, f.note || f.title || "");
  return id;
}
/**
 * Assemblies held in stock, in the same shape as inventory(). They are built, not bought, so the
 * buy is always zero. Their value is the rolled-up cost of what went into them.
 */
export const assemblies = (s) => steady(() => stockedAssemblies(s));
function stockedAssemblies(s) {
  const memo = new Map();
  return s.items
    .filter((i) => !isPurchased(s, i.id) && (s.stock?.[i.id]?.onHand || s.stock?.[i.id]?.onOrder))
    .map(({ id }) => {
      const x = supplyPosition(s, id),
        price = rolledCost(s, id, null, memo);
      return {
        ...x,
        id,
        made: true,
        description: currentRev(s, id)?.description,
        supplier: "Built in house",
        price,
        buy: 0,
        amount: 0,
        excess: x.excess * price,
        risk: "",
      };
    });
}
export const inventory = (...args) => steady(() => boughtParts(...args));
function boughtParts(s, scale = 100, blocked = "", delay = 0) {
  const plan = {
    ...s,
    buildPlan: s.buildPlan.map((b) => ({
      ...b,
      qty: Math.ceil((b.qty * scale) / 100),
      ...(b.sites && { sites: b.sites.map((x) => ({ ...x, qty: Math.floor((x.qty * scale) / 100) })) }),
    })),
  };
  return s.items
    .filter((i) => isPurchased(s, i.id))
    .map(({ id }) => {
      const base = supplyPosition(plan, id),
        supplier = base.offer?.supplier?.name || "Unassigned";
      const hit = !!blocked && supplier === blocked;
      const st = s.stock?.[id] || {};
      const x = hit
        ? supplyPosition(
            {
              ...plan,
              requisitions: (plan.requisitions || []).filter((r) => r.item !== id),
              stock: {
                ...plan.stock,
                [id]: { ...st, onOrder: 0, deliveries: [] }, // an empty list, so no plant keeps a share of it
              },
            },
            id,
          )
        : base;
      const r = currentRev(s, id),
        price = x.offer?.unitPrice ?? r.cost;
      const cutoff = x.orderBy
        ? new Date(Date.parse(x.orderBy) - delay * 604800000)
            .toISOString()
            .slice(0, 10)
        : "";
      return {
        ...x,
        id,
        description: r.description,
        supplier,
        hit,
        price,
        amount: x.buy * price,
        excess: x.excess * price,
        deadline: [cutoff, lastTimeBuy(s, id)?.date].filter(Boolean).sort()[0],
        risk: sourcingFlags(s, id)
          .map((a) => a.text)
          .join(", "),
      };
    });
}
/**
 * What an ECO does to every part if the whole company switches on one date. Plant dates on the ECO are
 * set aside here. assessSites() in plantplan.js is the plant by plant answer.
 */
export function impact(s, id, cutover) {
  if (!validDate(cutover)) return [];
  s = likeForLike(s, id);
  const next = {
    ...s,
    revisions: s.revisions.map((r) =>
      r.ecoId === id && r.status === "Pending"
        ? { ...r, status: "Released", effective: cutover }
        : r,
    ),
    // the plan reads the disposition from released changes, so show it this one as released
    changes: s.changes.map((c) =>
      c.id === id ? { ...c, status: "Released", effectiveDate: cutover, simulated: true, sites: undefined } : c,
    ),
  };
  const orig = new Map([...inventory(s), ...assemblies(s)].map((r) => [r.id, r]));
  return [...inventory(next), ...assemblies(next)]
    .map((x) => {
      const old = orig.get(x.id);
      return {
        ...x,
        old,
        delta: x.amount - old.amount,
        extra: x.excess - old.excess,
      };
    })
    .filter(
      (x) =>
        x.gross !== x.old.gross ||
        x.buy !== x.old.buy ||
        x.extra !== 0 ||
        x.scrapped !== x.old.scrapped,
    );
}
