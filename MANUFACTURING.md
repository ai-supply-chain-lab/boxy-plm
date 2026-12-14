# Boxy manufacturing demo

Open Boxy-PLM.html in Chrome. On Overview choose **Open manufacturing demo**. The synthetic data label stays visible on each screen. Return to the starter workspace at any time. Save an offline backup in Activity & backup before resetting. The two datasets use separate browser storage keys. The team server does not seed this scenario.

This exercise uses December 13, 2026 as its reference date. Calendar alerts and release checks still use the current day. As certificates expire, the number of gaps can change. All new transactions and certificates are examples. They do not represent actual operations, signed approvals or regulatory evidence.

## Five walkthroughs

1. **Planning.** Start in Overview. Explore the shortage and supply risk queues for 24 new card assemblies. In Reports, choose a supplier, switch between incoming quantity, closing quantity, late deliveries and spend, then choose a month. Expand purchase lines to follow part numbers into the item library. The historical ledger tracks 50 components, two per supplier. All 600 receipts reconcile to month-end stock. December covers the first 13 days. The forecast and plan snapshots are separate from actual receipt history.
2. **Supplier recovery.** On Supplier desk expand Delivery performance. Compare on-time receipt rates with RFQ response timing. Westlake Interconnect has nine late lines, a rejected qualification and two supplier corrective actions. Select the supplier in Reports to inspect its history. All 25 suppliers have reviewed qualifications.
3. **Quality.** Review CAPA-S08, which failed an effectiveness check. Search for SIM-PO-08-28 in the quality register to see five records for that lot. The exercise includes 10 cases each for CAPA, complaint, audit, 8D and SCAR. Save any corrective work before requesting independent closure. CAPA-S01 illustrates a completed investigation.
4. **Release control.** The 150 sample PDFs cover 75 parts with one RoHS and one REACH declaration each. Outside this set the absence of evidence is intentional. In Compliance check 200-08000 and 200-08001. Open ECO-0119 and ECO-0123. As Priya submit each, then review as Lee, Marco and Dana. Complete financial sign-off. Return to Priya for release. With the sample dates ECO-0119 can release Rev E and ECO-0123 is blocked by declarations. The starter's other workflow exercises stay separate.
5. **CAD.** Before releasing ECO-0119, expand the exercise instructions on Overview and download the three flat BOM examples. As Priya select 200-08000, pending Rev E, BOM, Paste CSV. The Altium example contains a revision conflict, the SOLIDWORKS example matches existing lines, and the third file contains duplicate, unknown and invalid rows. Preview before committing. Reset the manufacturing workspace to repeat the original release exercise.

## Scope and checks

The 545 items include the original 41. The 100 changes include the original four. New history includes 84 released ECOs and 12 editable drafts. Seeded historical events are fixtures. Automated tests separately exercise live application actions in memory. Run npm test and node manufacturing-ui.cjs to verify the demo. Chrome automation requires Playwright and Chrome.
