// Invented build history for the Traceability screen: 16 Ember cards from three work orders, two
// workstations, two lots of memory and two warranty claims that point at the same lot. It is written
// through the same actions a person uses, so the sample obeys the rules of the app.
import { findUnit, traceOps } from "../lib/traceability.js";

const CARD = "200-00031", STATION = "100-00011";
const ASIC = "300-00090", MEMORY = "310-00201", VRM = "320-00310";

export function addTraceSamples(state) {
  // Work on a copy, so nothing that rules.js remembers about it can go stale in the caller's state.
  const s = { ...state, seq: { ...state.seq } };
  const planner = s.users.find((u) => u.approvalRole === "Supply Chain"), quality = s.users.find((u) => u.approvalRole === "Quality");
  const act = (user, day, kind, fields, id) =>
    traceOps(s, user, { kind, id, fields }, (m) => { throw Error("Sample data: " + m); }, () => {}, { at: () => day + "T15:00:00.000Z", today: () => day });

  // The parts worth following on this card. The rest stays untracked until someone decides otherwise.
  const parents = [CARD, STATION].map((id) => s.revisions.filter((r) => r.itemId === id).at(-1).id);
  for (const l of s.bomLines.filter((x) => parents.includes(x.parentRevId)))
    if (![ASIC, MEMORY, VRM, CARD].includes(l.childItemId)) (s.traceRules ??= {})[l.childItemId] = "none";

  const lot = (item, lotNo, qty, received, supplierId, mpn, dateCode) => act(planner, received, "lotReceive", { item, lotNo, qty, received, supplierId, mpn, dateCode });
  const asic = lot(ASIC, "EM-C-0412", 60, "2026-05-28", "s1", "NBP-EM-FCBGA-C", "2619");
  const vrm = lot(VRM, "CV-2620-7", 100, "2026-06-02", "s5", "CVP-8812Q", "2620");
  const good = lot(MEMORY, "SG6-2624-A", 100, "2026-06-08", "s1", "SG6-16G-X16-160", "2624");
  const bad = lot(MEMORY, "SG6-2631-B", 150, "2026-08-03", "s3", "SG6-16G-X16-160", "2631");

  const serial = (n) => "EMB-26-" + String(n).padStart(4, "0");
  const cards = (from, to, builtOn, workOrder, memory) =>
    act(planner, builtOn, "buildRecord", {
      item: CARD, rev: "D", builtOn, workOrder,
      serials: Array.from({ length: to - from + 1 }, (_, i) => serial(from + i)),
      parts: [{ itemId: ASIC, qty: 2, lotId: asic }, { itemId: VRM, qty: 2, lotId: vrm }, ...memory.map(([lotId, qty]) => ({ itemId: MEMORY, qty, lotId }))],
    });
  cards(1, 6, "2026-06-15", "WO-2601", [[good, 12]]);
  cards(7, 7, "2026-08-17", "WO-2602", [[good, 4], [bad, 8]]); // one reel ran out part way through the card
  cards(8, 10, "2026-08-17", "WO-2602", [[bad, 12]]);
  cards(11, 15, "2026-09-21", "WO-2603", [[bad, 12]]);
  cards(16, 16, "2026-09-21", "WO-2603", []); // nobody wrote down which memory went in

  const station = (name, from, builtOn, workOrder) => act(planner, builtOn, "buildRecord", { item: STATION, rev: "C", builtOn, workOrder, serials: [name], children: { [CARD]: [0, 1, 2, 3].map((i) => serial(from + i)) } });
  station("WSE-26-001", 1, "2026-07-06", "WO-2611");
  station("WSE-26-002", 7, "2026-09-28", "WO-2612");

  const ship = (item, serials, customer, date) => act(planner, date, "unitShip", { unitIds: serials.map((x) => findUnit(s, item, x).id), customer, date, months: 24 });
  ship(STATION, ["WSE-26-001"], "Larkspur Labs", "2026-07-13");
  ship(STATION, ["WSE-26-002"], "Tidewater Analytics", "2026-10-05");
  ship(CARD, [5, 6].map(serial), "Fernhill Robotics", "2026-07-20");
  ship(CARD, [11, 12, 16].map(serial), "Fernhill Robotics", "2026-10-12");

  const claim = (item, name, date, fault) => act(quality, date, "claimOpen", { unitId: findUnit(s, item, name).id, date, fault });
  claim(CARD, serial(11), "2026-11-19", "Memory errors after two hours under load.");
  claim(STATION, "WSE-26-002", "2026-12-07", "Card in slot 2 stops answering. Log shows memory errors.");
  const { traceRules, traceLots, builtUnits, warrantyClaims } = s;
  Object.assign(state, { traceRules, traceLots, builtUnits, warrantyClaims });
  state.seq.trace = s.seq.trace;
}
