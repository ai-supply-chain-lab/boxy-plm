import {
  currentRev,
  whereUsed,
  topAssembliesUsing,
  supplyPosition,
  isPurchased,
  sourcingFlags,
  itemById,
  rolledCost,
} from "./rules.js";

/**
 * What would this change touch? Worked out from the released BOMs, the build plan and stock,
 * so a change request shows its likely effect before anyone writes the change order.
 */
export function ecrImpact(s, c) {
  const rows = (c.affected || []).map((a) => {
    const item = itemById(s, a.itemId);
    const rev = currentRev(s, a.itemId);
    const cost = isPurchased(s, a.itemId) ? Number(rev?.cost) || 0 : rolledCost(s, a.itemId);
    const stock = s.stock?.[a.itemId] || {};
    const tops = topAssembliesUsing(s, a.itemId);
    const units = (s.buildPlan || [])
      .filter((b) => tops.includes(b.itemId))
      .reduce((n, b) => n + (Number(b.qty) || 0), 0);
    const pos = isPurchased(s, a.itemId) ? supplyPosition(s, a.itemId) : null;
    return {
      id: a.itemId,
      number: item?.number || a.itemId,
      description: rev?.description || "",
      parents: whereUsed(s, a.itemId).length,
      products: tops,
      units,
      onHandValue: Math.round((stock.onHand || 0) * cost * 100) / 100,
      onOrderValue: Math.round((stock.onOrder || 0) * cost * 100) / 100,
      short: pos ? pos.net : 0,
      flags: sourcingFlags(s, a.itemId).map((f) => f.text),
    };
  });
  const products = [...new Set(rows.flatMap((r) => r.products))];
  const units = (s.buildPlan || [])
    .filter((b) => products.includes(b.itemId))
    .reduce((n, b) => n + (Number(b.qty) || 0), 0);
  const onHandValue = rows.reduce((n, r) => n + r.onHandValue, 0);
  const onOrderValue = rows.reduce((n, r) => n + r.onOrderValue, 0);
  const exposure = onHandValue + onOrderValue;
  const risky = rows.some((r) => r.flags.some((f) => /EOL|No approved/i.test(f)));
  const level =
    products.length >= 2 || exposure >= 25000 || (units > 0 && risky)
      ? "high"
      : products.length || exposure > 0
        ? "medium"
        : "low";
  return { rows, products, units, onHandValue, onOrderValue, exposure, level };
}

/**
 * Approvals that are late. One day late is a reminder to the people being waited on;
 * a full policy period late (default five days) goes to an Admin.
 */
export function escalations(s, day = new Date().toLocaleDateString("sv-SE")) {
  const wait = Math.max(1, Number(s.alertPolicy?.days) || 5);
  const admins = (s.users || []).filter((u) => u.role === "Admin").map((u) => u.name);
  return (s.changes || [])
    .filter((c) => c.status === "In Review" && c.due && c.due < day)
    .map((c) => {
      const late = Math.round((Date.parse(day) - Date.parse(c.due)) / 864e5);
      const waitingOn = (c.approvals || [])
        .filter((a) => !a.decision)
        .map((a) => ({ role: a.role, person: (s.users || []).find((u) => u.id === a.assignee)?.name || a.role }));
      const level = late >= wait ? "escalate" : "remind";
      return {
        id: c.id,
        title: c.title,
        daysLate: late,
        level,
        waitingOn,
        notify: level === "escalate" ? [...waitingOn.map((w) => w.person), ...admins] : waitingOn.map((w) => w.person),
        text:
          c.id + " is " + late + " day" + (late === 1 ? "" : "s") + " late. Waiting on " +
          (waitingOn.map((w) => w.person).join(", ") || "no one") +
          (level === "escalate" && admins.length ? ". Escalated to " + admins.join(", ") + "." : "."),
      };
    })
    .sort((a, b) => b.daysLate - a.daysLate);
}
