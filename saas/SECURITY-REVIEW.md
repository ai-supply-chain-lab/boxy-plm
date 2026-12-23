# Security review pack

For an outside security firm. **No outside review has been done.** The checks below were written and run by the people who wrote the code. They are evidence to start from, not a result.

## What we protect, and from whom

| Asset | Where it lives |
|---|---|
| Product data, BOMs, prices, changes | One schema per company |
| Company secrets (database password, sign-in secret, connector tokens) | `boxy_control.tenants.sealed`, AES-256-GCM, bound to the company id |
| Master key | Environment of the gateway and of the operator tool |
| Sign-ins | Memory of the company's own process |
| Directory and API tokens | SHA-256 fingerprints only |

We assume an attacker may be a stranger, a normal user, or an Admin of another company. An Admin of a company is trusted inside that company and nowhere else.

## Trust boundaries

1. Internet to load balancer (TLS) to gateway.
2. Gateway to company process, over loopback. Each process checks the `Host` header itself.
3. Company process to PostgreSQL, over verified TLS, as the company's own role.
4. Company process to the internet (sign-in, webhooks, ERP, parts data, and the Claude API when the AI agent is on), through `guard.mjs`.
5. Operator tool to the control schema, as the database owner.

## Controls and evidence

"Attack check" is `saas-check.mjs`, by section number. Chapters are from OWASP ASVS 5.0.0.

| Control | Code | Evidence | ASVS |
|---|---|---|---|
| A company's database role cannot reach another schema, the control schema, other roles, files or programs | `control.mjs` `createTenant`, `setup` | Attack check 2 | V8, 8.4.1 |
| An address reaches only its own company | `gateway.mjs`, host check in `team.mjs` | Attack check 3 | V8, V4 |
| Sign-in per company, second step required, matched on directory id and never on email | `hosted.mjs`, `tenant.mjs`, `scim.js` `signInUser` | Attack check 4, `scim.test.js` | V6, V10 |
| Sessions, API tokens and directory tokens work in one company only | Separate processes and schemas | Attack check 5 | V7, V8 |
| Live updates stay inside a company | Separate processes | Attack check 6 | V8 |
| Switched off means signed out, live feed closed, API tokens deleted | `scim.js` `switchOff`, `tenant.mjs` | Attack check 7, `scim.test.js` | V7 |
| No role unless exactly one role group gives it | `scim.js` `directoryRole` | `scim.test.js` | V8 |
| No connection into the hosting network, checked after the name lookup | `guard.mjs` | Attack check 8, `tenancy.test.js` | V13 |
| A process holds its own secrets only, reads program files only, starts no programs | `gateway.mjs` `workerEnv`, `--permission` | Attack check 8, `tenancy.test.js` | V13, V15 |
| Settings cannot weaken separation | `control.mjs` `checkSettings` | Attack check 1, `tenancy.test.js` | V13 |
| Secrets sealed at rest, with key change | `control.mjs` `seal`, `rotateMaster` | Attack check 2 and 10, `tenancy.test.js` | V11, V14 |
| Request limit per company; failed tokens limited per visitor address | `gateway.mjs` `limiter`, `team.mjs` | `tenancy.test.js` | V2 |
| Export, restore and permanent deletion per company | `control.mjs` | Attack check 10 | V14 |
| Operator log that refuses edits | `control.mjs` `setup` | Attack check 2 | V16 |

To see that the attack check can fail, seven protections were removed one at a time in a copy. Each time the check stopped at the step for that protection. The seven: database role limits, address check in the gateway, address check in the process, second sign-in step, ending sessions when switched off, network guard, separate process settings.

## Run the evidence

```bash
npm ci && npx vite build
npx vitest run
node saas-check.mjs
npm audit
npm sbom --sbom-format cyclonedx --omit dev > sbom.json
```

`npm audit` reported no known vulnerabilities on 2026-12-22. That says nothing about unknown ones, and it changes over time.

## Known gaps

**Not proven yet**
- Sign-in and provisioning ran against stand-ins written here, not against Okta, Microsoft Entra ID or another real system.
- Nothing has run in the cloud. Load balancer, TLS certificates, backups, key storage and firewall rules are untested.
- The network guard was attacked with loopback only, by address and by name. Other private addresses are covered by unit tests of the address list.
- No load test with many companies.

**Weaknesses we know about**
- All processes share one system user. Node describes `--permission` as a "seat belt" for trusted code that hostile code can bypass. A process taken over completely might reach further. Separate containers would be stronger.
- The operator's database login can open every schema. The operator log records the tool, not direct database access, and the database owner could remove its lock.
- The gateway process holds the master key, so taking over the gateway exposes every company's secrets.
- A company's own role owns its tables, so a taken-over process could rewrite that company's history. The digest chain shows careless edits, not a careful one.
- Product data is not encrypted per company beyond the disk encryption of the database host.
- Database names are random, but a company's role can list the names of other schemas and roles, so it can count companies.
- Sign-ins are held in memory in one process per company. A restart signs people out, and a second gateway is not supported.
- The page is one file with inline scripts, so the content security policy does not limit scripts.
- No central log store, alerts, storage limit or processor limit per company.
- Supplier sign-in is not available in hosted modes.
- The delete command leaves copies in database backups until they expire.
- The operator log keeps a deleted company's short name.

**Paperwork missing**
- Incident response plan, data processing agreement, privacy notice, list of subprocessors, backup and restore schedule, vulnerability reporting address, staff access policy.

## For the test itself

Use a staging installation with two invented companies. Give the tester one Admin, one Quality user and one Viewer in each, the source code, a company database login, and this file. Never use customer data. Get dates, contacts and a stop procedure in writing first.
