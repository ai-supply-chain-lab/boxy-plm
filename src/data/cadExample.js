// Two small invented CAD files for the "Use an example" buttons on the CAD import screen.

// [first reference, how many, value, footprint, fields, not fitted]
const PARTS = [
  ["U1", 1, "AI processor", "Boxy:FCBGA", { "Part Number": "300-00090" }],
  ["U10", 8, "GDDR6 16Gb", "Boxy:FBGA-180", { MPN: "SG6-16G-X16-160", Manufacturer: "Memory maker" }],
  ["U30", 1, "VRM controller", "Boxy:QFN-48", { MPN: "CVP-8820Q" }],
  ["Q1", 8, "70A power stage", "Boxy:PQFN", { MPN: "HPD-PS70A" }],
  ["L1", 8, "150nH", "Boxy:IND-10x10", { MPN: "MUR-PI10-R15" }],
  ["C100", 70, "22uF", "Capacitor_SMD:C_0603", { MPN: "MUR-GRM188-226" }],
  ["C300", 260, "100nF", "Capacitor_SMD:C_0201", { MPN: "MUR-GRM033-104" }],
  ["R1", 12, "10k", "Resistor_SMD:R_0201", {}],
  ["J2", 1, "QSFP-DD", "Boxy:QSFP-DD", { MPN: "AMP-QDD4-CAGE" }],
  ["J9", 1, "Debug header", "Boxy:HDR-2x5", {}, true],
  ["U40", 1, "512Mb flash", "Boxy:SOIC-8", { MPN: "MT-QSPI-512M" }],
  ["U41", 1, "Board controller", "Boxy:QFN-64", { MPN: "MMS-CM-1M" }],
  ["D1", 2, "ESD array", "Boxy:DFN-10", { MPN: "TVS-4CH-05", Description: "ESD protection array, 4 channel" }],
];
const uuid = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
export const EXAMPLE_ASSEMBLY = { kicad: "200-00030", csv: "100-00011" };
export function exampleKicad() {
  const root = uuid(1);
  const symbols = PARTS.flatMap(([first, count, value, footprint, fields, dnp]) => {
    const [, letters, start] = first.match(/^([A-Z]+)(\d+)$/);
    return Array.from({ length: count }, (_, i) => {
      const ref = letters + (Number(start) + i);
      const all = { Reference: ref, Value: value, Footprint: footprint, ...fields };
      return `(symbol (lib_id "Boxy:${letters}") (in_bom yes) (dnp ${dnp ? "yes" : "no"}) ${Object.entries(all).map(([k, v]) => `(property "${k}" "${v}")`).join(" ")} (instances (project "ember_e1" (path "/${root}" (reference "${ref}") (unit 1)))))`;
    });
  });
  return [{ name: "ember_e1.kicad_sch", text: `(kicad_sch (version 20250114) (generator "eeschema") (uuid "${root}") (title_block (title "Ember E1") (rev "D1"))\n${symbols.join("\n")}\n)` }];
}
export const EXAMPLE_CSV = `Part Number,Revision,Quantity,Description
200-00031,D,4,"Ember E2 PCIe card"
700-00501,A,1,"Workstation chassis kit"
700-00510,A,1,"Power supply"
,,2,"Card support bracket, sheet steel"
`;
