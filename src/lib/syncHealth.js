/**
 * Is the link to the ERP and the market feeds healthy, and what should a person do next?
 * Pure functions over workspace state, so the screen, the alerts and the tests all agree.
 */
export const THRESHOLDS = { staleMinutes: 60, failingMinutes: 240 };

const minutes = (from, now) =>
  Math.max(0, Math.round((now - Date.parse(from)) / 60000));

/** Freshness of the live feeds. `live` is { erp, digikey } from the server. */
export function feedHealth(live, now = Date.now(), t = THRESHOLDS) {
  const names = { erp: "ERP (stock and orders)", digikey: "DigiKey (quotes)" };
  return Object.entries(names).map(([source, label]) => {
    const f = live?.[source];
    if (!f?.enabled)
      return {
        source,
        label,
        state: "off",
        text: "Not connected. Using sample or imported data.",
      };
    if (f.ok === false)
      return {
        source,
        label,
        state: "failing",
        text: f.detail || "The last sync failed.",
      };
    if (!f.lastSync)
      return { source, label, state: "stale", text: "Connected, no sync yet." };
    const age = minutes(f.lastSync, now);
    const state =
      age >= t.failingMinutes
        ? "failing"
        : age >= t.staleMinutes
          ? "stale"
          : "ok";
    const when =
      age < 2
        ? "just now"
        : age < 90
          ? age + " min ago"
          : Math.round(age / 60) + " h ago";
    return {
      source,
      label,
      state,
      ageMinutes: age,
      text: "Last synced " + when + ".",
    };
  });
}

/** Wait before sending the same release again: 30 s, 1 min, 2 min ... up to 1 hour. */
export function retryWait(attempts) {
  return Math.min(30000 * 2 ** Math.max(0, attempts - 1), 3600000);
}

/** One row for each released change order, saying whether the ERP has it and what to do. */
export function releaseHealth(s, now = Date.now()) {
  return (s.changes || [])
    .filter((c) => c.type === "ECO" && c.status === "Released")
    .map((c) => {
      const history = [c.receipt, ...(c.transferHistory || [])].filter(Boolean);
      const failures = history.filter((r) =>
        /failed/i.test(r.status || ""),
      ).length;
      const base = {
        id: c.id,
        title: c.title,
        attempts: history.length,
        lastAt: c.receipt?.at || null,
      };
      let row;
      if (!c.receipt && c.erpQueue)
        row = {
          state: "pending",
          why: "Queued for automatic ERP delivery.",
          action: "Check connector status",
        };
      else if (!c.receipt)
        row = {
          state: "waiting",
          why: "Released, not sent to the ERP yet.",
          action: "Send to the ERP",
        };
      else if (/^Simulation/.test(c.receipt.status || ""))
        row = {
          state: "waiting",
          why: "Simulation only. Delivery has not been verified.",
          action: "Send to the ERP",
        };
      else if (/failed/i.test(c.receipt.status || "")) {
        const unconfirmed = /unconfirmed/i.test(c.receipt.detail || "");
        row = unconfirmed
          ? {
              state: "unconfirmed",
              why: "The ERP may or may not have received it.",
              action: "Compare with the ERP before sending again",
            }
          : {
              state: "failed",
              why: c.receipt.detail || "The ERP did not accept it.",
              action: "Fix the listed rows, then send again",
            };
      } else if (c.readback?.count)
        row = {
          state: "differences",
          why: c.readback.count + " rows differ from what the ERP holds.",
          action: "Review the differences",
        };
      else if (c.receipt.status === "Gateway matched")
        row = { state: "ok", why: "The ERP holds the same data.", action: "" };
      else
        row = {
          state: "pending",
          why: "Sent, waiting for the ERP to answer.",
          action: "Wait or check the ERP",
        };
      if (row.state === "failed" && c.receipt?.at) {
        const wait = retryWait(failures);
        const left = Date.parse(c.receipt.at) + wait - now;
        if (left > 0) row.retryInSeconds = Math.ceil(left / 1000);
      }
      if (c.receipt?.at)
        row.ageHours = Math.round(minutes(c.receipt.at, now) / 60);
      return { ...base, ...row };
    });
}

const RANK = {
  unconfirmed: 0,
  failed: 1,
  differences: 2,
  waiting: 3,
  pending: 4,
  ok: 5,
};

/** Everything in one object for the screen: overall state, counts, and what needs attention first. */
export function syncSummary(s, live, now = Date.now()) {
  const feeds = feedHealth(live, now);
  const releases = releaseHealth(s, now).sort(
    (a, b) => RANK[a.state] - RANK[b.state],
  );
  const attention = releases.filter((r) => r.state !== "ok");
  const feedBad = feeds.filter(
    (f) => f.state === "failing" || f.state === "stale",
  );
  const overall =
    releases.some((r) => ["unconfirmed", "failed"].includes(r.state)) ||
    feeds.some((f) => f.state === "failing")
      ? "problem"
      : attention.length || feedBad.length
        ? "check"
        : "ok";
  return {
    overall,
    feeds,
    releases,
    attention,
    counts: { total: releases.length, ok: releases.length - attention.length },
  };
}
