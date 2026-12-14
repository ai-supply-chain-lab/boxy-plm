# Boxy PLM architecture

## The one rule

**Every change is an action. Actions are applied by the same code everywhere.**

`src/lib/actions.js` holds the actions (`setBuildQty`, `releaseChange`, ...). `apply(state, name, payload)` returns `{ state, result }` or `{ error }`. The browser runs it to show the result at once; the team and hosted servers run it again to decide what is true. Rules, permissions and the audit trail are inside `apply`, so no mode can skip them.

## Layers

| Layer | Files | Job |
|---|---|---|
| Screens | `src/pages`, `src/components` | Show state, call `run(name, payload)` |
| Store | `src/lib/store.jsx` | Optimistic update, undo, conflict handling |
| Storage adapters | `src/lib/storage.js` | `localAdapter` (this browser) and `remoteAdapter` (server). The only code that touches `localStorage` or `/action` |
| Server | `team.mjs` | Sessions, `/action`, `/live/state`, live feeds, events |
| Server storage | `stewardship.mjs` (SQLite), `hosted.mjs` (PostgreSQL) | `read()` and `save(state, actor, note)` with a stale-write check and an append-only history |

## Storage contract

Both server stores must pass `src/lib/backend-contract.test.js`: seeded data reads back unchanged, a real action saves and reads back, a stale save is rejected, a skipped version is rejected, and every accepted save leaves exactly one history entry. A new store (for example a managed Postgres service) is added by passing this file, nothing else.

Both adapters in the browser answer a save the same way: `{ state }`, `{ error }`, `{ conflict }` or `{ offline }`. Tests are in `src/lib/storage.test.js`.

## Modes

| Mode | Storage | Who can use it |
|---|---|---|
| Demo (`dist/index.html`, artifact) | `localAdapter` | One person, one browser |
| Team (`node team.mjs`) | SQLite + `remoteAdapter` | A small team on one machine |
| Hosted (`BOXY_HOSTED=1`) | PostgreSQL + OIDC + `remoteAdapter` | A company |

The screens do not know which mode they run in.

## Hosted record storage

PostgreSQL stores each item, revision, BOM line, change, file, stock row and build quantity in boxy_records. The ordered manifest and remaining workspace metadata stay in boxy_workspace. The first accepted write upgrades an older snapshot transactionally. Back up first and stop older server instances before upgrading. Rollback requires the corresponding pre-upgrade database backup.

Reads verify a digest across the reconstructed state. Writes lock the workspace, check the serial and commit changed rows with one history event. Unrelated stock and build quantity edits can proceed after a stale client version if the target row still matches. Other conflicts require review. The current adapter still loads and serializes a whole workspace. Database-native filtering, paging, independent writers across instances and a fully relational schema remain future work.

## What is tested, and when

`npm test` runs everything below. A change that breaks any of it should not ship.

| Kind | Where | What it protects |
|---|---|---|
| Rules and actions | `src/lib/*.test.js` | The business logic every mode shares |
| Storage contract | `backend-contract.test.js` | SQLite and PostgreSQL behave the same |
| Browser storage | `storage.test.js` | Local and remote saves, conflicts, offline |
| Speed budgets | `scale.test.js` | 20,000 parts list, search and page quickly |
| Screens and flows | `src/app.e2e.test.jsx` | 24 screens open, main flows work with real clicks |
| Accessibility | same file, axe-core | No violations on 10 key screens (colour contrast is checked by hand in a real browser) |

## Moving in from another system

`src/lib/migrate.js` reads CSV (quotes, `,` `;` or tab), matches columns by common names, and checks every row before anything is saved. The `importItems` action (Admin only) re-checks on the server and skips parts that already exist, so a file can be imported twice safely. Screen: `#import`.
