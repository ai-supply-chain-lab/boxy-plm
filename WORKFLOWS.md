# Boxy · Team workflows

Open Boxy-PLM.html for a local demonstration. Use the team server for separate accounts, supplier logins and server-side enforcement. This update does not deploy to a remote host or enable external feeds.

## Quality and compliance

1. In Quality, open a CAPA and save an owner, part, due date, immediate containment, investigation method, cause, corrective and preventive actions. Record implementation and the planned effectiveness check.
2. Save the verification date, supporting findings and an Effective result. An ineffective result returns the case to rework. Another Quality reviewer or Admin must close it without editing the saved evidence. The owner cannot sign off their own CAPA. Reopening clears the previous verification.
3. In Supplier desk, save the qualification score, findings, decision and next review date. Have another Quality reviewer or Admin close it. The scorecard distinguishes the last score from an independently reviewed decision. On-time reply rates include late unanswered requests once due.
4. In team mode a supplier can send a declaration PDF with a response to an assigned, open part request. The limit is 2 MB per PDF and five submissions per request. Documents are unverified. The server checks the header and size only. Scan files in your approved environment before opening. Users with declaration access can download submissions and link them to matching supplier and part evidence.
5. In Compliance, review certificates expiring within 30 days. Start renewal creates a new draft. Keep the previous evidence for history. Evidence is assessed for each manufacturer and supplier. A newer pending submission can require review even before an older certificate expires.
6. Admins can require RoHS, REACH or both for ECO release. The initial setting is advisory. The check walks the proposed bill of materials to purchased components and evaluates evidence on the later of today and the effective date. Missing, expired, unreviewed and noncompliant sources block release. Exempt and Compliant pass. The policy applies across the workspace. Review existing ECOs before enabling it.

## Engineering and planning

In an editable BOM, use Paste CSV and select a flat CAD export. Map custom columns if needed. Revision or Rev is recognized automatically. Choose the current PLM revision or skip each conflict. A separate checkbox confirms replacement of matching quantities and references. Unlisted rows are preserved. This does not edit native CAD files.

Under Reports, Executive outlook shows open ECOs, average elapsed creation-to-release time and cumulative order deadlines. Test supply disruptions moves dated incoming receipts and increases demand per build, then lists additional shortages. This is deterministic scenario analysis. Capture outlook saves a snapshot for historical comparison. Old snapshots lack some measures.

Customize shortcuts on the planning dashboard. Choices are per account in this browser. Press G, then E for ERP, D for deadlines, I for inbox or V for suppliers. See ERP.md for aliases and read-back.

## Operations and limits

Permissions adds limits for CAD import, ERP transfer and supplier documents. The team server and OIDC sessions have a default 60-minute idle limit. Set BOXY_IDLE_MINUTES from 5 to 480. Admins can list and revoke sessions on the current server. Identity-aware proxy sessions remain under the proxy's own policies. Revocation stops further requests. Previously downloaded files and already displayed pages are not remotely erased.

PostgreSQL checks a hash chain across the event history and current snapshot. Older databases establish their event seal on the next accepted save. This is an internal consistency check, not an independent audit archive. Preserve off-host backups. Rechecking long histories adds work per request. Benchmark against your actual data before scaling.

Local verification uses npm test, node integration-check.mjs, node load-check.mjs and headless Chrome checks including node readiness-ui.cjs. Use a separate staging environment for company identity, ERP and DigiKey acceptance. Production deployment, external user testing, malware scanning and independent security assessment remain separate.
