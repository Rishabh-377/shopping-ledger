# Shopping Ledger

Shopping Ledger is a local-only Chrome extension for tracking verified Flipkart spend and order counts. It runs against the order history visible in your browser and has no backend, telemetry, build step, or package dependencies.

## Install or update

1. In Chrome, open `chrome://extensions` and enable **Developer mode**.
2. Select **Load unpacked** and choose this checkout. If you already use the extension, update the files in the existing checkout and select **Reload** to keep its existing extension ID and local records.
3. Open your signed-in [Flipkart order history](https://www.flipkart.com/account/orders).
4. Open the extension popup, select **Scan my Flipkart orders**, and grant access when prompted. Keep the order tab open during the scan.
5. Optionally enable **Show badge on Flipkart**. The popup and badge update from the same local totals.

`bootstrap.sh` is retired and performs no writes.

## Reading the totals

- **Verified spend** is the total of identified charges minus identified completed refunds. Each stable order item contributes once, and seller items with distinct IDs are combined by order ID. An explicit order-level payment can also be counted once when its scope is clear.
- Cancelled items with no unresolved charge and explicitly free replacements contribute zero. Ambiguous replacement charges, conflicting amounts, and refunds whose amount or scope cannot be established require review.
- **Observed orders** counts distinct order IDs preserved in the ledger. **Fulfilled** counts verified orders with a delivered or post-delivery item. The popup shows unverified orders separately.
- Lifetime spend includes verified orders with no purchase date. Date buckets require an explicit purchase date with a year. The ledger preserves the purchase calendar day regardless of the computer's timezone.
- The scanner waits for in-place pagination to render each page and flags recognized stalls, limits, unsupported navigation, and incomplete data. The scope is the order history visible in the desktop browser, which can vary by account or history view.

## Updating an existing ledger

Old records may contain guessed amounts and dates. They are retained locally and excluded from verified spend until a scan with sufficient coverage produces reliable evidence for the same order ID. Repair keeps the original record and replaces the values used in totals. A partial scan leaves legacy values intact where it cannot establish coverage. CSV export includes verification status and separates legacy amounts and dates from verified fields.

## Tests

```bash
npm test
npm run test:browser
```

The Node suite runs the production parser in an isolated context and tests the production ledger and CSV code. The browser suite requires a Chrome build with the DevTools `Extensions.loadUnpacked` command. Set `CHROME_BIN` if Chrome uses a different executable. The suite uses a temporary profile and exercises real IndexedDB, scan recovery, extension startup, and popup and badge updates.

## Logged-in Flipkart verification

Compare representative orders against their order details or invoices before relying on the total. Check paid-price and refund labels, stable item IDs across repeated and seller-split cards, cancellation and replacement variants, historical dates, and how older pages load. History variants that show only an unlabelled price or require navigation to another document can produce partial results. Also check the optional host permission prompt, badge on Flipkart, and saved CSV through Chrome's interactive UI.

See [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md) for implementation details and [PRIVACY.md](PRIVACY.md) for permissions and data storage.
