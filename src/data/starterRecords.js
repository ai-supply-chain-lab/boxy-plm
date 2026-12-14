import { certificate } from "./pdf.js";

/**
 * Sample quality, compliance and supplier records for the starter workspace, so no screen opens empty.
 * Everything here is invented. The certificates are marked TRAINING ONLY and have no legal value.
 * The 14 declarations include a few deliberate problems (expired, awaiting review, non-compliant, missing)
 * so the compliance screens show what a gap looks like.
 */
const at = (d) => d + "T15:00:00.000Z";
const priya = "Priya Raman",
  marco = "Marco Silva",
  dana = "Dana Okafor";

export function addStarterRecords(s) {
  const audit = (day, user, action, target, detail) =>
    s.audit.push({ id: "sr" + s.audit.length, at: at(day), user, action, target, detail });
  const rev = (item) => s.revisions.find((r) => r.itemId === item && r.status === "Released") || s.revisions.find((r) => r.itemId === item);

  // ---- supplier declarations (RoHS and REACH) for the first 14 approved sources ----
  const sources = s.aml
    .map((a) => {
      const mp = s.mfrParts.find((m) => m.id === a.mfrPartId);
      const offer = s.avl.find((v) => v.mfrPartId === a.mfrPartId);
      return mp && offer && rev(a.itemId) ? { item: a.itemId, mp, supplier: s.suppliers.find((v) => v.id === offer.supplierId), current: rev(a.itemId) } : null;
    })
    .filter(Boolean)
    .slice(0, 14);
  sources.forEach((src, i) => {
    for (const standard of ["RoHS", "REACH"]) {
      if (standard === "REACH" && i >= 12) continue; // two parts have no REACH declaration yet: shown as Missing
      const expired = standard === "RoHS" && i === 3;
      const waiting = standard === "REACH" && i === 5;
      const failed = standard === "REACH" && i === 7;
      const result = failed ? "Non-compliant" : "Compliant";
      const due = expired ? "2026-11-25" : i === 9 && standard === "RoHS" ? "2026-12-28" : "2027-09-30";
      const ref = "DEMO-" + standard + "-" + String(i).padStart(2, "0");
      const fileId = "starter-" + ref;
      const doc = certificate([
        "Boxy    /    " + standard + "    /    TRAINING ONLY",
        "SYNTHETIC SAMPLE - NO LEGAL OR REGULATORY VALIDITY",
        "Reference    " + ref,
        "Supplier     " + src.supplier.name,
        "Product      " + src.item + "     Rev " + src.current.rev,
        "Manufacturer part     " + src.mp.mpn,
        "Issued    2026-10-01      Expires    " + due,
        "Reported result    " + result,
        "Illustrative sample. No substance testing has been performed.",
      ]);
      s.files.push({ id: fileId, name: ref + ".pdf", ownerId: src.current.id, ownerType: "revision", addedAt: at("2026-10-01"), addedBy: marco, version: 1, ...doc });
      s.records.push({
        id: "EVID-" + ref.slice(5),
        type: "Evidence",
        title: standard + " · " + src.mp.mpn,
        standard,
        certificate: ref,
        supplier: src.supplier.id,
        mp: src.mp.id,
        item: src.item,
        file: fileId,
        issued: "2026-10-01",
        due,
        result,
        owner: marco,
        by: waiting ? marco : dana,
        at: at("2026-10-01"),
        state: waiting ? "In progress" : "Closed",
        ...(!waiting ? { reviewedBy: dana, reviewedAt: at("2026-10-09") } : {}),
      });
    }
  });
  audit("2026-10-09", dana, "Declarations reviewed", "Compliance", "RoHS and REACH for " + sources.length + " approved sources");

  // ---- supplier ratings ----
  const ratings = [
    ["s1", 96, "Approved", "2027-12-12", "No late receipts. Maintain regular sampling."],
    ["s2", 95, "Approved", "2027-12-12", "One late receipt in twelve months. Maintain regular sampling."],
    ["s3", 90, "Conditional", "2027-01-05", "Packaging damage on one lot, see SCAR-0001. Review again after the fix."],
    ["s4", 92, "Conditional", "2027-06-30", "Two late receipts on long-lead parts. Ask for earlier order confirmations."],
    ["s5", 86, "Conditional", "2027-03-15", "Quote lead times often change after order. Confirm lead time in writing."],
  ];
  for (const [supplier, rating, result, due, notes] of ratings) {
    if (!s.suppliers.some((v) => v.id === supplier)) continue;
    const name = s.suppliers.find((v) => v.id === supplier).name;
    s.records.push({
      type: "Qualification",
      id: "QUAL-" + supplier.toUpperCase(),
      supplier,
      title: name + " · Annual review",
      rating,
      result,
      notes,
      owner: marco,
      by: dana,
      reviewedBy: dana,
      reviewedAt: at("2026-12-01"),
      at: at("2026-12-01"),
      state: "Closed",
      due,
    });
    audit("2026-12-01", dana, "Supplier qualification", name, result + " · " + rating);
  }

  // ---- closed quality records, so a finished investigation can be read end to end ----
  s.records.push(
    {
      id: "NCR-0002",
      type: "NCR",
      title: "Wrong reel label on a capacitor lot",
      item: "340-00501",
      supplier: "s4",
      owner: priya,
      by: dana,
      at: at("2026-09-14"),
      state: "Closed",
      due: "2026-09-28",
      severity: "Minor",
      source: "Incoming",
      description: "The label said 6.3 V; the parts were 10 V. Parts were fine, the label was wrong.",
      cause: "The supplier reused a label template from another lot.",
      fix: "Relabelled the lot and added a label check to receiving.",
      prevent: "Supplier now sends the label proof before shipping.",
      verify: "Three later lots arrived with correct labels.",
      reviewedBy: dana,
      reviewedAt: at("2026-09-30"),
    },
    {
      id: "CAPA-0002",
      type: "CAPA",
      title: "Label check added to capacitor receiving",
      item: "340-00501",
      supplier: "s4",
      linkedNcr: "NCR-0002",
      owner: priya,
      by: dana,
      at: at("2026-09-15"),
      state: "Closed",
      due: "2026-10-15",
      containment: "Held the lot in receiving and checked every reel.",
      analysisMethod: "5 Whys",
      cause: "No check compared the reel label with the purchase order.",
      fix: "Receiving now scans the label and compares it with the order.",
      prevent: "The supplier sends a label proof before each shipment.",
      implemented: "2026-09-20",
      checkDue: "2026-10-12",
      checkedOn: "2026-10-12",
      effectiveness: "Effective",
      verify: "Three successive lots passed the check. No recurrence in 600 reels.",
      reviewedBy: dana,
      reviewedAt: at("2026-10-14"),
    },
    {
      id: "COMP-0001",
      type: "Complaint",
      title: "Card ran hot in a customer lab",
      item: "200-00022",
      owner: priya,
      by: dana,
      at: at("2026-10-20"),
      state: "Closed",
      due: "2026-11-05",
      received: "2026-10-20",
      customer: "Beacon integration lab",
      description: "Fan connector was not fully seated at the customer.",
      cause: "The connector latch was easy to miss during assembly.",
      fix: "Added a seating check to the assembly instruction.",
      prevent: "Latch redesign is tracked in a change request.",
      verify: "The customer confirmed normal temperatures after reassembly.",
      responseText: "Replacement card sent and the assembly instruction corrected.",
      reviewedBy: dana,
      reviewedAt: at("2026-11-03"),
    },
    {
      id: "AUD-0001",
      type: "Audit",
      title: "Digi-Key incoming goods audit",
      supplier: "s2",
      owner: dana,
      by: dana,
      at: at("2026-12-05"),
      state: "Open",
      due: "2027-01-20",
      auditDate: "2027-01-20",
      scope: "Digi-Key · receiving and storage of moisture-sensitive parts",
      findings: "",
    },
  );
  audit("2026-10-14", dana, "Independent review", "CAPA-0002", "Closed · Effective");
  audit("2026-11-03", dana, "Independent review", "COMP-0001", "Closed");
}
