# Boxy PLM

A supply-chain-aware PLM for hardware teams: items, BOMs and change orders, with the stock, cost and buying impact of every change shown before it is released. Built in public by [AI Supply Chain Lab](https://www.youtube.com/@alainmatarSC).

All data in the demo is fictional. Integrations are off by default, so nothing is sent anywhere unless you configure it.

## Quick start

You need [Node.js](https://nodejs.org) 24 or later and Git.

```bash
git clone https://github.com/ai-supply-chain-lab/boxy-plm.git
cd boxy-plm
npm ci
npm run build
```

- **Offline demo:** open `dist/index.html` in Chrome. Everything runs in your browser.
- **Team server:** run `node team.mjs`, open http://127.0.0.1:4179 and sign in with a code from `access-codes.tsv`, which is created on first start. Keep that file private. On a Mac you can double-click `Start Team.command` instead.
- **Development:** run `npm run dev` and open http://localhost:5173.
- **Tests:** run `npm test`.

## Start here

After building (see Quick start), open dist/index.html for the self-contained demo. Chrome was used for testing. The app starts with fictional data for 41 parts. Your work is kept in the browser's storage. Stay in the same browser and file location and download backups from Activity & backup. File URLs and browser storage can behave differently across browsers. The demo and team database are separate.

- Use Planning, Product, Operations and Workspace in the top bar. Press the sidebar icon on the left for persistent navigation. In the mobile menu, expand a category to see its links. The chevron in the corner of the Overview and Reports banner collapses the image on both screens. Your layout preference stays in this browser.
- Reports shows spend or part counts by order month and a breakdown by supplier. Select a month or supplier to see the individual purchases. Select a part in that breakdown to open its scenario. Charts cover all shortages in the plan, independently of the material table filters. The image is an original illustrative rendering.
- On Overview, click a shortage row or its chevron to review demand and buying details. Use the arrow buttons to step through the filtered list. Press Escape to close. Open 320-00310 and choose Compare scenarios. Compare the original purchase, staged replacement and full redesign. Volume, cutover and redesign costs are temporary. Apply supply terms saves supplier, pack multiple and a single expected arrival for parts without a detailed PO schedule.
- On Supply plan, edit quantities and dates. On Reports, capture a baseline, adjust the plan and capture again. On Overview, select rows before exporting to limit the CSV to selected parts. Save view remembers your filters, sort and visible columns in this browser. The coverage chart always refers to the full plan. Select a product to filter the worklist to its parts.
- Press /, Command K or Control K to search. Use arrow keys and Enter to open a result. The three toolbar controls switch row density, change the color theme and open notifications. On narrow screens use the menu at the top left. In BOM explorer, search by number, description or reference. Matching rows keep their parent assemblies in view. CSV copies follow the displayed list.
- For engineering actions switch to Priya Raman in the standalone demo. Open ECR-0012 and follow Lessons. The three approvals freeze revision edits. Recall clears signatures. Release changes the current definition immediately. Build demand uses the release effective on each build date.
- In Quality & CAPA, save an issue or corrective action and create an ECR. On Compliance, add evidence for individual MPNs. Close a record after review. The roll-up treats open evidence as pending. The starter sourcing flags are illustrative.
- In Manufacturing, save a flattened pick list and use Edit to assign work centers and readiness gates. Configurations supports one-for-one leaf substitutions in a preview. This does not change a released BOM.
- Attach files to editable revisions or draft changes as an engineer. Documents supports review comments, pinned notes on images, browser-dependent PDF preview and interactive ASCII or binary STL inspection. STL is limited to 80,000 triangles. Mesh extents use model units and are for review only. Seed files have metadata only. New files are limited to 1 MB each in browser mode and 16 MB each in team mode. Browser quota applies to the whole demo, including copied files.
- In ERP, simulate an accepted release. Select a missing item and simulate again to see a mismatch. Download the JSON to inspect the handoff. No external system is contacted in standalone mode.

## Planning intelligence update

This update makes a design change show its supply and money consequences before release. Open the pages from the top bar. Each page has a Show tips button that explains it in plain words.

**Product → Changes → Financial impact.** Every ECO now has a Financial impact panel. It lists stranded inventory, non-cancellable purchase orders, scrap, entered rework cost, new purchases and purchases no longer needed. Each dollar is counted in one line. Scrap is shown as part of stranded inventory and is never added twice. Release is blocked until Supply Chain or an Admin signs the impact. Editing the affected items, a pending BOM, the effective date, the disposition or the rework cost voids the sign-off. A change that moves no money needs no sign-off. Recurring savings are shown beside the gate for information and never unblock a release. Savings cover the current build plan and are not annualised.

**Planning → Price history.** Every quote and approved price by source over time, with trend, range and the gap to the standard cost. Supplier quote imports add points automatically and never erase older ones. Supply Chain or an Admin can record a quote by hand. The starting history is invented demo data.

**Planning → Last-time buy.** Enter months of demand after the build plan, units per month, service stock and yield loss. The calculator compares conservative, baseline and aggressive demand, rounds to the supplier minimum and pack size, and shows the cash commitment and the excess risk. The default monthly demand continues the build plan rate. Change it to your own forecast. Record the chosen scenario with a reason.

**Planning → Alternates.** Ranked substitutes for a part. Another approved source needs no design change. Another part number comes from the substitute list that an Engineer maintains on the same page. The score is a weighted average of qualification, availability, lead time and price. The four ingredient scores and the weights are shown next to every score. Supply Chain or an Admin can save new default weights. A Conditional or Unqualified option needs engineering approval and links to a new change request.

**Product → Bulk edit.** Edit draft part details or inventory in a grid, or paste rows from a spreadsheet. Column names are matched loosely, unknown columns are listed, duplicates are rejected and a mistyped part number gets a suggestion. Review the preview, then apply everything in one step. One wrong row blocks the whole batch. Undo restores the last bulk edit unless a cell changed again afterwards. Released parts stay locked.

**Workspace → Permissions.** One role matrix sets the cost level (full, limited or none) and who may manage quotes, sign financial impact, use bulk edit, export the audit trail and manage API access. Limited shows the standard unit cost and hides supplier prices, quotes and price history. An Admin can restrict a product so only named people can open its BOM, files, attributes and cost. In team mode the server removes hidden data before it reaches the browser, the API or an AI assistant. In the standalone demo the same filter runs in the browser. It shows the behaviour and is not a security boundary. Engineers default to full cost access because they maintain approved supplier offers. Set Engineer to limited in the matrix if you prefer.

**Workspace → Audit trail.** Search every change with its before and after value by record, person and date. Export the result and the approval history, including financial sign-offs, as CSV.

**Workspace → API & integrations.** A REST API under /api/v1 reads items, BOMs, where-used, revisions, suppliers, inventory, changes, financial impact, price history, alternates and last-time buy. An MCP endpoint at /mcp gives AI assistants ten tools over the same data. Both need team mode and an access token. An Admin creates a token that acts with one person's permissions. The token is shown once and only its SHA-256 fingerprint is stored. Example: `curl -H "Authorization: Bearer lat_..." http://127.0.0.1:4179/api/v1/inventory?short=1`. For Claude Code: `claude mcp add --transport http boxy http://127.0.0.1:4179/mcp --header "Authorization: Bearer lat_..."`. Webhooks post a short JSON message on submitted, decided and released changes, financial sign-off, item, supply and record updates. Set BOXY_WEBHOOK_SECRET on the server to sign deliveries with HMAC SHA-256 in X-Boxy-Signature. Use https addresses. Plain http is accepted for this computer only. The integration monitor lists connection status, import and transfer history, and webhook deliveries with retry. Delivery history is kept in memory and clears when the server stops. The MCP endpoint was tested with a scripted client, not with a live assistant.

**Ask Boxy.** Five cross-module questions are answered from the record, each with the rows used and a note on how it was worked out: ECOs above a dollar amount of exposed inventory, components that threaten next quarter's production, the effect of a longer supplier lead time, approved alternates that lower spending, and how much to buy before a part becomes obsolete. Answers are rule-based. No AI model is involved.

**Not included.** Phase 4 of the roadmap needs real accounts and was not done: live company sign-in validation, a live ERP account, a live DigiKey account, concurrent-user and large-BOM testing, a recovery exercise and an independent security review. Field-level permissions cover cost fields only. Project-level access is by restricted product.

## Follow-through update

These changes stop work from being dropped between people and systems.

- **Cutover when stock outlasts the plan.** Stock run-out now compares a switch after each planned build and marks the earliest date that strands the least stock. It no longer returns "extend the plan".
- **Approvals survive a rework.** Each approval records the part of the change that reviewer signs for. After a recall or a rejection, an approval is kept when that part is unchanged, and the reviewer is named as kept from the earlier review. Engineering signs for design content and BOM lines. Supply Chain signs for BOM lines, the effective date, the disposition and cost. Quality signs for lifecycle, attributes, BOM lines and files. A rejection is never kept. The financial sign-off keeps its own stricter check.
- **Purchase requests.** Recording a last-time-buy decision raises a purchase request with quantity, estimated cost, supplier and need-by date. Raise others by hand under Workspace → Deadlines & requests. A request stays open until someone enters the ERP purchase order number or cancels it. Boxy still places no orders.
- **Deadlines and alerts.** A change gets a due date on submission. The financial sign-off shares it. Deadlines & requests lists every dated open step with its owner. Overdue items appear for the Admin under Notifications. In team mode the server checks every ten minutes and sends deadline.soon and deadline.overdue once a day to webhooks that listen for them. Webhook messages now carry a `text` field that Slack, Teams and Google Chat incoming webhooks display directly. No email is sent by Boxy itself. Alert history is kept in memory.
- **Duplicate parts.** Creating an item whose description closely matches an existing one is blocked until the engineer ticks Create anyway. Close matches are listed while typing.
- **Request triage.** An Engineer or Admin accepts a submitted change request, rejects it with a reason, or closes it as a duplicate of another change.
- **Fast-track.** An Engineer or Admin can mark a Draft ECO urgent with a reason. Without a custom routing rule it is approved by Engineering and Supply Chain only. On release Boxy creates a review task for Quality due in five days. The financial gate still applies.
- **ERP pre-flight.** The ERP page checks each released ECO before sending: effective date, descriptions, units, quantities, duplicates and parts that were never released. The team server refuses to send a release that fails. It lists the part numbers the ERP must already hold. It does not query the ERP.
- **Structured supplier quotes.** A supplier reply can carry unit price, lead time and available quantity. The supplier enters them on the reply page in team mode, or a planner enters them under Deadlines & requests. They are saved to the price history.

- **Supply plan watch.** Under Workspace → Deadlines & requests, a planner marks the plan as reviewed. After that the panel shows only new or larger shortages and price moves of 5% or more. In team mode the same summary goes to webhooks that listen for plan.changed, once a day and only when something changed.
- **ERP import file.** Open purchase requests export as a CSV with the columns External ID, Vendor, Date, Item, Quantity, Rate, Expected Receipt Date and Memo. Dates use MM/DD/YYYY. Map the columns in ERP's CSV import assistant and check vendor and item names against your account first. Boxy does not send the file.
- **Server check.** Run `node follow-check.mjs` after `npm run build`. It starts an in-memory team server and a stand-in chat webhook, then proves the deadline alert, the plan alert, the purchase request event and the supplier reply page. Set BOXY_ALERT_SECONDS to change how often the server looks for alerts. The default is 600.

## The 5-minute story

Overview now opens with an invitation: **Start the 5-minute story**. A bar at the bottom of the screen then follows you from page to page through one change, from the end-of-life notice to the ERP handoff, in ten steps.

- Each step says what to do, why it matters and who does it. One button takes you to the right page as the right person.
- Steps tick themselves from the record, so the story knows where you are after a reload. Three steps only ask you to look, and move on with Next.
- Minimise it to a pill, or leave it with the cross. Progress is kept. Start it again from the Training hub.
- In team mode the bar names the person a step needs and does not switch accounts.
- The story reuses the worked example on the Training hub. The lessons are unchanged.

## Planning and release rules, December 22

These rules came out of a logic review. `src/lib/phase1.test.js` holds one test per case, plus a three-level example worked by hand.

- **Every BOM level is planned.** Subassembly stock is used first. What is left is built, and its parts are asked for one build lead time earlier. The arithmetic is in `src/lib/mrp.js`, and the supply plan, the 18-month view and the ECO impact all use it.
- **Finished products are not netted.** The build plan already says how many are still to build.
- **A release can wait for its date.** The new revision is locked at once, and the previous one stays in use for builds before the effective date. Where-used, planning and later ECOs follow the date.
- **An assembly cannot release with a part that was never released**, unless both are on the same ECO. If a level cannot be exploded, the Supply plan says so instead of hiding the demand.
- **Approved manufacturers on a released part change through an ECO.** Supplier prices, lead times and manufacturer status stay open.
- **An ordered purchase request counts as on order** until the ERP reports that part.
- **The source is chosen by rule:** the planner's pick, then the primary manufacturer, then price, then lead time. A part nobody can sell shows as an exception, not as a buy.
- **Nobody approves their own change or signs twice.** An Admin can continue in an emergency by giving a reason, which stays with the signature.

## Validation fixes, December 13

An independent check found these and they are now fixed.

- **Savings on a swap.** A replacement part that had never been released was costed at zero, so a swap to it showed a saving that did not exist. It is now costed at its own working revision.
- **Gate wording.** The Financial impact panel now says what the gate really does: Supply Chain signs whenever the change moves money, including new purchases and purchases no longer needed.
- **Release asks first.** Release ECO opens a confirmation that states the cutover date and that a release cannot be undone.
- **Unchanged parts.** A part on an ECO with no differences is named before submit, before release and in the confirmation, because it would still get a new revision letter.
- **Smaller fixes.** The Money at stake tile shows the exposure and new buys. A newly added part reads "new part". The audit trail says "Summary edited" with the fields. Quantity and reference boxes in the editable BOM keep a readable width.
- **Cloud image.** The Dockerfile now copies `recovery.mjs`, which the server needs to start. Run `node image-check.mjs` after `npm run build`: it starts the server from exactly the files the image would hold.

The browser scripts `verify.cjs` and `workflow-ui.cjs` were not re-run. A script that clicks Release must now also confirm the dialog.

## Google Cloud deployment

`infra/` holds a ready-to-fill Google Cloud setup: Cloud Run for the server, Cloud SQL for PostgreSQL, Identity-Aware Proxy for Google sign-in, Terraform to create it and Cloud Build to roll out new versions. Read `infra/README.md` for the steps and the values you must fill in. The files contain placeholders only and were not run. In this mode people sign in with Google, and an Admin gives each email a role under Workspace, Permissions, People. Run `node iap-check.mjs` to test the sign-in checks locally.

## Load, recovery and security checks

Run `node load-check.mjs` after `npm run build`. It prints timings for synthetic BOMs of about 370, 1,100 and 5,300 items, then starts an in-memory team server in a temporary folder and tests concurrent users. The real pilot database and access codes are not touched.

- **Large BOMs.** Planned demand is now worked out once per saved state and shared by every part. With 5,271 items, 60,352 BOM lines and 34 builds, all supply positions compute in under one second on the test Mac. Before this change the same case did not finish in ten minutes. The whole workspace is still one document: about 9.5 MB at that size. The standalone demo keeps it in browser storage, which holds roughly 5 MB, so use team mode beyond about 2,500 parts. Team mode sends the document to the browser after each save.
- **Concurrent users.** Five signed-in people saving at the same moment from the same version: one save is accepted and four are told to reload. Sixty competing saves with reload and retry are each applied exactly once. Two hundred API calls, 25 at a time, are all answered. One server process queues about 128 new connections on macOS, so several hundred requests in the same instant will be refused.
- **Recovery.** `node recovery-check.mjs` and `node control-check.mjs` pass with the new data: encrypted mirror, restore to a new database, attachment check, overwrite refusal, tamper rejection, snapshot integrity and session revocation.
- **Security review.** A self-review of the new code closed four ways a hidden price could still be read: the activity log's before and after values, the source snapshot kept on released revisions, the full record returned with a refused action, and token use times shown to non-admins. Token fingerprints are never written to the activity log. Tokens expire after 90 days. Ten wrong tokens or sign-in codes in a minute cause further wrong attempts to be refused for that minute. Valid sign-ins are never blocked. Webhooks refuse addresses on private networks, except this computer. A host name that resolves to a private address is not detected. An independent security review is still required before real data is used.
- **Existing browser checks.** `check.cjs`, `verify.cjs`, `workflow-ui.cjs`, `pilot-ui.cjs` and `design-check.cjs` all pass with this update.

**Still needs real accounts.** Company sign-in against a real identity provider, an ERP sandbox, a DigiKey account, a public host with TLS, an AI assistant connected over MCP, and a review by someone other than the author.

## Controls and planning update

**Planning → Inventory lab.** Compare build volume, extra lead weeks and the removal of receipts associated with a selected source. The price for an excluded source remains a cost assumption. The worksheet sorts using the scenario before manual inventory edits to keep rows stable. Use the filter or page through 20 rows at a time. Apply saves only edited on-hand, safety stock and service reserve values through the validated inventory import. It includes filtered-out edited rows. Only Supply Chain and Admin can change stock, supplier terms and build schedules. Use Export scenario before navigating away. Volume, delay, prices and unsaved changes reset when you leave.

Exposed revenue counts each affected build once at the entered selling price, using components with physical shortages anywhere in the horizon. This upper bound is a screening measure. Surplus includes ordered supply above remaining demand, safety stock and service reserve. It is valued at the selected offer or estimated cost. Verify prices, receipt timing and alternatives before committing.

**Workspace → Release gates.** Use New assignment for requirements, training, failure mode and effects analysis, milestones or reviews. A requirement needs a different tester. Training references an uploaded file. A higher FMEA risk priority number indicates a larger product of the three user-entered factors. Only the assigned person records a result. Assignments support one predecessor, dated milestones, expiry and traceability export. Calendar files include open filtered assignments and a one-day reminder. They are static exports. Recurring independent work creates its successor on completion.

An engineer or administrator can add a gate to a draft ECO. Linked work blocks submission and release while pending, expired or failed. Specified changes to the draft, including edits to pending revisions and BOM lines, reopen checks. Review the assignment and actual design together. The register records the part revision current at assignment time. The Admin routing setting applies one conditional first reviewer and deadline on submission. All three signoffs remain mandatory. Team approvers re-enter their own access code. This is a pilot control, without validated regulatory signatures or multi-factor authentication.

The document checkout reserves an uploaded working or pending revision file. It blocks removal and submission. Check-in records a note and releases the reservation. It does not replace file bytes or provide full CAD version management.

**Product → Changes.** Expand Purchasing impact on an unreleased ECO to compare pending quantities with the existing plan at a simulated date. Cost estimates exclude disposal, rework and qualification fees. This preview does not release anything.

**Operations → Supplier desk.** Supply Chain or Admin can generate separate RFQs for listed suppliers. Team requests become visible to assigned supplier accounts. The application sends no external email. Import supplier quote CSV files through Supply imports to compare them in Inventory lab. The 30-day quote warning is a review prompt. **Operations → ERP** lists releases by transfer status with exportable outcomes and previous attempts. Confirm ERP state before manual retries. A previously matched gateway transfer cannot be resent through the pilot. A real gateway must deduplicate requests and return actual ERP data.

## Recovery

Admin can create a verified local backup and use Test latest restore in Activity & backup. This checks a temporary copy, validates SQLite and journal integrity and checks uploaded attachment lengths. For a separate encrypted mirror, configure BOXY_BACKUP_DIR and BOXY_BACKUP_KEY in the team process environment before creating a new verified backup. Use a dedicated destination and a securely generated 32-byte key represented by 64 hexadecimal characters. Store the key separately. Never put it into source code or share it in chat. Local SQLite files and local backups remain unencrypted. No external backup destination is configured by default.

Run node recovery.mjs BACKUP to check a stopped snapshot or an encrypted mirror using the same key. Supply an optional new file path after BACKUP to create a recovered SQLite database. Existing files are never replaced. Test in an isolated project copy before use, verify account access and rotate credentials. Run node recovery-check.mjs for the disposable recovery test and node pilot-ui.cjs for the new browser workflows.

## Remaining production work

The default server remains a loopback SQLite pilot. Hosted PostgreSQL, corporate OIDC sign-in and ERP sandbox support require configuration and live validation. Managed key storage, distributed scheduling, email delivery, direct ERP manufacturing updates, subscribed risk feeds and native CAD integration remain open. Enterprise volume, electronic-signature validation and regulatory suitability require independent testing. Custom analytics and workflow builders, complete document revision control and automated risk predictions remain partial or unimplemented.

## Planning with actual exports

Supply imports accepts UTF-8 CSV with the exact headings in the examples. Use one row per line. You can paste text, download examples or open a file. Limits are 500 KB and 3,000 rows. Supply Chain or Admin can confirm the import. Errors block the entire batch. Back up the workspace before replacing any actual data. Sample and imported rows can coexist.

- Open orders use part,po_line,quantity,arrival. Give every PO line a unique ID. Include the complete remaining schedule of each part in the batch. To clear a part, supply one zero quantity line with a valid date. Other parts keep their existing supply.
- Inventory uses part,on_hand,safety_stock, with an optional fourth column, service_reserve, for spares set aside for service. A file with three columns leaves service reserves unchanged. Use nonnegative whole units. The planner protects reserve inventory at every build.
- Supplier quotes use part,mpn,source,available,unit_price,lead_weeks,lifecycle,as_of. Use an approved manufacturer number, USD and dates in YYYY-MM-DD format. Quotes show in What-if analysis. A quote cannot overwrite approved vendor terms. Older dates for the same source and MPN are rejected.
- Order calendar uses the earliest shortage and supplier lead time in calendar weeks. The earlier of the calculated cutoff and last-time buy sets the order date. Confirm availability and business calendars. Where a PO arrives late, the scenario can suggest a partial pull-forward. This assumes divisible PO lines, a single earlier arrival, no additional freight or expedite costs and supplier agreement. Creating a follow-up task does not change the plan.
- Ask Boxy supports local explanations of part shortages, where-used, change summaries and a listed supplier's exposure. Try “What if Mouser stops shipping?” and review alternate sources against demand.
- For CAPA, NCR, SCAR, 8D and evidence, save the investigation first. A separate Quality or Admin account changes the status to Closed after checking the saved details. CAPAs need prevention. Evidence requires a reference and an uploaded file. A reviewer must give a reason to reopen. Existing evidence without a reviewer requires a fresh check. Supplier responses in team mode come from the assigned supplier account.
- ERP compares the released package to a user-supplied JSON read-back file. Match the download format and include the same order ID, complete item array and BOM lines. Item order, line order and property order may vary. Duplicate, missing or unexpected records and changes in controlled fields produce differences. A matching file proves agreement between two inputs only.

## Workflow and reporting update

**Workspace → Release gates → Approval routing.** Admin can add and remove rules. The first matching rule wins, newest first. Select ECO or ECR, reason, priority, minimum USD impact, days to decide, and one to three named approvers in different departments. Sequential approval follows the chosen order. Parallel approval permits any listed signer to start. ECRs enter engineering intake after sign-off. Unmatched ECRs go straight to intake and unmatched ECOs keep the original three departments. Existing reviews keep their assignments. Use a draft change's Review package to enter an estimate and preview the route. A reviewer or Admin can delegate to a different named approver in the same department with a reason. Overdue reviews also appear in the Admin inbox. Reminders are in-app.

The routing impact is the larger of the implementation estimate and the sum of absolute unit cost differences for affected items. An ECR uses current affected unit costs. These measures do not represent a production volume budget. Old cost snapshots are captured before replacement. New releases retain unit cost and component costs. Item History compares two revisions, quantities, references and extended cost. Historical calculations without stored snapshots are labelled reconstructed. Removed drafts are represented by audit events, not recoverable revisions.

**Planning → Reports → Operations review.** Choose open ECOs, average release time, parts at risk, quality follow-up, suppliers or BOM cost history. Ages and release cycles count local calendar days, with zero days for a same-day change. The last selection is saved for the user on that browser. Filter and export a CSV or open linked items and changes. Supplier alternatives are candidates for review, never automatic substitutions.

**Quality & CAPA.** Record an audit date, scope and findings or a complaint date, customer, lot and resolution. Link an investigation to a CAPA on the same item. Close the linked CAPA before final sign-off. Capture effectiveness deadlines and outcomes. Pending or ineffective outcomes block closure. Independent Quality or Admin approval still applies. Compliance can check a purchased part or assembly. RoHS and REACH declarations require the approved supplier, manufacturer part, declaration date, expiry and uploaded evidence for sign-off. The matrix reports each supplier separately. Older declarations without a supplier require review.

**CAD imports.** Choose Map CAD headers for custom column names. Duplicate part numbers block import. The preview shows quantities and references. Opt into updating matching lines to merge changes. Unlisted lines are retained. Only editable revisions accept imports.

**Optional DigiKey connection.** Set DIGIKEY_CLIENT_ID and DIGIKEY_CLIENT_SECRET only on the team server to enable Preview DigiKey quotes in Supply imports → Supplier quotes. This uses the [DigiKey product search API](https://developer.digikey.com/products/product-information-v4/productsearch/keywordsearch) and sends approved manufacturer numbers individually. Confirm data-sharing permission and rate limits first. A manual preview requires Apply import. For automatic updates set DIGIKEY_INTERVAL_HOURS to a whole number from 1 through 168. Leave it unset to disable scheduling. The first scheduled import runs after one interval while the server is running. Run one scheduler instance. Exact unambiguous matches only. Missing quote prices and lead times remain unavailable. Imports retain approved terms. Frozen or conflicting rows are skipped. Check server logs, refresh the workspace and check the planner inbox for lifecycle warnings. No live provider account was used during development.

**Sandbox.** Configure the ERP inventory action before testing cost preview. The ERP inventory preview also compares average cost against PLM cost and exports the comparison. Confirm base currency and units first. Apply import updates stock only. The outbound connector stages releases and BOM lines in the custom record, without changing manufacturing masters.

**Verification.** Run node workflow-ui.cjs with Chrome and Playwright for the new workflows. Run node integration-check.mjs for a signed local OIDC login exercise with temporary test keys, simulated identity provider, embedded PostgreSQL and mocked sandbox. These checks do not establish that a hosted deployment or vendor account is working.

## Planning and quality changes

- The engineering tree still shows purchased kit contents. Pick lists, supply calculations and cost rollups stop at bought items. Recreate saved pick lists and scenarios to reflect the corrected quantities. Existing purchases and frozen releases are unchanged.
- The bell counts the same rows as Waiting for action. Order deadlines are grouped into one Supply Chain link. Submitted requests without an owner go to engineers and administrators. Assigned records and gates use the active user. ECO review follows the pending approval role and first-signature policy.
- Ask Boxy accepts questions such as “Who supplies 700-00500?”, “Lead time for chassis kit”, “Cost of CVP-8812Q” and “When to order 320-00310?”. Answers use approved offers and the current plan. Upload and transfer timestamps display in the browser's local time. Business dates stay as entered.
- Under Supply imports, select Supplier quotes and download the example. Replace the sample rows with distributor data in the listed column order. You may omit the first column and its header when MPN alone maps uniquely. Review the preview before applying. The newest report updates manufacturer status and sourcing flags. Same-date conflicts across sources and lifecycle changes during a frozen review are blocked. Prices and lead times on approved offers stay unchanged. This is a manual CSV refresh.
- Engineers can replace a file on a working revision or draft change. Earlier versions remain downloadable. Check in a locked file first. Released and submitted files stay locked. Linked records retain the exact version. Each upload is stored in the workspace, so repeated large uploads increase memory use, response sizes and backup time.
- Under Quality & CAPA, choose Audit, Complaint or Training. For training, select the affected item, trainee as owner, due date and uploaded revision document. Save completion date and assessment before independent Quality or Admin closure. Release gates remain separate.
- In the editable BOM, use Paste CSV and choose a flat, single-level Altium or SOLIDWORKS CSV or TSV. Include Quantity or QTY., Part Number or Manufacturer Part Number, and optional Designator. Use one row per component number. Check the preview. Errors prevent the entire import. Native project files and multilevel assemblies require separate exports.

## Optional hosted pilot

Use Node 24 and npm ci. Work from a verified SQLite backup with a stopped writer. A standalone HTML browser workspace lives separately in browser storage. The migration reads the team database only. Preserve the original database and backup for rollback.

1. Provision an empty private PostgreSQL database. Set DATABASE_URL via your secret manager using a PostgreSQL URL without query parameters. Configure trusted TLS roots for the server. With a migration role run `node hosted.mjs --migrate /path/to/verified.sqlite`. This creates boxy_workspace, boxy_events and boxy_legacy_journal in one transaction and refuses existing tables. Access codes are excluded. Verify record counts, attachments and roles before cutover. Use a runtime role with SELECT and UPDATE on boxy_workspace and INSERT and SELECT on boxy_events. Enable managed backups and test restore separately.
2. Set BOXY_HOSTED=1, PUBLIC_ORIGIN to the exact HTTPS origin without a trailing slash, OIDC_ISSUER to the company's HTTPS issuer and OIDC_CLIENT_ID and OIDC_CLIENT_SECRET via server secrets. Register PUBLIC_ORIGIN followed by /callback as the redirect URI. Map stable subject IDs in OIDC_SUBJECTS as JSON, for example `{"example-subject":"u3"}`. Verify every user's role in the source workspace. Only mapped staff can sign in. Require MFA at the identity provider. The signed ID token must contain amr including mfa or an exact OIDC_MFA_ACR matching a verified company MFA policy. The provider must support PKCE, nonce and auth_time. Refresh company sign-in before ECO decisions. Use a single server process behind a TLS proxy preserving Host and Origin. Allow 23 MB requests. Run `node team.mjs`. Sessions are held in memory.
3. Test login, unmapped users, single-factor rejection, concurrent edits and approval sign-in on a disposable tenant. Hosted mode has no local code login, supplier login, SQLite admin tools or automated SQLite mirrors. Plan separate identity provisioning and PostgreSQL recovery. Stop the hosted writer before rollback and reconcile any newer edits. No hosting or account was provisioned by this package.

## ERP gateway

See ERP.md for the vendor-neutral interface, synchronization and migration. No external service is enabled by default.

## Local team mode on Mac

Build first (see Quick start). With Node 24 installed, double-click Start Team.command or run node team.mjs from this directory. Open http://127.0.0.1:4179 and use a code from access-codes.tsv generated on first start. Keep this file private. Use separate Chrome profiles for different people. The six sample staff accounts and sample supplier accounts are for testing only. A supplier sign-in only sees requests assigned to its supplier. Create one from Supplier desk and use the matching vendor code in a separate profile.

In team mode, sign in as Admin and open Activity & backup. Create named staff users and issue or disable staff and supplier codes. New codes appear once. Issuing a replacement or disabling access signs out existing sessions for that account. Newly added suppliers require an issued code. The initial TSV file describes the bootstrap accounts only. Keep current codes private. Team ECO decisions require the assigned approval role. The standalone demo retains the role switcher.

Use Control-C to stop. Running node team.mjs --rotate replaces access codes for enabled accounts. The SQLite database contains code hashes and the workspace. Use node team.mjs --verify on a stopped, existing pilot to check its journal. The server creates a checked SQLite copy in backups at startup and on the first save on a new UTC day. Admin can request additional snapshots. Keep access to backups restricted. Copies accumulate locally. Archive them securely and monitor disk use. The journal links state digests and checks the latest workspace on startup. It is a local consistency check, with no external trust anchor.

To test restoration, copy the program into a separate folder and copy a verified snapshot there as pilot.sqlite before starting the server. Keep the original database and original codes safe. Restoring also restores the accounts enabled at snapshot time. Rotate access codes and review accounts before resuming. The in-app JSON restore is standalone only. Stale team edits require a reload. Sessions last eight hours and terminate when the server stops.

## Integration contracts

All integrations default to off. These are optional HTTPS gateway contracts. An organization must supply and validate the endpoints, mappings, credentials and data-sharing permissions. No account-specific ERP connector, market subscription or AI model is bundled. Do not connect the fictional seed to production. Use an isolated sandbox.

- ERP_GATEWAY and ERP_TOKEN receive a POST for a released ECO on manual send. The Idempotency-Key is the order number. Implement deduplication at the gateway. Return an items array matching all controlled item and line fields in the exported payload. The pilot compares returned rows to its package. Use an actual ERP read-back to establish reconciliation. Delivery failures are recorded. Verify ERP state before manually retrying. Use CSV for inbound inventory and PO schedules.
- PARTS_DATA_GATEWAY and PARTS_DATA_TOKEN connect a parts data provider for supplier notices, tariff codes, origin, PFAS, SVHC and carbon. See PARTS-DATA.md.
- MARKET_GATEWAY and MARKET_TOKEN receive a parts array of MPNs on Refresh offers. Return an offers array with mpn, source, available, price, lifecycle and asOf. Quotes display separately from approved source data.
- AI_GATEWAY and AI_TOKEN receive question and context on explicit summary requests. Return an answer string. Offline Ask Boxy is a rule-based lookup. Connected summaries require human verification.

## Scope and limits

This is a local evaluation build with local accounts. Keep it on loopback with fictional data. It does not provide public hosting, corporate identity management, validated electronic signatures, externally anchored logs, offsite backups, encryption at rest, large-file storage, supplier tenant administration, native parametric CAD editing or full factory execution. Notifications are in-app. Compliance results depend on manually entered evidence. Do not treat them as certification.

The sample builds are May and June 2027. Initial parts use an aggregated open quantity until a detailed PO schedule is imported. An open order with no date, or a date that has passed, does not count as cover and is listed under Orders to confirm. Seed pack multiples equal seed minimums as a demo assumption. Scenarios assume one-for-one substitution and consider dated replacement supply. They exclude taxes, freight and qualification costs beyond entered redesign cost. No purchase orders are placed. Earlier records can be incomplete before the first available revision. Configurations resolves BOMs by date, while the main explorer shows current definitions. Source snapshots are recorded on new releases. Historical vendor pricing prior to the pilot is unavailable.

## Development and verification

Use npm ci, npm test and npm run build to rebuild dist/index.html. The standalone build embeds its fonts (Archivo, Spline Sans Mono, IBM Plex Sans and IBM Plex Mono), Lucide icons and the TanStack Table worklist. Use npm install --no-save playwright with Google Chrome installed for optional node design-check.cjs, node check.cjs and node verify.cjs browser checks. Run tests in a disposable directory. The latter launches an in-memory pilot on port 4197 and creates temporary test codes.

The delivery passed 114 automated rules and file tests. The Chrome smoke check visited 25 screens and the design check covers 27 screens. Browser workflow tests covered multi-delivery imports, order dates, follow-up tasks, supplier exposure, CAPA to ECR, file persistence, STL review, simulated ERP success and differences, stale edits, supplier isolation and staff account management. Run node control-check.mjs to test journal integrity and local database backups in a temporary directory. Live vendor endpoints, high-volume deployment, formal accessibility certification and end-user comfort studies remain untested.

## ECO planning and review

- In a draft ECO with **Use up existing stock**, edit the pending BOM first. **Stock run-out** compares the current date with nearby alternatives and applies a date only when you choose it. It uses upcoming builds, dated receipts, on-hand quantities, safety stock and service reserve. The first limiting component sets the boundary. When stock exactly covers a build, the switch is the next day. If stock falls short, the switch is before that day's builds. Check replacement availability and any open orders without dates. The suggestion is an estimate and does not split builds or issue purchases.
- When an ECO scraps old stock, answer **Is this part faulty?** for each part it replaces or removes. **No** keeps the service reserve, which is right for a normal phase-out. **Yes** scraps the reserve with the rest on the cutover date, and the supply plan, financial impact, plant figures, last-time buy and planning feed follow. An ECO cannot be submitted while a part with a service reserve has no answer. The question is not asked where old stock is used up or reworked.
- Set a pending part to **Obsolete** or **Not for New Design** to see other uses under **Affected items**. Check the direct assemblies first. Adding an assembly creates a pending revision. You still need to edit its BOM. Higher assemblies can be reviewed without adding them.
- Add and replace searches, editable BOM rows and import previews show sourcing risks and shortages from the current supply plan. Warnings are advisory.
- When money moves, an eligible Supply Chain approver can review the amounts, complete the checklist, describe the disposition and choose **Approve and sign financial impact** once. The two audit entries are saved together. A changed amount requires a fresh review. A separate signature remains available for routes without an eligible planner or if the financial gate reopens after approval.

## Team workflow update

See [Team workflows](WORKFLOWS.md) for CAPA closure requirements, release controls, supplier submissions, CAD revision decisions, executive reports and session limits. See [ERP mapping](ERP.md) for gateway configuration.

## Manufacturing demonstration

Choose Open manufacturing demo on Overview in the offline app. See [the walkthrough](MANUFACTURING.md) for sample purchasing, quality, supplier, compliance, release and CAD exercises.

## Write API, planning feed and change agent

See [API-AGENT.md](API-AGENT.md) for tokens that may write, the feed for planning systems and the agent that drafts an ECR from a supplier notice.

## License

Copyright (C) 2026 Alain Matar (AI Supply Chain Lab)

Boxy is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License, version 3, as published by the Free Software Foundation. See [LICENSE](LICENSE) for the full text.

Boxy is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.

If you run a modified version of Boxy as a network service, the AGPL requires you to offer your users the source code of that version.

For a commercial license without the AGPL terms, contact AI Supply Chain Lab.
