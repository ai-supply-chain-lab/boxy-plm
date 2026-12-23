import { addTraceSamples } from './traceSamples.js';
import { flatBom } from '../lib/rules.js';
import { seedHistory } from '../lib/sourcing.js';
import { addStarterRecords } from './starterRecords.js';
import { addPlantsDemo } from './plantsDemo.js';

// Demo data for Boxy PLM.
// Product families (Halcyon, Ember) are fictional.
// Every internal part number, cost, revision, supplier link and person below is invented for illustration.

const T0 = '2026-11-02T15:00:00.000Z';

export const users = [
  { id: 'u1', name: 'Priya Raman', role: 'Engineer', title: 'Hardware engineer' },
  { id: 'u2', name: 'Lee Chen', role: 'Approver', approvalRole: 'Engineering', title: 'Engineering lead' },
  { id: 'u3', name: 'Marco Silva', role: 'Approver', approvalRole: 'Supply Chain', title: 'Supply planner' },
  { id: 'u4', name: 'Dana Okafor', role: 'Approver', approvalRole: 'Quality', title: 'Quality engineer' },
  { id: 'u5', name: 'Sam Patel', role: 'Admin', title: 'PLM administrator' },
  { id: 'u6', name: 'Guest analyst', role: 'Viewer', title: 'Read-only' },
];

// [number, category, description, rev, lifecycle, unitCost, uom, leadTimeWeeks, attrs]
const rawItems = [
  ['100-00010', 'Top assembly', '4-card AI workstation, Halcyon', 'A', 'Prototype', 420, 'ea', 6, { cards: '4 x H4', use: 'Developer workstation' }],
  ['100-00011', 'Top assembly', '4-card AI workstation, Ember', 'C', 'Production', 380, 'ea', 6, { cards: '4 x E2', use: 'Developer workstation' }],
  ['200-00021', 'Card assembly', 'Halcyon H4 PCIe card, 32 GB GDDR6, active cooling', 'C', 'Production', 85, 'ea', 10, { memory: '32 GB GDDR6', cooling: 'Active blower', network: '4 x QSFP-DD 800G', formFactor: 'PCIe dual slot' }],
  ['200-00022', 'Card assembly', 'Halcyon H2 PCIe card, 28 GB GDDR6', 'B', 'Production', 80, 'ea', 10, { memory: '28 GB GDDR6', cooling: 'Active blower', network: 'None', formFactor: 'PCIe dual slot' }],
  ['200-00023', 'Card assembly', 'Halcyon H4P PCIe card, 32 GB GDDR6, passive cooling', 'A', 'Prototype', 85, 'ea', 10, { memory: '32 GB GDDR6', cooling: 'Passive', network: '4 x QSFP-DD 800G', formFactor: 'PCIe dual slot' }],
  ['200-00031', 'Card assembly', 'Ember E2 PCIe card, 2 ASICs, 24 GB GDDR6', 'D', 'Production', 75, 'ea', 10, { memory: '24 GB GDDR6', cooling: 'Active blower', network: '2 x QSFP-DD', formFactor: 'PCIe dual slot' }],
  ['200-00030', 'Card assembly', 'Ember E1 PCIe card, 1 ASIC, 12 GB GDDR6', 'C', 'Not for New Design', 70, 'ea', 10, { memory: '12 GB GDDR6', cooling: 'Active blower', network: '1 x QSFP-DD', formFactor: 'PCIe dual slot' }],
  ['300-00101', 'ASIC', 'Halcyon ASIC, packaged', 'B', 'Production', 1450, 'ea', 26, { process: '6 nm class', package: 'FCBGA', tdp: '300 W' }],
  ['300-00090', 'ASIC', 'Ember ASIC, packaged', 'C', 'Production', 980, 'ea', 24, { process: '12 nm class', package: 'FCBGA', tdp: '160 W' }],
  ['310-00201', 'Memory', 'GDDR6 SDRAM 16 Gb, x16, 16 Gbps', 'A', 'Production', 14.5, 'ea', 16, { density: '16 Gb', interface: 'GDDR6 x16', speed: '16 Gbps' }],
  ['320-00310', 'Power IC', 'Multiphase VRM controller, 8-phase', 'A', 'Production', 6.2, 'ea', 20, { function: 'Core VRM controller', package: 'QFN-40' }],
  ['320-00315', 'Power IC', 'Multiphase VRM controller, 8-phase, next gen', 'A', 'In Design', 6.8, 'ea', 14, { function: 'Core VRM controller', package: 'QFN-40', note: 'Pin-compatible replacement for 320-00310' }],
  ['320-00320', 'Power IC', 'Smart power stage, 70 A', 'A', 'Production', 2.9, 'ea', 18, { function: 'Power stage', package: 'PQFN 5x6' }],
  ['330-00405', 'Connector', 'QSFP-DD 800G cage and connector', 'A', 'Production', 9.4, 'ea', 12, { type: 'QSFP-DD', speed: '800G' }],
  ['330-00401', 'Connector', 'QSFP-DD cage and connector, 400G', 'B', 'Production', 7.1, 'ea', 12, { type: 'QSFP-DD', speed: '400G' }],
  ['330-00420', 'Connector', '12V-2x6 auxiliary power header', 'A', 'Production', 1.6, 'ea', 8, { type: 'Power header', positions: '16' }],
  ['340-00501', 'Passive', 'MLCC 22 uF 6.3 V X5R 0603', 'A', 'Production', 0.04, 'ea', 10, { value: '22 uF', package: '0603', tolerance: '20%' }],
  ['340-00502', 'Passive', 'MLCC 0.1 uF 10 V X7R 0201', 'A', 'Production', 0.006, 'ea', 10, { value: '0.1 uF', package: '0201', tolerance: '10%' }],
  ['340-00503', 'Passive', 'Resistor 10 k 1% 0201', 'A', 'Production', 0.003, 'ea', 8, { value: '10 k', package: '0201', tolerance: '1%' }],
  ['340-00504', 'Passive', 'Power inductor 0.15 uH 60 A', 'A', 'Production', 0.85, 'ea', 14, { value: '0.15 uH', package: '10x10 mm', current: '60 A' }],
  ['360-00801', 'Timing', 'Oscillator 156.25 MHz LVDS', 'A', 'Production', 1.9, 'ea', 12, { frequency: '156.25 MHz', output: 'LVDS' }],
  ['370-00901', 'Flash', 'SPI NOR flash 512 Mb', 'A', 'Production', 2.4, 'ea', 12, { density: '512 Mb', interface: 'Quad SPI' }],
  ['380-00950', 'Microcontroller', 'Board management MCU, Arm Cortex-M', 'A', 'Production', 3.1, 'ea', 16, { core: 'Cortex-M', flash: '1 MB' }],
  ['410-00012', 'PCB', 'Card PCB, 14-layer, H4 family', 'C', 'Production', 62, 'ea', 6, { layers: '14', finish: 'ENIG' }],
  ['410-00013', 'PCB', 'Card PCB, 14-layer, H2', 'B', 'Production', 58, 'ea', 6, { layers: '14', finish: 'ENIG' }],
  ['410-00020', 'PCB', 'Card PCB, 16-layer, E2', 'D', 'Production', 66, 'ea', 6, { layers: '16', finish: 'ENIG' }],
  ['410-00021', 'PCB', 'Card PCB, 12-layer, E1', 'C', 'Not for New Design', 49, 'ea', 6, { layers: '12', finish: 'ENIG' }],
  ['510-00077', 'Mechanical', 'Heatsink and blower assembly, Halcyon', 'B', 'Production', 38, 'ea', 8, { fan: 'Blower 75 mm', material: 'Copper base, aluminium fins' }],
  ['510-00078', 'Mechanical', 'Passive heatsink, Halcyon', 'A', 'Prototype', 31, 'ea', 8, { material: 'Copper vapour chamber' }],
  ['510-00076', 'Mechanical', 'Heatsink and blower assembly, Ember, gen 1', 'A', 'Obsolete', 34, 'ea', 8, { fan: 'Blower 70 mm' }],
  ['510-00079', 'Mechanical', 'Heatsink and blower assembly, Ember, gen 2', 'A', 'Production', 33, 'ea', 8, { fan: 'Blower 75 mm, ball bearing' }],
  ['510-00080', 'Mechanical', 'PCIe bracket, full height', 'A', 'Production', 1.2, 'ea', 6, { material: 'Steel, zinc plated' }],
  ['510-00090', 'Mechanical', 'Thermal pad set', 'A', 'Production', 2.2, 'set', 6, { conductivity: '6 W/mK' }],
  ['510-00100', 'Mechanical', 'Screw M2.5 x 6 mm', 'A', 'Production', 0.02, 'ea', 4, { head: 'Pan, Torx' }],
  ['600-00003', 'Software', 'Halcyon card firmware image', 'D', 'Production', 0, 'ea', 0, { format: 'Signed binary' }],
  ['600-00004', 'Software', 'Ember card firmware image', 'F', 'Production', 0, 'ea', 0, { format: 'Signed binary' }],
  ['700-00500', 'Chassis', 'Workstation chassis kit, host board, cabling', 'A', 'Prototype', 1850, 'ea', 8, { form: 'Tower' }],
  ['700-00501', 'Chassis', 'Workstation chassis kit, Ember gen', 'B', 'Production', 1700, 'ea', 8, { form: 'Tower' }],
  ['700-00510', 'Chassis', 'Power supply 1600 W, 80 Plus Titanium', 'A', 'Production', 310, 'ea', 10, { output: '1600 W' }],
  ['800-00001', 'Document', 'Assembly drawing, H4 card family', 'C', 'Production', 0, 'ea', 0, { format: 'PDF' }],
  ['800-00002', 'Document', 'Card functional test specification', 'B', 'Production', 0, 'ea', 0, { format: 'PDF' }],
];

// BOMs of the current released revision: parent -> [child, qty, refDes]
const boms = {
  '100-00010': [['200-00021', 4, 'SLOT1-SLOT4'], ['700-00500', 1, ''], ['700-00510', 1, 'PS1']],
  '100-00011': [['200-00031', 4, 'SLOT1-SLOT4'], ['700-00501', 1, ''], ['700-00510', 1, 'PS1']],
  '200-00021': [['300-00101', 1, 'U1'], ['310-00201', 16, 'U10-U25'], ['320-00310', 2, 'U30-U31'], ['320-00320', 16, 'Q1-Q16'], ['340-00504', 16, 'L1-L16'], ['340-00501', 120, 'C100-C219'], ['340-00502', 420, 'C300-C719'], ['340-00503', 150, 'R1-R150'], ['330-00405', 4, 'J2-J5'], ['330-00420', 1, 'J6'], ['360-00801', 2, 'Y1-Y2'], ['370-00901', 1, 'U40'], ['380-00950', 1, 'U41'], ['410-00012', 1, ''], ['510-00077', 1, ''], ['510-00080', 1, ''], ['510-00090', 1, ''], ['510-00100', 8, ''], ['600-00003', 1, ''], ['800-00001', 0, 'REF']],
  '200-00022': [['300-00101', 1, 'U1'], ['310-00201', 14, 'U10-U23'], ['320-00310', 2, 'U30-U31'], ['320-00320', 16, 'Q1-Q16'], ['340-00504', 16, 'L1-L16'], ['340-00501', 110, 'C100-C209'], ['340-00502', 400, 'C300-C699'], ['340-00503', 140, 'R1-R140'], ['330-00420', 1, 'J6'], ['360-00801', 1, 'Y1'], ['370-00901', 1, 'U40'], ['380-00950', 1, 'U41'], ['410-00013', 1, ''], ['510-00077', 1, ''], ['510-00080', 1, ''], ['510-00090', 1, ''], ['510-00100', 8, ''], ['600-00003', 1, '']],
  '200-00023': [['300-00101', 1, 'U1'], ['310-00201', 16, 'U10-U25'], ['320-00315', 2, 'U30-U31'], ['320-00320', 16, 'Q1-Q16'], ['340-00504', 16, 'L1-L16'], ['340-00501', 120, 'C100-C219'], ['340-00502', 420, 'C300-C719'], ['330-00405', 4, 'J2-J5'], ['330-00420', 1, 'J6'], ['410-00012', 1, ''], ['510-00078', 1, ''], ['510-00080', 1, ''], ['600-00003', 1, '']],
  '200-00031': [['300-00090', 2, 'U1-U2'], ['310-00201', 12, 'U10-U21'], ['320-00310', 2, 'U30-U31'], ['320-00320', 12, 'Q1-Q12'], ['340-00504', 12, 'L1-L12'], ['340-00501', 100, 'C100-C199'], ['340-00502', 380, 'C300-C679'], ['340-00503', 130, 'R1-R130'], ['330-00401', 2, 'J2-J3'], ['330-00420', 1, 'J6'], ['370-00901', 1, 'U40'], ['380-00950', 1, 'U41'], ['410-00020', 1, ''], ['510-00079', 1, ''], ['510-00080', 1, ''], ['510-00100', 8, ''], ['600-00004', 1, '']],
  '200-00030': [['300-00090', 1, 'U1'], ['310-00201', 6, 'U10-U15'], ['320-00310', 1, 'U30'], ['320-00320', 8, 'Q1-Q8'], ['340-00504', 8, 'L1-L8'], ['340-00501', 70, 'C100-C169'], ['340-00502', 260, 'C300-C559'], ['330-00401', 1, 'J2'], ['370-00901', 1, 'U40'], ['380-00950', 1, 'U41'], ['410-00021', 1, ''], ['510-00079', 1, ''], ['510-00080', 1, ''], ['600-00004', 1, '']],
  '700-00500': [['510-00100', 12, '']],
};

export const manufacturers = [
  { id: 'm1', name: 'Northbridge Packaging (OSAT)', country: 'Taiwan', status: 'Active' },
  { id: 'm2', name: 'Samsung Semiconductor', country: 'South Korea', status: 'Active' },
  { id: 'm3', name: 'Micron', country: 'USA', status: 'Active' },
  { id: 'm4', name: 'Corvane Power', country: 'USA', status: 'Active' },
  { id: 'm5', name: 'Halden Power Devices', country: 'Germany', status: 'Active' },
  { id: 'm6', name: 'Amphenol', country: 'USA', status: 'Active' },
  { id: 'm7', name: 'Molex', country: 'USA', status: 'Active' },
  { id: 'm8', name: 'Murata', country: 'Japan', status: 'Active' },
  { id: 'm9', name: 'Yageo', country: 'Taiwan', status: 'Active' },
  { id: 'm10', name: 'Kestrel Circuits (PCB fab)', country: 'Taiwan', status: 'Active' },
  { id: 'm11', name: 'Aerolith Thermal', country: 'Taiwan', status: 'Active' },
  { id: 'm12', name: 'Brightline Timing', country: 'USA', status: 'Active' },
  { id: 'm13', name: 'Mosaic Microsystems', country: 'Netherlands', status: 'Active' },
  { id: 'm14', name: 'Ironvale Enclosures', country: 'Mexico', status: 'Active' },
];

export const suppliers = [
  { id: 's1', name: 'Direct from manufacturer', type: 'Direct', country: 'Various' },
  { id: 's2', name: 'Digi-Key', type: 'Distributor', country: 'USA' },
  { id: 's3', name: 'Arrow', type: 'Distributor', country: 'USA' },
  { id: 's4', name: 'Avnet', type: 'Distributor', country: 'USA' },
  { id: 's5', name: 'Mouser', type: 'Distributor', country: 'USA' },
];

// [itemNumber, mfrId, mpn, mfrLifecycle, preference, rohs, [[supplierId, unitPrice, leadWeeks, moq]]]
const sourcing = [
  ['300-00101', 'm1', 'NBP-HC-FCBGA-B', 'Active', 'Primary', 'Compliant', [['s1', 1450, 26, 100]]],
  ['300-00090', 'm1', 'NBP-EM-FCBGA-C', 'Active', 'Primary', 'Compliant', [['s1', 980, 24, 100]]],
  ['310-00201', 'm2', 'SG6-16G-X16-160', 'Active', 'Primary', 'Compliant', [['s1', 14.2, 16, 1000], ['s3', 14.9, 12, 250]]],
  ['310-00201', 'm3', 'MG6-16GB-16-A', 'Active', 'Alternate', 'Compliant', [['s2', 15.1, 10, 100], ['s4', 14.7, 14, 500]]],
  ['320-00310', 'm4', 'CVP-8812Q', 'EOL', 'Primary', 'Compliant', [['s5', 6.2, 20, 100]]],
  ['320-00315', 'm4', 'CVP-8820Q', 'Active', 'Primary', 'Compliant', [['s5', 6.8, 14, 100], ['s3', 6.95, 12, 250]]],
  ['320-00320', 'm5', 'HPD-PS70A', 'Active', 'Primary', 'Compliant', [['s4', 2.9, 18, 500]]],
  ['330-00405', 'm6', 'AMP-QDD8-CAGE', 'Active', 'Primary', 'Compliant', [['s3', 9.4, 12, 100]]],
  ['330-00405', 'm7', 'MLX-QDD800-1x1', 'Active', 'Alternate', 'Compliant', [['s2', 9.9, 8, 50]]],
  ['330-00401', 'm6', 'AMP-QDD4-CAGE', 'NRND', 'Primary', 'Compliant', [['s3', 7.1, 12, 100]]],
  ['330-00420', 'm7', 'MLX-12V2X6-HDR', 'Active', 'Primary', 'Compliant', [['s2', 1.6, 8, 100], ['s5', 1.7, 6, 50]]],
  ['340-00501', 'm8', 'MUR-GRM188-226', 'Active', 'Primary', 'Compliant', [['s2', 0.04, 10, 4000]]],
  ['340-00501', 'm9', 'YAG-CC0603-226', 'Active', 'Alternate', 'Compliant', [['s4', 0.035, 12, 4000]]],
  ['340-00502', 'm8', 'MUR-GRM033-104', 'Active', 'Primary', 'Compliant', [['s2', 0.006, 10, 15000]]],
  ['340-00503', 'm9', 'YAG-RC0201-10K', 'Active', 'Primary', 'Compliant', [['s2', 0.003, 8, 15000], ['s5', 0.003, 8, 10000]]],
  ['340-00504', 'm8', 'MUR-PI10-R15', 'Active', 'Primary', 'Compliant', [['s3', 0.85, 14, 500]]],
  ['360-00801', 'm12', 'BLT-OSC156-LV', 'Active', 'Primary', 'Compliant', [['s5', 1.9, 12, 100]]],
  ['370-00901', 'm3', 'MT-QSPI-512M', 'Active', 'Primary', 'Compliant', [['s2', 2.4, 12, 100]]],
  ['380-00950', 'm13', 'MMS-CM-1M', 'Active', 'Primary', 'Compliant', [['s4', 3.1, 16, 250]]],
  ['410-00012', 'm10', 'KC-14L-H4-C', 'Active', 'Primary', 'Compliant', [['s1', 62, 6, 50]]],
  ['410-00013', 'm10', 'KC-14L-H2-B', 'Active', 'Primary', 'Compliant', [['s1', 58, 6, 50]]],
  ['410-00020', 'm10', 'KC-16L-E2-D', 'Active', 'Primary', 'Compliant', [['s1', 66, 6, 50]]],
  ['410-00021', 'm10', 'KC-12L-E1-C', 'NRND', 'Primary', 'Compliant', [['s1', 49, 6, 50]]],
  ['510-00077', 'm11', 'AT-HC-BLW75', 'Active', 'Primary', 'Compliant', [['s1', 38, 8, 100]]],
  ['510-00078', 'm11', 'AT-HC-VC-PAS', 'Active', 'Primary', 'Compliant', [['s1', 31, 8, 100]]],
  ['510-00076', 'm11', 'AT-EM-BLW70', 'EOL', 'Primary', 'Compliant', [['s1', 34, 8, 100]]],
  ['510-00079', 'm11', 'AT-EM-BLW75', 'Active', 'Primary', 'Compliant', [['s1', 33, 8, 100]]],
  ['510-00080', 'm11', 'AT-BRKT-FH', 'Active', 'Primary', 'Compliant', [['s1', 1.2, 6, 500]]],
  ['510-00090', 'm11', 'AT-TPAD-6W', 'Active', 'Primary', 'Compliant', [['s1', 2.2, 6, 500]]],
  ['510-00100', 'm11', 'AT-M25X6-TX', 'Active', 'Primary', 'Compliant', [['s3', 0.02, 4, 5000], ['s2', 0.025, 2, 1000]]],
  ['700-00500', 'm14', 'IVE-TWR-HC-KIT', 'Active', 'Primary', 'Compliant', [['s1', 1850, 8, 5]]],
  ['700-00501', 'm14', 'IVE-TWR-EM-KIT', 'Active', 'Primary', 'Compliant', [['s1', 1700, 8, 5]]],
  ['700-00510', 'm5', 'HPD-PSU1600T', 'Active', 'Primary', 'Compliant', [['s4', 310, 10, 10]]],
];

// Last-time-buy deadlines announced by the manufacturer (invented).
const LTB = { 'CVP-8812Q': '2027-06-08', 'AT-EM-BLW70': '2026-03-31' };

// Units still to build of each product we sell (invented build plan).
const buildPlan = [
  { itemId: '100-00010', qty: 60 },
  { itemId: '100-00011', qty: 120 },
  { itemId: '200-00022', qty: 200 },
  { itemId: '200-00030', qty: 40 },
];
// Stock we want exact for the lessons; the rest is generated from the build plan.
const STOCK = { '700-00500': [0, 0], '510-00100': [11500, 0], '320-00310': [300, 0], '320-00315': [0, 0], '510-00076': [40, 0], '300-00101': [150, 200], '310-00201': [9000, 2000], '330-00401': [100, 0] };

const pad = (n) => String(n).padStart(4, '0');
const prevLetter = (r) => String.fromCharCode(r.charCodeAt(0) - 1);

export function buildSeed() {
  const items = [];
  const revisions = [];
  const bomLines = [];
  const mfrParts = [];
  const aml = [];
  const avl = [];
  const files = [];
  let lineSeq = 1;
  let revSeq = 1;

  for (const [number, category, description, rev, lifecycle, cost, uom, leadTimeWeeks, attrs] of rawItems) {
    items.push({ id: number, number, category, owner: category.includes('assembly') ? 'Lee Chen' : 'Priya Raman', createdAt: '2025-03-10T15:00:00.000Z' });
    // older superseded revisions, so History has something to show
    const letters = [];
    for (let c = 'A'; c <= rev; c = String.fromCharCode(c.charCodeAt(0) + 1)) letters.push(c);
    letters.forEach((letter, i) => {
      const isCurrent = letter === rev;
      const r = {
        id: `r${revSeq++}`,
        itemId: number,
        rev: letter,
        description,
        lifecycle: isCurrent ? lifecycle : i === 0 ? 'Prototype' : 'Production',
        cost,
        uom,
        leadTimeWeeks,
        attrs: { ...attrs },
        status: isCurrent ? (lifecycle === 'In Design' ? 'Working' : 'Released') : 'Superseded',
        ecoId: isCurrent && number === '200-00031' ? 'ECO-0005' : null,
        releasedAt: lifecycle === 'In Design' && isCurrent ? null : new Date(Date.parse('2025-04-01') + i * 40 * 864e5).toISOString(),
        releasedBy: 'Lee Chen',
      };
      revisions.push(r);
      const lines = boms[number] || [];
      for (const [child, qty, refDes] of lines) {
        let c = child;
        // E2 Rev C used the gen 1 blower, swapped by ECO-0005
        if (number === '200-00031' && letter === 'C' && child === '510-00079') c = '510-00076';
        bomLines.push({ id: `l${lineSeq++}`, parentRevId: r.id, childItemId: c, qty, refDes, find: 0 });
      }
    });
  }
  // find numbers
  const byParent = {};
  bomLines.forEach((l) => { (byParent[l.parentRevId] ||= []).push(l); });
  Object.values(byParent).forEach((ls) => ls.forEach((l, i) => { l.find = (i + 1) * 10; }));

  sourcing.forEach(([itemNumber, mfrId, mpn, lifecycle, preference, rohs, offers], i) => {
    const mp = { id: `mp${i + 1}`, mfrId, mpn, lifecycle, rohs, reach: 'Compliant' };
    if (LTB[mpn]) mp.ltbDate = LTB[mpn];
    mfrParts.push(mp);
    aml.push({ id: `a${i + 1}`, itemId: itemNumber, mfrPartId: mp.id, preference });
    offers.forEach(([supplierId, unitPrice, leadTimeWeeks, moq], j) => {
      avl.push({ id: `v${i + 1}-${j + 1}`, mfrPartId: mp.id, supplierId, unitPrice, leadTimeWeeks, moq, pack:moq });
    });
  });

  const cur = (n) => revisions.filter((r) => r.itemId === n).at(-1);
  const addFile = (n, name, size, type) => files.push({ id: `f${files.length + 1}`, ownerType: 'revision', ownerId: cur(n).id, name, size, type, addedAt: T0, addedBy: 'Priya Raman' });
  addFile('200-00021', 'h4_schematic_revC.pdf', 4_812_000, 'application/pdf');
  addFile('200-00021', 'h4_gerbers_revC.zip', 18_400_000, 'application/zip');
  addFile('320-00310', 'CVP-8812Q_EOL_notice.pdf', 212_000, 'application/pdf');
  addFile('320-00315', 'CVP-8820Q_datasheet.pdf', 1_540_000, 'application/pdf');
  addFile('300-00101', 'halcyon_package_outline.pdf', 980_000, 'application/pdf');
  addFile('800-00001', 'h4_assembly_drawing_revC.pdf', 2_210_000, 'application/pdf');

  const fwRevF = revisions.find((r) => r.itemId === '600-00004' && r.rev === 'F');
  const fwRevG = { ...fwRevF, id: `r${revSeq++}`, rev: 'G', status: 'Pending', ecoId: 'ECO-0006', releasedAt: null, releasedBy: null, description: 'Ember card firmware image', attrs: { ...fwRevF.attrs, change: 'Fan curve update for gen 2 blower' } };
  revisions.push(fwRevG);

  const changes = [
    {
      id: 'ECO-0005', type: 'ECO', title: 'Replace gen 1 blower on E2 card', reason: 'Quality', priority: 'Medium', status: 'Released',
      description: 'Gen 1 blower showed early bearing wear in field returns. Swap to gen 2 ball-bearing blower 510-00079.',
      disposition: 'Use up existing stock', effectiveDate: '2026-06-01', createdBy: 'Priya Raman', createdAt: '2026-05-04T14:00:00.000Z',
      linked: [], affected: [{ itemId: '200-00031', fromRev: 'C', toRev: 'D' }],
      approvals: [
        { role: 'Engineering', decision: 'Approved', by: 'Lee Chen', at: '2026-05-08T16:00:00.000Z', comment: 'Thermal test passed.' },
        { role: 'Supply Chain', decision: 'Approved', by: 'Marco Silva', at: '2026-05-09T13:00:00.000Z', comment: '6 weeks of gen 1 stock left, fine.' },
        { role: 'Quality', decision: 'Approved', by: 'Dana Okafor', at: '2026-05-11T15:00:00.000Z', comment: '' },
      ],
      comments: [], releasedAt: '2026-05-12T15:00:00.000Z',
    },
    {
      id: 'ECO-0006', type: 'ECO', title: 'Ember firmware fan curve update', reason: 'Quality', priority: 'Low', status: 'In Review',
      description: 'Tune the fan curve for the gen 2 blower to cut idle noise.',
      disposition: 'Field update', effectiveDate: '2026-12-20', createdBy: 'Priya Raman', createdAt: '2026-12-01T14:00:00.000Z',
      linked: [], affected: [{ itemId: '600-00004', fromRev: 'F', toRev: 'G' }],
      approvals: [
        { role: 'Engineering', decision: 'Approved', by: 'Lee Chen', at: '2026-12-03T16:00:00.000Z', comment: 'Bench tested on 12 cards.' },
        { role: 'Supply Chain', decision: null },
        { role: 'Quality', decision: null },
      ],
      comments: [],
    },
    {
      id: 'ECR-0011', type: 'ECR', title: 'Consider second source for PCB fab', reason: 'Supply', priority: 'Medium', status: 'Draft',
      description: 'All four card PCBs come from one fab. Evaluate a second qualified fab.',
      createdBy: 'Marco Silva', createdAt: '2026-11-20T14:00:00.000Z', linked: [],
      affected: [{ itemId: '410-00012' }, { itemId: '410-00013' }, { itemId: '410-00020' }], approvals: [], comments: [],
    },
    {
      id: 'ECR-0012', type: 'ECR', title: 'VRM controller 320-00310 end of life', reason: 'Supply', priority: 'High', status: 'Submitted',
      description: 'Mouser forwarded the manufacturer EOL notice for CVP-8812Q (our 320-00310). Last-time buy closes in 6 months. Pin-compatible CVP-8820Q (320-00315) is in design.',
      createdBy: 'Marco Silva', createdAt: '2026-12-08T14:00:00.000Z', linked: [],
      affected: [{ itemId: '320-00310' }, { itemId: '200-00021' }, { itemId: '200-00022' }], approvals: [], comments: [
        { by: 'Marco Silva', at: '2026-12-08T14:05:00.000Z', text: 'EOL notice attached on the 320-00310 Files tab.' },
      ],
    },
  ];

  const audit = [
    { id: 'e1', at: '2026-05-12T15:00:00.000Z', user: 'Lee Chen', action: 'Released', target: 'ECO-0005', detail: '200-00031 C to D' },
    { id: 'e2', at: '2026-12-01T14:00:00.000Z', user: 'Priya Raman', action: 'Created', target: 'ECO-0006', detail: 'Ember firmware fan curve update' },
    { id: 'e3', at: '2026-12-03T16:00:00.000Z', user: 'Lee Chen', action: 'Approved', target: 'ECO-0006', detail: 'Engineering' },
    { id: 'e4', at: '2026-12-08T14:00:00.000Z', user: 'Marco Silva', action: 'Submitted', target: 'ECR-0012', detail: 'VRM controller 320-00310 end of life' },
  ];

  // stock: a spread of healthy, tight and short positions against the build plan
  const base = { items, revisions, bomLines };
  const gross = {};
  for (const p of buildPlan) for (const r of flatBom(base, p.itemId)) gross[r.item.id] = (gross[r.item.id] || 0) + r.qty * p.qty;
  const mix = [[1.1, 0.2], [0.5, 0.6], [0.8, 0], [1.4, 0], [0.3, 0.4], [0.9, 0.3]];
  const round = (n) => (n > 2000 ? Math.round(n / 500) * 500 : n > 200 ? Math.round(n / 50) * 50 : Math.round(n / 5) * 5);
  const stock = {};
  items.forEach((it, i) => {
    if (['Top assembly', 'Card assembly', 'Software', 'Document'].includes(it.category)) return;
    const g = gross[it.id] || 0;
    const [h, o] = STOCK[it.id] || mix[i % mix.length].map((f) => round(g * f));
    stock[it.id] = { onHand: h, onOrder: o };
  });

  const state = {
    version: 2,
    buildPlan: buildPlan.map((p,i) => ({ ...p,date:['2027-05-03','2027-05-17','2027-06-07','2027-06-21'][i] })), stock,
    currentUserId: 'u3',
    users, items, revisions, bomLines, manufacturers, suppliers, mfrParts, aml, avl, files, changes, audit,
    // Sample quality records so the Quality screen shows how an NCR, CAPA and SCAR look. Invented.
    records: [
      { id: 'NCR-0001', type: 'NCR', title: 'Fan connector pins bent on incoming lot', item: '510-00076', owner: 'Dana Okafor', by: 'Marco Silva', state: 'Open', due: '2026-12-20', description: 'Two of 50 blowers arrived with bent connector pins. Held in receiving.' },
      { id: 'CAPA-0001', type: 'CAPA', title: 'Add pin inspection to blower receiving check', item: '510-00076', owner: 'Priya Raman', by: 'Dana Okafor', state: 'In progress', due: '2027-01-15', description: 'Corrective action opened from NCR-0001. Add a go/no-go gauge at receiving.' },
      { id: 'SCAR-0001', type: 'SCAR', title: 'Supplier packaging damaged in transit', item: '510-00076', supplier: 's3', owner: 'Dana Okafor', by: 'Dana Okafor', state: 'Waiting', due: '2027-01-05', description: 'Asked the supplier for a packaging fix and a written response.' },
    ],
    seq: { ecr: 13, eco: 7, line: lineSeq, rev: revSeq, misc: 1000 },
    // Invented quarterly price points, so trends have something to show.
    priceHistory: seedHistory(avl, mfrParts, aml, suppliers),
    // Substitutes listed by engineering. Conditional ones need an ECO before use.
    alternates: [
      { id: '320-00310>320-00315', itemId: '320-00310', altItemId: '320-00315', status: 'Conditional', note: 'Next generation controller. Pin compatible, needs firmware validation.' },
      { id: '330-00401>330-00405', itemId: '330-00401', altItemId: '330-00405', status: 'Conditional', note: '800G cage fits the same footprint. Needs signal integrity check.' },
      { id: '510-00076>510-00079', itemId: '510-00076', altItemId: '510-00079', status: 'Approved', note: 'Gen 2 blower, released by ECO-0005.' },
      { id: '510-00077>510-00078', itemId: '510-00077', altItemId: '510-00078', status: 'Unqualified', note: 'Passive heatsink. Thermal test not run for the workstation.' },
    ],
  };
  addStarterRecords(state);
  addTraceSamples(state);
  addPlantsDemo(state);
  return state;
}

export const pad4 = pad;
export { prevLetter };
