import { steady } from "./steady.js";
import { eligible, readySteps } from "./flow.js";
import { noticeWork } from "./partsData.js";
import { deadlines, planWatch, policyOf } from "./followup.js";
import { financeState } from "./finance.js";
import { status } from "./controls.js";
import { splitReceipts } from "./exchange.js";
import {
  canEdit,
  currentRev,
  amlOf,
  avlOf,
  supplyPosition,
  isPurchased,
  lastTimeBuy,
  rolledCost,
  money,
} from "./rules.js";
export function localTime(value) {
  if (!value || /^\d{4}-\d\d-\d\d$/.test(value)) return value || "";
  return new Date(value).toLocaleString();
}
export const waiting = (...args) => steady(() => waitingFor(...args));
function waitingFor(s, user, day = new Date().toLocaleDateString("sv-SE")) {
  const list = [],
    mine = (x) => !!x && [user.name, user.id].includes(x),
    supply = user.approvalRole === "Supply Chain";
  const add = (x, page, label) =>
    list.push({
      id: x.id,
      type: x.type,
      page,
      text: [
        x.id,
        x.title,
        label,
        x.due && (x.due < day ? "overdue " : "due ") + x.due,
      ]
        .filter(Boolean)
        .join(" · "),
    });
  for (const x of s.controls || [])
    if (mine(x.owner) && status(x, day) !== "Complete")
      add(x, "controls", status(x, day));
  for (const x of s.changes) {
    const owner = mine(x.owner || x.createdBy);
    if (
      readySteps(x).some((a) => eligible(x, a, user)) ||
      (user.role === "Admin" &&
        x.status === "In Review" &&
        x.due &&
        x.due < day) ||
      (canEdit(user) &&
        ((x.status === "Submitted" && (!x.owner || mine(x.owner))) ||
          (owner && x.status === "Approved")))
    )
      add(
        x,
        "change-" + x.id,
        x.status + (x.due === day ? " · due today" : ""),
      );
    else if (
      (owner || supply) &&
      (x.receipt?.status?.includes("failed") || x.readback?.count)
    )
      add(x, "erp", "Check transfer differences");
  }
  for (const x of s.records || [])
    if (mine(x.owner)) {
      const expires =
        ["Evidence","Qualification"].includes(x.type) &&
        x.due &&
        Date.parse(x.due) - Date.parse(day) <= 30 * 86400000;
      if (
        expires ||
        (!["Closed", "Ready"].includes(x.state) && (x.due || x.type === "Task"))
      )
        add(x, null, expires ? x.type==="Qualification"?"Requalification":"Certificate expiry" : x.state);
      if(x.type==="CAPA"&&x.state!=="Closed"&&x.checkDue&&x.effectiveness!=="Effective"&&Date.parse(x.checkDue)-Date.parse(day)<=7*86400000)list.push({id:"check-"+x.id,page:"quality",text:x.id+" · Effectiveness check by "+x.checkDue})
      if (
        x.type === "CAPA" &&
        x.state !== "Closed" &&
        x.checkDue &&
        x.checkDue <= day &&
        x.effectiveness !== "Effective"
      )
        list.push({
          id: "check-" + x.id,
          page: "quality",
          text: x.id + " · Effectiveness review due " + x.checkDue,
        });
    }
  if (supply) list.push(...noticeWork(s));
  if (supply) {
    for (const m of s.mfrParts.filter(
      (x) =>
        x.lifecycleSource && ["EOL", "Obsolete", "NRND"].includes(x.lifecycle),
    )) {
      const item = s.aml.find((a) => a.mfrPartId === m.id)?.itemId;
      if (item)
        list.push({
          id: "risk-" + m.id,
          page: "item-" + item,
          text: [
            item,
            m.mpn,
            m.lifecycle,
            m.lifecycleSource,
            m.lifecycleAsOf,
          ].join(" · "),
        });
    }
    const count = s.items.filter(({ id }) => {
      if (!isPurchased(s, id)) return false;
      const p = supplyPosition(s, id);
      return (
        p.gross &&
        p.net &&
        [p.orderBy, lastTimeBuy(s, id)?.date].some(
          (d) => d && Date.parse(d) - Date.parse(day) <= 30 * 86400000,
        )
      );
    }).length;
    if (count)
      list.push({
        id: "orders",
        page: "calendar",
        text: count + " order deadlines within 30 days or overdue",
      });
  }
  if (supply) {
    // an order nobody has dated is not counted as cover, so somebody has to ask the supplier
    const late = s.items
      .filter(({ id }) => splitReceipts(s.stock?.[id], day).unconfirmed.length)
      .map(({ id }) => id);
    if (late.length)
      list.push({
        id: "chase",
        page: "supply",
        text: late.length + " part" + (late.length > 1 ? "s have" : " has") + " open orders with no date or a date that has passed · confirm the arrival",
      });
  }
  // follow-through: money sign-offs and purchase requests for the planner, escalations for the Admin
  if (supply) {
    for (const c of s.changes)
      if (c.type === "ECO" && c.status === "Approved" && !financeState(s, c).valid)
        list.push({ id: "fin-" + c.id, page: "change-" + c.id, text: c.id + " · Financial sign-off needed" + (c.financeDue ? " · due " + c.financeDue : "") });
    for (const r of s.requisitions || [])
      if (r.status === "Open")
        list.push({ id: r.id, page: "due", text: r.id + " · Order " + r.qty + " of " + r.item + (r.needBy ? " · need by " + r.needBy : "") });
  }
  if (supply) {
    const w = planWatch(s, day);
    if (w.fresh.length || w.jumps.length)
      list.push({ id: "plan-watch", page: "due", text: "Supply plan changed · " + w.fresh.length + " new or larger shortages · " + w.jumps.length + " price moves since your last review" });
  }
  if (user.role === "Admin")
    for (const d of deadlines(s, day).filter((x) => x.overdue&&-x.days>=policyOf(s).escalate))
      if (!list.some((x) => x.id === d.id))
        list.push({ id: "late-" + d.kind + d.id, page: d.page || "due", text: "Escalation · " + d.kind + " " + d.id + " is overdue since " + d.due + " · " + (d.owner || "no owner") });
  return list;
}
export const ask = (s, question) => steady(() => answer(s, question));
function answer(s, question) {
  const q = question.toLowerCase();
  const lead = /lead[ -]?time/.test(q),
    cost = /\bcosts?\b|price|how much/.test(q),
    supplier = /who supplies|suppliers?|vendors?/.test(q),
    order = /when.*(order|buy)|order by/.test(q);
  if (!(lead || cost || supplier || order)) return null;
  const number = q.match(/\b\d{3}-\d{5}\b/)?.[0];
  const words =
    q
      .replace(
        /lead[ -]?time|\b(what|is|the|costs?|of|for|price|how|much|does|who|supplies|suppliers?|vendors?|when|to|should|i|we|order|buy|by|a|an|and|on|this|part|please|are|do|it)\b/g,
        " ",
      )
      .match(/[a-z0-9]+/g) || [];
  return s.items.flatMap(({ id }) => {
    const r = currentRev(s, id),
      name = r?.description || "",
      aml = amlOf(s, id);
    if (
      number
        ? number !== id
        : !words.length ||
          !words.every((w) =>
            [name, ...aml.map((x) => x.part?.mpn)]
              .join(" ")
              .toLowerCase()
              .includes(w),
          )
    )
      return [];
    const p = supplyPosition(s, id),
      o = p.offer,
      answers = [];
    if (lead)
      answers.push(
        "Lead time · " +
          ((o?.leadTimeWeeks ?? r?.leadTimeWeeks) != null
            ? (o?.leadTimeWeeks ?? r.leadTimeWeeks) + " weeks"
            : "unknown"),
      );
    if (cost)
      answers.push(
        isPurchased(s, id)
          ? "Unit cost · " +
              ((o?.unitPrice ?? r?.cost) != null
                ? money(o?.unitPrice ?? r.cost)
                : "unknown")
          : "Rolled cost · " + money(rolledCost(s, id)),
      );
    if (supplier)
      answers.push(
        "Suppliers · " +
          ([
            ...new Set(
              aml
                .flatMap((a) =>
                  avlOf(s, a.part.id).map((v) => v.supplier?.name),
                )
                .filter(Boolean),
            ),
          ].join(", ") || "None listed"),
      );
    if (order) {
      const ltb = lastTimeBuy(s, id)?.date,
        by = [ltb, p.orderBy].filter(Boolean).sort()[0];
      answers.push(
        !isPurchased(s, id)
          ? "Built in house"
          : !p.net
            ? "No order needed for this plan"
            : !o || !p.orderBy
              ? "Check lead time and demand dates"
              : "Order " +
                p.buy +
                " by " +
                by +
                (ltb === by ? " (last-time buy)" : ""),
      );
    }
    return [{ id, name, text: answers.join(" / ") }];
  });
}
