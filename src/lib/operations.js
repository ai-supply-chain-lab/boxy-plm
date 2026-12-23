import {
  validateReview,
  blockers,
  standardPolicy,
  executive,
} from "./readiness.js";
import { workflow, qualityCheck } from "./flow.js";
import { edgeOps, EDGE_KINDS } from "./edge.js";
import { fieldOps, FIELD_KINDS } from "./fields.js";
import { flowOps, FLOW_KINDS } from "./workflows.js";
import { partsOps, keepNotices, PARTS_KINDS } from "./partsData.js";
import { cadOps, CAD_KINDS } from "./cad.js";
import { traceOps, TRACE_KINDS } from "./traceability.js";
import { siteProblems } from "./plants.js";
import { plantOps, PLANT_KINDS } from "./plantOps.js";
import { mbomOps, MBOM_KINDS } from "./mbomOps.js";
import { deviationOps, DEVIATION_KINDS } from "./deviationOps.js";
import { followOps, FOLLOW_KINDS, remember } from "./followup.js";
import { financeState } from "./finance.js";
import { guardAccess, can } from "./access.js";
import { importFeed, validDate, comparePacket } from "./exchange.js";
import { supplyPosition, isPurchased, currentRev } from "./rules.js";
import {
  checkTree,
  REV_SCHEMES,
  changeById,
  pendingRev,
  amlOf,
  avlOf,
  APPROVAL_ROUTE,
  packet,
  canEdit,
  revById,
  bomOf,
} from "./rules.js";
export function operations(s, u, p, fail, log, handlers) {
  const { kind, id, fields: f = {} } = p;
  const c = changeById(s, id),
    rec = (s.records ??= []).find((x) => x.id === id);
  const edit = () => {
    if (!canEdit(u)) fail("Switch to an engineer or administrator.");
  };
  let result;
  if (EDGE_KINDS.includes(kind)) return edgeOps(s, u, p, fail, log, handlers);
  if (FIELD_KINDS.includes(kind)) return fieldOps(s, u, p, fail, log);
  if (FLOW_KINDS.includes(kind)) return flowOps(s, u, p, fail, log);
  if (CAD_KINDS.includes(kind)) return cadOps(s, u, p, fail, log, handlers);
  if (TRACE_KINDS.includes(kind)) return traceOps(s, u, p, fail, log);
  if (FOLLOW_KINDS.includes(kind))
    return followOps(s, u, p, fail, log, handlers);
  if (PARTS_KINDS.includes(kind)) return partsOps(s, u, p, fail, log, handlers);
  if (PLANT_KINDS.includes(kind)) return plantOps(s, u, p, fail, log);
  if (MBOM_KINDS.includes(kind)) return mbomOps(s, u, p, fail, log);
  if (DEVIATION_KINDS.includes(kind)) return deviationOps(s, u, p, fail, log);
  switch (kind) {
    case "releaseStandards":
      return standardPolicy(s, u, f, fail, log);
    case "saveRoute":
    case "moveRoute":
    case "deleteRoute":
    case "delegate":
    case "estimate":
      return workflow(s, u, p, fail, log);
    case "revisionScheme":
      if (u.role !== "Admin") fail("Only an Admin sets the revision letters.");
      if (!REV_SCHEMES[f.scheme]) fail("Choose a revision scheme.");
      s.revisionScheme = f.scheme;
      log(s, u, "Revision letters set", "revisions", REV_SCHEMES[f.scheme].label);
      return;
    case "feed":
      importFeed(s, u, f, fail, log);
      return keepNotices(s);
    case "readback": {
      if (!can(s, u, "erpSend")) fail("ERP handoff permission required.");
      if (
        c?.status !== "Released" ||
        c.type !== "ECO" ||
        (!canEdit(u) && u.approvalRole !== "Supply Chain")
      )
        fail("Choose a released ECO as an engineer or planner.");
      if (f.order !== c.id || !Array.isArray(f.items))
        fail("Choose a JSON export for " + c.id);
      const errors = comparePacket(c.exportPacket || packet(s, c), f);
      c.readback = {
        by: u.name,
        at: new Date().toISOString(),
        differences: errors.slice(0, 100),
        count: errors.length,
      };
      log(s, u, "ERP file comparison", id, errors.length + " differences");
      return;
    }
    case "snapshot": {
      const pos = s.items
        .filter((x) => isPurchased(s, x.id))
        .map((x) => ({
          ...supplyPosition(s, x.id),
          cost: currentRev(s, x.id).cost,
        }))
        .filter((x) => x.gross);
      (s.snapshots ??= []).unshift({
        at: new Date().toISOString(),
        name: u.name,
        executive: executive(s, pos),
        short: pos.filter((x) => x.net).length,
        spend: pos.reduce(
          (sum, x) => sum + x.buy * (x.offer?.unitPrice ?? x.cost),
          0,
        ),
      });
      break;
    }
    case "schedule": {
      const b = s.buildPlan.find((b) => b.itemId === id);
      if (
        !b ||
        !validDate(f.date) ||
        !s.revisions.some(
          (r) =>
            r.itemId === id &&
            r.releasedAt &&
            (r.effective || r.releasedAt.slice(0, 10)) <= f.date,
        )
      )
        fail("Choose a date within released revision history.");
      b.date = f.date;
      break;
    }
    case "terms": {
      const v = amlOf(s, id)
        .flatMap((x) => avlOf(s, x.part.id))
        .find((v) => v.id === f.offer);
      if (
        !v ||
        !Number.isSafeInteger(+f.pack) ||
        +f.pack < 1 ||
        (f.eta && !validDate(f.eta))
      )
        fail("Choose a supplier and positive pack size.");
      s.avl.find((x) => x.id === v.id).pack = +f.pack;
      s.stock[id] = {
        onHand: 0,
        onOrder: 0,
        ...s.stock[id],
        eta: f.eta,
        offer: f.offer,
      };
      break;
    }
    case "recall":
      edit();
      if (!["In Review", "Approved"].includes(c.status))
        fail("No active review.");
      remember(c);
      c.approvals = [];
      c.status = "Draft";
      break;
    case "route":
      edit();
      if (c.status !== "Draft" || !APPROVAL_ROUTE.includes(f.first))
        fail("Choose a reviewer for a draft.");
      c.first = f.first;
      c.due = f.due;
      break;
    case "reopen": {
      if (
        !rec ||
        rec.state !== "Closed" ||
        ![
          "NCR",
          "CAPA",
          "SCAR",
          "Audit",
          "Complaint",
          "Training",
          "8D",
          "Evidence",
          "Qualification",
        ].includes(rec.type) ||
        !f.reason?.trim()
      )
        fail("Choose a closed record and provide a reason.");
      if (u.approvalRole !== "Quality" && u.role !== "Admin")
        fail("Quality or Admin required to reopen.");
      Object.assign(rec, {
        state: "In progress",
        reviewedBy: null,
        reviewedAt: null,
        ...(rec.type === "CAPA"
          ? { effectiveness: "Pending", checkedOn: "", verify: "" }
          : {}),
        reopenReason: f.reason,
        by: u.name,
        at: new Date().toISOString(),
      });
      break;
    }
    case "record": {
      const attachment = s.files.find((x) => x.id === f.file);
      if (attachment?.ownerType === "supplier" && !can(s, u, "supplierDocs"))
        fail("Declaration review permission required.");
      if (
        f.type === "Evidence" &&
        attachment?.ownerType === "supplier" &&
        (attachment.item !== f.item || attachment.supplier !== f.supplier)
      )
        fail("The declaration belongs to a different supplier or part.");
      qualityCheck(s, rec, f, fail);
      validateReview(s, rec, f, u, fail);
      if (
        ![
          "NCR",
          "CAPA",
          "8D",
          "SCAR",
          "Audit",
          "Complaint",
          "Training",
          "Evidence",
          "Qualification",
          "Request",
          "Build",
          "Note",
          "Task",
          "Variant",
        ].includes(f.type) ||
        !f.title?.trim()
      )
        fail("Enter a record title.");
      if (f.type === "Qualification" && !(+f.rating >= 0 && +f.rating <= 100))
        fail("Score must be between 0 and 100.");
      if (
        f.type === "Evidence" &&
        !amlOf(s, f.item).some((a) => a.part.id === f.mp)
      )
        fail("Select an approved manufacturer part.");
      if (
        f.type === "Training" &&
        (!s.files.some(
          (x) =>
            x.id === f.file &&
            x.data &&
            x.ownerType === "revision" &&
            (!x.supersededBy || rec?.file === x.id),
        ) ||
          !s.users.some((x) => x.name === f.owner) ||
          !validDate(f.due) ||
          !currentRev(s, f.item))
      )
        fail(
          "Choose an item, trainee, due date and uploaded revision document.",
        );
      if (f.type === "Variant" && f.original === f.replacement)
        fail("Select a different replacement.");
      if (rec && rec.type !== f.type) fail("Wrong record.");
      if (
        f.state === "Closed" &&
        ["CAPA", "8D", "NCR", "SCAR", "Audit", "Complaint"].includes(f.type) &&
        (!f.verify || !f.cause || !f.fix)
      )
        fail("Provide root cause, corrective action and verification first.");
      if (
        f.type === "Build" &&
        f.state === "Ready" &&
        (!f.material || !f.test || !f.drawing)
      )
        fail("Complete all readiness gates first.");
      let review = {};
      if (
        [
          "NCR",
          "CAPA",
          "SCAR",
          "Audit",
          "Complaint",
          "Training",
          "8D",
          "Evidence",
          "Qualification",
        ].includes(f.type)
      ) {
        if (rec?.state === "Closed")
          fail("Reopen this record with a reason first.");
        if (f.state === "Closed") {
          if (!rec) fail("Save an open investigation before closure.");
          if (u.approvalRole !== "Quality" && u.role !== "Admin")
            fail("Quality or Admin approval required.");
          if (rec.by === u.name)
            fail("An independent reviewer must close the record.");
          if (
            (f.type !== "Qualification" && !rec.item) ||
            !rec.owner ||
            !validDate(rec.due)
          )
            fail("Save the affected item, owner and date first.");
          if (f.type === "Training") {
            if (
              !validDate(rec.completion) ||
              rec.completion > new Date().toLocaleDateString("sv-SE") ||
              !rec.verify?.trim() ||
              u.name === rec.owner
            )
              fail(
                "Save completion and assessment, then have independent Quality or Admin review.",
              );
          } else if (f.type === "Evidence") {
            if (
              !rec.certificate?.trim() ||
              !rec.standard ||
              !rec.result ||
              !s.files.some((x) => x.id === rec.file && x.data)
            )
              fail(
                "Save the certificate reference and actual evidence file before sign-off.",
              );
          } else if (
            f.type !== "Qualification" &&
            (!rec.cause?.trim() ||
              !rec.fix?.trim() ||
              !rec.verify?.trim() ||
              (f.type === "CAPA" && !rec.prevent?.trim()))
          )
            fail(
              "Save the investigation, actions and effectiveness check first. CAPA needs a preventive action.",
            );
          for (const k of new Set([...Object.keys(rec), ...Object.keys(f)]))
            if (
              k !== "state" &&
              JSON.stringify(rec[k]) !== JSON.stringify(f[k])
            )
              fail(
                "Save edits before independent review. Only change status to Closed when signing.",
              );
          review = { reviewedBy: u.name, reviewedAt: new Date().toISOString() };
        } else review = { reviewedBy: null, reviewedAt: null };
      }
      if (f.type === "Request" && rec?.response && f.supplier !== rec.supplier)
        fail("Create a separate request for another supplier.");
      const row = {
        ...f,
        ...review,
        id: rec?.id || f.type + "-" + ++s.seq.misc,
        by: u.name,
        at: new Date().toISOString(),
        ecr: rec?.ecr,
      };
      if (
        rec &&
        s.fileGrants?.[rec.id] &&
        (row.state === "Closed" ||
          row.item !== rec.item ||
          row.supplier !== rec.supplier)
      )
        delete s.fileGrants[rec.id];
      if (rec) Object.assign(rec, row);
      else s.records.unshift(row);
      result = row.id;
      break;
    }
    case "escalate":
      if (!rec?.item || rec.ecr)
        fail("Choose an item or open the existing change.");
      result = rec.ecr = handlers.createChange(s, u, {
        type: "ECR",
        title: rec.id + " · " + rec.title,
        description: [rec.cause, rec.fix, rec.verify]
          .filter(Boolean)
          .join(" / "),
        reason: "Quality",
        priority: "High",
        affectedItemIds: [rec.item],
      });
      break;
    case "receipt":
      if (c?.status !== "Released" || c.type !== "ECO")
        fail("Release the order first.");
      if (!canEdit(u) && u.approvalRole !== "Supply Chain")
        fail("Planner or engineer required.");
      if (c.receipt) (c.transferHistory ??= []).unshift(c.receipt);
      c.receipt = {
        at: new Date().toISOString(),
        by: u.name,
        status: f.status,
        detail: f.detail,
        ...(Array.isArray(f.steps) && f.steps.length
          ? { steps: f.steps.slice(0, 300).map((x) => String(x).slice(0, 300)) }
          : {}),
      };
      break;
    default:
      fail("Unknown operation.");
  }
  log(s, u, kind, id || result, JSON.stringify(f));
  return result;
}
import { outstanding } from "./controls.js";
export function guard(s, user, name, p, fail) {
  if (name === "setUser") return;
  if (
    name === "control" &&
    p.kind === "assign" &&
    p.fields?.type === "Requirement" &&
    p.fields.owner === user.id
  )
    fail("Select an independent tester.");
  if (
    name === "setStock" ||
    name === "setBuildQty" ||
    (name === "operation" && ["schedule", "terms"].includes(p.kind))
  ) {
    if (user?.role !== "Admin" && user?.approvalRole !== "Supply Chain")
      fail("Supply Chain or Admin required.");
  }
  if (
    name === "cancelChange" &&
    s.controls?.some((x) => x.change === p.changeId)
  ) {
    for (const row of s.controls.filter((x) => x.change === p.changeId)) {
      row.cancelledChange = row.change;
      row.change = "";
    }
  }
  if (
    name === "setStock" &&
    "onOrder" in p.patch &&
    s.stock[p.itemId]?.deliveries
  )
    fail("Use the receipt schedule to update open orders.");
  if (
    name === "removeFile" &&
    s.files.some((f) => f.id === p.fileId && f.ownerType === "supplier")
  )
    fail("Retain submitted supplier evidence.");
  if (name === "removeFile" && s.records?.some((x) => x.file === p.fileId))
    fail("This file is referenced by evidence or review notes.");

  if (!user || user.role === "Viewer") fail("Read-only role.");
  guardAccess(s, user, name, p, fail);
  if (name === "releaseChange") {
    const eco = changeById(s, p.changeId);
    const gaps = blockers(s, eco);
    if (gaps.length)
      fail(
        "Release blocked by supplier declarations: " +
          gaps
            .slice(0, 3)
            .map((x) => x.slice(1).join(" · "))
            .join(", "),
      );
    const money = eco?.type === "ECO" && financeState(s, eco);
    if (money && !money.valid)
      fail("Release blocked by the financial gate. " + money.reason);
  }
  if (["submitChange", "releaseChange"].includes(name)) {
    const c = changeById(s, p.changeId);
    const sites = siteProblems(s, c);
    if (sites.length) fail("Fix the plant dates first: " + sites.join(" "));
    const pending = outstanding(s, p.changeId);
    if (pending.length)
      fail(
        "Complete release gates first: " +
          pending.map((r) => r.id + " " + r.title).join(", "),
      );
    if (
      s.files.some(
        (f) =>
          f.lock &&
          s.revisions.some((r) => r.id === f.ownerId && r.ecoId === p.changeId),
      )
    )
      fail("Check in all files before submission.");
    if (c?.type === "ECO")
      for (const a of c.affected) {
        const r = pendingRev(s, a.itemId);
        if (r) checkTree(s, r, fail);
      }
  }
  if (
    [
      "addAml",
      "removeAml",
      "addAvl",
      "removeAvl",
      "setMfrPartLifecycle",
    ].includes(name)
  ) {
    const mp = p.mfrPartId || s.avl.find((x) => x.id === p.avlId)?.mfrPartId;
    const part =
      p.itemId ||
      s.aml.find((a) => a.id === p.amlId || a.mfrPartId === mp)?.itemId;
    const rev = pendingRev(s, part);
    if (rev && changeById(s, rev.ecoId)?.status !== "Draft")
      fail("Source list is frozen for review.");
  }
  if (name === "decide") {
    const c = changeById(s, p.changeId);
    if (
      c.first &&
      c.first !== p.role &&
      !c.approvals.find((x) => x.role === c.first)?.decision
    )
      fail(c.first + " must review first.");
    if (!["Approved", "Rejected"].includes(p.decision))
      fail("Invalid decision");
  }
  if (name === "removeFile" || name === "attachFile") {
    const file =
      name === "removeFile" ? s.files.find((x) => x.id === p.fileId) : p;
    if (
      file?.ownerType === "change" &&
      changeById(s, file.ownerId)?.status !== "Draft"
    )
      fail("Change files are locked after submission.");
  }
  if (
    name === "addAvl" &&
    (!(+p.moq > 0) || +p.unitPrice < 0 || +p.leadTimeWeeks < 0)
  )
    fail("Check minimum, price and lead time.");
}
