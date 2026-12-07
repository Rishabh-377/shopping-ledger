# Shopping Ledger project context

Shopping Ledger is a Manifest V3 Chrome extension for Flipkart order history. Its only data sources are the visible order page and the existing local ledger. It uses plain JavaScript, built-in browser APIs, and zero runtime or test dependencies.

## Data flow

- The popup requests the optional Flipkart host permission from the user's click. The service worker checks the active origin and order history route, serializes scan requests, and injects a self-contained parser function into the tab's isolated world.
- The parser extracts explicitly scoped payment, refund, status, and purchase date evidence. Currency stays in integer paise. It refuses unlabelled prices, malformed amounts, and conflicting monetary evidence. Order-level amounts and item-level amounts are kept separate. Verified cancellation and replacement decisions are made per item.
- The parser captures visible cards on every observed page, including when the next page replaces the previous one. It waits for a stable changed snapshot before advancing. Known navigation requirements, page limits, stalls, and missing or unrecognized cards surface as scan warnings. A missing pagination signal cannot prove coverage of history Flipkart has not made visible.
- IndexedDB uses the existing `shopping-ledger` database and unique order dedupe index. A scan's order updates and final session result commit in one transaction. The write promise resolves on transaction completion. Worker restart preserves committed orders and marks an unfinished published scan as interrupted.
- The worker rebuilds `aggregates:flipkart.com` from IndexedDB. Popup and badge subscribe to the same local cache. Sync status reflects the most recent attempt. Unverified record counts also cover unresolved earlier observations.
- The permissions are `storage`, `scripting`, and `downloads`, plus optional access to `https://www.flipkart.com/*`. The host grant supplies Flipkart tab URL access for scan validation and optional badge injection.

## Record and metric semantics

- Order identity is a platform-qualified hash of the Flipkart order ID. Stable item IDs are scoped to the order. Repeated observations of one item are deduplicated and different items can carry equal prices. Ambiguity between item and order total evidence excludes the order from verified spending.
- A re-scan preserves unseen verified item lines. If a subsequent observation contradicts verified charged amounts or a refund decreases, the order is flagged and its previous data remains available. Known refunds and later statuses survive older observations.
- Net spend is verified gross less verified refunds. Cancelled lines that carry no unresolved charge and explicitly free replacement lines contribute zero. Completed refunds on active lines are aggregated across those lines. If evidence on an order is unresolved, that order is excluded from verified financial metrics.
- Fulfillment counts once per eligible verified order, independently of how many seller items it has. The observed order count includes records awaiting review.
- Purchase dates require an explicit order/placement date including a year. They are represented as calendar dates using UTC midnight and bucketed using UTC fields. Undated orders can contribute to verified lifetime totals.
- Logical schema version 2 keeps the existing database and settings. Legacy v1 records are excluded from the new totals because their values cannot be validated from their stored fields alone. An eligible re-scan repairs the same order ID and retains the original record as `legacyRecord`. CSV export separates legacy values and leaves unresolved current monetary cells blank.

## Regression checks

`npm test` imports production modules and serializes the parser the same way as the injection API. `npm run test:browser` uses a clean headless Chrome profile to exercise transaction rollback, concurrent updates, legacy repair, failed scans, worker startup, and popup and badge synchronization. The authenticated Flipkart markup and interactive permission, download, and badge flows have a separate live verification checklist in the README.
