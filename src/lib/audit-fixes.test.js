import { it, expect, describe } from "vitest";
import { privateHost } from "./api.js";
import { can } from "./access.js";
import { buildSeed } from "../data/seed.js";

describe("webhook address filter", () => {
  it("refuses loopback, private, link-local and cloud-internal hosts", () => {
    for (const h of [
      "127.0.0.2",
      "10.1.2.3",
      "172.16.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "metadata.google.internal",
      "printer.local",
      "[::1]",
      "[fd12::1]",
      "[fe80::1]",
      "[::ffff:10.0.0.1]",
    ])
      expect(privateHost(new URL("https://" + h + "/").hostname), h).toBe(true);
  });
  it("accepts public names, even ones that look like private prefixes", () => {
    for (const h of ["hooks.example.com", "fdic.gov", "fcbank.com", "10.example.com", "8.8.8.8", "[2001:4860::8888]"])
      expect(privateHost(new URL("https://" + h + "/").hostname), h).toBe(false);
  });
});

describe("gateway permission", () => {
  it("is on for engineers, supply chain and admins, and off for others by default", () => {
    const s = buildSeed();
    const by = (role) => s.users.find((u) => u.role === role || u.approvalRole === role);
    expect(can(s, by("Engineer"), "gateways")).toBe(true);
    expect(can(s, by("Admin"), "gateways")).toBe(true);
    expect(can(s, by("Quality"), "gateways")).toBe(false);
    expect(can(s, by("Viewer"), "gateways")).toBe(false);
  });
});
