# Shopping Ledger — Project Context (v0.1)

## What this is
A Manifest V3 Chrome extension that shows a user their **lifetime spend** and
**order count** per shopping platform, entirely on-device. Flipkart is the
first (and only, for v0.1) supported platform. The extension:
- Injects an unobtrusive badge on Flipkart pages showing lifetime net spend + fulfilled orders
- Has a popup dashboard with a "Scan my Flipkart orders" button
- Scrapes the user's own Flipkart order history (DOM-based) when the user clicks Scan
- Stores everything in IndexedDB + chrome.storage.local — NO network I/O, NO servers, NO accounts

## Non-negotiable product principles
1. **Privacy-first / local-only.** Nothing leaves the device. No analytics, no telemetry, no remote config.
2. **Honest reporting.** Under-report rather than over-report. If a metric is uncertain, surface it (⚠ stale, "desktop only", etc.).
3. **Single platform, done excellently.** Flipkart first. Do not add Amazon/Blinkit/Zepto in v0.1.
4. **Fail visibly, never silently.** Broken selectors must produce a `partial` scan state and a UI warning.
5. **No data loss on update.** Schema migrations must preserve existing orders.

## Architecture (MV3)
- `src/background/service-worker.js` — message router; `chrome.tabs.onUpdated` triggers overlay injection; handles SCAN_START, REBUILD_AGGREGATES, GET_AGGREGATES, UPDATE_SETTINGS
- `src/background/db.js` — IndexedDB wrapper (DB `shopping-ledger`, stores: `orders`, `sessions`)
- `src/background/aggregates.js` — full rebuild of aggregates from IndexedDB after every scan
- `src/background/scanner.js` — orchestrates a scan: injects `flipkart-parser.js` via `chrome.scripting.executeScript`, upserts parsed orders, updates aggregates
- `src/content/flipkart-parser.js` — runs inside the Flipkart tab; paginates by clicking "Show more orders"; parses order cards; self-contained IIFE (no imports)
- `src/content/overlay.js` — injected on Flipkart navigation; renders the badge from cached aggregates
- `src/popup/` — dashboard: shows totals, overlay opt-in toggle, scan button
- `src/shared/` — constants, schema (types + helpers), metrics (pure functions), platformConfigs

## Metric definitions (LOCKED — do not change without updating tests)
- An **order** = one Flipkart `orderId`. Seller-split cards sharing the same `orderId` are MERGED (gross summed, refund = max, sellerSplitCount incremented).
- Money is stored as **integers in paise**. Never floats.
- `grossAmountPaise` = total charged (post-discount, inclusive of tax/shipping)
- `refundAmountPaise` = sum of refunds (only increases, never decreases on re-sync)
- `netAmountPaise = gross − refund` (derived, never stored independently... actually it IS stored as a convenience cache)
- **Net spend** = sum of netAmountPaise over orders where `status !== 'cancelled'`
- **Orders placed** = count of all orders
- **Orders fulfilled** = orders with status in {delivered, returned, refunded}
- **Status regression is forbidden** — if an order was `delivered` and a re-scan sees `shipped`, keep `delivered`. Enforced by `STATUS_RANK` in `constants.js`.
- **Monthly buckets** use the user's **local timezone**, not UTC.

## Status taxonomy (Flipkart UI label → normalized)
| Flipkart UI label | Normalized |
|---|---|
| "Order Confirmed" | placed |
| "Packed" / "Packing" | processing |
| "Ready to Ship" / "Out for Pickup" | ready_to_dispatch |
| "Shipped" / "Out for Delivery" | shipped |
| "Delivered" | delivered |
| "Cancelled" | cancelled |
| "Return Requested" | return_requested |
| "Returned" / "Return Completed" | returned |
| "Refund Completed" | refunded |

Unknown label → default to `placed` AND log a warning to `session.errors`.

## Known limitations to surface in UI
- Desktop web only (app purchases not counted)
- Only Flipkart supported in v0.1
- SuperCoins are NOT deducted from spend
- Flipkart selectors are heuristic text-anchors; may need tuning

## What's done (v0.1 scaffold — copy-paste files)
The following files already exist in the scaffold and are considered the
working baseline. Treat them as the starting point — do NOT re-architect:

- `manifest.json` (MV3, optional_host_permissions for flipkart.com, permissions: storage, scripting, tabs)
- `src/shared/constants.js` (PLATFORMS, ORDER_STATUS, NON_COUNTED, FULFILLED, STATUS_RANK)
- `src/shared/schema.js` (sha256Hex, makeDedupeKey, uuid, parseRupeesToPaise)
- `src/shared/metrics.js` (computeAggregates, mergeOrder — STATUS_RANK imported directly, NO shim)
- `src/shared/platformConfigs.js` (FLIPKART config: id, ordersUrl, maxPages=40, pageSettleMs=1200)
- `src/background/db.js` (openDb, getByDedupeKey, putOrder, getAllOrders, putSession, clearAll)
- `src/background/aggregates.js` (rebuildAggregates, upsertOrder)
- `src/background/scanner.js` (runFlipkartScan)
- `src/background/service-worker.js` (tabs.onUpdated → overlay; message router)
- `src/content/flipkart-parser.js` (findCards by "Order ID" anchor, parseCard, paginate, merge seller-splits, sha256 dedupeKey)
- `src/content/overlay.js` (dismissible badge, stores dismissal for 7 days)
- `src/popup/popup.html`, `popup.js`, `popup.css`
- `tests/metrics.test.js` (5 tests: cancelled exclusion, refund reduction, seller-split merge, status regression forbidden, refunds-only-increase)
- `package.json` (`"type": "module"`)

A `bootstrap.sh` that writes ALL of these files and initializes git exists
separately. If it's in the workspace, run it once to materialize the scaffold.

## What's NOT done (v0.2 backlog — Antigravity's job)
1. **Verify + tune Flipkart selectors** against a live logged-in order page (open DevTools, inspect DOM, tighten regexes in `flipkart-parser.js` and `platformConfigs.js`)
2. **`manifest.json` overlay opt-in flow** — currently requests host permission on toggle; verify `chrome.permissions.request()` UX works end-to-end
3. **CSV export** — button in popup that downloads orders as CSV
4. **Migration runner** — `schemaVersion` is written but no migration code path exists yet; add `runMigrations()` in `src/background/db.js` invoked on service worker startup
5. **Partial scan detection** — if `session.errors.length > 0`, set `aggregates.lastSyncStatus = 'partial'` (currently sets 'ok' unconditionally)
6. **SuperCoins enrichment** — optional secondary scrape of Flipkart SuperCoins page (do NOT deduct from spend; store as `superCoinsEarned`)
7. **Manual entry** — "Add an order" form in popup for app purchases or unsupported platforms
8. **Charts** — monthly spend bar chart in popup (pure Canvas, no dependencies)
9. **README + privacy policy** — store-ready docs
10. **Icon set** — 16/32/48/128 PNG icons for the extension action

## Constraints for Antigravity
- **No npm dependencies.** Plain ESM JavaScript, no build step. Extension must load unpacked in Chrome.
- **No bundlers.** All files must be loadable as-is.
- **Node only for tests** (`node --test tests/`).
- **Every change to `metrics.js` requires a test update.**
- **Do not add permissions** to manifest.json without justification (host_permissions, tabs, scripting, storage — that's it for v0.1).
- **Do not transmit user data.** No `fetch()` to any domain except Flipkart's own pages via content script context.