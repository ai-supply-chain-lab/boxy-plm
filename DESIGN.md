# Boxy PLM design rules

One visual language, two layers. This file says which layer to use so the app stops drifting.

## Layers

1. **Tokens** live in `src/tokens.css` (`:root`, using `light-dark()`), the one token source. Never write a hex colour in a component; use a token. `src/kit.css` maps the same tokens into Tailwind (`@theme inline`), so kit components and hand-written CSS always agree.
   - Colour: `--ink --ink2 --muted` (text), `--bg` (page ground, also `--sheet`), `--panel` (white sheet), `--line` (section rule, also `--rule`), `--hair` (row rule), `--link` (teal, also `--teal`: links, selection, the planning accent and `--chart-1`), `--active --highlight` (teal tints), `--signal` (amber, also `--amber`; text on it is `--signal-ink`), `--bad` (also `--late`, with `--late-bg --late-border`), plus the `ok warn info review` sets.
   - Radius by role: `--radius-table` 2px, `--radius-control` 2px (inputs, selects), `--radius-button` 6px, `--radius-menu` 10px (menus, dialogs, popovers), `--radius-chip` 999px (status chips only), `--radius` 6px (object cards). The kit's `rounded-*` classes follow these.
   - Type: `--font` is Archivo, `--code` is Spline Sans Mono, `--font-cond` is the condensed width for h1, h2 and key figures (weight 700).
2. **Components**
   - New screens: use the kit in `src/components/kit` (Button, Card, Badge, Tabs, Dialog, Command) and the shared `DataTable`.
   - Old screens: keep their classes until the screen is touched, then migrate that screen fully. Do not mix both inside one component.

## Rules

- Every data table uses `DataTable` (`src/components/DataTable.jsx`). Pass `viewKey` so users can save sort, column widths and hidden columns.
- Tables that show revision-controlled data (parts, BOM, approved lists) are read-only on purpose: edits go through an ECO. Inline editing is only for planning data such as build quantity and date.
- Any page with a form that can hold unsaved work renders `<UnsavedGuard dirty={...} what="..." />`.
- Actions that remove or change data in demo mode are listed in `UNDOABLE` (`src/lib/store.jsx`); they show an Undo toast for 10 seconds. Add new destructive actions there.
- Two-key jumps: press g, then o, s, p, b, c, q, f or r. Keep this list in the help drawer.
- Run an axe-core pass (light and dark) on every new screen. Last run: no violations on 38 routes.
- Buttons and text inputs on migrated pages use `Button` and `Input` from the kit, keeping the existing class names so the look stays the same. All pages except the Overview table toolbar, the story bar and the dialogs are migrated.
- Undo in team mode works by running the opposite action (`inverse()` in `src/lib/store.jsx`, tested in `undo.test.js`), never by restoring a snapshot, so other people's changes are not overwritten.
- Look parts, revisions, BOM lines, sources and offers up with the helpers in `rules.js` (`itemById`, `currentRev`, `bomOf`, `amlOf`, `whereUsed`), never with `.find` over a whole list: they are indexed, so a 20,000 part library stays fast (`scale.test.js` enforces it).
- Tables with more than 150 rows draw only the rows on screen; do not add your own table markup for long lists.
- Lists in the API are paged (`?limit=` and `?cursor=`).
- A new screen gets a line in `ROUTES` in `app.e2e.test.jsx`, so it is opened and checked for accessibility on every test run.
- Every gate that can refuse a release must also show itself on the change order page before anyone presses Release (see `ComplianceGate`, `FinanceGate`). Release should never be the first place a person learns about a problem.
- Sample data for the starter workspace lives in `src/data/starterRecords.js` (and `seed.js`), so no screen opens empty. The manufacturing demo replaces the starter's certificates and supplier ratings with its own.
- Mono (`--code`) is only for part numbers and change IDs. Labels, badges, nav and figures use `--font`.
- Amber is for one primary action per screen and the focus ring (3px, 2px offset) and nothing else. Red is only for a past order date and a real blocker.
- Cards are for objects (a part, a change, a dialog). Page sections are separated by a 1px `--rule` line, not boxed, and nothing in the page casts a shadow; only menus, dialogs and toasts float.
- Text is never smaller than 12px. Clickable controls are at least 32px (44px on touch).
- Every explained term uses `<Term k="...">` with an entry in `GLOSSARY` (`src/components/ui.jsx`).
- Load heavy, rarely used views (such as the assembly map) with `React.lazy` and show the `.sk` skeleton while they load.
- Dark mode is checked on every new screen.

## Still on the old layer

Native `<select>` dropdowns, the Overview table toolbar (Planner), the guided-story bar and the confirm dialogs still use plain controls.
