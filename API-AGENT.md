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

Flat tables for any planning system, as JSON or CSV (`?format=csv`): items, bom, sources, inventory, receipts, demand, cutovers, cutover-lines, purchase-requests.

1. Read `/api/v1/planning` and keep `position`.
2. Load each `/api/v1/planning/{table}`. Follow `page.next` with `?cursor=`.
3. Later, read `/api/v1/planning/events?after=POSITION`. It says which tables to load again.
4. If the answer says `reset: true`, load everything again.

`effectiveTo` on a BOM row is the first day the revision no longer applies.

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
