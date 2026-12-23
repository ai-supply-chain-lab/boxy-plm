import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { IDS, startOnshapeSandbox } from "../../onshape-sandbox.mjs";
import { buildSeed } from "../data/seed.js";
import { fetchAssembly, onshapeConfig, onshapeRoute, parseLink, sign } from "./onshape.mjs";

const live = { ONSHAPE_ACCESS_KEY: "key1", ONSHAPE_SECRET_KEY: "secret1" };
let box, env, config, link;
beforeAll(async () => {
  box = await startOnshapeSandbox();
  env = { ONSHAPE_ACCESS_KEY: "sandbox-access", ONSHAPE_SECRET_KEY: "sandbox-secret", ONSHAPE_BASE_URL: box.url, BOXY_TEST: "1" };
  config = onshapeConfig(env);
  link = (kind = "v", id = IDS.vid) => box.url + "/documents/" + IDS.did + "/" + kind + "/" + id + "/e/" + IDS.eid;
});
afterAll(() => box.close());

describe("settings", () => {
  it("is off without keys, and refuses half a setup or an address outside Onshape", () => {
    expect(onshapeConfig({})).toBeNull();
    expect(onshapeConfig(live).base).toBe("https://cad.onshape.com");
    expect(onshapeConfig({ ...live, ONSHAPE_BASE_URL: "https://acme.onshape.com/" }).base).toBe("https://acme.onshape.com");
    expect(() => onshapeConfig({ ONSHAPE_ACCESS_KEY: "a" })).toThrow(/both/);
    for (const url of ["http://cad.onshape.com", "https://onshape.com.example.test", "https://notonshape.com", "https://a:b@cad.onshape.com", "http://127.0.0.1:9"])
      expect(() => onshapeConfig({ ...live, ONSHAPE_BASE_URL: url })).toThrow(/onshape\.com/);
  });
  it("reads assembly links and refuses others", () => {
    expect(parseLink(link("w", IDS.wid) + "?configuration=List_A%3DBig", config)).toMatchObject({ wvm: "w", configuration: "List_A=Big" });
    expect(() => parseLink("https://example.test/documents/x", config)).toThrow(/not on/);
    expect(() => parseLink(box.url + "/documents/" + IDS.did, config)).toThrow(/assembly tab/);
    expect(() => parseLink("hello", config)).toThrow(/full address/);
  });
});

it("signs like Onshape's published Python sample", () => {
  // the expected value was computed with that sample, not with this code
  const url = new URL("https://cad.onshape.com/api/v10/assemblies/d/AB/w/c/e/d/bom?indented=true&multiLevel=false&configuration=List_A%3DBig+B");
  expect(sign(onshapeConfig(live), "GET", url, "Tue, 22 Dec 2026 03:00:00 GMT", "abcdefghijklmnopqrstuvwxy").Authorization).toBe("On key1:HmacSHA256:1XX8d7U8YZLx75B4cavw63pR9yZI7i6DDkTXw2Ei/vU=");
});

describe("against the stand-in", () => {
  it("reads a version through a signed redirect", async () => {
    box.calls.length = 0;
    const out = await fetchAssembly(config, link());
    expect(out.rows.map((r) => [r.partNumber, r.qty])).toEqual([["200-00031", 4], ["700-00501", 1], ["700-00510", 1], ["", 2]]);
    expect(out.project).toMatchObject({ title: "Ember workstation, Main assembly", label: "Version V3 pilot build", url: link() });
    expect(box.calls.at(-1).path).toMatch(/moved/);
    expect(new Set(box.calls.map((c) => c.auth)).size).toBe(box.calls.length); // every request signed afresh
    expect(box.calls.every((c) => c.method === "GET")).toBe(true);
  });
  it("pins a working copy to its state right now and says so", async () => {
    const out = await fetchAssembly(config, link("w", IDS.wid));
    expect(out.project.label).toBe("Microversion " + IDS.micro);
    expect(out.notes[0]).toMatch(/working copy/);
    expect(box.calls.at(-1).path).toContain("/m/" + IDS.micro + "/");
  });
  it.each([[401, /did not accept the API key/], [402, /yearly API allowance/], [403, /may not read/], [404, /could not find/], [429, /in 42 seconds/], [500, /HTTP 500/], ["garbled", /could not read/], ["offsite", /key was not sent/]])("explains %s", async (mode, reason) => {
    box.set(mode);
    try {
      await expect(fetchAssembly(config, link())).rejects.toThrow(reason);
    } finally {
      box.set("ok");
    }
  });
  it("says so when a wrong key or no network is the problem", async () => {
    await expect(fetchAssembly({ ...config, secret: "wrong" }, link())).rejects.toThrow(/did not accept/);
    await expect(fetchAssembly(config, link(), () => Promise.reject(Error("down")))).rejects.toThrow(/did not answer/);
  });
  it("serves only people who may import, never returns a key, and respects restricted products", async () => {
    const s = buildSeed();
    const user = (id) => s.users.find((u) => u.id === id);
    expect((await onshapeRoute(s, user("u6"), { link: link() }, env)).status).toBe(403);
    expect((await onshapeRoute(s, user("u1"), { status: true }, {})).body).toEqual({ enabled: false });
    expect((await onshapeRoute(s, user("u1"), {}, env)).status).toBe(400);
    const good = await onshapeRoute(s, user("u1"), { link: link() }, env);
    expect(good.status).toBe(200);
    expect(JSON.stringify(good)).not.toMatch(/sandbox-(access|secret)/);
    s.cadLinks = [{ id: good.body.project.key, itemId: "100-00011" }];
    s.access = { ...s.access, restricted: { "100-00011": ["u2"] } };
    expect((await onshapeRoute(s, user("u1"), { link: link() }, env)).status).toBe(403);
  });
});
