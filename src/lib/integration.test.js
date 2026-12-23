import { it, expect } from "vitest";
import { buildSeed } from "../data/seed.js";
import { apply } from "./actions.js";
import {
  flatBom,
  qtyPer,
  supplyPosition,
  bomTree,
  parseBomCsv,
  sourcingFlags,
  rolledCost,
} from "./rules.js";
import { waiting, ask, localTime } from "./work.js";
const act = (s, name, p, user = "u1") =>
  apply({ ...s, currentUserId: user }, name, p);
it("retains the bought chassis and excludes its screws from buys and picks", () => {
  const s = buildSeed(),
    kit = "700-00500",
    top = "100-00010",
    screw = "510-00100";
  expect(bomTree(s, kit, { engineering: true }).children[0].qty).toBe(12);
  expect(qtyPer(s, kit, screw)).toBe(0);
  expect(flatBom(s, top).find((x) => x.item.id === kit).qty).toBe(1);
  expect(qtyPer(s, top, screw)).toBe(32);
  expect(supplyPosition(s, kit).gross).toBe(60);
  expect(supplyPosition(s, kit).buy).toBe(60);
  expect(supplyPosition(s, screw).gross).toBe(7360);
  expect(rolledCost(s, kit)).toBe(1850);
});
it("filters the shared queue by first signer, outstanding role and assigned owner", () => {
  const s = buildSeed(),
    c = s.changes.find((x) => x.status === "In Review");
  c.first = "Quality";
  c.approvals = [{ role: "Supply Chain" }, { role: "Quality" }];
  s.records = [{ id: "T", type: "Task", owner: "Priya Raman" }];
  s.controls = [{ id: "C", owner: "u2", due: "2020-01-01" }];
  const ids = (i) => waiting(s, s.users[i]).map((x) => x.id);
  expect(ids(0)).toContain("T");
  expect(ids(1)).toContain("C");
  expect(ids(2)).not.toContain(c.id);
  expect(ids(3)).toContain(c.id);
  c.approvals[1].decision = "Approved";
  expect(ids(2)).toContain(c.id);
  expect(ids(3)).not.toContain(c.id);
  expect(ids(5)).toEqual([]);
});
it("answers all four local intents and preserves calendar dates", () => {
  const s = buildSeed();
  expect(ask(s, "lead time of IVE-TWR-HC-KIT")[0].text).toContain("8 weeks");
  expect(ask(s, "cost of chassis kit")[0].text).toContain("1,850");
  expect(ask(s, "who supplies 700-00500")[0].text).toContain(
    s.suppliers[0].name,
  );
  expect(ask(s, "when to order 700-00500")[0].text).toMatch(
    /Order|No order|Check/,
  );
  expect(localTime("2026-01-01")).toBe("2026-01-01");
  const at = "2026-01-01T01:05:00Z";
  expect(localTime(at)).toBe(new Date(at).toLocaleString());
});
it("maps Altium MPNs and SOLIDWORKS numbers, blocking unknown parts", () => {
  const s = buildSeed();
  expect(
    parseBomCsv(
      s,
      'Designator,Manufacturer Part Number,Quantity\n"U1,U2",CVP-8812Q,2',
    ).lines,
  ).toEqual([{ childItemId: "320-00310", qty: 2, refDes: "U1,U2" }]);
  expect(
    parseBomCsv(s, "ITEM NO.\tPART NUMBER\tQTY.\n1\t700-00500\t4").lines[0].qty,
  ).toBe(4);
  expect(parseBomCsv(s, "Part,Qty\nmissing,3").errors).toHaveLength(1);
});
it("imports unique supplier MPN lifecycle and rejects conflicting reports", () => {
  const feed = (s, source, lifecycle, date = "2025-05-01") =>
    act(
      s,
      "operation",
      {
        kind: "feed",
        fields: {
          type: "market",
          text:
            "mpn,source,available,unit_price,lead_weeks,lifecycle,as_of\nIVE-TWR-HC-KIT," +
            source +
            ",20,25,5," +
            lifecycle +
            "," +
            date,
        },
      },
      "u3",
    );
  const a = feed(buildSeed(), "East", "EOL").state;
  expect(sourcingFlags(a, "700-00500").some((x) => x.level === "error")).toBe(
    true,
  );
  expect(feed(a, "West", "Active").error).toBeTruthy();
  const b = feed(a, "West", "Active", "2025-04-01").state;
  expect(b.mfrParts.find((x) => x.mpn === "IVE-TWR-HC-KIT").lifecycle).toBe(
    "EOL",
  );
});
it("keeps versions downloadable, pins training and requires independent signoff", () => {
  const draft = act(buildSeed(), "createEcoFromEcr", { ecrId: "ECR-0012" });
  const rev = draft.state.revisions.find((r) => r.ecoId === draft.result);
  const upload = (s, replaceId, data = "YQ==") =>
    act(s, "attachFile", {
      ownerType: "revision",
      ownerId: rev.id,
      name: "SOP",
      size: 1,
      data,
      replaceId,
    });
  let s = upload(draft.state).state;
  const file = s.files.at(-1).id;
  const record = (fields, user = "u1") =>
    act(s, "operation", { kind: "record", id: fields.id, fields }, user);
  const f = {
    type: "Training",
    title: "Read SOP",
    owner: "Priya Raman",
    state: "Open",
    due: "2026-12-15",
    completion: "2025-01-01",
    verify: "Passed",
    item: rev.itemId,
  };
  expect(record(f).error).toBeTruthy();
  for (const type of ["Audit", "Complaint"])
    expect(record({ ...f, type }).error).toBeFalsy();
  s = record({ ...f, file }).state;
  s = upload(s, file, "Yg==").state;
  expect(s.files.at(-1).version).toBe(2);
  expect(upload(s, file).error).toBeTruthy();
  s = upload(s, s.files.at(-1).id, "Yw==").state;
  expect(s.files.at(-1).version).toBe(3);
  expect(s.files.find((x) => x.id === file).data).toBe("YQ==");
  const closed = { ...s.records[0], state: "Closed" };
  expect(record(closed).error).toBeTruthy();
  expect(record(closed, "u4").state.records[0].file).toBe(file);
});
