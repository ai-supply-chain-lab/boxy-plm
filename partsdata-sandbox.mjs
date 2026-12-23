// Stand-in parts data provider, for tests and local trials. It answers in a shape of its own,
// on purpose different from Boxy's, so the field map is exercised as it would be for a real one.
// Everything it returns is invented. Run it: node partsdata-sandbox.mjs (listens on this computer only).
import http from "node:http";
import { pathToFileURL } from "node:url";
import { buildSeed } from "./src/data/seed.js";
import { sampleReply } from "./src/data/partsSample.js";

/** The map that goes in PARTS_DATA_MAP for this stand-in. */
export const SANDBOX_MAP = {
  parts: "Result.Items",
  part: { mpn: "PartNumber", manufacturer: "Maker.Name", asOf: "Checked", lifecycle: "Phase", hts: "Trade.TariffCode", origin: "Trade.MadeIn", dutyPct: "Trade.RatePercent", dutyCountry: "Trade.Into", pfas: "Materials.Pfas", svhc: "Materials.Svhc", carbon: "Materials.Carbon" },
  notices: "Result.Alerts",
  notice: { type: "Kind", number: "DocumentId", issued: "Published", effective: "TakesEffect", summary: "Text", url: "Link", withdrawn: "Cancelled", parts: "Affected" },
  noticePart: { mpn: "PartNumber", manufacturer: "Maker", lastOrder: "LastBuy", lastShip: "LastDelivery", replacement: "SuggestedPart" },
  next: "Result.NextPage",
  values: { lifecycle: { "In production": "Active", "Being retired": "EOL" } },
};

export function createProvider(state = buildSeed(), { token = "sandbox", round = 1, pageSize = 25, day } = {}) {
  const box = { round, extra: [], calls: [], fail: 0 };
  const listener = (req, res) => {
    let body = "";
    req.on("data", (x) => (body += x));
    req.on("end", () => {
      const send = (code, v, headers = {}) => {
        res.writeHead(code, { "Content-Type": "application/json", ...headers });
        res.end(JSON.stringify(v));
      };
      if (req.headers.authorization !== "Bearer " + token) return send(401, { error: "Bad token" });
      if (box.fail > 0) {
        box.fail--;
        return send(503, { error: "Busy" }, { "Retry-After": "0" });
      }
      const q = JSON.parse(body || "{}");
      box.calls.push(q);
      const all = sampleReply(state, box.round, day),
        asked = new Set((q.parts || []).map((p) => p.mpn));
      const items = all.parts.filter((p) => asked.has(p.mpn)),
        from = Number(q.cursor) || 0;
      const alerts = [...all.notices, ...box.extra].filter((n) => (n.parts || []).some((p) => asked.has(p.mpn)) && (!q.since || (n.issued || "9") >= q.since));
      send(200, {
        Result: {
          Items: items.slice(from, from + pageSize).map((p) => ({ PartNumber: p.mpn, Maker: { Name: p.manufacturer }, Checked: p.asOf, Phase: p.lifecycle, Trade: { TariffCode: p.hts, MadeIn: p.origin, RatePercent: p.dutyPct, Into: p.dutyCountry }, Materials: { Pfas: p.pfas, Svhc: p.svhc, Carbon: p.carbon } })),
          Alerts: from ? [] : alerts.map((n) => ({ Kind: n.type, DocumentId: n.number, Published: n.issued, TakesEffect: n.effective, Text: n.summary, Cancelled: n.withdrawn, Affected: n.parts.map((p) => ({ PartNumber: p.mpn, Maker: p.manufacturer, LastBuy: p.lastOrder ?? n.lastOrder, LastDelivery: p.lastShip ?? n.lastShip, SuggestedPart: p.replacement })) })),
          NextPage: from + pageSize < items.length ? String(from + pageSize) : null,
        },
      });
    });
  };
  return { box, server: http.createServer(listener) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT) || 4190;
  createProvider().server.listen(port, "127.0.0.1", () => {
    console.log("Stand-in parts data provider on http://127.0.0.1:" + port + " (invented data)");
    console.log("PARTS_DATA_GATEWAY=http://127.0.0.1:" + port + " PARTS_DATA_TOKEN=sandbox PARTS_DATA_NAME='Stand-in' PARTS_DATA_MAP='" + JSON.stringify(SANDBOX_MAP) + "'");
  });
}
