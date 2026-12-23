import { describe, it, expect } from "vitest";
import { randomBytes } from "node:crypto";
import { privateAddress } from "../../saas/guard.mjs";
import { seal, open, checkHost, checkSettings, checkSignIn, masterKey, fromExport } from "../../saas/control.mjs";
import { workerEnv, limiter, clientAddress } from "../../saas/gateway.mjs";

describe("where a company's server may connect", () => {
  it("treats every inside address as private, however it is written", () => {
    for (const ip of ["127.0.0.1", "0.0.0.0", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "224.0.0.1", "255.255.255.255", "::", "::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "0:0:0:0:0:ffff:a9fe:a9fe", "fe80::1", "fe80::1%eth0", "fd00::1", "fc00::1", "ff02::1", "64:ff9b::7f00:1", "2002:7f00:1::", "2001:0:1::", "2001:db8::1", "not an ip"])
      expect(privateAddress(ip), ip).toBe(true);
    for (const ip of ["1.1.1.1", "172.15.0.1", "172.32.0.1", "100.128.0.1", "2606:4700:4700::1111", "2a00:1450:4001::1"]) expect(privateAddress(ip), ip).toBe(false);
  });
});

describe("company settings", () => {
  const key = randomBytes(32);
  it("ties sealed secrets to one company and notices changes", () => {
    const box = seal(key, "t_a", { a: 1 });
    expect(open(key, "t_a", box)).toEqual({ a: 1 });
    expect(() => open(key, "t_b", box)).toThrow();
    expect(() => open(randomBytes(32), "t_a", box)).toThrow();
    const bytes = Buffer.from(box, "base64");
    bytes[bytes.length - 1] ^= 1;
    expect(() => open(key, "t_a", bytes.toString("base64"))).toThrow();
    expect(() => masterKey({ BOXY_MASTER_KEY: "short" })).toThrow(/64 hex/);
  });
  it("refuses settings that could weaken separation", () => {
    for (const name of ["DATABASE_URL", "NODE_OPTIONS", "NODE_TLS_REJECT_UNAUTHORIZED", "BOXY_TENANT", "BOXY_TEST", "BOXY_AUTH", "BOXY_SCIM_TOKENS", "PUBLIC_ORIGIN", "OIDC_ISSUER", "PORT", "PGHOST", "LD_PRELOAD", "PATH", "DB_USER", "CLOUD_SQL_INSTANCE", "SSL_CERT_FILE", "lower", "A B"])
      expect(() => checkSettings({ [name]: "x" }), name).toThrow();
    expect(checkSettings({ ERP_TOKEN: "x", BOXY_WEBHOOK_SECRET: "y" })).toBeTruthy();
    expect(() => checkSettings({ ERP_TOKEN: 5 })).toThrow();
  });
  it("accepts plain host names only", () => {
    expect(checkHost("acme.boxy.example.com")).toBeTruthy();
    for (const h of ["", "acme", "https://a.b", "a.b/c", "A.b.c", "a..b", "-a.b", "a.b ", "a.b\n", "a_b.c"]) expect(() => checkHost(h), h).toThrow();
  });
  it("matches people on sub or oid, never on email, over https only", () => {
    const ok = { issuer: "https://x.example", clientId: "a", clientSecret: "b" };
    expect(checkSignIn(ok).claim).toBe("sub");
    expect(() => checkSignIn({ ...ok, claim: "email" })).toThrow(/email/);
    expect(() => checkSignIn({ ...ok, issuer: "http://x.example" })).toThrow(/https/);
  });
  it("gives each server process its own settings and nothing from the gateway", () => {
    const env = { BOXY_CONTROL_URL: "postgres://owner:ownerpw@db.example/boxy", BOXY_MASTER_KEY: "masterkey", BOXY_GATEWAY_PASSWORD: "gatewaypw", AWS_SECRET: "cloud", NODE_OPTIONS: "--x" };
    const out = workerEnv(env, { id: "t_a", host: "a.example" }, { dbPassword: "own", signIn: { issuer: "https://i.example", clientId: "c", clientSecret: "s", acr: "", claim: "sub" }, settings: { ERP_TOKEN: "e", PORT: "1" }, roles: {}, scim: ["f"] }, 5000);
    const text = JSON.stringify(out);
    for (const secret of ["ownerpw", "masterkey", "gatewaypw", "cloud", "--x"]) expect(text).not.toContain(secret);
    expect(out).toMatchObject({ PORT: "5000", BOXY_TENANT: "t_a", PUBLIC_ORIGIN: "https://a.example", ERP_TOKEN: "e" });
    expect(out.DATABASE_URL).toBe("postgres://t_a:own@db.example/boxy");
  });
});

describe("the gateway", () => {
  it("limits each company on its own", () => {
    const allow = limiter(3);
    expect([1, 2, 3, 4].map(() => allow("a", 0))).toEqual([true, true, true, false]);
    expect(allow("b", 0)).toBe(true);
    expect(allow("a", 20000)).toBe(true);
    expect(allow("a", 20000)).toBe(false);
  });
  it("does not believe a visitor's own X-Forwarded-For", () => {
    const req = { headers: { "x-forwarded-for": "6.6.6.6, 9.9.9.9" }, socket: { remoteAddress: "10.0.0.1" } };
    expect(clientAddress(req, 0)).toBe("10.0.0.1");
    expect(clientAddress(req, 1)).toBe("9.9.9.9");
  });
});

it("keeps earlier history when a company is restored", () => {
  const file = { format: "boxy-export-v1", state: { users: [] }, journal: [{ seq: "4", event: "e", digest: "d" }], events: [{ serial: 1, digest: "x" }, { serial: 2, digest: "y" }] };
  expect(fromExport(file).journal.map((x) => Number(x.seq))).toEqual([4, 5, 6]);
  expect(() => fromExport({})).toThrow(/not a Boxy/);
});
