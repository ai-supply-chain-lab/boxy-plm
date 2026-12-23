// Actions on plants: set them up, share out stock and builds, and set a change order's plant dates.
import { validDate } from "./exchange.js";
import { DISPOSITIONS, canEdit, changeById, itemById } from "./rules.js";
import { visible } from "./access.js";
import { MAIN, mainPlant, others, plantById, receiptPlant } from "./plants.js";

const canPlan = (u) => u?.role === "Admin" || u?.approvalRole === "Supply Chain";
const whole = (v) => Number.isSafeInteger(v) && v >= 0;

export const PLANT_KINDS = [
  "plantSave",
  "plantRemove",
  "plantStock",
  "plantBuild",
  "plantReceipt",
  "plantTerms",
  "plantDisposition",
];

const CODE = /^[A-Z][A-Z0-9-]{1,11}$/;

export function plantOps(s, u, { kind, id, fields: f = {} }, fail, log) {
  const planner = () => {
    if (!canPlan(u)) fail("Supply Chain or an Admin sets up plants and their share of stock and builds.");
  };
  const side = () => {
    const p = plantById(s, f.plant);
    if (!p) fail("Choose a plant.");
    if (p.id === mainPlant(s).id)
      fail(`${p.name} is the main plant. It always holds whatever the other plants do not, so change their share instead.`);
    return p;
  };
  if (kind === "plantSave") {
    planner();
    const name = String(f.name || "").trim();
    if (!name || name.length > 60) fail("Enter a plant name of up to 60 characters.");
    const old = id && plantById(s, id);
    const list = (s.plants = s.plants?.length ? s.plants : [{ ...MAIN }]);
    if (list.some((p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase()))
      fail("Another plant already has that name.");
    if (id) {
      if (!old) fail("Plant not found.");
      Object.assign(list.find((p) => p.id === id), { name, country: String(f.country || "").trim() });
      log(s, u, "Plant updated", id, name);
      return id;
    }
    const code = String(f.code || "").trim().toUpperCase();
    if (!CODE.test(code)) fail("Use a plant code of 2 to 12 letters, digits or hyphens, starting with a letter.");
    if (list.some((p) => p.id === code)) fail(`Plant code ${code} is already used.`);
    list.push({ id: code, name, country: String(f.country || "").trim() });
    log(s, u, "Plant added", code, name);
    return code;
  }
  if (kind === "plantRemove") {
    planner();
    const p = plantById(s, id) || fail("Plant not found.");
    if (p.main || p.id === mainPlant(s).id) fail("The main plant cannot be removed.");
    const used =
      Object.values(s.plantStock?.[id] || {}).some((x) => x.onHand || x.onOrder || x.safety || x.service) ||
      (s.buildPlan || []).some((b) => b.sites?.some((x) => x.plant === id)) ||
      Object.values(s.receiptPlants || {}).includes(id) ||
      s.requisitions?.some((r) => r.plant === id) ||
      s.changes.some((c) => [...(c.sites || []), ...(c.dispositions || [])].some((x) => x.plant === id)) ||
      s.mboms?.some((m) => m.plant === id) ||
      s.deviations?.some((d) => d.plant === id);
    if (used) fail(`${p.name} still has stock, builds, changes, BOMs or deviations. Move or clear them first.`);
    s.plants = s.plants.filter((x) => x.id !== id);
    if (s.plantStock) delete s.plantStock[id];
    log(s, u, "Plant removed", id, p.name);
    return id;
  }
  if (kind === "plantStock") {
    planner();
    const p = side();
    if (!itemById(s, id)) fail("Choose a part.");
    const total = s.stock?.[id] || { onHand: 0, onOrder: 0 };
    const row = { onHand: 0, onOrder: 0, safety: 0, service: 0, ...s.plantStock?.[p.id]?.[id] };
    for (const [key, word] of [["onHand", "on hand"], ["onOrder", "on order"], ["safety", "safety stock"], ["service", "service reserve"]]) {
      if (!(key in f)) continue;
      const n = f[key] === "" ? NaN : Number(f[key]);
      if (!whole(n)) fail("Enter a whole quantity of zero or more.");
      if (key === "onOrder" && total.deliveries)
        fail("This part has dated order lines. Send each line to a plant instead.");
      const rest = others(s)
        .filter((x) => x.id !== p.id)
        .reduce((sum, x) => sum + (s.plantStock?.[x.id]?.[id]?.[key] || 0), 0);
      if (n + rest > (total[key] || 0))
        fail(`Only ${Math.max(0, (total[key] || 0) - rest)} ${word} is left to give to ${p.name}. The company total is ${total[key] || 0}.`);
      row[key] = n;
    }
    ((s.plantStock ??= {})[p.id] ??= {})[id] = row;
    log(s, u, "Plant stock set", id, `${p.id}: on hand ${row.onHand}, on order ${row.onOrder}, safety ${row.safety}, service ${row.service}`);
    return id;
  }
  if (kind === "plantBuild") {
    planner();
    const b = (s.buildPlan || []).find((x) => x.itemId === id) || fail("Not on the build plan.");
    const p = f.plant === mainPlant(s).id && !("qty" in f) && !("date" in f) ? mainPlant(s) : side();
    const had = p.id === mainPlant(s).id ? { lot: b.lot } : (b.sites || []).find((x) => x.plant === p.id) || { qty: 0, date: b.date };
    const lot = !("lot" in f) ? had.lot || null : f.lot === "" || f.lot == null ? null : Number(f.lot);
    if (lot !== null && !(Number.isSafeInteger(lot) && lot > 0)) fail("Lot numbers are whole numbers from 1.");
    if (p.id === mainPlant(s).id) {
      // The main plant's quantity and date are the build plan's own. Only its lot number is set here.
      if (lot) b.lot = lot;
      else delete b.lot;
      log(s, u, "Plant build set", id, `${p.id}: ` + (lot ? `lot ${lot}` : "no lot"));
      return id;
    }
    const qty = !("qty" in f) ? had.qty : f.qty === "" ? NaN : Number(f.qty);
    if (!whole(qty)) fail("Enter a whole quantity of zero or more.");
    const date = f.date || had.date;
    if (!validDate(date)) fail("Enter a valid build date.");
    const rest = (b.sites || []).filter((x) => x.plant !== p.id);
    const left = b.qty - rest.reduce((n, x) => n + x.qty, 0);
    if (qty > left) fail(`Only ${Math.max(0, left)} of ${b.qty} builds are left to give to ${p.name}.`);
    b.sites = qty ? [...rest, { plant: p.id, qty, date, lot }] : rest;
    if (!b.sites.length) delete b.sites;
    log(s, u, "Plant build set", id, `${p.id}: ${qty} on ${date}` + (lot ? `, lot ${lot}` : ""));
    return id;
  }
  if (kind === "plantReceipt") {
    planner();
    const p = plantById(s, f.plant) || fail("Choose a plant.");
    const request = s.requisitions?.find((r) => r.id === id);
    const [item] = Object.entries(s.stock || {}).find(([, st]) => st.deliveries?.some((d) => d.line === id)) || [];
    if (request) request.plant = p.id;
    else if (item) {
      s.receiptPlants ??= {};
      delete s.receiptPlants[id];
      if (receiptPlant(s, item, { line: id }) !== p.id) s.receiptPlants[id] = p.id;
    } else fail("Order line not found.");
    log(s, u, "Order line sent to plant", id, p.id);
    return id;
  }

  // The rest belong to a draft change order.
  const c = changeById(s, id);
  if (c?.type !== "ECO") fail("Choose a change order.");
  if (c.status !== "Draft") fail("Plant dates and dispositions can only change while the ECO is a Draft.");
  if (!canEdit(u) && !canPlan(u)) fail("An Engineer, Supply Chain or an Admin sets plant dates and dispositions.");
  if (c.affected.some((a) => !visible(s, u, a.itemId))) fail("This change includes a restricted product.");
  if (kind === "plantTerms") {
    const p = plantById(s, f.plant) || fail("Choose a plant.");
    const rest = (c.sites || []).filter((x) => x.plant !== p.id);
    const lot = f.fromLot === "" || f.fromLot == null ? null : Number(f.fromLot);
    if (lot !== null && !(Number.isSafeInteger(lot) && lot > 0)) fail("Lot numbers are whole numbers from 1.");
    if (f.date && !validDate(f.date)) fail("Enter a valid start date.");
    if (lot && !f.date && !validDate(c.effectiveDate))
      fail("Enter a date too. Planning uses it until a build with that lot number is planned.");
    c.sites = f.date || lot ? [...rest, { plant: p.id, date: f.date || c.effectiveDate, fromLot: lot }] : rest;
    if (!c.sites.length) delete c.sites;
    log(s, u, "Plant start set", c.id, p.id + ": " + (lot ? "from lot " + lot : f.date || "same as the ECO"));
    return c.id;
  }
  if (kind === "plantDisposition") {
    const item = f.item || "",
      plant = f.plant || "";
    if (item && !itemById(s, item)) fail("Choose a part.");
    if (plant && !plantById(s, plant)) fail("Choose a plant.");
    if (!item && !plant) fail("Choose a part, a plant or both. The ECO already has one disposition for everything else.");
    const rest = (c.dispositions || []).filter((d) => d.item !== item || d.plant !== plant);
    if (f.action && !DISPOSITIONS.includes(f.action)) fail("Choose a disposition from the list.");
    const unitCost = Number(f.unitCost || 0);
    if (!Number.isFinite(unitCost) || unitCost < 0) fail("Enter a rework cost of zero or more.");
    c.dispositions = f.action
      ? [...rest, { item, plant, action: f.action, unitCost: /^rework/i.test(f.action) ? unitCost : 0 }]
      : rest;
    if (!c.dispositions.length) delete c.dispositions;
    log(s, u, "Disposition set", c.id, [item || "all parts", plant || "all plants", f.action || "removed"].join(" · "));
    return c.id;
  }
  fail("Unknown plant action.");
}
