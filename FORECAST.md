# Boxy 18-month forecast bridge

Open Supply plan → 18-month forecast → Try cutover demo. The demo uses sample product 100-00010 and simulates switching 320-00310 to working part 320-00315 on 1 April 2027. Select Released revisions to see the baseline. The two scenarios use the same workspace inventory, so results vary if stock or supplier terms change.

## Use your forecast

1. Prepare a monthly forecast CSV with one row per product and month: Product, Month (YYYY-MM) and Quantity, plus optional Plant, Program and Confirmed (Yes or No) columns. Download the sample CSV from the import panel to see the format.
2. Import forecast CSV. Choose one plant and map independent finished-product codes to Boxy products. Exclude component rows and overlapping totals. The import replaces the preview only. Leaving Supply plan or refreshing clears it.
3. Select a starting month and a representative build day (1–28). Check the scenario. Base uses imported quantities. Conservative and Upside scale unconfirmed demand to 80% and 130%, rounded once per product per month. Confirmed rows stay fixed. Blank months contribute no demand.
4. Export product demand to reconcile quantities against your forecast. Export effective BOM for dated parent and component revisions, usage and ECO references. Export monthly impact for aggregate component requirements, receipts and exposure. Use these files for review and mapping to downstream systems. No automatic write-back or purchase orders.

## Read the results

Each month uses one build day, including when existing dated builds are grouped by month. Changes after that day apply on the next build. A proposed replacement is a 1-for-1 simulation across the selected BOMs. Review pending changes separately. Purchased kits remain intact.

Opening stock starts at current workspace on-hand. Use a matching inventory snapshot and check overdue receipts before relying on future or historical starts. Dated receipts through build day count toward that build. Later receipts carry forward. Undated and overdue receipts are excluded. Subassembly stock is used first, and parts count from the day the assembly above them starts, so the order-by date is earlier than the build day less the supplier lead time. Stock is shared across products. With several plants, each one is planned on its own stock, build dates, start dates and plant BOMs, then added up. The supplier minimum and pack are applied once a month to the total. Pick a plant to see it alone. An imported file is planned by plant when its Plant column matches a plant name or ID. Otherwise it uses company stock and engineering BOMs. Live deviations are not applied here.

Shortages are found day by day, in the order parts are needed, and shown in the month of the build that needs them. On the same builds and dates they add up to the net shortage in the Supply plan. For months with demand, net need is usually demand plus safety stock and service reserve, less opening stock and eligible receipts, floored at zero. A minimum or pack multiple can increase the suggested receipt. For example, a need of 1,850 with a 100-unit multiple gives 1,900 and carries the extra 50 forward. Order dates subtract calendar weeks and may already have passed.

Exposure is projected closing stock at month 18 for a removed part without further forecast demand, less its service reserve. The service reserve is kept after a part retires, unless an ECO scraps the part as faulty. Safety stock is not. Check other plants, service demand and open orders before declaring stock obsolete. The view summarizes the latest detected direct BOM transition per component. Use the dated BOM export to review multiple changes. ERP remains responsible for executable MRP, allocation, purchasing and delivery feasibility.
