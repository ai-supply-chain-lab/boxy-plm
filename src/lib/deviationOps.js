// Actions on deviations and waivers: draft, submit, sign, record use, close.
import { validDate } from "./exchange.js";
import { canApproveAs, canEdit, currentRev, itemById, releasedRev } from "./rules.js";
import { visible } from "./access.js";
import { plantById } from "./plants.js";
import { DEVIATION_TYPES, DEVIATION_ROUTE, deviationState, remainingOf, today } from "./deviations.js";

export const DEVIATION_KINDS = ["deviationSave", "deviationSubmit", "deviationDecide", "deviationUse", "deviationClose"];

export function deviationOps(s, u, { kind, id, fields: f = {} }, fail, log) {
  const now = new Date().toISOString();
  const text = (v, max = 1000) => String(v || "").trim().slice(0, max);
  const d = id && s.deviations?.find((x) => x.id === id);
  if (id && !d) fail("Deviation not found.");
  if (d && !visible(s, u, d.item)) fail("This product is restricted.");

  if (kind === "deviationSave") {
    if (d && d.status !== "Draft") fail("Only a draft can be edited.");
    if (d && d.byId !== u.id && u.role !== "Admin") fail("Only the author or an Admin can edit this draft.");
    const row = {
      type: f.type,
      title: text(f.title, 160),
      item: f.item,
      plant: f.plant,
      substitute: f.type === "Deviation" ? f.substitute || "" : "",
      qty: Number(f.qty),
      from: f.from,
      to: f.to,
      lots: text(f.lots, 200),
      reason: text(f.reason),
      containment: text(f.containment),
      change: f.change || "",
    };
    if (!DEVIATION_TYPES.includes(row.type)) fail("Choose Deviation or Waiver.");
    if (!row.title || !row.reason) fail("Enter a title and the reason.");
    if (!itemById(s, row.item) || !visible(s, u, row.item)) fail("Choose the part.");
    if (!plantById(s, row.plant)) fail("Choose the plant.");
    if (!Number.isSafeInteger(row.qty) || row.qty <= 0) fail("Set a limit: a whole number of units above zero.");
    if (!validDate(row.from) || !validDate(row.to) || row.to < row.from) fail("Enter a start date and an end date after it.");
    if (row.type === "Waiver" && !row.lots) fail("List the lots or serial numbers this waiver accepts.");
    if (row.substitute) {
      const alt = releasedRev(s, row.substitute);
      if (row.substitute === row.item || !visible(s, u, row.substitute)) fail("Choose a different part as the substitute.");
      if (!alt) fail(`${row.substitute} has no released revision, so it cannot be used, even for a short time.`);
      if (alt.lifecycle === "Obsolete") fail(`${row.substitute} is obsolete.`);
      if (alt.uom !== currentRev(s, row.item)?.uom) fail("The substitute is counted in a different unit.");
    }
    if (row.change && !s.changes.some((c) => c.id === row.change)) fail("Choose an existing change for the permanent fix.");
    if (d) {
      Object.assign(d, row);
      log(s, u, d.type + " edited", d.id, d.title);
      return d.id;
    }
    s.seq.misc += 1;
    const made = { id: (row.type === "Waiver" ? "WVR-" : "DEV-") + s.seq.misc, ...row, status: "Draft", approvals: [], uses: [], by: u.name, byId: u.id, at: now };
    (s.deviations ??= []).unshift(made);
    log(s, u, made.type + " created", made.id, made.title);
    return made.id;
  }
  if (!d) fail("Choose a deviation or waiver.");
  if (kind === "deviationSubmit") {
    if (d.status !== "Draft") fail("Only a draft can be submitted.");
    if (d.byId !== u.id && !canEdit(u)) fail("The author, an Engineer or an Admin submits it.");
    if (d.to < today()) fail("The end date has passed. Update it first.");
    d.status = "In Review";
    d.approvals = DEVIATION_ROUTE.map((role) => ({ role, decision: null }));
    log(s, u, d.type + " submitted", d.id, DEVIATION_ROUTE.join(", "));
  } else if (kind === "deviationDecide") {
    if (d.status !== "In Review") fail("This is not waiting for approval.");
    const step = d.approvals.find((a) => a.role === f.role) || fail("Choose an approval step.");
    if (step.decision) fail(`${f.role} already signed.`);
    if (!canApproveAs(u, f.role)) fail(`Only the ${f.role} approver or an Admin can sign this step.`);
    if (d.byId === u.id) fail("The author cannot approve their own request.");
    if (d.approvals.some((a) => a.signerId === u.id)) fail("A different person must sign each step.");
    if (!["Approved", "Rejected"].includes(f.decision)) fail("Choose Approve or Reject.");
    const comment = text(f.comment);
    if (f.decision === "Rejected" && !comment) fail("Say why, so the author knows what to fix.");
    Object.assign(step, { decision: f.decision, by: u.name, signerId: u.id, at: now, comment });
    if (f.decision === "Rejected") d.status = "Rejected";
    else if (d.approvals.every((a) => a.decision === "Approved")) d.status = "Approved";
    log(s, u, d.type + " " + f.decision.toLowerCase(), d.id, f.role + (comment ? ": " + comment : ""));
  } else if (kind === "deviationUse") {
    const state = deviationState(d);
    if (state !== "Active") fail(`This ${d.type.toLowerCase()} is ${state.toLowerCase()}, so units cannot be recorded against it.`);
    const qty = Number(f.qty);
    if (!Number.isSafeInteger(qty) || qty <= 0) fail("Enter a whole number of units above zero.");
    if (qty > remainingOf(d)) fail(`Only ${remainingOf(d)} of ${d.qty} units are left. Raise a new request for more.`);
    d.uses.push({ qty, lot: text(f.lot, 80), by: u.name, at: now });
    log(s, u, d.type + " used", d.id, qty + " units" + (f.lot ? ", lot " + text(f.lot, 80) : ""));
  } else if (kind === "deviationClose") {
    if (["Closed", "Rejected"].includes(d.status)) fail("This is already finished.");
    if (d.byId !== u.id && u.role !== "Admin" && u.approvalRole !== "Quality") fail("The author, Quality or an Admin closes it.");
    const note = text(f.note);
    if (!note) fail("Say why it is being closed.");
    Object.assign(d, { status: "Closed", closedBy: u.name, closedAt: now, closeNote: note });
    log(s, u, d.type + " closed", d.id, note);
  } else fail("Unknown deviation action.");
  return d.id;
}
