// Invented parts data for the demo and for the stand-in provider. No real part, notice,
// tariff rate or footprint is described here. Risky answers are given only to made-up makers.
import { categoryOf, isPurchased, supplyPosition } from "../lib/rules.js";

export const SAMPLE_SOURCE = "Sample data";
const ISO = { USA: "US", Taiwan: "TW", "South Korea": "KR", Japan: "JP", Germany: "DE", Netherlands: "NL", Mexico: "MX" };
const HTS = { ASIC: "8542310000", Memory: "8542320000", "Power IC": "8542390000", Connector: "8536690000", Passive: "8532240000", Timing: "8541600000", Flash: "8542320000", Microcontroller: "8542310000", PCB: "8534000000", Mechanical: "8473300000", Chassis: "8473300000" };
const KG = { ASIC: 18, Memory: 1.6, "Power IC": 0.12, Connector: 0.2, Passive: 0.0004, Timing: 0.05, Flash: 0.3, Microcontroller: 0.25, PCB: 6.5, Mechanical: 2.1, Chassis: 48 };
const INVENTED = /^(Corvane|Halden|Mosaic|Aerolith|Kestrel|Brightline|Northbridge|Ironvale)/;
const plus = (day, n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);

/**
 * Round 1: facts for most parts, one end-of-life notice, one product change and one notice for
 * a part nobody uses. Round 2: the same facts with one duty rate raised.
 */
export function sampleReply(s, round = 1, day = new Date().toLocaleDateString("sv-SE")) {
  const rows = s.aml.flatMap((a) => {
    const mp = s.mfrParts.find((m) => m.id === a.mfrPartId),
      item = s.items.find((i) => i.id === a.itemId),
      maker = s.manufacturers.find((m) => m.id === mp?.mfrId);
    return mp && item && isPurchased(s, item.id) && !categoryOf(item.category).make ? [{ mp, item, maker }] : [];
  });
  const seen = new Set();
  const parts = rows.filter((r) => !seen.has(r.mp.id) && seen.add(r.mp.id)).map(({ mp, item, maker }, i) => {
    const mine = INVENTED.test(maker?.name || "");
    const out = { mpn: mp.mpn, manufacturer: maker?.name, asOf: day, origin: ISO[maker?.country], dutyCountry: "US" };
    if (HTS[item.category]) out.hts = HTS[item.category];
    out.dutyPct = item.category === "PCB" ? (round > 1 ? 25 : 10) : 0;
    // every sixth part is left without a carbon figure, so the page shows what a gap looks like
    if (KG[item.category] != null && i % 6 !== 5) out.carbon = { kg: KG[item.category], basis: "Invented figure, cradle to gate" };
    if (mine && item.category === "Mechanical") out.pfas = { status: "Contains", substances: [{ name: "PTFE (sample)", cas: "9002-84-0" }] };
    else if (mine) out.pfas = { status: "None declared" };
    if (mine && item.category === "Power IC") out.svhc = { status: "Above 0.1%", substances: [{ name: "Lead (sample)", cas: "7439-92-1" }], scip: "" };
    else if (mine) out.svhc = { status: "Below 0.1%" };
    return out;
  });
  // the second round must talk about the same parts as the first
  const sent = new Set((s.partsData?.notices || []).filter((n) => n.source === SAMPLE_SOURCE).flatMap((n) => n.parts.map((p) => p.mpn)));
  const used = rows.filter((r) => INVENTED.test(r.maker?.name || "") && (r.mp.lifecycle === "Active" || sent.has(r.mp.mpn)) && !["Chassis", "ASIC"].includes(r.item.category));
  const end = used.find((r) => r.mp.mpn === "MMS-CM-1M") || used.find((r) => supplyPosition(s, r.item.id).gross > 0),
    change = used.find((r) => r.mp.mpn === "HPD-PS70A") || used.find((r) => r !== end);
  const notices = [];
  if (end)
    notices.push({ type: "PDN", number: "SAMPLE-EOL-01", issued: plus(day, -7), lastOrder: plus(day, 176), lastShip: plus(day, 358), summary: "The wafer line for this part is closing. (Invented notice.)", parts: [{ mpn: end.mp.mpn, manufacturer: end.maker.name, replacement: end.mp.mpn + "-R2" }] });
  if (change)
    notices.push({ type: "PCN", number: "SAMPLE-PCN-02", issued: plus(day, -3), effective: plus(day, 90), summary: "Final assembly moves to a second site. (Invented notice.)", parts: [{ mpn: change.mp.mpn, manufacturer: change.maker.name }] });
  notices.push({ type: "PDN", number: "SAMPLE-EOL-03", issued: plus(day, -2), lastOrder: plus(day, 200), summary: "Invented notice for a part that is not in this library.", parts: [{ mpn: "SAMPLE-NOT-USED", manufacturer: "Sample maker" }] });
  return { source: SAMPLE_SOURCE, parts, notices };
}
