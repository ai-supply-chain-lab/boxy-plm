import { compareExtras, isReference } from "./erpPacket.js";
export const headers = {
  stock: "part,on_hand,safety_stock",
  deliveries: "part,po_line,quantity,arrival",
  market: "part,mpn,source,available,unit_price,lead_weeks,lifecycle,as_of",
};
/** The stock file may carry a fourth column. Files with three columns still import. */
export const STOCK_SERVICE_HEADER = headers.stock + ",service_reserve";
export function validDate(x) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(x) &&
    Number.isFinite(Date.parse(x)) &&
    new Date(x).toISOString().slice(0, 10) === x
  );
}
export function columns(row, separator = ",") {
  const out = [];
  let field = "",
    quote = false;
  for (let i = 0; i < row.length; i++) {
    const c = row[i];
    if (c === '"') {
      if (quote && row[i + 1] === '"') {
        field += '"';
        i++;
      } else quote = !quote;
    } else if (c === separator && !quote) {
      out.push(field.trim());
      field = "";
    } else field += c;
  }
  if (quote) throw Error("Unclosed quote");
  return [...out, field.trim()];
}
// Assemblies are stocked too, so their counts and open work orders can be loaded.
const stocked = (s, id) =>
  /assembly$/i.test(s.items.find((x) => x.id === id)?.category || "");
export function validateFeed(s, type, text) {
  const errors = [],
    rows = [],
    keys = new Set();
  if (
    !Object.hasOwn(headers, type) ||
    typeof text !== "string" ||
    text.length > 500000
  )
    return { errors: ["Unknown format or file exceeds 500 KB."], rows };
  const lines = text.trim().split(/\r?\n/);
  const header = lines.shift()?.trim().toLowerCase();
  const byMpn = type === "market" && header === headers.market.slice(5);
  const withService = type === "stock" && header === STOCK_SERVICE_HEADER;
  if (!byMpn && !withService && header !== headers[type])
    return { errors: ["Expected header " + headers[type]], rows };
  if (lines.length > 3000)
    return { errors: ["Import up to 3,000 rows at a time."], rows };
  const parts = new Set(s.items.map((x) => x.id));
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    try {
      const v = columns(line);
      if (byMpn) {
        const matches = s.aml.filter((a) =>
          s.mfrParts.some(
            (m) =>
              m.id === a.mfrPartId &&
              m.mpn.toUpperCase() === v[0].toUpperCase(),
          ),
        );
        if (matches.length !== 1)
          throw Error(
            "Missing or ambiguous approved MPN. Include the part column.",
          );
        v.unshift(matches[0].itemId);
      }
      const [id, a, b, c, d, e, f, g] = v;
      const number = (x, int = true) => {
        if (
          !/^\d+(\.\d+)?$/.test(x) ||
          !Number.isFinite(+x) ||
          +x > 1e12 ||
          (int && !Number.isSafeInteger(+x))
        )
          throw Error(
            "Enter nonnegative " + (int ? "whole numbers" : "amounts"),
          );
        return +x;
      };
      if (
        v.length !== (withService ? header : headers[type]).split(",").length ||
        v.some((x) => !x || x.length > 180)
      )
        throw Error("Check column count and blank fields");
      if (
        !parts.has(id) ||
        (!s.stock[id] && !s.aml.some((t) => t.itemId === id) && !stocked(s, id))
      )
        throw Error("Unknown stocked part " + id);
      let key = id,
        row;
      if (type === "stock") row = { id, onHand: number(a), safety: number(b), ...(withService && { service: number(c) }) };
      if (type === "deliveries") {
        if (!validDate(c)) throw Error("Use YYYY-MM-DD for arrival");
        key = a.toUpperCase();
        row = { id, line: a, qty: number(b), date: c };
      }
      if (type === "market") {
        if (!validDate(g) || g > new Date().toLocaleDateString("sv-SE"))
          throw Error("Quote needs a valid, non-future date");
        if (
          !s.aml.some(
            (x) =>
              x.itemId === id &&
              s.mfrParts.some(
                (m) =>
                  m.id === x.mfrPartId &&
                  m.mpn.toUpperCase() === a.toUpperCase(),
              ),
          )
        )
          throw Error("MPN is not approved for " + id);
        if (!["ACTIVE", "NRND", "EOL", "OBSOLETE"].includes(f.toUpperCase()))
          throw Error("Lifecycle must be Active, NRND, EOL or Obsolete");
        key = [id, a, b].join("|").toUpperCase();
        if (s.quotes?.some((x) => x.id === key && x.asOf > g))
          throw Error("A newer quote already exists");
        row = {
          id: key,
          itemId: id,
          mpn: a,
          source: b,
          available: number(c),
          price: d === "NA" ? null : number(d, false),
          lead: e === "NA" ? null : number(e),
          lifecycle: f.toUpperCase(),
          asOf: g,
        };
      }
      if (keys.has(key)) throw Error("Duplicate identifier " + key);
      keys.add(key);
      rows.push(row);
    } catch (e) {
      errors.push("Row " + (i + 2) + " · " + e.message);
    }
  });
  if (!rows.length && !errors.length) errors.push("No rows to apply.");
  if (type === "market" && !errors.length) {
    const next = [...rows, ...(s.quotes || []).filter((x) => !keys.has(x.id))];
    for (const row of rows) {
      const links = s.aml.filter(
        (a) =>
          a.itemId === row.itemId &&
          s.mfrParts.some(
            (m) =>
              m.id === a.mfrPartId &&
              m.mpn.toUpperCase() === row.mpn.toUpperCase(),
          ),
      );
      if (links.length !== 1) {
        errors.push("Ambiguous manufacturer part " + row.mpn);
        continue;
      }
      const mp = s.mfrParts.find((m) => m.id === links[0].mfrPartId);
      const items = s.aml
        .filter((a) => a.mfrPartId === mp.id)
        .map((a) => a.itemId);
      const quotes = next
        .filter(
          (x) =>
            items.includes(x.itemId) &&
            x.mpn.toUpperCase() === row.mpn.toUpperCase(),
        )
        .sort((a, b) => b.asOf.localeCompare(a.asOf));
      if (
        quotes.some(
          (x) =>
            x.asOf === quotes[0].asOf && x.lifecycle !== quotes[0].lifecycle,
        )
      )
        errors.push("Conflicting lifecycle reports for " + row.mpn);
      if (
        row.asOf === quotes[0].asOf &&
        row.lifecycle !== mp.lifecycle.toUpperCase() &&
        s.revisions.some(
          (r) =>
            items.includes(r.itemId) &&
            r.status === "Pending" &&
            s.changes.find((c) => c.id === r.ecoId)?.status !== "Draft",
        )
      )
        errors.push("Source list is frozen for review: " + row.mpn);
    }
  }
  return { rows, errors };
}
/** An on-order update from the ERP or a planner replaces the orders Boxy was holding in its place. */
export function confirmPlaced(s, itemId) {
  const placed = (s.requisitions || []).filter((r) => r.item === itemId && r.status === "Ordered" && r.arrival && !r.confirmedAt);
  for (const r of placed) r.confirmedAt = new Date().toISOString();
  return placed;
}
export function importFeed(s, u, f, fail, log) {
  if (u.role !== "Admin" && u.approvalRole !== "Supply Chain")
    fail("Supply Chain or Admin required.");
  const { rows, errors } = validateFeed(s, f.type, f.text);
  if (errors.length) fail(errors[0]);
  if (f.type === "market") {
    const ids = new Set(rows.map((r) => r.id));
    s.quotes = [...rows, ...(s.quotes || []).filter((x) => !ids.has(x.id))];
    // Quotes replace each other above. The price history keeps every dated point.
    s.priceHistory ??= [];
    for (const r of rows) {
      const key = r.id + "|" + r.asOf;
      if (r.price != null && !s.priceHistory.some((x) => x.id === key))
        s.priceHistory.push({ ...r, id: key, origin: "quote" });
    }
    for (const m of s.mfrParts) {
      const items = s.aml
        .filter((a) => a.mfrPartId === m.id)
        .map((a) => a.itemId);
      const latest = s.quotes
        .filter(
          (q) =>
            items.includes(q.itemId) &&
            q.mpn.toUpperCase() === m.mpn.toUpperCase(),
        )
        .sort((a, b) => b.asOf.localeCompare(a.asOf))
        .at(0);
      if (latest && ids.has(latest.id)) {
        m.lifecycle =
          latest.lifecycle === "ACTIVE"
            ? "Active"
            : latest.lifecycle === "OBSOLETE"
              ? "Obsolete"
              : latest.lifecycle;
        m.lifecycleSource = latest.source;
        m.lifecycleAsOf = latest.asOf;
      }
    }
  } else {
    const ids = new Set(rows.map((r) => r.id));
    if (f.type === "deliveries") {
      const retained = new Set(
        Object.entries(s.stock)
          .filter(([id]) => !ids.has(id))
          .flatMap(([, x]) =>
            (x.deliveries || []).map((d) => d.line.toUpperCase()),
          ),
      );
      if (rows.some((x) => retained.has(x.line.toUpperCase())))
        fail("PO line already belongs to another part.");
    }
    for (const id of ids) {
      const st = (s.stock[id] ??= { onHand: 0, onOrder: 0 });
      if (f.type === "stock") {
        const r = rows.find((x) => x.id === id);
        st.onHand = r.onHand;
        st.safety = r.safety;
        // a file without the service column leaves the service reserve alone
        if (r.service !== undefined) st.service = r.service;
      } else {
        st.deliveries = rows
          .filter((x) => x.id === id && x.qty > 0)
          .sort((a, b) => a.date.localeCompare(b.date));
        st.onOrder = st.deliveries.reduce((t, x) => t + x.qty, 0);
        st.eta = "";
      }
      if (f.type === "deliveries") confirmPlaced(s, id);
    }
  }
  const info = {
    by: u.name,
    at: new Date().toISOString(),
    count: rows.length,
    type: f.type,
  };
  (s.imports ??= []).unshift(info);
  log(s, u, "Imported " + f.type, f.type, rows.length + " validated rows");
}
/** Every open receipt on a stock record, whether it came as PO lines or as one on-order figure. */
export const openReceipts = (stock) =>
  stock?.deliveries ??
  (stock?.onOrder
    ? [{ date: stock.eta || "", qty: stock.onOrder, line: "Open order" }]
    : []);
const localToday = () => new Date().toLocaleDateString("sv-SE");
/**
 * Split open receipts into the ones a plan can rely on and the ones it cannot. An order with no
 * date, or a date already past, has no arrival anyone has promised.
 */
export function splitReceipts(stock, day = localToday()) {
  const confirmed = [],
    unconfirmed = [];
  for (const r of openReceipts(stock)) {
    if (!(r.qty > 0)) continue;
    const why = !validDate(r.date || "") ? "No arrival date" : r.date < day ? "Overdue" : "";
    if (why) unconfirmed.push({ ...r, why });
    else confirmed.push(r);
  }
  return { confirmed, unconfirmed };
}
/** Units a plan must never spend: safety stock, plus spares set aside for service. */
export function reserveOf(stock) {
  const safety = stock?.safety || 0,
    service = stock?.service || 0;
  return { safety, service, reserve: safety + service };
}
/**
 * Units to keep on one day when a change scraps the part.
 * scrapTerms = { from, later, faulty, safety, service }: the day the stock goes, whether builds still use
 * the part afterwards, and whether it is faulty.
 *
 * If builds still use the part, the full reserve is held again from that day. If none do, safety stock
 * has no job left, so nobody buys it back. Good spares are still kept for service, faulty ones never are:
 * before that day nobody buys a faulty part to protect spares that will be scrapped.
 */
export function keepOn(scrapTerms, date, reserve) {
  if (!scrapTerms) return reserve;
  const { from, later, faulty, safety, service } = scrapTerms;
  if (date < from) return safety + (faulty ? 0 : service);
  if (later) return safety + service;
  return faulty ? 0 : service;
}
export function schedule(stock, demands, lead, day = localToday()) {
  const { confirmed: receipts, unconfirmed } = splitReceipts(stock, day);
  const { scrapTerms } = stock;
  // what is left to hold once a scrapped part has no builds: its good spares, if any
  const { safety, service, reserve } = reserveOf(
    scrapTerms && !scrapTerms.later ? { service: scrapTerms.faulty ? 0 : stock.service } : stock,
  );
  const daily = new Map();
  function entry(date) {
    if (!daily.has(date))
      daily.set(date, { date, need: 0, received: 0, orders: [] });
    return daily.get(date);
  }
  for (const x of receipts) {
    const d = entry(x.date);
    d.received += x.qty;
    d.orders.push(x.line);
  }
  for (const x of demands) if (x.need > 0) entry(x.date).need += x.need;
  const timeline = [...daily.values()].sort((a, b) =>
    a.date.localeCompare(b.date),
  );
  let balance = stock.onHand,
    net = 0,
    firstGap = "",
    firstShort = "",
    coverGap = 0;
  for (const d of timeline) {
    balance += d.received - d.need;
    d.balance = balance;
    d.gap = d.need ? Math.max(0, keepOn(scrapTerms, d.date, reserve) - balance) : 0;
    if (d.gap && !firstGap) firstGap = d.date;
    if (balance < 0 && !firstShort) firstShort = d.date;
    net = Math.max(net, d.gap);
    coverGap = Math.max(coverGap, -balance);
    d.required = net;
  }
  const orderBy =
    firstGap && lead > 0
      ? new Date(Date.parse(firstGap) - lead * 7 * 86400000)
          .toISOString()
          .slice(0, 10)
      : "";
  return {
    net,
    timeline,
    orderBy,
    firstGap,
    firstShort,
    coverGap,
    safety,
    service,
    reserve,
    onOrder: [...receipts, ...unconfirmed].reduce((a, b) => a + b.qty, 0),
    // open orders left out of the balance until someone confirms when they arrive
    unconfirmed: unconfirmed.reduce((a, b) => a + b.qty, 0),
    chase: unconfirmed,
    confirmed: receipts,
    balance,
  };
}
export function comparePacket(expected, actual) {
  const errors = [];
  if (!Array.isArray(actual?.items)) return ["Missing ERP item list"];
  function compare(a, b, keys, prefix) {
    for (const k of keys)
      if (a[k] !== b[k])
        errors.push(
          prefix +
            " " +
            k +
            " expected " +
            String(a[k]).slice(0, 100) +
            " / received " +
            String(b[k] ?? "missing").slice(0, 100),
        );
  }
  function index(list, key, context) {
    const m = new Map();
    for (const item of list) {
      if (!item || typeof item[key] !== "string" || !item[key]) {
        errors.push(context + " invalid " + key);
        continue;
      }
      if (m.has(item[key])) errors.push(context + " duplicate " + item[key]);
      m.set(item[key], item);
    }
    return m;
  }
  compare(
    expected,
    actual,
    ["order", "effective", "disposition"].filter((k) =>
      Object.hasOwn(actual, k),
    ),
    "Release",
  );
  const items = index(actual.items, "id", "ERP");
  for (const item of expected.items) {
    const r = items.get(item.id);
    if (!r) {
      errors.push("Missing " + item.id);
      continue;
    }
    items.delete(item.id);
    if (item.missing || !item.uom) {
      errors.push("Incomplete release " + item.id);
      continue;
    }
    compare(item, r, ["rev", "description", "uom", "lifecycle"], item.id);
    if (!Array.isArray(r.lines)) {
      errors.push(item.id + " missing BOM");
      continue;
    }
    const lines = index(r.lines, "part", item.id);
    for (const line of item.lines) {
      const y = lines.get(line.part);
      // an ERP that says so may skip quantity 0 reference lines and designators
      if (!y && r.referencesNotStored && isReference(line)) continue;
      if (!y) errors.push(item.id + " missing " + line.part);
      else compare(line, y, r.refsNotStored ? ["qty"] : ["qty", "ref"], item.id + " / " + line.part);
      lines.delete(line.part);
    }
    for (const k of lines.keys()) errors.push(item.id + " unexpected " + k);
    errors.push(...compareExtras(item, r));
  }
  for (const k of items.keys()) errors.push("Unexpected " + k);
  return errors;
}
