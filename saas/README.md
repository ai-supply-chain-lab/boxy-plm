# Boxy PLM for several companies

One installation can now serve many companies, with each one's data kept apart. The single-company modes (demo, team, hosted) work exactly as before.

## How it works

```
acme.boxy.example.com   ->  gateway  ->  Acme's server process   ->  Acme's database schema
bravo.boxy.example.com  ->  gateway  ->  Bravo's server process  ->  Bravo's database schema
```

- **Gateway** (`gateway.mjs`): looks at the web address, finds the company, passes the request on. It holds no product data.
- **Server process**: the ordinary `team.mjs`, started once per company with only that company's settings.
- **Schema and login**: each company has its own PostgreSQL schema and its own login role. PostgreSQL refuses that role anything outside its schema.

The separation is around the server, not inside it. **A new feature needs no company checks.** A new table, cache, background job or connector added to `team.mjs` or `hosted.mjs` is separated the day it is written, if it follows these rules:

1. Write table names without a schema (`boxy_things`, not `public.boxy_things`).
2. Read settings from `process.env`. Set them per company with `tenants.mjs settings`.
3. Do not write files. The process cannot, and the write fails.
4. Do not call private network addresses. They are refused unless the operator lists them in `BOXY_EGRESS_ALLOW`.

## Files

| File | Job |
|---|---|
| `gateway.mjs` | Front door, and starts, restarts and stops the server processes |
| `control.mjs` | Company list, schemas, roles, sealed secrets, export, delete |
| `tenants.mjs` | The operator's command line tool |
| `guard.mjs` | Loaded first in each process. Refuses connections into the hosting network |
| `tenant.mjs` | Provisioning endpoint and sign-in for one company |
| `../src/lib/scim.js` | The provisioning rules, with no server or database in them |
| `../src/data/empty.js` | The clean workspace a new company starts with |
| `../src/components/Directory.jsx` | The Company directory panel under Permissions, People |

## Try it on your computer

Needs Node 24, OpenSSL and the PostgreSQL 16 programs. Nothing leaves the computer, and everything is removed at the end.

```bash
npm ci && npx vite build
node saas-check.mjs
```

It takes about ten seconds.

## Run it for real

Not done yet, and not to be done without the owner's go. The gateway needs these settings:

| Setting | What it is |
|---|---|
| `BOXY_CONTROL_URL` | PostgreSQL address of the operator login (TLS required). Or `CLOUD_SQL_INSTANCE`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` |
| `BOXY_MASTER_KEY` | 64 hex characters. Seals every company's secrets. Losing it means re-entering them all |
| `BOXY_GATEWAY_PASSWORD` | Password of the gateway's own read-only login, 16 or more letters, numbers, `-` or `_` |
| `BOXY_TRUSTED_PROXIES` | How many proxies stand in front, such as 1 for one load balancer. Default 0 |
| `BOXY_LISTEN`, `PORT` | Where the gateway listens. Default `127.0.0.1` and 8080 |
| `BOXY_REQUESTS_PER_MINUTE` | Limit per company. Default 1200 |
| `BOXY_MEMORY_MB` | JavaScript memory limit per company process. Default 768 |

Give the operator login to the tool only. The gateway does not need it: for the gateway, `BOXY_CONTROL_URL` can hold any user name, because the gateway replaces it with its own.

```bash
node saas/tenants.mjs setup
node saas/tenants.mjs create acme.json     # copy company.example.json
node saas/gateway.mjs
```

TLS for the public addresses must end at a load balancer in front of the gateway. Run **one** gateway: sign-ins are held in memory. One quiet server process used about 125 MB in the local check, so size the machine by the number of companies.

`node saas/tenants.mjs help` lists the rest: suspend, resume, settings, tokens, export, restore, delete.

## Automated user provisioning

The company's sign-in system keeps the People list up to date through SCIM 2.0, the common standard for this.

| What IT does in their system | What happens in Boxy |
|---|---|
| Adds a person | A read-only account appears |
| Puts them in the group "Boxy Quality" | They get the Quality role |
| Puts them in two role groups | They stay read-only, and the People screen says why |
| Switches them off | They are signed out at once, and their API tokens are deleted |
| Deletes them | The account stays switched off, so the history still makes sense |

- Address: `https://<company address>/scim/v2`. Sign in with the provisioning token, or swap it for a short-lived one at `/scim/v2/token` (client id = the company address, client secret = the provisioning token).
- People are matched on the directory id only, never on email. The `externalId` sent by provisioning must equal the id in the sign-in token: `sub`, or `oid` for Microsoft Entra ID. In Entra, map `objectId` to `externalId`, because the default mapping sends something else.
- Boxy requires a second sign-in step. The sign-in token must say so, in `amr` (value `mfa`) or in an `acr` value you configure. Check this first with each new sign-in system.
- The first Admin is created by the operator. That person keeps the Admin role until the directory puts them in a role group.
- The directory has the last word, so it can remove the last Admin. The operator or IT can fix that by changing groups.
- An Admin can still add someone by hand with a directory id. Someone managed by the directory can only be changed there.

## New state fields

All optional. A workspace without them behaves as before.

| Field | Meaning |
|---|---|
| `users[].externalId` | Directory id of a person added by hand |
| `users[].scim` | What the directory sent about this person |
| `directory` | Groups, members and the time of the last change |
