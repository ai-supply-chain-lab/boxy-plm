// Parts data feed, step 1: read what a provider sent and turn it into one fixed shape.
// Pure functions, no network and no storage. The server connector, the file import and the
// stand-in provider all pass through readFeed(), so a new provider only needs a field map.
import { validDate } from "./exchange.js";
import { parseCsv } from "./migrate.js";

export const LIFE = ["Active", "NRND", "EOL", "Obsolete"];
export const NOTICE_TYPES = {
  EOL: "End of life",
  PCN: "Product change",
  TRADE: "Tariff or origin change",
};
export const PFAS = ["Contains", "None declared", "Unknown"];
export const SVHC = ["Above 0.1%", "Below 0.1%", "Unknown"];

// Words different providers use for the same thing.
const LIFE_WORDS = {
  active: "Active", production: "Active", "in production": "Active", "volume production": "Active",
  nrnd: "NRND", "not recommended for new designs": "NRND", "not recommended for new design": "NRND", "not for new designs": "NRND",
  eol: "EOL", "end of life": "EOL", "last time buy": "EOL", ltb: "EOL", "discontinuation announced": "EOL",
  obsolete: "Obsolete", discontinued: "Obsolete", inactive: "Obsolete",
};
const TYPE_WORDS = {
  eol: "EOL", pdn: "EOL", "end of life": "EOL", discontinuance: "EOL", "product discontinuance": "EOL", "last time buy": "EOL",
  pcn: "PCN", "product change": "PCN", "process change": "PCN", "product change notice": "PCN", "product change notification": "PCN",
};
const PFAS_WORDS = { contains: "Contains", yes: "Contains", true: "Contains", "none declared": "None declared", none: "None declared", no: "None declared", false: "None declared", unknown: "Unknown" };
const SVHC_WORDS = { "above 0.1%": "Above 0.1%", above: "Above 0.1%", yes: "Above 0.1%", true: "Above 0.1%", "below 0.1%": "Below 0.1%", below: "Below 0.1%", none: "Below 0.1%", no: "Below 0.1%", false: "Below 0.1%", unknown: "Unknown" };

const text = (v, max = 300) => (v == null ? "" : String(v).replace(/\s+/g, " ").trim().slice(0, max));
const blank = (v) => v == null || (typeof v === "string" && !v.trim());
const low = (v) => text(v).toLowerCase();
const today = () => new Date().toLocaleDateString("sv-SE");
export const keyOf = (v) => text(v).toUpperCase();

/** Only web links are kept, so a notice can never carry a script link onto the screen. */
const link = (v) => {
  try {
    const u = new URL(String(v));
    return ["https:", "http:"].includes(u.protocol) ? u.href.slice(0, 500) : "";
  } catch {
    return "";
  }
};
const date = (v, name) => {
  if (blank(v)) return "";
  const d = /^\d{4}-\d\d-\d\d(T|$)/.test(String(v)) ? String(v).slice(0, 10) : "";
  if (!d || !validDate(d)) throw Error(name + " must be a date written YYYY-MM-DD");
  return d;
};
const amount = (v, name, max) => {
  const n = typeof v === "number" ? v : /^\d+(\.\d+)?$/.test(text(v)) ? Number(text(v)) : NaN;
  if (!Number.isFinite(n) || n < 0 || n > max) throw Error(name + " must be a number from 0 to " + max.toLocaleString("en-US"));
  return n;
};
const word = (v, table, name) => {
  const hit = table[low(v)];
  if (!hit) throw Error(name + ' "' + text(v, 40) + '" is not a known value');
  return hit;
};

/** Harmonized tariff code: 6, 8 or 10 digits, shown with dots. */
export function tariffCode(v) {
  const d = text(v).replace(/[.\s]/g, "");
  if (!/^(\d{6}|\d{8}|\d{10})$/.test(d)) throw Error('Tariff code "' + text(v, 20) + '" needs 6, 8 or 10 digits');
  return [d.slice(0, 4), d.slice(4, 6), d.slice(6)].filter(Boolean).join(".");
}
const regions = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
export function countryName(code) {
  try {
    return regions.of(code) || "";
  } catch {
    return "";
  }
}
function country(v) {
  const c = text(v).toUpperCase();
  if (!/^[A-Z]{2}$/.test(c) || c === "ZZ" || !countryName(c)) throw Error('Country of origin "' + text(v, 20) + '" must be a two letter country code');
  return c;
}
const substances = (list) =>
  (Array.isArray(list) ? list : blank(list) ? [] : String(list).split(";"))
    .slice(0, 50)
    .map((x) => (typeof x === "object" && x ? { name: text(x.name, 120), cas: text(x.cas, 20) } : { name: text(x, 120), cas: "" }))
    .filter((x) => x.name || x.cas);

/** One part's facts. A field the provider did not send stays absent: absent never means "none". */
export function readFacts(raw, source) {
  const mpn = text(raw?.mpn, 80);
  if (!mpn) throw Error("Manufacturer part number is missing");
  const out = { mpn, manufacturer: text(raw.manufacturer, 120), source, asOf: date(raw.asOf, "Report date") || today() };
  if (Date.parse(out.asOf) > Date.parse(today()) + 864e5) throw Error("Report date is in the future");
  if (!blank(raw.lifecycle)) out.lifecycle = word(raw.lifecycle, LIFE_WORDS, "Lifecycle");
  if (!blank(raw.lastOrder)) out.lastOrder = date(raw.lastOrder, "Last order date");
  if (!blank(raw.hts)) out.hts = tariffCode(raw.hts);
  if (!blank(raw.origin)) out.origin = country(raw.origin);
  if (!blank(raw.dutyPct)) out.dutyPct = amount(raw.dutyPct, "Duty rate", 1000);
  if (!blank(raw.dutyCountry)) out.dutyCountry = country(raw.dutyCountry);
  if (!blank(raw.pfas)) {
    const p = typeof raw.pfas === "object" ? raw.pfas : { status: raw.pfas };
    out.pfas = { status: word(p.status, PFAS_WORDS, "PFAS"), substances: substances(p.substances) };
  }
  if (!blank(raw.svhc)) {
    const p = typeof raw.svhc === "object" ? raw.svhc : { status: raw.svhc };
    out.svhc = { status: word(p.status, SVHC_WORDS, "SVHC"), substances: substances(p.substances), scip: text(p.scip, 60) };
  }
  if (!blank(raw.carbon)) {
    const p = typeof raw.carbon === "object" ? raw.carbon : { kg: raw.carbon };
    out.carbon = { kg: amount(p.kg, "Carbon footprint", 1e6), basis: text(p.basis, 160) };
  }
  return out;
}

/** One supplier notice. It may cover several manufacturer parts. */
export function readNotice(raw, source) {
  const type = word(raw?.type, TYPE_WORDS, "Notice type");
  const list = Array.isArray(raw.parts) ? raw.parts : [raw];
  if (!list.length || list.length > 500) throw Error("A notice must list 1 to 500 parts");
  const parts = list.map((p) => {
    const mpn = text(p?.mpn, 80);
    if (!mpn) throw Error("Manufacturer part number is missing");
    const lastOrder = date(p.lastOrder ?? raw.lastOrder, "Last order date"),
      lastShip = date(p.lastShip ?? raw.lastShip, "Last ship date");
    if (lastOrder && lastShip && lastShip < lastOrder) throw Error("Last ship date is before the last order date for " + mpn);
    return { mpn, manufacturer: text(p.manufacturer ?? raw.manufacturer, 120), lastOrder, lastShip, replacement: text(p.replacement, 80) };
  });
  if (new Set(parts.map((p) => (p.manufacturer + "|" + p.mpn).toUpperCase())).size !== parts.length) throw Error("The same part is listed twice");
  const number = text(raw.number, 80),
    issued = date(raw.issued, "Issue date");
  return {
    // The provider's own number identifies a notice. Without one, the parts and type do.
    key: [source, type, number || parts.map((p) => p.mpn).sort().join("+")].join("|").toUpperCase(),
    type,
    number,
    source,
    issued,
    effective: date(raw.effective, "Effective date"),
    summary: text(raw.summary, 1000),
    url: link(raw.url),
    withdrawn: raw.withdrawn === true || low(raw.withdrawn) === "yes",
    parts,
  };
}

// ---------- provider field maps ----------

const at = (o, path) => String(path).split(".").reduce((v, k) => (v == null ? undefined : v[k]), o);
const pick = (row, fields) => {
  if (!fields) return row;
  const out = {};
  for (const [to, from] of Object.entries(fields)) {
    const v = at(row, from);
    if (v === undefined) continue;
    const keys = to.split(".");
    let o = out;
    for (const k of keys.slice(0, -1)) o = o[k] ??= {};
    o[keys.at(-1)] = v;
  }
  return out;
};

/**
 * Rename a provider's fields to ours. The map is data, not code, for example:
 * { parts: "Result.Items", part: { mpn: "PartNumber", hts: "Trade.HTS" },
 *   notices: "Result.Alerts", notice: { type: "Kind", number: "DocId", parts: "Affected" },
 *   noticePart: { mpn: "PartNumber", lastOrder: "LTB" }, values: { lifecycle: { "Phase 4": "NRND" } } }
 */
export function mapReply(raw, map) {
  if (!map) return raw;
  const swap = (o) => {
    for (const [field, table] of Object.entries(map.values || {}))
      if (o && Object.hasOwn(table, String(o[field]))) o[field] = table[String(o[field])];
    return o;
  };
  const list = (path, own) => {
    const v = at(raw, path || own);
    return Array.isArray(v) ? v : [];
  };
  return {
    source: raw?.source,
    next: at(raw, map.next || "next"),
    parts: list(map.parts, "parts").map((x) => swap({ ...pick(x, map.part) })),
    notices: list(map.notices, "notices").map((x) => {
      const n = swap({ ...pick(x, map.notice) });
      if (Array.isArray(n.parts)) n.parts = n.parts.map((p) => ({ ...pick(p, map.noticePart) }));
      return n;
    }),
  };
}

/** Read a whole reply. A bad row is listed in problems and skipped; the good rows still count. */
export function readFeed(raw, sourceName, map) {
  const reply = mapReply(raw, map),
    problems = [],
    facts = [],
    notices = [];
  const source = text(sourceName || reply?.source, 60) || "Parts data provider";
  if (!reply || typeof reply !== "object" || (!Array.isArray(reply.parts) && !Array.isArray(reply.notices)))
    return { source, facts, notices, problems: ["The reply has no parts or notices list."] };
  const each = (rows, read, out, what, id) => {
    const seen = new Set();
    (rows || []).slice(0, 20000).forEach((row, i) => {
      try {
        const x = read(row, source);
        if (seen.has(id(x))) throw Error("Listed twice in this file");
        seen.add(id(x));
        out.push(x);
      } catch (e) {
        problems.push(what + " " + (i + 1) + (row?.mpn || row?.number ? " (" + text(row.number || row.mpn, 60) + ")" : "") + ": " + e.message);
      }
    });
  };
  each(reply.parts, readFacts, facts, "Part", (x) => (x.manufacturer + "|" + x.mpn).toUpperCase());
  each(reply.notices, readNotice, notices, "Notice", (x) => x.key);
  return { source, facts, notices, problems };
}

// ---------- files ----------

export const NOTICE_HEADER = "type,number,mpn,manufacturer,issued,last_order,last_ship,replacement,summary";
export const FACT_HEADER = "mpn,manufacturer,as_of,lifecycle,hts,origin,duty_pct,pfas,svhc,carbon_kg";
const COLS = {
  type: "type", notice_type: "type", number: "number", notice: "number", notice_number: "number", mpn: "mpn", part_number: "mpn", manufacturer: "manufacturer",
  issued: "issued", issue_date: "issued", last_order: "lastOrder", last_order_date: "lastOrder", last_time_buy: "lastOrder", ltb_date: "lastOrder",
  last_ship: "lastShip", last_ship_date: "lastShip", replacement: "replacement", summary: "summary", effective: "effective", url: "url", withdrawn: "withdrawn",
  as_of: "asOf", lifecycle: "lifecycle", hts: "hts", tariff_code: "hts", origin: "origin", country_of_origin: "origin",
  duty_pct: "dutyPct", duty_country: "dutyCountry", pfas: "pfas", svhc: "svhc", carbon_kg: "carbon",
};

/** Turn a file someone received (JSON in our shape, or CSV) into a reply readFeed() understands. */
export function parseFile(body) {
  const src = String(body || "").trim();
  if (!src) throw Error("Choose a file or paste its content.");
  if (src.length > 5e6) throw Error("The file is larger than 5 MB.");
  if (/^[[{]/.test(src)) {
    let data;
    try {
      data = JSON.parse(src);
    } catch {
      throw Error("This looks like JSON but it cannot be read.");
    }
    return Array.isArray(data) ? { notices: data } : data;
  }
  const table = parseCsv(src),
    fields = table.headers.map((h) => COLS[h.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")]);
  if (!fields.includes("mpn")) throw Error("The first row must name the columns and include mpn.");
  const rows = table.rows.map((r) => Object.fromEntries(fields.map((f, i) => [f, r[i]]).filter(([f, v]) => f && !blank(v))));
  if (!rows.length) throw Error("The file has column names but no rows.");
  if (!fields.includes("type")) return { parts: rows };
  // rows that share a notice number are one notice covering several parts
  const groups = new Map();
  rows.forEach((r, i) => {
    const key = r.number ? low(r.type) + "|" + low(r.number) : "row" + i;
    if (!groups.has(key)) groups.set(key, { ...r, parts: [] });
    groups.get(key).parts.push(r);
  });
  return { notices: [...groups.values()] };
}
