# Shopping Ledger

A **privacy-first, local-only Manifest V3 Chrome extension** that calculates and displays your **lifetime net spend** and **order count** on Flipkart — running 100% on your device with zero servers, zero accounts, and zero telemetry.

---

## Features

- **Lifetime Spend Dashboard:** Shows net spend (`gross − refunds`), fulfilled orders, and total orders placed in the extension popup.
- **On-Page Flipkart Badge (Opt-In):** Optionally injects a dismissible floating summary badge on Flipkart pages.
- **Idempotent Re-Syncs:** Safely re-scan your Flipkart orders page anytime without double-counting spend, regressing order statuses, or losing refunds.
- **Smart Card Merging:**
  - Merges seller-split cards sharing the same `orderId` (summing gross, incrementing `sellerSplitCount`).
  - Handles Flipkart replacement pairs (`cancelled` + `returned` sharing an `orderId`) using `Math.max` so spend isn't double-counted.
- **CSV Export:** Export all locally stored orders (`platform,orderId,placedAt,status,grossPaise,refundPaise,netPaise,itemCount`) to `shopping-ledger-export.csv` via the native `chrome.downloads` API.
- **Automatic Schema Migrations:** Runs `runMigrations()` on service worker startup to upgrade `schemaVersion` safely without losing existing orders.
- **Zero Dependencies:** Plain ESM JavaScript — no bundlers, no build step, no `node_modules`.

---

## Privacy & Principles

1. **Privacy-first / local-only:** All data stays in `IndexedDB` (`shopping-ledger`) and `chrome.storage.local` on your device. Nothing is ever transmitted off-device.
2. **Honest reporting:** Under-reports rather than over-reports; surfaces partial scans and desktop-only limitations clearly.
3. **Fail visibly, never silently:** Unparsed order cards are recorded in `session.errors` (`CARD_UNPARSED`) and surfaced as a `partial` scan warning.
4. **No data loss on update:** Schema migrations preserve existing orders and settings.

See [PRIVACY.md](PRIVACY.md) for the full privacy policy and permissions breakdown.

---

## Installation (Unpacked in Chrome)

1. Clone or download this repository:
   ```bash
   git clone https://github.com/Rishabh-377/shopping-ledger.git
   ```
2. Open Chrome and navigate to `chrome://extensions/`.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `shopping-ledger` project folder.
5. Navigate to `https://www.flipkart.com/account/orders` (logged in).
6. Click the **Shopping Ledger** toolbar icon and click **Scan my Flipkart orders** (granting the `https://www.flipkart.com/*` host permission when prompted).

---

## Architecture

```text
├── manifest.json                  # MV3 manifest (storage, scripting, tabs, downloads + optional flipkart.com)
├── package.json                   # "type": "module" (Node test runner only; zero dependencies)
├── PRIVACY.md                     # Store-ready privacy policy
├── PROJECT_CONTEXT.md             # Locked architecture, metric definitions, and roadmap
├── src/
│   ├── background/
│   │   ├── service-worker.js      # Startup migrations, overlay injection, message router
│   │   ├── db.js                  # IndexedDB wrapper (orders, sessions) + runMigrations()
│   │   ├── scanner.js             # Orchestrates tab script injection and session tracking
│   │   └── aggregates.js          # Rebuilds lifetime/monthly/yearly aggregates & upserts orders
│   ├── content/
│   │   ├── flipkart-parser.js     # Self-contained IIFE DOM parser (extracts IDs, prices, dates, statuses)
│   │   └── overlay.js             # Dismissible floating badge injected on Flipkart when enabled
│   ├── popup/
│   │   ├── popup.html             # Extension popup markup
│   │   ├── popup.css              # Dark-mode popup styles
│   │   └── popup.js               # Permission flow, scan trigger, CSV export, summary rendering
│   └── shared/
│       ├── constants.js           # SCHEMA_VERSION, PLATFORMS, ORDER_STATUS, STATUS_RANK
│       ├── schema.js              # SHA-256 dedupeKey helper, UUID, paise parser
│       ├── metrics.js             # Pure computeAggregates() and mergeOrder()
│       ├── csv.js                 # Pure RFC 4180 ordersToCsv() formatter
│       └── platformConfigs.js     # Flipkart platform configuration
└── tests/
    ├── metrics.test.js            # Unit tests for aggregation, timezone bucketing, and merge rules
    ├── parser.test.js             # Unit tests for card parsing, dates, price caps, and replacements
    ├── integration.test.js        # End-to-end upsert → aggregate pipeline tests (mocked DB/storage)
    ├── migrations.test.js         # Schema migration runner tests
    └── csv.test.js                # CSV formatting and escaping tests
```

---

## Metric Definitions

- **Money representation:** All monetary values are stored as integer **paise** (never floating-point).
- **Net spend:** Sum of `netAmountPaise` (`grossAmountPaise − refundAmountPaise`) across orders where `status !== 'cancelled'`.
- **Orders placed:** Count of all distinct orders stored.
- **Orders fulfilled:** Count of orders with status in `{delivered, returned, refunded}`.
- **Status monotonicity:** Statuses follow `STATUS_RANK` and never regress on re-sync; refunds only increase (`Math.max`).
- **Timezones:** Monthly and yearly buckets are computed in the user's **local timezone**, not UTC.

---

## Running Tests

Requires Node.js (v18+ recommended; uses built-in `node:test` and `node:assert`):

```bash
node --test tests/
```

All 50 unit and integration tests run with zero external npm dependencies.

---

## Known Limitations

- **Desktop web only:** Purchases made in the Flipkart mobile app that do not appear in your desktop web order history are not counted unless manually added.
- **Flipkart only (v0.1/v0.2):** Single-platform focus by design.
- **SuperCoins:** Not deducted from spend calculations.
- **DOM selectors:** Flipkart order cards are parsed via DOM/URL heuristics and may require updates if Flipkart redesigns its order history page.
