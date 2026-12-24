# Write API, planning feed and change agent

## Tokens

An Admin creates a token under Workspace, API & integrations. A token acts with one person's permissions. It is **read only** unless the Admin chooses Read and write. Tokens made before this version stay read only.

## Write API

`GET /api/v1` lists every address. Each write runs the same action as the screen, so the same rules, permissions and audit trail apply.

```
curl -X POST http://127.0.0.1:4179/api/v1/changes \
  -H "Authorization: Bearer YOUR_TOKEN" -H "Content-Type: application/json" \
  -H "Idempotency-Key: order-0001" \
  -d '{"type":"ECR","title":"Second source","reason":"Supply","items":["320-00315"]}'
```

- `?dryRun=1` checks a request without saving it.
- `Idempotency-Key` makes a retry safe. Boxy remembers the last 200 keys.
- `If-Match: SERIAL` refuses the write (412) if anything changed since you read that serial.
- 400 means the request is wrong, 403 not allowed, 409 locked or saved at the same moment, 422 a Boxy rule said no.
- **No token can approve, sign or release.** Those steps answer 403 for every role, Admin included.

## Planning feed

Flat tables for any planning system, as JSON or CSV (`?format=csv`).

- **Version 2, `/api/v2/planning`: use this one.** Everything that differs by plant has a `plant` column: plants, items, item-plants, bom, sources, inventory, receipts, demand, cutovers, cutover-lines, purchase-requests, deviations.
- Version 1, `/api/v1/planning`, is unchanged. It has company totals only, so a shortage at one plant can be hidden by stock at another.

1. Read `/api/v2/planning` and keep `position`.
2. Load each `/api/v2/planning/{table}`. Follow `page.next` with `?cursor=`.
3. Later, read `/api/v2/planning/events?after=POSITION`. It says which tables to load again.
4. If the answer says `reset: true`, load everything again.

`effectiveTo` on a BOM row is the first day the revision no longer applies.

### Rules to get the same shortages as Boxy

Plan each plant by itself, then add the plants up.

1. The date of the **finished build** picks the revision at every level: use the `item-plants` and `bom` rows where `effectiveFrom <= build date < effectiveTo`.
2. Component need = quantity x (1 + `scrapPercent` / 100). It is needed `leadTimeWeeks` before its parent is due, level by level.
3. At a made item use stock and dated receipts first, but keep `safetyStock` + `serviceReserve`. Pass down only what is left to build. A finished product on the build plan is not reduced by its own stock.
4. A receipt with no date, or a date in the past, is not cover.
5. When a firm cutover says "Scrap existing stock" and has not started, stock left after the last build before it is lost, except the service reserve. From the loss on, keep `safetyStock` + `serviceReserve` if later builds still need the part, and only `serviceReserve` if none do. When its `scrapServiceReserve` is true the part is faulty and the reserve is lost too:
   - A `cutover-lines` row with action "Removed" and `scrapServiceReserve` true scraps the component the same way, even though the component has no `cutovers` row of its own.
   - For need dates before the loss, keep only `safetyStock`. From the loss on, keep `safetyStock` + `serviceReserve` if later builds still need the part, and nothing if none do. At a made item, builds dated before the cutover keep only `safetyStock`.
   - The loss falls on the first need date of the builds from the cutover on, or on the cutover date if no build needs the part.
6. The shortage is the largest gap below the reserve on any day with need. Round up to whole units.
7. Substitutions come last, for bought parts only. Take the `deviations` rows of the plant in the order listed. For each one:
   - Plan `item` as above, counting the quantities earlier rows already gave it. Look at the days with need from `from` to `to`, both included. If there are none, skip the row.
   - Quantity = the smallest of `remainingQuantity`, the need on those days, and the largest gap up to the last of those days (gaps before `from` count). Round up to whole units.
   - Date = the first of those days with a gap, or the first of those days if none has one.
   - `item` receives the quantity on that date, like a dated receipt. `substitute` needs the same quantity on that date, one for one.
   - The extra need on a substitute does not make another row cover more.
8. Shares never add up to more than the company total. When someone enters shares above it, the feed sends the total.

`src/lib/planningV2.test.js` does exactly this from the JSON alone and compares every bought part at every plant with the Plants page.

If a token's user cannot see a restricted product, the plant BOMs that use it are left out and the engineering BOM is sent instead. Give a planning system a user who can see everything it plans.

## Change agent

Product, Draft with AI. A person pastes a supplier notice. The agent finds the parts and writes a draft. Boxy works out the quantities and cost. A person reviews it and creates the ECR, which starts as a Draft.

| `BOXY_AGENT` | What happens |
|---|---|
| not set | Off. Having a key does not turn it on. |
| `stand-in` | A script drafts, without AI or network. For practice and tests. |
| `claude` | Drafts with the Claude API. |

To use Claude, sign in on the server, then start it with `BOXY_AGENT=claude`:

```
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

- The model is `claude-opus-5-6`. Set `BOXY_AGENT_MODEL` to change it. This model needs 30-day data retention at Anthropic. If your organization uses zero data retention, set `claude-opus-5-5`.
- If a safety filter declines a request, the API may retry it on another Claude model (`fallbacks: "default"` in `agent.mjs`).
- Sent to Claude: the pasted text, and the numbers, descriptions, stock and demand of the parts it names, limited to what the asking person may see. Prices stored in Boxy are not sent.
- Whoever asks for a draft needs the permission "Use the AI and market gateways".
- The loop runs inside the Boxy server, so the record stays there and the scripted stand-in can run through the same code.

Check it all with `node api-agent-check.mjs` after a build.
