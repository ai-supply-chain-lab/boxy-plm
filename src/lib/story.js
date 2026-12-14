// The guided story: one end-of-life part, followed from the notice to the ERP
// handoff in about five minutes. Steps are worked out from the live record, so
// the story always knows where you are, even after a reload.
import { demoState } from "./lessons.js";
import { bomOf } from "./rules.js";

const KEY = "boxy-story-v1";
const OLD = "320-00310",
  NEW = "320-00315",
  CARDS = ["200-00021", "200-00022"],
  ECR = "ECR-0012";

export function readStory() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY));
    return v && typeof v === "object" ? { seen: {}, ...v } : { seen: {} };
  } catch {
    return { seen: {} };
  }
}
export function writeStory(v) {
  try {
    localStorage.setItem(KEY, JSON.stringify(v));
  } catch {
    /* storage blocked: the story still works until the page reloads */
  }
}

/** The person who plays a role in the demo. role: Engineer, or an approval department. */
export function persona(s, role) {
  if (!role) return null;
  return (
    s.users.find((u) =>
      role === "Engineer" ? u.role === "Engineer" : u.approvalRole === role,
    ) || null
  );
}

/**
 * Every step with its live status.
 * who: the role that can do it (null: anyone). manual: nothing in the record
 * proves it, so the reader moves on with Next. rev and tab open a part on its
 * pending revision and the right tab.
 */
export function storySteps(s, seen = {}) {
  const d = demoState(s),
    eco = d.eco,
    ecoTo = eco ? "change-" + eco.id : "change-" + ECR;
  const pend = (itemId) =>
    eco &&
    s.revisions.find(
      (r) => r.itemId === itemId && r.ecoId === eco.id && r.status === "Pending",
    );
  const unswapped = CARDS.filter((id) => {
    const r = pend(id);
    return r && bomOf(s, r.id).some((l) => l.childItemId === OLD);
  });
  const newPend = pend(NEW);
  const waiting = eco?.approvals.find((a) => !a.decision);
  const begun = !!eco;

  return [
    {
      id: "problem",
      title: "Meet the problem",
      todo: `Open part ${OLD}. Its maker has announced end of life, and the build plan is already short.`,
      why: "A planner sees a shortage. An engineer sees a redesign. Boxy treats it as one change with a cost.",
      who: "Supply Chain",
      go: { to: "item-" + OLD, label: "Open the part" },
      manual: true,
      done: begun || !!seen.problem,
    },
    {
      id: "eco",
      title: "Turn the request into a change order",
      todo: `On ${ECR}, click Create ECO from this ECR. Every affected part gets a pending revision that nothing in production sees yet.`,
      why: "The request says what is wrong. The change order holds the fix, and it is the only way a design reaches production.",
      who: "Engineer",
      go: { to: "change-" + ECR, label: "Open " + ECR },
      done: begun,
    },
    {
      id: "swap",
      title: "Swap the part on both cards",
      todo: unswapped.length
        ? `On the BOM tab, click Replace on the ${OLD} line and choose ${NEW}. Still to do: ${unswapped.join(" and ")}.`
        : `Replace ${OLD} with ${NEW} on the BOM of both cards.`,
      why: "You edit a pending revision, so the released design stays untouched until the change is approved.",
      who: "Engineer",
      go: unswapped.length
        ? { to: "item-" + unswapped[0], label: "Open " + unswapped[0], rev: pend(unswapped[0])?.id, tab: "bom" }
        : { to: ecoTo, label: "Open the change" },
      done: d.swapped,
    },
    {
      id: "ready",
      title: "Make the new part buyable",
      todo: newPend
        ? `Set the lifecycle state of ${NEW} to Production.`
        : `In the change order, type ${NEW} under Add an affected item. Then click Edit Rev on it and set its lifecycle to Production.`,
      why: "Boxy refuses a Production card that holds an In Design part. The rule is checked for you, with the reason in plain words.",
      who: "Engineer",
      go: newPend
        ? { to: "item-" + NEW, label: "Open " + NEW, rev: newPend.id, tab: "specs" }
        : { to: ecoTo, label: "Open the change" },
      done: d.newReady,
    },
    {
      id: "date",
      title: "Choose when orders switch",
      todo: "In the Summary, find Stock run-out and click the suggested date, or set your own effective date.",
      why: "The date decides how much old stock is stranded. Boxy prices each option before you commit.",
      who: "Supply Chain",
      go: { to: ecoTo, label: "Open the change" },
      done: d.dated,
    },
    {
      id: "submit",
      title: "Read the money, then submit",
      todo: "Read the Financial impact panel: stranded stock, open orders and new purchases. Then click Submit for approval.",
      why: "The dollar effect of a design change is on the same page as the design, before anyone signs.",
      who: null,
      go: { to: ecoTo, label: "Open the change" },
      done: d.submitted,
    },
    {
      id: "sign",
      title: "Three departments sign",
      todo:
        waiting?.role === "Supply Chain"
          ? "In the Supply Chain step, tick the three checks, write what you found, then click Approve and sign financial impact."
          : waiting
            ? `In the ${waiting.role} step, click Approve.`
            : d.approved
              ? "All three approved, but the financial sign-off is missing or out of date. In the Financial impact panel, sign the financial impact."
              : "Engineering, Supply Chain and Quality each approve. Supply Chain also signs the financial impact.",
      why: "Supply Chain signs for the money, with a written reason. A release cannot happen until someone owns the dollar impact.",
      who: waiting?.role || "Supply Chain",
      go: { to: ecoTo, label: "Open the change" },
      done: d.approved && d.moneySigned,
    },
    {
      id: "release",
      title: "Release the change",
      todo: `Click Release ${eco?.id || "the change"} and confirm. All new revisions go live together.`,
      why: "The record changes now. Orders and builds follow the effective date you chose.",
      who: "Engineer",
      go: { to: ecoTo, label: "Open the change" },
      done: d.released,
    },
    {
      id: "plan",
      title: "See the plan move",
      todo: `On Overview, choose All parts and find ${OLD} and ${NEW}. Demand has split between them from the cutover date.`,
      why: "This is the point of Boxy: the release changed what to buy, with no spreadsheet in between.",
      who: "Supply Chain",
      go: { to: "desk", label: "Open Overview" },
      manual: true,
      done: d.released && !!seen.plan,
    },
    {
      id: "erp",
      title: "Hand off to the ERP",
      todo: "The release is queued with a pre-flight check. Click Simulate sync to see what the ERP would receive.",
      why: "The check catches missing dates, units and unknown parts before the ERP rejects them. Nothing leaves this computer in the demo.",
      who: "Supply Chain",
      go: { to: "erp", label: "Open ERP handoff" },
      manual: true,
      done: d.released && !!seen.erp,
    },
  ];
}

/** Where the reader is. index is the first step not done, or the step count when finished. */
export function storyProgress(s, seen = {}) {
  const steps = storySteps(s, seen);
  const at = steps.findIndex((x) => !x.done);
  const index = at < 0 ? steps.length : at;
  return {
    steps,
    index,
    step: steps[index] || null,
    doneCount: index,
    complete: index === steps.length,
  };
}
