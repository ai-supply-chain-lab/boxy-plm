// A stand-in for Onshape, used by onshape-check.mjs. It checks what Onshape documents: the signature,
// the clock, one-time nonces, a 307 redirect that needs a new signature, and the error codes.
// It is NOT Onshape. The BOM below is invented, in the reply shape that public client libraries describe.
import http from "node:http";
import { createHmac } from "node:crypto";

export const IDS = { did: "a".repeat(24), wid: "b".repeat(24), vid: "c".repeat(24), eid: "d".repeat(24), micro: "e".repeat(24) };
const H = { item: "h0", name: "h1", number: "h2", revision: "h3", qty: "h4", description: "h5", vendor: "h6" };
const row = (name, number, revision, qty, description, extra = {}) => ({
  rowId: name, indentLevel: 0, ...extra.row,
  headerIdToValue: { [H.item]: "1", [H.name]: name, [H.number]: number, [H.revision]: revision, [H.qty]: qty, [H.description]: description, [H.vendor]: null },
  itemSource: { documentId: IDS.did, elementId: IDS.eid, partId: extra.partId || "J" + name.length, wvmType: "m", wvmId: IDS.micro, fullConfiguration: "default" },
});
/** The workstation, top level only: four cards, a chassis, a power supply and a new bracket. */
export const sampleBom = () => ({
  formatVersion: "2021.07.01",
  type: "Assembly",
  bomSource: { document: { id: IDS.did, name: "Ember workstation" }, element: { id: IDS.eid, name: "Main assembly" } },
  headers: [
    [H.item, "Item", "item"], [H.name, "Name", "name"], [H.number, "Our part no.", "partNumber"], [H.revision, "Revision", "revision"],
    [H.qty, "How many", "quantity"], [H.description, "Description", "description"], [H.vendor, "Vendor", "vendor"],
  ].map(([id, name, propertyName]) => ({ id, name, propertyName, visible: true })),
  rows: [
    row("E2 card", "200-00031", "D", 4, "Ember E2 PCIe card"),
    row("Chassis kit", "700-00501", "A", 1, "Workstation chassis kit"),
    row("PSU", "700-00510", "A", "1", "Power supply"),
    row("Card support bracket", null, "", 2, "Card support bracket, sheet steel", { partId: "JBRK" }),
  ],
});

export function startOnshapeSandbox({ access = "sandbox-access", secret = "sandbox-secret", port = 0 } = {}) {
  const nonces = new Set(), calls = [];
  let mode = "ok";
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://" + req.headers.host);
    const send = (status, body, headers = {}) => {
      res.writeHead(status, { "Content-Type": "application/json", ...headers });
      res.end(typeof body === "string" ? body : JSON.stringify(body));
    };
    const nonce = req.headers["on-nonce"] || "", date = req.headers.date || "";
    // built the way Onshape's published Python sample does it, not with the connector's own code
    const text = (req.method + "\n" + nonce + "\n" + date + "\n" + req.headers["content-type"] + "\n" + url.pathname + "\n" + url.search.replace("?", "") + "\n").toLowerCase();
    const want = "On " + access + ":HmacSHA256:" + createHmac("sha256", secret).update(text, "utf8").digest("base64");
    calls.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), auth: req.headers.authorization });
    if (req.headers.authorization !== want || nonces.has(nonce) || nonce.length < 16 || Math.abs(Date.now() - Date.parse(date)) > 300000) return send(401, { message: "Unauthenticated" });
    nonces.add(nonce);
    if (typeof mode === "number") return send(mode, { message: "error" }, mode === 429 ? { "Retry-After": "42" } : {});
    if (mode === "garbled") return send(200, "<html>maintenance</html>");
    if (mode === "offsite") return send(307, "", { Location: "https://onshape.com.example.test/api/steal" });
    const path = url.pathname.replace(/^\/api\/v\d+/, "").replace(/^\/moved/, "");
    if (path === "/documents/" + IDS.did) return send(200, { id: IDS.did, name: "Ember workstation" });
    if (path === "/documents/d/" + IDS.did + "/versions/" + IDS.vid) return send(200, { id: IDS.vid, name: "V3 pilot build" });
    if (path === "/documents/d/" + IDS.did + "/w/" + IDS.wid + "/currentmicroversion") return send(200, { microversion: IDS.micro });
    const bom = "/assemblies/d/" + IDS.did + "/";
    if (path.startsWith(bom) && [IDS.vid, IDS.micro].some((x) => path.endsWith("/" + x + "/e/" + IDS.eid + "/bom"))) {
      if (!url.pathname.includes("/moved/")) return send(307, "", { Location: url.pathname.replace(/^(\/api\/v\d+)/, "$1/moved") + url.search + "&shard=2" });
      return send(200, mode === "nested" ? { ...sampleBom(), rows: [...sampleBom().rows, { ...sampleBom().rows[0], indentLevel: 1 }] } : sampleBom());
    }
    send(404, { message: "Not found" });
  });
  return new Promise((done) =>
    server.listen(port, "127.0.0.1", () => done({ url: "http://127.0.0.1:" + server.address().port, calls, set: (m) => (mode = m), close: () => server.close() })),
  );
}
