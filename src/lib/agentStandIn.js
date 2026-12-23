// Practice drafter. A scripted stand-in with the same shape as the Claude client.
// It uses no AI: it finds part numbers and dates with simple text rules, then walks the same
// tools and the same checks as the real agent. The demo and the tests use it, because
// neither has a Claude API key.
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const iso = (y, m, d) => y + "-" + String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0");

/** Dates written out in words or as 2027-03-31, with the words before each one. */
function dates(text) {
  const out = [];
  const add = (m, y, mo, d) => out.push({ date: iso(y, mo, d), before: text.slice(Math.max(0, m.index - 70), m.index).toLowerCase() });
  for (const m of text.matchAll(/\b(20\d\d)-(\d\d)-(\d\d)\b/g)) add(m, m[1], m[2], m[3]);
  for (const m of text.matchAll(/\b(\d{1,2})[ -]([A-Za-z]{3,9})[ -](20\d\d)\b/g)) {
    const mo = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1;
    if (mo) add(m, m[3], mo, m[1]);
  }
  for (const m of text.matchAll(/\b([A-Za-z]{3,9}) (\d{1,2}),? (20\d\d)\b/g)) {
    const mo = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1;
    if (mo) add(m, m[3], mo, m[2]);
  }
  return out;
}
const near = (list, re) => list.find((x) => re.test(x.before.split(/[.\n]/).at(-1)))?.date ?? null;

export function standIn() {
  let count = 0;
  const reply = (blocks) => ({
    model: "practice",
    stop_reason: blocks.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn",
    content: blocks,
  });
  const use = (name, input) => ({ type: "tool_use", id: "practice_" + ++count, name, input });
  return {
    beta: {
      messages: {
        async create({ messages }) {
          const notice = messages[0].content.split("<supplier_notice>")[1].split("</supplier_notice>")[0];
          // What each tool returned so far, by tool name.
          const calls = messages.flatMap((m) => (m.role === "assistant" ? m.content : [])).filter((b) => b.type === "tool_use");
          const results = new Map(messages.flatMap((m) => (m.role === "user" && Array.isArray(m.content) ? m.content : [])).map((r) => [r.tool_use_id, r]));
          const got = (name) => calls.filter((c) => c.name === name && !results.get(c.id)?.is_error).map((c) => ({ input: c.input, data: JSON.parse(results.get(c.id).content) }));

          if (!calls.length) {
            const words = [...new Set(notice.match(/\b[A-Z0-9][A-Z0-9-]{4,}\b/gi) || [])].filter((w) => /\d/.test(w) && !/^20\d\d-\d\d-\d\d$/.test(w)).slice(0, 15);
            if (!words.length) return reply([{ type: "text", text: "No part number was found in this text." }]);
            return reply(words.map((number) => use("find_part", { number })));
          }
          const found = [...new Map(got("find_part").flatMap((r) => r.data.matches).map((m) => [m.item, m])).values()].slice(0, 5);
          if (!found.length) return reply([{ type: "text", text: "None of the part numbers in this notice is in Boxy, so there is nothing to change." }]);
          if (calls.some((c) => c.name === "propose_change_request")) return reply([{ type: "text", text: "The draft was not accepted. Raise the ECR by hand." }]);
          if (!calls.some((c) => c.name === "supply_impact"))
            return reply([
              use("supply_impact", { items: found.map((f) => f.item) }),
              ...found.flatMap((f) => [use("where_used", { item: f.item }), use("rank_alternates", { item: f.item }), use("list_open_changes", { item: f.item })]),
            ]);

          const lead = found[0];
          const supply = got("supply_impact")[0]?.data.items || [];
          const products = [...new Set(got("where_used").flatMap((r) => r.data.finishedProducts))];
          const alt = got("rank_alternates").find((r) => r.input.item === lead.item)?.data.alternates.find((a) => a.kind === "Different part");
          const open = got("list_open_changes").flatMap((r) => r.data.open);
          const when = dates(notice);
          const lastOrder = near(when, /last[- ]time[- ]buy|last (?:date to )?order|final order|orders? (?:accepted )?(?:until|by)/),
            lastShip = near(when, /last (?:shipment|ship|delivery)|final shipment|deliver/);
          const short = supply.find((x) => x.item === lead.item)?.short || 0;
          return reply([
            use("propose_change_request", {
              title: (lead.mpn || lead.item) + " end of life: secure supply for " + lead.item,
              problem:
                "The supplier notice says " + (lead.mpn || lead.item) + " is being discontinued. In Boxy this is " + lead.item + ", " + lead.description + ". " +
                (products.length ? "It is used in " + products.join(", ") + "." : "No product in the build plan uses it today."),
              recommendedAction: alt ? "Last-time buy and switch" : "Last-time buy",
              rationale:
                (short > 0 ? "Stock and open orders do not cover the build plan. " : "Stock and open orders cover the build plan, but not later demand. ") +
                (alt ? "Boxy lists " + alt.item + " as a substitute with the status " + alt.qualification + ". A last-time buy keeps production running while it is qualified." : "Boxy lists no substitute part, so a last-time buy is the only way to keep supply for now."),
              reason: "Supply",
              priority: short > 0 ? "High" : "Medium",
              affectedItems: found.map((f) => f.item),
              replacementItem: alt?.item ?? null,
              lastOrderDate: lastOrder,
              lastShipDate: lastShip,
              noticeReference: notice.match(/\b(?:PDN|PCN|EOL|notice(?: no\.?| number)?)[ :#-]*([A-Z0-9][A-Z0-9-]*\d[A-Z0-9-]*)/i)?.[1] ?? null,
              openQuestions: [
                !lastOrder && "The notice gives no clear last order date. Ask the supplier.",
                "How many months of demand should the last-time buy cover?",
                alt && alt.qualification !== "Approved" && "What testing does " + alt.item + " still need?",
                ...open.map((c) => c.id + " already covers this part. Should this request join it?"),
              ].filter(Boolean),
            }),
          ]);
        },
      },
    },
  };
}

/** A made-up notice about a part in the demo data. */
export const SAMPLE_NOTICE = `PRODUCT DISCONTINUATION NOTICE
Notice number: PDN-2026-118

Dear customer,

We will stop making the connector cage listed below. Demand for this generation has fallen and the tooling is at the end of its life.

Part number: AMP-QDD4-CAGE
Last time buy: 30 June 2027
Last shipment: 17 December 2027

Orders placed after the last time buy date cannot be accepted. Last time buy orders cannot be cancelled or returned.

Please contact your sales representative with any questions.`;
