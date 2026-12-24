// Planning feed, version 2: the same flat tables as version 1, with the plant on every row that
// differs by plant. A planning system that reads only these tables gets the same shortages as the
// Plants page. Version 1 stays as it was for systems that already read it.
//
// The tables read the same plant view the planning engine runs on, so the two cannot drift apart.
import { validDate, openReceipts } from "./exchange.js";
import { currentRev, stockOf } from "./rules.js";
import { cutoverAt, dispositionAt, mainPlant, plantBuilds, plantById, plantsOf } from "./plants.js";
import { faultyAt } from "./faulty.js";
import { plantView } from "./plantview.js";
import { mbomFor } from "./mbom.js";
import { deviationState, isLive, remainingOf } from "./deviations.js";
import { effectivity, hidden, PLANNING_TABLES, planningFeed } from "./planning.js";

/** Every plant with the record narrowed to it. */
const atPlants = (s) => plantsOf(s).map((p) => ({ plant: p.id, view: plantView(s, p.id) }));

const stockRows = (s) =>
  atPlants(s).flatMap(({ plant, view }) =>
    [...new Set([...Object.keys(view.stock), ...(view.requisitions || []).map((r) => r.item)])]
      .filter((id) => !hidden(s, id))
      .map((id) => {
        const x = stockOf(view, id);
        return { plant, id, x, orders: openReceipts(x) };
      }),
  );

/** One row per plant for every row of a version 1 cutover table, with the plant's own start date. */
const byPlant = (s, name) =>
  PLANNING_TABLES[name][2](s).flatMap((row) => {
    const c = s.changes.find((x) => x.id === row.change);
    return plantsOf(s).map((p) => {
      const { effectiveDate, ...rest } = row;
      return { c, row: { ...rest, plant: p.id, effectiveDate: cutoverAt(s, c, p.id).date || null } };
    });
  });
const withPlant = ([about, columns], more, rows, extra = []) => [
  about + more,
  [...columns.toSpliced(columns[0] === "change" ? 1 : 0, 0, "plant"), ...extra],
  rows,
];

/** name: [what it holds, column names, rows(state)] */
export const PLANNING_TABLES_V2 = {
  plants: [
    "Every plant. The main plant holds whatever stock and builds the others do not.",
    ["plant", "name", "country", "main"],
    (s) => plantsOf(s).map((p) => ({ plant: p.id, name: p.name || "", country: p.country || "", main: p.id === mainPlant(s).id })),
  ],
  items: PLANNING_TABLES.items,
  "item-plants": [
    "Which revision of each item a plant uses, from which date, with that revision's lead time. For a made item the lead time is its build time.",
    ["plant", "item", "revision", "effectiveFrom", "effectiveTo", "lifecycle", "leadTimeWeeks"],
    (s) =>
      atPlants(s).flatMap(({ plant, view }) =>
        effectivity(view)
          .filter((x) => !hidden(s, x.rev.itemId))
          .map((x) => ({
            plant,
            item: x.rev.itemId,
            revision: x.rev.rev,
            effectiveFrom: x.from,
            effectiveTo: x.to,
            lifecycle: x.rev.lifecycle ?? "",
            leadTimeWeeks: x.rev.leadTimeWeeks ?? null,
          })),
      ),
  ],
  bom: [
    "The BOM each plant builds from: its own released plant BOM, or the engineering BOM when it has none. Multiply quantity by 1 + scrapPercent / 100.",
    ["plant", "parent", "parentRevision", "effectiveFrom", "effectiveTo", "component", "quantity", "scrapPercent", "unit", "source"],
    (s) => {
      const engineering = new Map();
      for (const l of s.bomLines) {
        if (!engineering.has(l.parentRevId)) engineering.set(l.parentRevId, []);
        engineering.get(l.parentRevId).push(l);
      }
      const unit = new Map(s.items.map((i) => [i.id, currentRev(s, i.id)?.uom ?? ""]));
      return atPlants(s).flatMap(({ plant, view }) =>
        effectivity(view)
          .filter((x) => !hidden(s, x.rev.itemId))
          .flatMap((x) => {
            const own = s.mboms?.length ? mbomFor(s, x.rev.itemId, plant, x.rev.id) : null;
            return (own?.lines || engineering.get(x.rev.id) || [])
              .filter((l) => l.qty > 0)
              .map((l) => ({
                plant,
                parent: x.rev.itemId,
                parentRevision: x.rev.rev,
                effectiveFrom: x.from,
                effectiveTo: x.to,
                component: l.childItemId,
                quantity: l.qty,
                scrapPercent: (own && l.scrapPct) || 0,
                unit: unit.get(l.childItemId) ?? "",
                source: own ? "Plant" : "Engineering",
              }));
          }),
      );
    },
  ],
  sources: PLANNING_TABLES.sources,
  inventory: withPlant(PLANNING_TABLES.inventory, " By plant.", (s) =>
    stockRows(s).map(({ plant, id, x, orders }) => ({
      plant,
      item: id,
      onHand: x.onHand || 0,
      onOrder: orders.reduce((n, d) => n + d.qty, 0),
      safetyStock: x.safety || 0,
      serviceReserve: x.service || 0,
    })),
  ),
  receipts: withPlant(PLANNING_TABLES.receipts, " By receiving plant.", (s) =>
    stockRows(s).flatMap(({ plant, id, x, orders }) =>
      orders.map((d) => ({
        plant,
        item: id,
        order: (x.deliveries && d.line) || "",
        quantity: d.qty,
        dueDate: validDate(d.date) ? d.date : null,
      })),
    ),
  ),
  demand: [
    "The build plan by plant: what is to be built, how many, when, and the lot if one is set.",
    ["plant", "item", "date", "quantity", "lot"],
    (s) =>
      plantBuilds(s)
        .filter((b) => !hidden(s, b.itemId))
        .map((b) => ({ plant: b.plant, item: b.itemId, date: b.date || null, quantity: b.qty, lot: b.lot })),
  ],
  cutovers: withPlant(PLANNING_TABLES.cutovers, " One row per plant, with that plant's start date and what it does with leftover stock. When scrapServiceReserve is true the item is faulty and its spares are scrapped too.", (s) =>
    byPlant(s, "cutovers").map(({ c, row }) => ({
      ...row,
      stockDisposition: dispositionAt(c, row.item, row.plant).action || "",
      scrapServiceReserve: faultyAt(s, c, row.plant).includes(row.item),
    })),
    ["scrapServiceReserve"],
  ),
  "cutover-lines": withPlant(
    PLANNING_TABLES["cutover-lines"],
    " One row per plant. These are engineering BOM changes; the bom table already has the plant's own lines. When scrapServiceReserve is true the removed component is faulty and all its stock is scrapped, spares included.",
    (s) =>
      byPlant(s, "cutover-lines").map(({ c, row }) => ({
        ...row,
        scrapServiceReserve: row.action === "Removed" && faultyAt(s, c, row.plant).includes(row.component),
      })),
    ["scrapServiceReserve"],
  ),
  "purchase-requests": withPlant(PLANNING_TABLES["purchase-requests"], " With the plant it is for.", (s) =>
    PLANNING_TABLES["purchase-requests"][2](s).map((row) => {
      const plant = s.requisitions.find((r) => r.id === row.request)?.plant;
      return { ...row, plant: plantById(s, plant) ? plant : mainPlant(s).id };
    }),
  ),
  deviations: [
    "Approved permissions to use a substitute for a limited quantity and time. Each covers only what would otherwise be short, and adds that quantity to the need for the substitute. Work through them in the order listed.",
    ["deviation", "plant", "item", "substitute", "remainingQuantity", "from", "to", "status"],
    (s) =>
      (s.deviations || [])
        .filter((d) => d.substitute && isLive(d) && ![d.item, d.substitute].some((id) => hidden(s, id)))
        .map((d) => ({
          deviation: d.id,
          plant: d.plant,
          item: d.item,
          substitute: d.substitute,
          remainingQuantity: remainingOf(d),
          from: d.from,
          to: d.to,
          status: deviationState(d),
        })),
  ],
};

const EVERY_PLANT_TABLE = ["plants", "item-plants", "bom", "inventory", "receipts", "demand", "cutovers", "cutover-lines", "purchase-requests"];
// Which tables to load again after a change to each part of the record.
const TOUCHES_V2 = {
  items: ["items"],
  revisions: ["items", "item-plants", "bom", "cutovers", "cutover-lines"],
  bomLines: ["bom", "cutover-lines"],
  changes: ["cutovers", "cutover-lines", "bom", "item-plants"],
  stock: ["inventory", "receipts"],
  buildPlan: ["demand", "cutovers", "cutover-lines", "item-plants", "bom"], // a lot can set a plant's start date
  aml: ["sources"],
  avl: ["sources"],
  mfrParts: ["sources"],
  requisitions: ["purchase-requests", "inventory", "receipts"],
  plants: EVERY_PLANT_TABLE,
  plantStock: ["inventory", "receipts"],
  receiptPlants: ["inventory", "receipts"],
  mboms: ["bom"],
  deviations: ["deviations"],
};

export const FEED_V2 = { base: "/api/v2/planning", tables: PLANNING_TABLES_V2, touches: TOUCHES_V2 };
/** Answer GET /api/v2/planning/... Same shape of answer as version 1. */
export const planningFeedV2 = (s, seg, qs, eventOf) => planningFeed(s, seg, qs, eventOf, FEED_V2);

export const PLANNING_ROUTES_V2 = [
  ["GET /api/v2/planning", "Planning feed by plant: the list of tables, row counts, the record's serial and your starting position for events."],
  ["GET /api/v2/planning/{table}", "One table by plant: " + Object.keys(PLANNING_TABLES_V2).join(", ") + ". Add ?format=csv for a file."],
  ["GET /api/v2/planning/events", "What moved since ?after=position, and which version 2 tables to load again."],
];
