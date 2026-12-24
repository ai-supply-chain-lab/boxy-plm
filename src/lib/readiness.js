import { afterReleaseRev, bomOf, isPurchased } from "./rules.js";
import { declarations } from "./flow.js";
import { validDate } from "./exchange.js";
export const today = () => new Date().toLocaleDateString("sv-SE");
export function capaStage(r) {
  if (r.state === "Closed") return "Closed";
  if (!r.containment?.trim()) return "Containment";
  if (!r.cause?.trim() || !r.analysisMethod) return "Investigation";
  if (!r.fix?.trim() || !r.prevent?.trim() || !validDate(r.implemented))
    return "Action";
  if (r.effectiveness === "Ineffective") return "Rework";
  if (
    !validDate(r.checkDue) ||
    !validDate(r.checkedOn) ||
    !r.verify?.trim() ||
    r.effectiveness !== "Effective"
  )
    return "Verification";
  return "Independent review";
}
export function validateReview(s, r, f, u, fail) {
  if (f.type === "CAPA" && f.state === "Closed" && r) {
    const stage = capaStage(r);
    if (stage !== "Independent review")
      fail("Complete CAPA stage first: " + stage);
    if (
      !["5 Whys", "Fishbone", "Fault tree", "Other"].includes(
        r.analysisMethod,
      ) ||
      r.checkedOn < r.implemented ||
      r.checkDue < r.implemented ||
      r.checkedOn > today()
    )
      fail(
        "Check the investigation method and implementation and verification dates.",
      );
    if ([u.name, u.id].includes(r.owner))
      fail("The CAPA owner cannot approve closure.");
  }
  if (f.type === "Qualification") {
    if (
      !s.suppliers.some((v) => v.id === f.supplier) ||
      !String(f.rating ?? "").trim() ||
      !Number.isFinite(+f.rating) ||
      !["Approved", "Conditional", "Rejected"].includes(f.result)
    )
      fail("Select a supplier, score and decision.");
    if (
      f.state === "Closed" &&
      (!f.notes?.trim() || !validDate(f.due) || f.due < today())
    )
      fail("Save review findings and a current requalification date.");
  }
}
export function blockers(s, c, day = today()) {
  if (c?.type !== "ECO" || !s.releaseStandards?.length) return [];
  const seen = new Set(),
    parts = [];
  function visit(id) {
    if (seen.has(id)) return;
    seen.add(id);
    const rev = afterReleaseRev(s, c, id);
    if (!rev || isPurchased(s, id)) {
      parts.push(id);
      return;
    }
    for (const l of bomOf(s, rev.id)) visit(l.childItemId);
  }
  c.affected.forEach((a) => visit(a.itemId));
  const date = c.effectiveDate > day ? c.effectiveDate : day;
  return s.releaseStandards.flatMap((std) =>
    declarations(s, parts, std, date)
      .filter((row) => !["Compliant", "Exempt"].includes(row[5]))
      .map((row) => [c.id, std, row[0], row[2], row[5]]),
  );
}
export function standardPolicy(s, u, f, fail, log) {
  if (
    u.role !== "Admin" ||
    !Array.isArray(f.standards) ||
    f.standards.some((k) => !["RoHS", "REACH"].includes(k))
  )
    fail("Admin must choose supported release standards.");
  s.releaseStandards = [...new Set(f.standards)];
  log(
    s,
    u,
    "Compliance policy",
    "ECO",
    s.releaseStandards.join(", ") || "Advisory only",
  );
}
export function qualification(s, id, day = today()) {
  const r = (s.records || [])
    .filter(
      (x) =>
        x.type === "Qualification" &&
        x.supplier === id &&
        x.state === "Closed" &&
        x.reviewedBy,
    )
    .sort((a, b) =>
      String(b.reviewedAt).localeCompare(String(a.reviewedAt)),
    )[0];
  return !r ? "Unreviewed" : r.due < day ? "Expired" : r.result;
}
export function executive(s, rows, day = today()) {
  const horizon = (n) =>
    new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
  const orders = s.changes.filter((x) => x.type === "ECO");
  const cycles = orders
    .filter((c) => c.status === "Released" && c.createdAt && c.releasedAt)
    .map((c) => (Date.parse(c.releasedAt) - Date.parse(c.createdAt)) / 86400000)
    .filter((x) => Number.isFinite(x) && x >= 0);
  return {
    open: orders.filter(
      (c) =>
        !["Released", "Cancelled", "Canceled", "Rejected"].includes(c.status),
    ).length,
    cycle: cycles.length
      ? (cycles.reduce((a, b) => a + b, 0) / cycles.length).toFixed(1)
      : null,
    windows: [7, 30, 90].map((days) => ({
      days,
      count: rows.filter(
        (x) => x.net > 0 && x.orderBy && x.orderBy <= horizon(days),
      ).length,
    })),
    undated: rows.filter((x) => x.net > 0 && !x.orderBy).length,
  };
}
export function replyRate(records, day = today()) {
  const due = records.filter(
    (r) => r.type === "Request" && r.due && (r.ack || r.due < day),
  );
  return due.length
    ? Math.round(
        (100 * due.filter((r) => r.ack && r.ack <= r.due).length) / due.length,
      ) +
        "% · " +
        due.length +
        " RFQs"
    : "No due requests";
}

import { schedule } from "./exchange.js";
export function stress(rows, delay, growth) {
  const result = [];
  for (const row of rows) {
    const demands = row.byProduct
      .filter((x) => x.need > 0)
      .map((x) => ({
        date: x.date,
        need: Math.ceil((x.need * (100 + growth)) / 100),
      }));
    if (row.scrapped) demands.push({ date: row.scrapDate, need: row.scrapped });
    const deliveries = row.confirmed.map((d) => ({
      date: new Date(Date.parse(d.date) + delay * 86400000).toISOString().slice(0, 10),
      qty: d.qty,
      line: "scenario",
    }));
    const project = schedule(
      { onHand: row.onHand, safety: row.safety || 0, service: row.service || 0, scrapTerms: row.scrapTerms, deliveries },
      demands,
      row.lead,
      "", // the baseline already left out overdue receipts
    );
    if (project.net > row.net)
      result.push({
        id: row.id,
        baseline: row.net,
        projected: project.net,
        extra: project.net - row.net,
        gap: project.firstGap,
        order: project.orderBy || "Unscheduled",
      });
  }
  return result.sort((a, b) => a.gap.localeCompare(b.gap) || b.extra - a.extra);
}

/**
 * The compliance gate as a person reads it: is it on, what is wrong, and how bad.
 * `blockers` stays the one rule that decides whether a release is refused; this only groups its answer.
 */
export function complianceGate(s, c, day = today()) {
  const standards = s.releaseStandards || [];
  if (c?.type !== "ECO" || !standards.length) return { enforced: false, standards, gaps: [], parts: [], counts: {} };
  const gaps = blockers(s, c, day).map(([, standard, part, supplier, status]) => ({ standard, part, supplier, status }));
  const counts = {};
  for (const g of gaps) counts[g.status] = (counts[g.status] || 0) + 1;
  const byPart = new Map();
  for (const g of gaps) {
    if (!byPart.has(g.part)) byPart.set(g.part, []);
    byPart.get(g.part).push(g);
  }
  const parts = [...byPart].map(([part, rows]) => ({ part, rows }));
  return { enforced: true, standards, gaps, parts, counts };
}
