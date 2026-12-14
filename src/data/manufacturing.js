import { buildSeed } from "./seed.js";
import { APPROVAL_ROUTE, CATEGORIES, packet } from "../lib/rules.js";
import { certificate } from "./pdf.js";
const pad = (n, len = 2) => String(n).padStart(len, "0");
const date = (m, d, y = 2026) => y + "-" + pad(m) + "-" + pad(d);
const at = (d) => d + "T15:00:00.000Z";
const price = (n) => Number(n.toFixed(2));
const priya = "Priya Raman",
  lee = "Lee Chen",
  marco = "Marco Silva",
  dana = "Dana Okafor";
const sample = "Synthetic manufacturing demo";
const vendors = [
  "Alder Junction",
  "Nacre Components",
  "Westlake Interconnect",
  "Sunfield Power",
  "Oakline Circuitry",
  "Marlin Logic",
  "Keystone Distribution",
  "Birchwell Devices",
  "Lumen Peak",
  "Halcyon Sourcing",
  "Cobalt Bay",
  "Parkway Magnetics",
  "Verdant Electronics",
  "Ivory Ridge",
  "Rook Industrial",
  "Emberpoint",
  "Twin Mesa Supply",
  "Granite Harbor",
  "Cedar Bridge",
  "Coral Strand",
];
const families = ["Atlas", "Beacon", "Cove", "Delta", "Elm", "Fjord"];
const parts = [
  ["Power IC", "Buck regulator", "U", 5.8],
  ["Connector", "Board socket", "J", 2.3],
  ["Passive", "Ceramic capacitor", "C", 0.12],
  ["Memory", "LPDDR module", "M", 18.4],
  ["Timing", "Clock generator", "Y", 4.6],
  ["Flash", "Boot flash", "F", 3.45],
  ["Microcontroller", "Supervisory controller", "MC", 7.6],
  ["Passive", "Sense resistor", "R", 0.18],
  ["Connector", "Service header", "P", 1.25],
  ["Power IC", "Load switch", "Q", 1.65],
];
export function buildManufacturing() {
  const s = structuredClone(buildSeed());
  // The demo writes its own declarations and supplier reviews for all 25 suppliers; drop the starter's small set.
  s.records = (s.records || []).filter((r) => r.type !== "Evidence" && r.type !== "Qualification");
  s.files = s.files.filter((f) => !String(f.id).startsWith("starter-"));
  s.demo = { id: "factory-1", asOf: "2026-12-13", ledger: [] };
  s.releaseStandards = ["RoHS", "REACH"];
  const audit = (day, user, action, target, detail) =>
    s.audit.push({
      id: "sim-log-" + s.audit.length,
      at: at(day),
      user,
      action,
      target,
      detail,
    });
  const item = (category, i) => {
    const id =
      CATEGORIES.find((x) => x.name === category).prefix +
      "-" +
      pad(8000 + i, 5);
    s.items.push({
      id,
      number: id,
      category,
      owner: priya,
      createdAt: at("2025-09-01"),
    });
    return id;
  };
  const rev = (
    itemId,
    description,
    cost,
    leadTimeWeeks,
    step = 0,
    eco = null,
  ) => {
    const id = "demo-" + itemId + "-" + step;
    const r = {
      id,
      itemId,
      rev: "ABCDE"[step],
      description,
      lifecycle: "Production",
      cost,
      uom: "ea",
      leadTimeWeeks,
      attrs: {},
      status: "Released",
      ecoId: eco?.id || null,
      releasedAt: eco?.releasedAt || at("2025-10-01"),
      releasedBy: lee,
    };
    s.revisions.push(r);
    return r;
  };
  const change = (id, step, title, m, d, draft = false) => {
    const end = date(m, d),
      start = date(m, d - 6 - step);
    const c = {
      id: "ECO-" + pad(100 + s.changes.length, 4),
      type: "ECO",
      title,
      reason: ["Supply", "Quality", "Performance", "Cost"][step - 1],
      priority: draft ? "High" : "Medium",
      status: draft ? "Draft" : "Released",
      description:
        title + ". Review qualification and inventory exposure for " + id + ".",
      disposition: "Use up existing stock",
      effectiveDate: draft ? "2027-03-15" : end,
      createdBy: priya,
      createdAt: at(draft ? "2026-12-10" : start),
      linked: [],
      affected: [
        { itemId: id, fromRev: "ABCD"[step - 1], toRev: "BCDE"[step - 1] },
      ],
      comments: [],
      approvals: [],
    };
    if (!draft) {
      c.releasedAt = at(end);
      c.approvals = APPROVAL_ROUTE.map((role, k) => ({
        role,
        decision: "Approved",
        by: [lee, marco, dana][k],
        at: at(date(m, d - 3 + k)),
        comment:
          sample +
          " · " +
          [
            "Design checked",
            "Use-up quantities reviewed",
            "Inspection accepted",
          ][k],
      }));
      audit(end, priya, "Released", c.id, title);
    }
    s.changes.push(c);
    return c;
  };
  vendors.forEach((name, i) =>
    s.suppliers.push({
      id: "sim-s" + i,
      name,
      type: "Distributor",
      country: ["Canada", "Malaysia", "Taiwan", "Germany", "Japan"][i % 5],
    }),
  );
  const sources = [];
  for (let i = 0; i < 480; i++) {
    const [category, label, ref, base] = parts[i % 10],
      id = item(category, i),
      supplier = s.suppliers[i % 25],
      family = families[Math.floor(i / 80)];
    const cost = price(base * (1 + ((i * 17) % 37) / 100)),
      lead = 4 + ((i * 7) % 23);
    const desc =
      label +
      " · " +
      family +
      " " +
      pad(Math.floor(i / 10) + 1) +
      "-" +
      (i % 20 < 10 ? "A" : "B");
    const r = rev(id, desc, cost, lead);
    let current = r;
    if (i >= 100 && i < 112) {
      const c = change(
        id,
        1,
        "Qualify second production site · " + id,
        1 + (i % 10),
        18,
      );
      r.status = "Superseded";
      current = rev(id, desc, cost, lead, 1, c);
      current.attrs = { site: "Site B" };
    }
    const lifecycle = i % 37 === 0 ? "EOL" : i % 31 === 0 ? "NRND" : "Active";
    const mp = {
      id: "sim-mp" + i,
      mfrId: s.manufacturers[i % s.manufacturers.length].id,
      mpn: "SIM-" + ref + "-" + pad(i, 4),
      lifecycle,
      ...(lifecycle === "EOL" ? { ltbDate: "2027-02-15" } : {}),
    };
    const offer = {
      id: "sim-v" + i,
      mfrPartId: mp.id,
      supplierId: supplier.id,
      unitPrice: cost,
      leadTimeWeeks: lead,
      moq: 20,
      pack: 10,
    };
    s.mfrParts.push(mp);
    s.aml.push({
      id: "sim-a" + i,
      itemId: id,
      mfrPartId: mp.id,
      preference: "Primary",
    });
    s.avl.push(offer);
    const qty = i % 10 === 2 ? 16 : i % 10 === 7 ? 8 : 1 + (i % 3);
    const due = i % 4 === 0 ? "2027-06-15" : "2027-02-08";
    s.stock[id] = {
      onHand: i % 5 === 0 ? 0 : (25 + ((i * 13) % 240)) * qty,
      safety: 5 * qty,
      onOrder: 40 * qty,
      deliveries: [{ line: "SIM-OPEN-" + i, date: due, qty: 40 * qty }],
    };
    sources.push({
      id,
      supplier,
      mp,
      offer,
      ref: ref + ((i % 20) + 1),
      qty,
      current,
    });
  }
  for (let i = 0; i < 24; i++) {
    const id = item("Card assembly", i),
      desc =
        families[Math.floor(i / 4)] +
        " " +
        ["compute", "storage", "network", "management"][i % 4] +
        " card";
    const batch = sources.slice(i * 20, i * 20 + 20);
    const last = i < 12 ? 4 : 3;
    for (let k = 0; k <= last; k++) {
      const c = k
        ? change(
            id,
            k,
            [
              "",
              "Increase decoupling",
              "Reinforce socket retention",
              "Add current sensing",
              "Reduce assembly cost",
            ][k] +
              " · " +
              desc,
            (k - 1) * 3 + 1 + (i % 3),
            14 + (i % 11),
            k === 4,
          )
        : null;
      const r = rev(id, desc, 22 - k, 4, k, c);
      if (k === 4) {
        r.status = "Pending";
        r.releasedAt = null;
        r.releasedBy = null;
      } else if (k < 3) r.status = "Superseded";
      batch.forEach((p, j) =>
        s.bomLines.push({
          id: "sim-l" + s.bomLines.length,
          parentRevId: r.id,
          childItemId: p.id,
          qty:
            p.qty +
            (j === 2 && k >= 1 ? 2 : 0) +
            (j === 1 && k >= 2 ? 1 : 0) +
            (j === 7 && k >= 3 ? 2 : 0) -
            (j === 7 && k === 4 ? 1 : 0),
          refDes: p.ref,
          find: (j + 1) * 10,
        }),
      );
    }
    s.buildPlan.push({
      itemId: id,
      qty: 55 + ((i * 23) % 160),
      date: date(3 + (i % 3), 4 + (i % 22), 2027),
    });
  }
  s.seq.eco = 200;
  for (const c of s.changes.slice(4))
    if (c.status === "Released") c.exportPacket = packet(s, c);
  // Two purchasing lines per supplier per month. Receipts reconcile to ending on-hand.
  for (let i = 0; i < 50; i++) {
    const { id, mp, supplier, offer } = sources[i];
    let opening = 60 + i * 3;
    for (let m = 1; m <= 12; m++) {
      const failure = (i % 25 === 7 && m >= 9) || (i * 7 + m) % 13 === 0;
      const received = 50 + 10 * ((i + 3 * m) % 12),
        used = Math.min(opening + received, 70 + 10 * ((m + i * 2) % 10));
      const closing = opening + received - used;
      const unit = price(
        offer.unitPrice * (1 + (12 - m) * ((i % 5) - 2) * 0.009),
      );
      const po = "SIM-PO-" + pad(m) + "-" + pad(i);
      const promised = date(m, 6),
        arrived = date(m, failure ? 11 : 5);
      s.demo.ledger.push({
        po,
        item: id,
        supplier: supplier.id,
        promised,
        arrived,
        opening,
        received,
        used,
        closing,
        unit,
      });
      s.priceHistory.push({
        id: po,
        itemId: id,
        mpn: mp.mpn,
        source: supplier.name,
        price: unit,
        lead: offer.leadTimeWeeks,
        available: received,
        asOf: arrived,
        origin: "purchase",
      });
      opening = closing;
    }
    s.stock[id].onHand = opening;
  }
  addEvidence(s, sources, audit);
  addQuality(s, sources, audit);
  s.changes.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  s.audit.sort((a, b) => b.at.localeCompare(a.at));
  return s;
}
function addEvidence(s, sources, audit) {
  for (let i = 0; i < 75; i++) {
    const { id: item, mp, supplier, current } = sources[i];
    for (const [k, standard] of ["RoHS", "REACH"].entries()) {
      const n = i * 2 + k,
        certificateId = "SIM-" + standard + "-" + pad(n, 3);
      const expired = i >= 20 && n % 9 === 0,
        pending = i >= 20 && n % 11 === 0;
      const result =
        i >= 20 && n % 17 === 0
          ? "Non-compliant"
          : pending
            ? "Unknown"
            : "Compliant";
      const due = expired
        ? "2026-11-25"
        : i >= 20 && n % 7 === 0
          ? "2026-12-22"
          : "2027-09-30";
      const issued = "2026-10-01",
        file = "sim-file-" + n;
      const doc = certificate([
        "Boxy    /    " + standard + "    /    TRAINING ONLY",
        "SYNTHETIC SAMPLE - NO LEGAL OR REGULATORY VALIDITY",
        "Reference    " + certificateId,
        "Supplier     " + supplier.name,
        "Product      " + item + "     Rev " + current.rev,
        "Manufacturer part     " + mp.mpn,
        "Issued    " + issued + "      Expires    " + due,
        "Reported result    " + result,
        "Illustrative review exercise. No substance testing has been performed.",
        "Do not use this document for purchasing, shipment or certification.",
      ]);
      s.files.push({
        id: file,
        name: certificateId + ".pdf",
        ownerId: current.id,
        ownerType: "revision",
        addedAt: at(issued),
        addedBy: marco,
        version: 1,
        ...doc,
      });
      const id = "EVID-S" + pad(n, 3);
      s.records.push({
        id,
        type: "Evidence",
        title: standard + " · " + mp.mpn,
        standard,
        certificate: certificateId,
        supplier: supplier.id,
        mp: mp.id,
        item,
        file,
        issued,
        due,
        result,
        owner: marco,
        by: pending ? marco : dana,
        at: at(issued),
        state: pending ? "In progress" : "Closed",
        ...(!pending ? { reviewedBy: dana, reviewedAt: at("2026-10-09") } : {}),
      });
      audit(
        pending ? issued : "2026-10-09",
        pending ? marco : dana,
        pending ? "Evidence submitted" : "Declaration reviewed",
        id,
        certificateId + " · " + result,
      );
    }
  }
  for (const [i, supplier] of s.suppliers.entries()) {
    const history = s.demo.ledger.filter((x) => x.supplier === supplier.id);
    const late = history.filter((x) => x.arrived > x.promised).length;
    const rating = 100 - 2 * late - (i % 6);
    const id = "QUAL-S" + pad(i);
    const result =
      rating < 84 ? "Rejected" : rating < 93 ? "Conditional" : "Approved";
    s.records.push({
      type: "Qualification",
      id,
      supplier: supplier.id,
      title: supplier.name + " · Annual review",
      rating,
      result,
      notes:
        late +
        " late receipts of " +
        history.length +
        ". " +
        (result === "Approved"
          ? "Maintain regular sampling."
          : "Require a recovery plan before new awards."),
      owner: marco,
      by: dana,
      reviewedBy: dana,
      reviewedAt: at("2026-12-12"),
      at: at("2026-12-12"),
      state: "Closed",
      due: i === 4 ? "2027-01-05" : "2027-12-12",
    });
    audit(
      "2026-12-12",
      dana,
      "Supplier qualification",
      id,
      result + " · " + rating,
    );
    for (let m = 1; m <= 12; m += 3) {
      const line = history.find((x) => x.arrived.slice(5, 7) === pad(m));
      s.records.push({
        type: "Request",
        id: "RFQ-S" + i + "-" + m,
        title: "Confirm lead time · " + line.po,
        item: line.item,
        supplier: supplier.id,
        owner: marco,
        by: marco,
        state: "Closed",
        due: line.promised,
        ack: line.arrived,
        response: "Confirmed shipment against " + line.po,
        at: at(line.arrived),
        notes: "Confirm supply for " + line.item,
      });
    }
  }
}
const cases = [
  [
    "Intermittent test contact",
    "Fixture drift",
    "Recalibrate contact fixture",
    "Verify fixture at shift start",
  ],
  [
    "Traceability mismatch",
    "Label template retained previous lot",
    "Reprint and reconcile lot labels",
    "Add barcode comparison before packing",
  ],
  [
    "Package damage",
    "Tray clearance exceeded",
    "Replace transport inserts",
    "Check tray fit on receipt",
  ],
  [
    "Incoming count mismatch",
    "Counter missed partial reels",
    "Reconcile sealed units",
    "Require second count for split reels",
  ],
  [
    "Inspection record missing",
    "Checklist revision out of date",
    "Repeat incoming review",
    "Lock obsolete forms",
  ],
];
function addQuality(s, sources, audit) {
  const types = ["CAPA", "Complaint", "Audit", "8D", "SCAR"];
  for (let group = 0; group < 10; group++) {
    const p = sources[group === 9 ? 7 : group * 4];
    const m = group + 1;
    const [fault, cause, fix, prevent] = cases[group % 5];
    const po = s.demo.ledger.find(
      (x) => x.item === p.id && x.arrived.slice(5, 7) === pad(m),
    );
    for (let t = 0; t < 5; t++) {
      const type = types[t],
        closed = group < 7,
        id = type + "-S" + pad(group + 1);
      const row = {
        id,
        type,
        lot: po.po,
        title: fault + " · " + po.po,
        item: p.id,
        supplier: p.supplier.id,
        owner: priya,
        by: closed ? dana : priya,
        at: at(date(m, 12)),
        state: closed ? "Closed" : "In progress",
        due: closed ? date(m, 28) : group === 7 ? "2026-12-08" : "2026-12-28",
        severity: group === 9 ? "Critical" : "Major",
        source: ["Line", "Field", "Audit", "Incoming", "Incoming"][t],
        team: priya + ", " + dana,
        contain: "Hold remaining units of " + po.po,
        notes: sample + " · Reference " + po.po + " · " + p.mp.mpn,
        cause,
        fix,
        prevent,
        verify: closed
          ? "Three successive lots passed inspection. No recurrence in 90 units."
          : "",
        ...(closed
          ? { reviewedAt: at(date(m, t === 0 ? 25 : 27)), reviewedBy: dana }
          : {}),
      };
      if (type === "CAPA") {
        Object.assign(row, {
          containment: row.contain,
          analysisMethod: "5 Whys",
          implemented: date(m, 17),
          checkDue: closed
            ? date(m, 24)
            : group === 7
              ? "2026-12-08"
              : "2026-12-28",
          effectiveness: closed
            ? "Effective"
            : group === 7
              ? "Ineffective"
              : "Pending",
          checkedOn: closed ? date(m, 24) : group === 7 ? "2026-12-08" : "",
        });
        if (group === 7)
          row.verify =
            "Repeat discrepancy in follow-up lot. Reopen corrective action.";
        if (group === 9) {
          row.implemented = "";
          row.fix = "";
          row.prevent = "";
        }
      } else row.linkedCapa = "CAPA-S" + pad(group + 1);
      if (type === "Audit")
        Object.assign(row, {
          auditDate: date(m, 12),
          scope: p.supplier.name + " · incoming acceptance",
          findings: fault + " on " + po.po,
        });
      if (type === "Complaint")
        Object.assign(row, {
          received: date(m, 12),
          customer: families[group % 6] + " integration lab",
          responseText: closed
            ? "Replacement accepted and containment lifted."
            : "Replacement pending verification.",
        });
      if (type === "8D")
        row.recognition = closed
          ? "Receiving team verified the updated control."
          : "";
      s.records.push(row);
      audit(
        date(m, 12),
        priya,
        "Investigation opened",
        id,
        fault + " · " + po.po,
      );
      if (type === "CAPA" && row.implemented)
        audit(row.implemented, priya, "Corrective action implemented", id, fix);
      if (type === "CAPA" && row.checkedOn)
        audit(
          row.checkedOn,
          priya,
          "Effectiveness · " + row.effectiveness,
          id,
          row.verify,
        );
      if (closed)
        audit(
          row.reviewedAt.slice(0, 10),
          dana,
          "Independent review",
          id,
          "Closed · " + row.verify,
        );
    }
  }
}
