import { describe, it, expect } from "vitest";
import { localAdapter, remoteAdapter } from "./storage.js";
import { buildSeed } from "../data/seed.js";

const memory = (initial = {}, failWrites = false) => {
  const data = { ...initial };
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      if (failWrites) throw new Error("quota");
      data[k] = v;
    },
    data,
  };
};

describe("local adapter", () => {
  it("loads only a workspace it recognises", () => {
    const good = buildSeed();
    expect(localAdapter(memory({ k: JSON.stringify(good) }), "k").load().items.length).toBe(good.items.length);
    expect(localAdapter(memory({ k: "{not json" }), "k").load()).toBeNull();
    expect(localAdapter(memory({ k: JSON.stringify({ version: 1 }) }), "k").load()).toBeNull();
    expect(localAdapter(memory(), "k").load()).toBeNull();
  });

  it("saves when this tab is up to date", () => {
    const prev = { ...buildSeed(), serial: 3 };
    const next = { ...prev, serial: 4 };
    const store = memory({ k: JSON.stringify(prev) });
    expect(localAdapter(store, "k").save(prev, next).state).toBe(next);
    expect(JSON.parse(store.data.k).serial).toBe(4);
  });

  it("refuses to save over a change made in another tab", () => {
    const mine = { ...buildSeed(), serial: 3 };
    const theirs = { ...mine, serial: 5 };
    const store = memory({ k: JSON.stringify(theirs) });
    const out = localAdapter(store, "k").save(mine, { ...mine, serial: 4 });
    expect(out.error).toMatch(/Another tab/);
    expect(JSON.parse(store.data.k).serial).toBe(5);
  });

  it("reports a full browser store as an error, not a crash", () => {
    const prev = buildSeed();
    const out = localAdapter(memory({}, true), "k").save(prev, { ...prev, serial: 1 });
    expect(out.error).toMatch(/Save failed/);
  });

  it("restores an earlier state for undo", () => {
    const earlier = { ...buildSeed(), serial: 2 };
    const store = memory();
    expect(localAdapter(store, "k").restore(earlier)).toBe(true);
    expect(JSON.parse(store.data.k).serial).toBe(2);
  });
});

describe("remote adapter", () => {
  const reply = (status, body) => async () => ({ status, ok: status < 400, json: async () => body });

  it("returns the server's state when it accepts the save", async () => {
    const state = { serial: 8 };
    const out = await remoteAdapter(reply(200, { state })).save({ serial: 7 }, "setBuildQty", {});
    expect(out.state).toBe(state);
  });

  it("sends the version it started from, so the server can detect a clash", async () => {
    let sent;
    const spy = async (url, init) => ((sent = JSON.parse(init.body)), reply(200, { state: {} })());
    await remoteAdapter(spy).save({ serial: 41 }, "setStock", { itemId: "x" });
    expect(sent).toMatchObject({ serial: 41, name: "setStock" });
  });

  it("reports a conflict with what changed", async () => {
    const body = { conflict: true, changedBy: "Lee Chen" };
    const out = await remoteAdapter(reply(409, body)).save({ serial: 1 }, "a", {});
    expect(out.conflict.changedBy).toBe("Lee Chen");
  });

  it("passes the server's refusal message through", async () => {
    const out = await remoteAdapter(reply(400, { error: "Switch to an engineer." })).save({ serial: 1 }, "a", {});
    expect(out.error).toBe("Switch to an engineer.");
  });

  it("says so when the server cannot be reached", async () => {
    const out = await remoteAdapter(async () => { throw new Error("down"); }).save({ serial: 1 }, "a", {});
    expect(out.offline).toBe(true);
    expect(out.error).toMatch(/Connection lost/);
  });
});

import { migrateLegacyKeys } from "./storage.js";

function memoryStore(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    dump: () => Object.fromEntries(m),
  };
}

describe("migrateLegacyKeys", () => {
  it("copies data saved under the old Lattice keys to the new Boxy keys", () => {
    const store = memoryStore({ "lattice-pilot-1": "{\"a\":1}", "lattice-story-v1": "3", other: "x" });
    const copied = migrateLegacyKeys(store);
    expect(copied).toBe(2);
    expect(store.getItem("boxy-pilot-1")).toBe("{\"a\":1}");
    expect(store.getItem("boxy-story-v1")).toBe("3");
    expect(store.getItem("lattice-pilot-1")).toBe("{\"a\":1}");
  });

  it("never overwrites data that already exists under a Boxy key", () => {
    const store = memoryStore({ "lattice-pilot-1": "old", "boxy-pilot-1": "new" });
    expect(migrateLegacyKeys(store)).toBe(0);
    expect(store.getItem("boxy-pilot-1")).toBe("new");
  });

  it("does nothing without browser storage", () => {
    expect(migrateLegacyKeys(null)).toBe(0);
  });
});

import { renameDemoValues } from "./storage.js";
import { readFileSync, readdirSync } from "node:fs";

describe("demo names", () => {
  // Old names are put together here so that they do not appear in the source.
  const was = (...parts) => parts.join("");
  it("updates old part numbers in saved data, also inside longer text and keys", () => {
    const old = was("NBP-", "B", "H-FCBGA-B");
    const saved = { mpn: old, note: "AML entry added " + old + ".", facts: { [old]: 1 }, key: "S|STATUS|" + old };
    expect(renameDemoValues(saved)).toEqual({ mpn: "NBP-HC-FCBGA-B", note: "AML entry added NBP-HC-FCBGA-B.", facts: { "NBP-HC-FCBGA-B": 1 }, key: "S|STATUS|NBP-HC-FCBGA-B" });
    expect(renameDemoValues({ d: was("Card PCB, 14-layer, h", "150 family") })).toEqual({ d: "Card PCB, 14-layer, H4 family" });
  });
  it("leaves current demo data and other people's text alone", () => {
    const s = JSON.parse(JSON.stringify(buildSeed()));
    expect(renameDemoValues(s)).toEqual(s);
    const mine = { note: "Ship to WH-3, bay BH-2" };
    expect(renameDemoValues(mine)).toEqual(mine);
  });
  it("has no old card or chip codes anywhere in the demo data", () => {
    const code = new RegExp(was("(^|[^a-z0-9])([hnpe](75|1", "00|150|3", "00)[a-z]?|bh|wh)([^a-z0-9]|$)"), "i");
    const dir = new URL("../data/", import.meta.url).pathname;
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".js") && x !== "pdf.js"))
      readFileSync(dir + f, "utf8").split("\n").forEach((line, i) => expect(code.test(line), f + ":" + (i + 1) + " " + line.slice(0, 120)).toBe(false));
  });
});
