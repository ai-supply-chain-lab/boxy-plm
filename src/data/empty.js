import { buildSeed } from "./seed.js";

/**
 * A clean workspace for a new company: no parts, no changes, no demo people.
 * The first Admin signs in with the id their company directory gives them.
 */
export function buildEmpty(admin) {
  if (!admin?.name?.trim() || !admin.externalId?.trim()) throw Error("The first Admin needs a name and a directory id.");
  const { version, seq } = buildSeed();
  const at = new Date().toISOString();
  return {
    version,
    buildPlan: [],
    stock: {},
    currentUserId: "p1",
    users: [{ id: "p1", name: admin.name.trim(), email: (admin.email || "").trim().toLowerCase(), role: "Admin", title: "Boxy administrator", externalId: admin.externalId.trim() }],
    items: [],
    revisions: [],
    bomLines: [],
    manufacturers: [],
    suppliers: [],
    mfrParts: [],
    aml: [],
    avl: [],
    files: [],
    changes: [],
    audit: [{ id: "a1", at, user: "System", action: "Workspace created", target: "Workspace", detail: "" }],
    records: [],
    priceHistory: [],
    alternates: [],
    seq: { ...seq, ecr: 1, eco: 1, line: 1, rev: 1 },
  };
}
