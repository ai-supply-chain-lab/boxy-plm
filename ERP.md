# Boxy ERP connection

The Desktop HTML runs offline. To try the workflow, open ERP, choose a released ECO, inspect its pre-flight checks and download the packet. Simulate a match or a missing part. Only a gateway receipt verifies delivery. A supplier purchase request remains a request until purchasing records an order.

## Team and hosted setup

Use the server environment or a managed secret store. Keep credentials out of HTML, source control, screenshots and browser settings. Replace any earlier vendor-specific account, deployment and script settings with one of these configurations. The previous adapter is incompatible. Historical audit records stay intact.

| Setting | Purpose |
| --- | --- |
| ERP_CONNECTOR_URL | HTTPS JSON endpoint operated by your integration team |
| ERP_TOKEN | Bearer credential for that endpoint |
| ERP_MODE | sandbox or live. Use a separate endpoint and token for each environment |
| ERP_POLL_SECONDS | 0 disables periodic inbound updates. Allowed intervals are 60 to 86400 seconds |
| ERP_SYNC_PO | 1 imports a complete open order snapshot on inbound sync. Default off |
| ERP_AUTO_RELEASE | 1 queues newly released ECOs for automatic delivery. Default off |

Alternatively set ERP_GATEWAY and ERP_TOKEN for manual release only. Leave ERP_CONNECTOR_URL unset in that configuration. Restart the server after configuration. A mode label cannot isolate a production endpoint. Confirm the actual destination with your ERP administrator before testing.

## Gateway contract

The Boxy server posts JSON over HTTPS. Map Boxy part numbers exactly. Preserve leading zeroes and hyphens. The in-memory erp-sandbox.mjs is a reference adapter. Your ERP needs its own authenticated endpoint and field mapping.

* Release packets contain order, effective, disposition and items. When a scrapped part is faulty they also contain scrapServiceReserve, a list of { plant, items } whose service spares are scrapped with the rest. Each item includes id, rev, description, uom, lifecycle and lines containing part, qty and ref. Use the downloaded ECO JSON as a fixture. Store one immutable result per Idempotency-Key (the ECO ID) and reject conflicting reuse. Read the actual stored item and BOM records back and return the same packet structure. Echoing the request alone cannot verify a write.
* Inventory requests carry action = inventory and parts, up to 100 per batch. Return rows containing part, onHand and optional averageCost in USD. Costs are reference values. Approved PLM costs remain separate.
* Open order requests carry action = open_pos and parts. Return complete = true and rows containing part, poLine, quantity and arrival (YYYY-MM-DD). Line IDs must be unique. Only enable full synchronization when the ERP owns every mapped open order. A complete empty snapshot clears open orders. Partial snapshots must never be marked complete.
* Staff routes are POST /erp, /erp-inventory, /erp-open-pos and /live/sync. CSV alternatives are available under data exchange. Purchase request CSV dates use MM/DD/YYYY.

Automatic delivery uses the saved release queue, checks pre-flight and retries HTTP 429 or 503 twice with the same order key. Run one scheduler and require durable deduplication at the endpoint. Reconcile unconfirmed delivery before manual retry. Disable automatic delivery and drain or reconcile outstanding orders before changing destinations. Old releases are never queued retroactively.

## Acceptance test

Run node integration-check.mjs for a local contract test. With a real sandbox, release one test ECO and inspect the revision and BOM inside the ERP. Verify a repeated key cannot create duplicates. Import known stock, compare average cost, then close a purchase order and verify the next complete snapshot. Review the sync monitor and audit trail before enabling schedules. This build has not been tested against a company ERP.

## Field mapping and live reconciliation

Set ERP_FIELD_MAP on the server to a JSON object mapping Boxy keys to unique partner keys. Restart the service. For example, a gateway with fields named sku, availableQty and changeNumber can use this value.

    {"part":"sku","onHand":"availableQty","order":"changeNumber"}

Mappings apply in both directions, including nested item and BOM rows. The ERP page lists configured aliases. Envelope keys action, parts, rows and complete stay fixed. Supported fields are order, effective, disposition, items, id, rev, description, uom, lifecycle, lines, part, qty, ref, onHand, averageCost, poLine, quantity and arrival. Avoid overlapping aliases. The same alias applies anywhere that field occurs. Use a gateway adapter for conversions, units or different object structures.

Compare live ERP posts action = readback and order = ECO ID to the connector. Return the actual stored packet. Boxy records differences without resending the order. This action requires release access and ERP handoff permission. The read-back endpoint is POST /erp-readback. For release-only gateways use the existing file comparison.

