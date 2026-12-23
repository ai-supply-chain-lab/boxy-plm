// Two invented plants for the demo workspace, so the plant, manufacturing BOM and deviation screens open with something to read.
import { bomOf, currentRev } from "../lib/rules.js";

const at = (d) => d + "T15:00:00.000Z";
const CARD = "200-00022";

export function addPlantsDemo(s) {
  s.plants = [
    { id: "NORTH", name: "North plant", country: "Canada", main: true },
    { id: "SOUTH", name: "South plant", country: "Mexico" },
  ];
  const build = s.buildPlan.find((b) => b.itemId === CARD);
  build.lot = 11;
  build.sites = [{ plant: "SOUTH", qty: 80, date: "2027-07-12", lot: 12 }];
  // South holds about a third of the stock of the parts it uses.
  // Read through a copy: rules.js remembers lookups per state object, and the seed is still being built.
  const read = { ...s };
  const rev = currentRev(read, CARD);
  const share = {};
  for (const l of bomOf(read, rev.id)) {
    const st = s.stock[l.childItemId];
    if (st) share[l.childItemId] = { onHand: Math.floor(st.onHand / 3), onOrder: st.deliveries ? 0 : Math.floor(st.onOrder / 3), safety: 0 };
  }
  s.plantStock = { SOUTH: share };
  const eng = bomOf(read, rev.id);
  s.mboms = [
    {
      id: "MBOM-101", seq: 101, itemId: CARD, plant: "SOUTH", revId: rev.id, version: 1, status: "Released",
      stamp: JSON.stringify(eng.map((l) => [l.childItemId, l.qty]).sort((a, b) => a[0].localeCompare(b[0]))),
      lines: eng
        .filter((l) => l.childItemId !== "600-00003" && l.qty > 0)
        .map((l, i) => ({
          id: "ml101-" + (i + 1),
          childItemId: l.childItemId,
          qty: l.childItemId === "510-00090" ? 2 : l.qty,
          refDes: l.refDes,
          step: /^(510|330)/.test(l.childItemId) ? "Final assembly" : "Board assembly",
          scrapPct: l.childItemId.startsWith("340") ? 2 : 0,
        })),
      reasons: {
        "600-00003": "Loaded at the test station, so the line does not issue it.",
        "510-00090": "South fits a second pad set after test, because the first one is removed for inspection.",
      },
      by: "Priya Raman", byId: "u1", at: at("2026-11-10"), releasedBy: "Lee Chen", releasedAt: at("2026-11-12"),
    },
  ];
  const signed = (role, by, signerId, day) => ({ role, decision: "Approved", by, signerId, at: at(day), comment: "" });
  s.deviations = [
    {
      id: "DEV-102", type: "Deviation", title: "Use the 800G cage while the 400G cage is short", item: "330-00401", plant: "NORTH", substitute: "330-00405",
      qty: 200, from: "2026-12-14", to: "2027-05-31", lots: "", reason: "The 400G cage is being wound down by its maker and stock will not cover the May builds.",
      containment: "Label each card built with the 800G cage and test every port.", change: "", status: "In Review",
      approvals: [{ role: "Engineering", decision: null }, { role: "Quality", decision: null }], uses: [], by: "Marco Silva", byId: "u3", at: at("2026-12-11"),
    },
    {
      id: "WVR-103", type: "Waiver", title: "Accept brackets with light surface marks", item: "510-00080", plant: "SOUTH", substitute: "",
      qty: 40, from: "2026-12-01", to: "2027-08-31", lots: "Bracket lot B-2611", reason: "Marks are cosmetic and hidden once the card is installed.",
      containment: "Keep the lot apart and use it only on this card.", change: "", status: "Approved",
      approvals: [signed("Engineering", "Lee Chen", "u2", "2026-12-02"), signed("Quality", "Dana Okafor", "u4", "2026-12-03")],
      uses: [{ qty: 15, lot: "10", by: "Marco Silva", at: at("2026-12-09") }], by: "Priya Raman", byId: "u1", at: at("2026-12-01"),
    },
  ];
}
