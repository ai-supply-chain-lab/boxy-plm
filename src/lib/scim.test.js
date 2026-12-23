import { describe, it, expect } from "vitest";
import { scim, signInUser, roleMap, directoryStatus, MAX_PEOPLE } from "./scim.js";
import { roleOf, redact } from "./access.js";
import { apply } from "./actions.js";
import { buildSeed } from "../data/seed.js";
import { buildEmpty } from "../data/empty.js";

const base = "https://acme.example/scim/v2";
/** A small directory client that keeps the state between calls. */
const client = (state = buildEmpty({ name: "First Admin", email: "admin@example.com", externalId: "dir-admin" }), roles = {}) => {
  const c = {
    state,
    ask(method, path, body) {
      const r = scim(c.state, { method, path: "/scim/v2" + path, body, base }, roles);
      if (r.state) c.state = r.state;
      c.off = r.off;
      return r;
    },
    user: (id) => c.state.users.find((u) => u.id === id),
  };
  return c;
};
const person = (n, more = {}) => ({ schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"], userName: n + "@example.com", externalId: "dir-" + n, displayName: n + " Tester", active: true, ...more });
const patch = (...Operations) => ({ schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations });

describe("people", () => {
  it("adds a person as read-only until a group gives a role", () => {
    const c = client();
    const r = c.ask("POST", "/Users", person("ana"));
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ userName: "ana@example.com", externalId: "dir-ana", active: true, meta: { resourceType: "User" } });
    expect(roleOf(c.user(r.body.id))).toBe("Viewer");
    c.ask("POST", "/Groups", { displayName: "Boxy Quality", members: [{ value: r.body.id }] });
    expect(roleOf(c.user(r.body.id))).toBe("Quality");
    expect(c.state.audit[0]).toMatchObject({ user: "Company directory", action: "Group added by directory", target: "Boxy Quality" });
    expect(c.state.audit[0].delta.some((d) => d.field === "approvalRole" && d.after === "Quality")).toBe(true);
  });

  it("never guesses between two role groups", () => {
    const c = client();
    const { id } = c.ask("POST", "/Users", person("ana")).body;
    for (const g of ["Boxy Admin", "Boxy Viewer"]) c.ask("POST", "/Groups", { displayName: g, members: [{ value: id }] });
    expect(roleOf(c.user(id))).toBe("Viewer");
    expect(directoryStatus(c.state, {}).problems[0].problem).toMatch(/more than one role group/);
    const viewer = c.state.directory.groups.find((g) => g.displayName === "Boxy Viewer");
    c.ask("PATCH", "/Groups/" + viewer.id, patch({ op: "remove", path: `members[value eq "${id}"]` }));
    expect(roleOf(c.user(id))).toBe("Admin");
  });

  it("uses the company's own group names when they are set, and rejects an unknown role", () => {
    const c = client(undefined, { "PLM planners": "Supply Chain" });
    const { id } = c.ask("POST", "/Users", person("ana")).body;
    c.ask("POST", "/Groups", { displayName: "Boxy Admin", members: [{ value: id }] });
    expect(roleOf(c.user(id))).toBe("Viewer");
    c.ask("POST", "/Groups", { displayName: "plm PLANNERS", members: [{ value: id }] });
    expect(roleOf(c.user(id))).toBe("Supply Chain");
    expect(() => roleMap({ x: "Owner" })).toThrow(/Unknown role/);
  });

  it("switches a person off in every way directories send it, and ends their programs' access for good", () => {
    for (const op of [
      { op: "Replace", path: "active", value: "False" },
      { op: "replace", value: { active: false } },
      { op: "replace", path: "urn:ietf:params:scim:schemas:core:2.0:User:active", value: false },
    ]) {
      const c = client();
      const { id } = c.ask("POST", "/Users", person("ana")).body;
      c.state.apiTokens = [{ id: "t", userId: id, hash: "x" }, { id: "keep", userId: "p1", hash: "y" }];
      const r = c.ask("PATCH", "/Users/" + id, patch(op));
      expect(r.body.active).toBe(false);
      expect(r.off).toEqual([id]);
      expect(c.state.apiTokens.map((t) => t.id)).toEqual(["keep"]);
      expect(signInUser(c.state, { sub: "dir-ana" })).toBeNull();
      c.ask("PATCH", "/Users/" + id, patch({ op: "replace", path: "active", value: true }));
      expect(signInUser(c.state, { sub: "dir-ana" })).toBe(id);
      expect(c.state.apiTokens).toHaveLength(1);
    }
  });

  it("keeps a removed person for the history, and gives a returning person a new account", () => {
    const c = client();
    const { id } = c.ask("POST", "/Users", person("ana")).body;
    c.ask("POST", "/Groups", { displayName: "Boxy Admin", members: [{ value: id }] });
    const gone = c.ask("DELETE", "/Users/" + id);
    expect([gone.status, gone.body]).toEqual([204, null]);
    expect(c.user(id)).toMatchObject({ disabled: true, name: "ana Tester", email: "" });
    expect(c.ask("GET", "/Users/" + id).status).toBe(404);
    expect(c.ask("DELETE", "/Users/" + id).status).toBe(404);
    const back = c.ask("POST", "/Users", person("ana"));
    expect(back.status).toBe(201);
    expect(back.body.id).not.toBe(id);
    expect(roleOf(c.user(back.body.id))).toBe("Viewer");
    expect(signInUser(c.state, { sub: "dir-ana" })).toBe(back.body.id);
  });

  it("takes over a person added by hand, who keeps their role until the directory gives one", () => {
    const c = client();
    const r = c.ask("POST", "/Users", person("admin", { externalId: "dir-admin" }));
    expect(r.body.id).toBe("p1");
    expect(roleOf(c.user("p1"))).toBe("Admin");
    expect(signInUser(c.state, { sub: "dir-admin" })).toBe("p1");
    const { id } = c.ask("POST", "/Groups", { displayName: "Boxy Engineer", members: [{ value: "p1" }] }).body;
    expect(roleOf(c.user("p1"))).toBe("Engineer");
    c.ask("DELETE", "/Groups/" + id);
    expect(roleOf(c.user("p1"))).toBe("Viewer");
  });

  it("refuses duplicates, and never lets two people show the same name", () => {
    const c = client();
    c.ask("POST", "/Users", person("ana"));
    expect(c.ask("POST", "/Users", person("ANA", { externalId: "other" }))).toMatchObject({ status: 409, body: { scimType: "uniqueness" } });
    expect(c.ask("POST", "/Users", person("zoe", { externalId: "dir-ana" })).status).toBe(409);
    const two = c.ask("POST", "/Users", person("bea", { displayName: "ana Tester" }));
    expect(c.user(two.body.id).name).toBe("ana Tester (bea@example.com)");
  });

  it("changes nothing when any part of a request is wrong", () => {
    const c = client();
    const { id } = c.ask("POST", "/Users", person("ana")).body;
    const before = JSON.stringify(c.state);
    for (const body of [
      patch({ op: "replace", path: "title", value: "New" }, { op: "replace", path: "active", value: "maybe" }),
      patch({ op: "launch", path: "title", value: "New" }),
      patch({ op: "remove" }),
      patch(),
      null,
      [],
      "x",
    ])
      expect(c.ask("PATCH", "/Users/" + id, body).status).toBe(400);
    expect(c.ask("PUT", "/Users/" + id, { userName: "x\u0000y" }).status).toBe(400);
    expect(c.ask("PUT", "/Users/" + id, { userName: "" }).status).toBe(400);
    expect(c.ask("POST", "/Users", { userName: "a".repeat(300) }).status).toBe(400);
    expect(JSON.stringify(c.state)).toBe(before);
  });

  it("replaces a whole person, and ignores fields Boxy does not keep", () => {
    const c = client();
    const { id } = c.ask("POST", "/Users", person("ana", { title: "Planner" })).body;
    const r = c.ask("PUT", "/Users/" + id, { ...person("ana"), name: { givenName: "Ana", familyName: "Lopez" }, displayName: undefined, emails: [{ value: "Ana.Lopez@example.com", primary: true }], "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User": { department: "x" }, password: "never kept" });
    expect(r.body).toMatchObject({ displayName: "Ana Lopez", emails: [{ value: "ana.lopez@example.com" }] });
    expect(JSON.stringify(c.state)).not.toContain("never kept");
    expect(c.ask("PATCH", "/Users/" + id, patch({ op: "add", path: "nickName", value: "A" })).status).toBe(200);
  });
});

describe("sign-in", () => {
  it("matches the directory id only, never the email address", () => {
    const s = buildEmpty({ name: "First Admin", email: "admin@example.com", externalId: "dir-admin" });
    expect(signInUser(s, { sub: "dir-admin" })).toBe("p1");
    expect(signInUser(s, { sub: "someone", email: "admin@example.com", email_verified: true })).toBeNull();
    expect(signInUser(s, { sub: "someone", oid: "dir-admin" }, "oid")).toBe("p1");
    for (const claims of [null, {}, { sub: "" }, { sub: ["dir-admin"] }, { sub: undefined }]) expect(signInUser(s, claims)).toBeNull();
  });
  it("lets no sample person sign in", () => {
    for (const u of buildSeed().users) for (const v of [u.id, u.name, "", "undefined"]) expect(signInUser(buildSeed(), { sub: v })).toBeNull();
  });
  it("refuses when two people carry the same id", () => {
    const s = buildEmpty({ name: "A", externalId: "same" });
    s.users.push({ ...s.users[0], id: "p2" });
    expect(signInUser(s, { sub: "same" })).toBeNull();
  });
});

describe("groups and lists", () => {
  it("adds, replaces and removes members", () => {
    const c = client();
    const ids = ["ana", "bea", "cy"].map((n) => c.ask("POST", "/Users", person(n)).body.id);
    const g = c.ask("POST", "/Groups", { displayName: "Boxy Engineer" }).body.id;
    const members = () => c.ask("GET", "/Groups/" + g).body.members.map((m) => m.value);
    c.ask("PATCH", "/Groups/" + g, patch({ op: "Add", path: "members", value: [{ value: ids[0] }, { value: ids[1] }, { value: ids[0] }] }));
    expect(members()).toEqual(ids.slice(0, 2));
    expect(c.ask("PATCH", "/Groups/" + g, patch({ op: "Replace", value: { externalId: "g1" } }))).toMatchObject({ status: 204, body: null });
    c.ask("PATCH", "/Groups/" + g, patch({ op: "Remove", path: "members", value: [{ value: ids[0] }] }));
    expect(members()).toEqual([ids[1]]);
    expect(c.ask("PATCH", "/Groups/" + g, patch({ op: "add", path: "members", value: [{ value: "p999" }] })).status).toBe(400);
    c.ask("PUT", "/Groups/" + g, { displayName: "Boxy Engineer", members: [{ value: ids[2] }] });
    expect(members()).toEqual([ids[2]]);
    expect(roleOf(c.user(ids[1]))).toBe("Viewer");
    expect(roleOf(c.user(ids[2]))).toBe("Engineer");
    expect(c.ask("POST", "/Groups", { displayName: "boxy engineer" }).status).toBe(409);
  });
  it("filters and pages", () => {
    const c = client();
    for (let i = 0; i < 7; i++) c.ask("POST", "/Users", person("p" + i));
    const get = (q) => c.ask("GET", "/Users?" + new URLSearchParams(q)).body;
    expect(get({ filter: 'userName eq "P3@example.com"' }).totalResults).toBe(1);
    expect(get({ filter: 'externalId eq "dir-p3" and active eq true' }).totalResults).toBe(1);
    expect(get({ filter: 'externalId eq "DIR-P3"' }).totalResults).toBe(0);
    expect(get({ filter: "externalId eq dir-p3" }).totalResults).toBe(1);
    expect(get({ filter: 'emails[type eq "work"].value eq "p3@example.com"' }).totalResults).toBe(1);
    expect(get({ startIndex: 6, count: 5 })).toMatchObject({ totalResults: 7, startIndex: 6, itemsPerPage: 2 });
    expect(get({ count: 0 })).toMatchObject({ totalResults: 7, itemsPerPage: 0 });
    for (const filter of ["userName co \"x\"", "garbage", 'password eq "x"', 'userName eq "a" or userName eq "b"'])
      expect(get({ filter })).toMatchObject({ status: "400", scimType: "invalidFilter" });
    expect(get({ filter: 'userName eq "nobody"' }).Resources).toEqual([]);
  });
  it("answers discovery and refuses everything else", () => {
    const c = client();
    expect(c.ask("GET", "/ServiceProviderConfig").body.patch.supported).toBe(true);
    expect(c.ask("GET", "/ResourceTypes").body.totalResults).toBe(2);
    expect(c.ask("GET", "/Schemas/urn:ietf:params:scim:schemas:core:2.0:User").body.name).toBe("User");
    for (const p of ["/Bulk", "/Me", "/Users/p1/more", "", "/../action"]) expect(c.ask("GET", p).status).toBe(404);
    expect(c.ask("GET", "/Users/%E0%A4%A").status).toBe(400);
    expect(c.ask("PUT", "/Users", person("x")).status).toBe(405);
    expect(c.ask("POST", "/Users/p1", person("x")).status).toBe(405);
  });
  it("stops at the size limit", () => {
    const c = client();
    c.ask("POST", "/Users", person("ana"));
    const row = c.state.users.at(-1);
    while (c.state.users.length <= MAX_PEOPLE) c.state.users.push({ ...row, id: "x" + c.state.users.length, email: "", scim: { ...row.scim, userName: "x" + c.state.users.length, externalId: "" } });
    expect(c.ask("POST", "/Users", person("late")).body.scimType).toBe("tooMany");
  });
});

describe("the rest of Boxy", () => {
  it("does not let an Admin edit a directory person by hand", () => {
    const c = client();
    const { id } = c.ask("POST", "/Users", person("ana")).body;
    const r = apply({ ...c.state, currentUserId: "p1" }, "operation", { kind: "person", fields: { id, name: "Ana", role: "Admin" } });
    expect(r.error).toMatch(/company directory/);
  });
  it("lets an Admin add a person by hand with a directory id, once", () => {
    const s = buildEmpty({ name: "First Admin", externalId: "dir-admin" });
    const add = (state, name, externalId) => apply(state, "operation", { kind: "person", fields: { name, role: "Quality", externalId } });
    const r = add(s, "Bo", " dir-bo ");
    expect(signInUser(r.state, { sub: "dir-bo" })).toBe(r.state.users[1].id);
    expect(add(r.state, "Cy", "dir-bo").error).toMatch(/already has this directory id/);
    // an ordinary edit without the field leaves it alone
    const kept = apply(r.state, "operation", { kind: "person", fields: { id: r.state.users[1].id, name: "Bo", role: "Viewer" } });
    expect(kept.state.users[1].externalId).toBe("dir-bo");
  });
  it("leaves a workspace without a directory exactly as it was", () => {
    const s = buildSeed();
    expect(s.directory).toBeUndefined();
    const before = JSON.stringify(s);
    scim(s, { method: "GET", path: "/scim/v2/Users", base });
    scim(s, { method: "POST", path: "/scim/v2/Users", body: person("ana"), base });
    expect(JSON.stringify(s)).toBe(before);
    expect(redact(s, s.users[4])).toBe(s);
  });
});
