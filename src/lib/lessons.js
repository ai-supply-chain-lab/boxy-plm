import { financeState } from "./finance.js";
import { plantName } from "./plants.js";
// The learning path. Answers are computed from the live data, so they stay right after changes are released.
import {
  flatBom,
  whereUsed,
  sourcingFlags,
  amlOf,
  avlOf,
  bomOf,
  currentRev,
  supplyPosition,
  lastTimeBuy,
  shortDate,
} from "./rules.js";

const KEY = "boxy-plm-learn-v1";
export function readProgress() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {
    return {};
  }
}
export function writeProgress(p) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* ignore */
  }
}

const qtyIn = (s, top, part) =>
  flatBom(s, top).find((r) => r.item.id === part)?.qty || 0;
const usd = (n) => `$${Number(n).toFixed(2)}`;

/** The ECO that carries out ECR-0012, and how far it has got. Shared by Home and lesson 4. */
export function demoState(s) {
  const eco = s.changes.find(
    (c) =>
      c.type === "ECO" &&
      c.linked.includes("ECR-0012") &&
      c.status !== "Cancelled",
  );
  const rev = (id) =>
    eco &&
    s.revisions.find(
      (r) => r.itemId === id && r.ecoId === eco.id && r.status !== "Superseded",
    );
  const swapped =
    !!eco &&
    ["200-00021", "200-00022"].every((id) => {
      const r = rev(id);
      const kids = r ? bomOf(s, r.id).map((l) => l.childItemId) : [];
      return kids.includes("320-00315") && !kids.includes("320-00310");
    });
  const newReady = !!eco && rev("320-00315")?.lifecycle === "Production";
  const sc = eco?.approvals.find((a) => a.role === "Supply Chain");
  const st = eco?.status;
  return {
    eco,
    swapped,
    newReady,
    dated: !!eco && !!eco.effectiveDate && !!eco.disposition,
    submitted: ["In Review", "Approved", "Released"].includes(st),
    scSigned: sc?.decision === "Approved" && !!sc.comment,
    approved: ["Approved", "Released"].includes(st),
    moneySigned: !!eco && sc?.decision === "Approved" && financeState(s, eco).valid,
    released: st === "Released",
  };
}

export function buildLessons(s) {
  const d = demoState(s);
  const ecoTo = d.eco ? `change-${d.eco.id}` : "change-ECR-0012";

  // lesson 1
  const memPerWs = qtyIn(s, "100-00010", "310-00201");
  const memEmber = qtyIn(s, "100-00011", "310-00201");
  const longest = flatBom(s, "100-00010")
    .slice()
    .sort((a, b) => b.rev.leadTimeWeeks - a.rev.leadTimeWeeks)[0];
  const leadOptions = ["300-00101", "310-00201", "320-00320", "410-00012"];
  if (longest && !leadOptions.includes(longest.item.id))
    leadOptions[3] = longest.item.id;

  // lesson 2
  const users = whereUsed(s, "320-00310");
  const vrmPerWs = qtyIn(s, "100-00011", "320-00310");

  // lesson 3
  const flagText =
    sourcingFlags(s, "320-00310")
      .map((f) => f.text)
      .sort()
      .join(" and ") || "No flags";
  const offers = amlOf(s, "310-00201").flatMap((a) =>
    avlOf(s, a.part.id).map((v) => ({
      value: v.id,
      lead: v.leadTimeWeeks,
      price: v.unitPrice,
      label: `${a.mfr?.name} from ${v.supplier?.name}: ${v.leadTimeWeeks} wk, ${usd(v.unitPrice)}, MOQ ${v.moq.toLocaleString()}`,
    })),
  );
  const fastest = offers.slice().sort((a, b) => a.lead - b.lead)[0];
  const cheapest = offers.slice().sort((a, b) => a.price - b.price)[0];

  // lesson 5
  const pos = supplyPosition(s, "320-00310");
  const sites = (pos.plants || []).map(
    (p) =>
      `${plantName(s, p.plant)}: needs ${p.gross.toLocaleString()}, holds ${p.onHand.toLocaleString()}${p.onOrder ? ` plus ${p.onOrder.toLocaleString()} on order` : ""}, short ${p.net.toLocaleString()}.`,
  );
  const ltb = lastTimeBuy(s, "320-00310");
  const perWs = qtyIn(s, "100-00011", "320-00310");
  const gapEcr = s.changes.find(
    (c) =>
      c.type === "ECR" &&
      c.id !== "ECR-0012" &&
      c.reason === "Supply" &&
      ["Submitted", "In Work", "Closed"].includes(c.status) &&
      ["320-00310", "200-00031"].every((id) =>
        c.affected.some((a) => a.itemId === id),
      ),
  );

  return [
    {
      id: "l1",
      title: "Read a BOM",
      minutes: 5,
      objective: "Turn a build plan into the number of parts you need.",
      why: 'When someone says "we are building 25 workstations", the BOM tells you how many of each part that means. This is the gross requirement: before stock, open orders and minimum order sizes.',
      tasks: [
        {
          id: "l1a",
          type: "number",
          go: {
            to: "bom-100-00010",
            label: "Open the Halcyon workstation BOM",
          },
          prompt:
            "How many GDDR6 memory chips (310-00201) go into one Halcyon workstation (100-00010)?",
          answer: memPerWs,
          right: `${memPerWs / 4} per card times 4 cards. That multiplied number is the Ext qty column.`,
          hint: "Find 310-00201 under the card and read Ext qty, not Qty. Qty is per card.",
          worked: `Each card has ${memPerWs / 4}. The workstation has 4 cards. ${memPerWs / 4} x 4 = ${memPerWs}.`,
        },
        {
          id: "l1b",
          type: "number",
          go: {
            to: "bom-100-00011",
            label: "Open the Ember workstation BOM",
          },
          prompt:
            "The plan is 25 Ember workstations (100-00011). How many GDDR6 chips is that?",
          answer: memEmber * 25,
          right: `${memEmber} per workstation times 25. Flattened totals gives you the per-unit number in one line.`,
          hint: "Switch to Flattened totals, find 310-00201, then multiply by 25.",
          worked: `Flattened totals shows ${memEmber} per workstation. ${memEmber} x 25 = ${(memEmber * 25).toLocaleString()}.`,
        },
        {
          id: "l1c",
          type: "select",
          go: { to: "item-300-00101", label: "Check a part: open 300-00101" },
          prompt:
            "Which part in the Halcyon workstation has the longest lead time?",
          options: leadOptions.map((id) => ({
            value: id,
            label: `${id} ${currentRev(s, id)?.description}`,
          })),
          answer: longest?.item.id,
          right: `${longest?.rev.leadTimeWeeks} weeks. With no stock, you cannot promise a build sooner than the longest lead time in the BOM.`,
          hint: "Lead time is on each part's Specs tab. Custom chips usually take longest.",
          worked: `${longest?.item.id} takes ${longest?.rev.leadTimeWeeks} weeks, about half a year.`,
        },
      ],
    },
    {
      id: "l2",
      title: "Where-used",
      minutes: 4,
      objective: "Find every product a part problem will hit, before you act.",
      why: "A change request lists the parts its author thought of. Where-used lists the parts that are really affected. Planners who check where-used catch the product everyone else forgot.",
      tasks: [
        {
          id: "l2a",
          type: "number",
          go: {
            to: "item-320-00310",
            label: "Open 320-00310, then its Where-used tab",
          },
          prompt:
            "How many cards use the VRM controller 320-00310 directly (level 1)?",
          answer: users.length,
          right:
            users.length === 4
              ? "Four cards. ECR-0012 lists only two of them."
              : `${users.length} today. It was four before the first fix released.`,
          hint: "Count the level 1 rows on the Where-used tab. Do not rely on what the change request lists.",
          worked: `Level 1 rows: ${users.map((u) => u.item.number).join(", ")}.`,
        },
        {
          id: "l2b",
          type: "select",
          go: { to: "change-ECR-0012", label: "Compare with ECR-0012" },
          prompt:
            "Which Production card uses 320-00310 but is not listed on ECR-0012?",
          options: ["200-00021", "200-00022", "200-00031", "200-00023"].map(
            (id) => ({
              value: id,
              label: `${id} ${currentRev(s, id)?.description}`,
            }),
          ),
          answer: "200-00031",
          right:
            "The Ember E2. It is in Production and nobody asked to fix it.",
          hint: "List the cards on the Where-used tab, then cross off the ones on the ECR.",
          worked:
            "Where-used shows 200-00021, 200-00022, 200-00030 and 200-00031. The ECR has the first two. 200-00030 is Not for New Design; 200-00031 is Production.",
        },
        {
          id: "l2c",
          type: "number",
          go: {
            to: "bom-100-00011",
            label: "Open the Ember workstation BOM",
          },
          prompt:
            "How many 320-00310 controllers are in one Ember workstation (100-00011)?",
          answer: vrmPerWs,
          right:
            "Two per E2 card, four cards. Every one of them depends on a part that is going away.",
          hint: "Use Flattened totals on 100-00011.",
          worked: `2 per card x 4 cards = ${vrmPerWs}.`,
        },
      ],
    },
    {
      id: "l3",
      title: "Supply risk",
      minutes: 5,
      objective: "Read the approved manufacturers and suppliers like a buyer.",
      why: "The Sourcing tab answers three planner questions: who may we buy from, how long does it take, and what is the smallest order. Flags tell you where the risk is.",
      tasks: [
        {
          id: "l3a",
          type: "select",
          go: { to: "item-320-00310", label: "Open 320-00310" },
          prompt: "Which supply flags does 320-00310 carry?",
          options: [
            "Manufacturer EOL and Single source",
            "Manufacturer EOL",
            "Single source",
            "No flags",
          ].map((x) => ({ value: x, label: x })),
          answer: flagText,
          right:
            "One manufacturer, and that manufacturer is stopping the part. The worst combination.",
          hint: "The flags sit next to the lifecycle badge at the top of the item.",
          worked: "It shows both Single source and Manufacturer EOL.",
        },
        {
          id: "l3b",
          type: "select",
          go: { to: "item-310-00201", label: "Open 310-00201, then Sourcing" },
          prompt:
            "You need GDDR6 chips (310-00201) fast. Which approved offer has the shortest lead time?",
          options: offers,
          answer: fastest?.value,
          right: "Fastest, but the highest price. Speed costs money.",
          hint: "Compare the Lead time column across both manufacturers.",
          worked: `${fastest?.label}.`,
        },
        {
          id: "l3c",
          type: "select",
          go: { to: "item-310-00201", label: "Same Sourcing tab" },
          prompt: "And which offer is cheapest per chip?",
          options: offers,
          answer: cheapest?.value,
          right: `Cheapest, but slower and with a large minimum order. The gap to the fastest offer is ${usd((fastest?.price || 0) - (cheapest?.price || 0))} a chip.`,
          hint: "Compare Unit price, then look at what the MOQ commits you to.",
          worked: `${cheapest?.label}.`,
        },
        {
          id: "l3d",
          type: "select",
          go: { to: "home", label: "See Supply exposure on Home" },
          prompt:
            "Two parts have a manufacturer end-of-life notice. Which one needs action?",
          options: ["320-00310", "510-00076"].map((id) => ({
            value: id,
            label: `${id} ${currentRev(s, id)?.description}`,
          })),
          answer: "320-00310",
          right:
            "It is still built into Production cards. 510-00076 is already Obsolete and used nowhere, so nothing depends on it.",
          hint: "Check each part's Where-used tab. A part nobody uses is not a risk.",
          worked: "320-00310 has parents in Production. 510-00076 has none.",
        },
      ],
    },
    {
      id: "l4",
      title: "Worked example: retire an end-of-life part",
      minutes: 10,
      objective:
        "Follow one change from request to release, and do the planner's part yourself.",
      why: "You are Marco, the supply planner. You raised ECR-0012 because the controller you buy is going end of life. Priya, the engineer, designs the fix. You decide when orders switch and what happens to stock, and you sign off.",
      tasks: [
        {
          id: "l4a",
          type: "state",
          who: "Priya, Engineer",
          done: !!d.eco,
          go: { to: "change-ECR-0012", label: "Open ECR-0012" },
          prompt:
            "Turn the request into a change order. Open ECR-0012, act as Priya, and click Create ECO from this ECR.",
        },
        {
          id: "l4b",
          type: "state",
          who: "Priya, Engineer",
          done: d.swapped,
          go: { to: ecoTo, label: "Open the ECO" },
          prompt:
            "Swap the part on both cards. In the ECO, click Edit Rev on each card, open its BOM tab and replace 320-00310 with 320-00315.",
        },
        {
          id: "l4c",
          type: "state",
          who: "Priya, Engineer",
          done: d.newReady,
          go: { to: ecoTo, label: "Open the ECO" },
          prompt:
            "Make the new controller buyable. Add 320-00315 to the ECO and set its lifecycle to Production. Set 320-00310 to Not for New Design.",
        },
        {
          id: "l4d",
          type: "state",
          who: "You, Marco",
          done: d.dated,
          go: { to: ecoTo, label: "Open the ECO" },
          prompt:
            "Your part: in the ECO Summary, set the effective date (when orders and builds switch) and the disposition of the old stock.",
        },
        {
          id: "l4e",
          type: "state",
          who: "Anyone",
          done: d.submitted,
          go: { to: ecoTo, label: "Open the ECO" },
          prompt:
            "Submit the ECO for approval once the next-step box turns green.",
        },
        {
          id: "l4f",
          type: "state",
          who: "You, Marco",
          done: d.scSigned,
          go: { to: ecoTo, label: "Open the ECO" },
          prompt:
            "Read the financial impact, complete the Supply Chain checklist and describe how to handle leftover stock. Approve and sign in one step. Then act as Lee and Dana to sign their steps.",
        },
        {
          id: "l4f2",
          type: "state",
          who: "Marco, Supply Chain",
          done: d.moneySigned,
          go: { to: ecoTo, label: "Open the ECO" },
          prompt:
            "Check the financial gate. If a separate signature is still needed, review the latest amounts and sign the financial impact.",
        },
        {
          id: "l4g",
          type: "state",
          who: "Priya, Engineer",
          done: d.released,
          go: { to: ecoTo, label: "Open the ECO" },
          prompt:
            "Release the ECO. The record changes today. Stock and open orders do not: they follow your effective date and disposition.",
        },
        {
          id: "l4h",
          type: "select",
          go: { to: ecoTo, label: "Try it in the ECO" },
          prompt:
            "If Priya sets 320-00310 to Obsolete instead, the app blocks the ECO. Why?",
          options: [
            { value: "a", label: "Obsolete parts cannot have a manufacturer" },
            {
              value: "b",
              label:
                "A Production card outside this ECO (200-00031) still uses it",
            },
            { value: "c", label: "Only an Admin can make a part Obsolete" },
          ],
          answer: "b",
          right:
            "A Production product may not contain an Obsolete part. The E2 still does, so the old controller has to stay buyable for now.",
          hint: "Read the red message in the next-step box when you try it.",
          worked:
            "The E2 card 200-00031 is not on this ECO and still uses 320-00310.",
        },
      ],
    },
    {
      id: "l5",
      title: "On your own: close the gap",
      minutes: 8,
      objective:
        "Size a last-time buy and raise the request the first one missed.",
      why: "The first ECO fixes two cards. The Ember E2 still uses the old controller. Until it is redesigned, you have to cover it from one final order, placed before the manufacturer's deadline. Do lesson 4 first: releasing that fix changes how many you need.",
      tasks: [
        {
          id: "l5a",
          type: "number",
          go: {
            to: "item-320-00310",
            label: "Open 320-00310, then its Supply plan tab",
          },
          prompt: `Last-time buy for 320-00310${ltb ? `, closing ${shortDate(ltb.date + "T12:00:00")}` : ""}. Work it out yourself first: add up the need by product, take off stock, round up to the MOQ. How many do you order?`,
          answer: pos.buy,
          right: `${pos.plants ? sites.join(" ") + " Together" : `Need ${pos.gross.toLocaleString()}, hold ${pos.onHand.toLocaleString()}${pos.onOrder ? ` plus ${pos.onOrder.toLocaleString()} on order` : ""},`} short ${pos.net.toLocaleString()}, rounded up to lots of ${pos.moq.toLocaleString()}. Miss the deadline and there is no second chance.`,
          hint: pos.plants
            ? "Work out each plant by itself: need minus on hand minus on order. Add the shortages, then round up to the order multiple. The Supply plan tab shows each number."
            : "Gross requirement minus on hand minus on order, then round up to the order multiple. The Supply plan tab shows each number.",
          worked: pos.plants ? `${sites.join(" ")} Together ${pos.net.toLocaleString()}. Rounded up to the next ${pos.moq.toLocaleString()} = ${pos.buy.toLocaleString()}.` : `${pos.byProduct.map((r) => `${r.builds} x ${r.per}`).join(" + ") || "0"} = ${pos.gross.toLocaleString()}. Less ${pos.onHand.toLocaleString()} on hand${pos.onOrder ? ` and ${pos.onOrder.toLocaleString()} on order` : ""} = ${pos.net.toLocaleString()}. Rounded up to the next ${pos.moq.toLocaleString()} = ${pos.buy.toLocaleString()}.`,
        },
        {
          id: "l5c",
          type: "select",
          go: { to: "supply", label: "Open the Supply plan" },
          prompt:
            "On the Supply plan, raise the Ember workstation build (100-00011) by 10 and watch 320-00310. What happens to its net shortage?",
          options: [
            { value: "a", label: "Nothing: stock covers it" },
            { value: "b", label: `It rises by ${10 * perWs}` },
            { value: "c", label: "It rises by 10" },
          ],
          answer: "b",
          right: `Each workstation carries ${perWs} of them, so 10 more builds need ${10 * perWs} more parts. Every build-plan change ripples through the BOM like this.`,
          hint: "Quantity per product matters: check the Qty per product column on the part's Supply plan tab.",
          worked: `10 builds x ${perWs} per workstation = ${10 * perWs}.`,
        },
        {
          id: "l5b",
          type: "state",
          who: "You, Marco",
          done: !!gapEcr,
          go: { to: "new-ecr", label: "Raise a new ECR" },
          prompt:
            "Raise and submit a new ECR, reason Supply, with 320-00310 and 200-00031 as affected items. No hints: you have seen every step.",
        },
      ],
    },
  ];
}

export function lessonStats(lessons, progress) {
  const done = (t) => (t.type === "state" ? t.done : !!progress[t.id]);
  const per = lessons.map((l) => ({
    id: l.id,
    done: l.tasks.filter(done).length,
    total: l.tasks.length,
  }));
  return {
    per,
    done: per.reduce((a, b) => a + b.done, 0),
    total: per.reduce((a, b) => a + b.total, 0),
    isDone: done,
  };
}
