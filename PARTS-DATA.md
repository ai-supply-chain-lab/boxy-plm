# Parts data and supplier notices

Boxy collects end-of-life notices, product changes, tariff codes, country of origin, PFAS, SVHC, SCIP numbers and carbon figures for the manufacturer parts you use. The rules are in `src/lib/partsFeed.js` (reading) and `src/lib/partsData.js` (applying). No AI is involved.

## Two ways in

1. **A file.** Operations, Parts data & notices, Import. CSV or JSON. The page lists the column names.
2. **A provider.** The team server asks it, on request or on a timer. Both ways run the same action.

## Settings (team server only)

| Setting | Meaning |
|---|---|
| PARTS_DATA_GATEWAY | Address Boxy sends the request to. Must be https, except on this computer. |
| PARTS_DATA_TOKEN | The key. Sent as a Bearer token. |
| PARTS_DATA_AUTH_HEADER | Optional. Sends the key alone in this header instead. |
| PARTS_DATA_NAME | Name shown beside the data. |
| PARTS_DATA_MAP | Optional JSON that says where each field is in the provider's reply. |
| PARTS_DATA_INTERVAL_HOURS | 0 (only when someone presses Refresh now) to 168. Run one server instance with a timer. |

Boxy sends manufacturer part numbers and maker names only. Parts used on a restricted item are never sent.

## The contract

Request: `POST {"parts":[{"mpn","manufacturer"}],"since":"YYYY-MM-DD","cursor"}`, up to 100 parts at a time. Reply:

    {"parts":[{"mpn","manufacturer","asOf","lifecycle","lastOrder","hts","origin","dutyPct","dutyCountry","pfas","svhc","carbon"}],
     "notices":[{"type":"EOL","number","issued","effective","url","summary","withdrawn","parts":[{"mpn","manufacturer","lastOrder","lastShip","replacement"}]}],
     "next":"cursor of the next page"}

Leave out what is not known. `PARTS_DATA_MAP` renames fields; `SANDBOX_MAP` in `partsdata-sandbox.mjs` is a full example. A provider that needs a different sign-in or one call per part needs a small service in between, or an addition to `partsdata.mjs`.

## Try it without an account

Run `node partsdata-sandbox.mjs`. It prints the settings to start the team server with. All of its data is invented.

## Rules worth knowing

- An end-of-life notice for a part you use writes a draft ECR. Product changes and tariff changes wait for a decision unless the rule is switched on.
- If the maker's name in the data does not match yours, Boxy asks once and remembers the answer. It never guesses.
- The same notice never writes a second request. An updated notice updates the numbers and adds a comment.
- A withdrawn notice restores the part's earlier status. The request stays for a person to cancel.
- Unknown is never shown as clear, and never counted as zero.
