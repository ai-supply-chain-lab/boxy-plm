// The operator's tool for companies. Run: node saas/tenants.mjs help
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  controlPool,
  createTenant,
  deleteTenant,
  exportTenant,
  fromExport,
  masterKey,
  rotatePassword,
  rotateMaster,
  rotateScim,
  setSettings,
  setStatus,
  setup,
  tenants,
} from "./control.mjs";
import { buildSeed } from "../src/data/seed.js";
import { buildEmpty } from "../src/data/empty.js";

const HELP = `Boxy PLM companies

  setup                      Prepare an empty database. Needs BOXY_GATEWAY_PASSWORD.
  list                       Show every company, its address and whether it is running.
  create FILE.json           Add a company. See saas/company.example.json.
      --demo                 Start with the sample data instead of an empty workspace.
      --from EXPORT.json     Start from an export, for a restore or a move.
  suspend NAME               Stop a company's server. Its data stays.
  resume NAME                Start it again.
  settings NAME FILE.json    Change integration settings. A value of null removes one.
  rotate-token NAME          New directory token. The old one works until the next change.
      --revoke               Stop the old token at once.
  rotate-password NAME       New database password for the company's own login.
  rotate-master-key          Seal all secrets with BOXY_NEW_MASTER_KEY. Then restart the
                             gateway with that value in BOXY_MASTER_KEY.
  export NAME FILE.json      Save everything held for a company.
  delete NAME --confirm NAME Delete a suspended company for good. Export it first.

Every command is written to the operator log, with the name in BOXY_OPERATOR.`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { demo: { type: "boolean" }, from: { type: "string" }, revoke: { type: "boolean" }, confirm: { type: "string" } },
});
const [command = "help", name, file] = positionals;
const json = (path) => {
  if (!path) throw Error("Name the file to read.");
  return JSON.parse(readFileSync(path, "utf8"));
};
if (command === "help") {
  console.log(HELP);
  process.exit(0);
}
const pool = controlPool(),
  operator = process.env.BOXY_OPERATOR || process.env.USER || "operator";
try {
  const key = command === "setup" || command === "list" ? null : masterKey();
  const named = () => {
    if (!name) throw Error("Name the company. Run: node saas/tenants.mjs list");
    return name;
  };
  const run = {
    setup: async () => {
      await setup(pool, process.env.BOXY_GATEWAY_PASSWORD || "");
      console.log("Ready. Add a company with: node saas/tenants.mjs create FILE.json");
    },
    list: async () => console.table((await tenants(pool)).map(({ slug, name, host, status }) => ({ slug, name, host, status }))),
    create: async () => {
      const spec = json(name);
      if (values.demo && values.from) throw Error("Choose --demo or --from, not both.");
      let state,
        journal = [];
      if (values.from) ({ state, journal } = fromExport(json(values.from)));
      else if (values.demo) {
        state = buildSeed();
        const admin = buildEmpty(spec.admin).users[0];
        // the sample people cannot sign in; only the named Admin can
        state.users.push({ ...admin, id: "p1" });
      } else state = buildEmpty(spec.admin);
      const made = await createTenant(pool, process.env, key, { ...spec, operator }, state, journal);
      console.log(`Created ${made.slug} at https://${made.host}

Give these two values to the company's IT team over a secure channel:
  Provisioning address  https://${made.host}/scim/v2
  Provisioning token    ${made.scimToken}

The token is shown once and is not stored. Boxy keeps only its fingerprint.`);
    },
    suspend: async () => {
      await setStatus(pool, key, named(), "suspended", operator);
      console.log("Suspended. The server stops within a few seconds.");
    },
    resume: async () => {
      await setStatus(pool, key, named(), "active", operator);
      console.log("Resumed. The server starts within a few seconds.");
    },
    settings: async () => {
      await setSettings(pool, key, named(), json(file), operator);
      console.log("Saved. The company's server restarts, and people sign in again.");
    },
    "rotate-token": async () => {
      const { token } = await rotateScim(pool, key, named(), operator, values.revoke);
      console.log("New provisioning token, shown once:\n  " + token);
    },
    "rotate-password": async () => {
      await rotatePassword(pool, key, named(), operator);
      console.log("Changed. The company's server restarts with the new password.");
    },
    "rotate-master-key": async () => {
      const n = await rotateMaster(pool, key, masterKey({ BOXY_MASTER_KEY: process.env.BOXY_NEW_MASTER_KEY }), operator);
      console.log("Sealed again for " + n + " companies. Restart the gateway now with the new key in BOXY_MASTER_KEY.");
    },
    export: async () => {
      if (!file) throw Error("Name the file to write.");
      const out = await exportTenant(pool, process.env, key, named(), operator);
      writeFileSync(file, JSON.stringify(out), { mode: 0o600, flag: "wx" });
      console.log("Saved " + file + ". It holds all of this company's data, so store it encrypted.");
    },
    delete: async () => {
      await deleteTenant(pool, key, named(), values.confirm, operator);
      console.log("Deleted. Database backups still hold a copy until they expire.");
    },
  }[command];
  if (!run) throw Error("Unknown command. Run: node saas/tenants.mjs help");
  await run();
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
