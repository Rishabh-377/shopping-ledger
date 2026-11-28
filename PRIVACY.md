# Privacy Policy — Shopping Ledger

**Last updated:** November 28, 2026

Shopping Ledger is a local-only Chrome extension designed to help you track your lifetime spend and order counts on Flipkart without compromising your privacy.

## 1. Zero Data Collection & Zero Network Transmission
- Shopping Ledger **does not collect, transmit, sell, or share** any personal data, browsing history, or purchase history.
- There are **no backend servers**, **no user accounts**, **no analytics**, and **no telemetry** of any kind.
- The extension makes **no external `fetch()` or network requests** to any third-party domain.

## 2. Where Your Data Lives
All parsed order records, scan session logs, and preferences are stored **exclusively on your local device** using browser APIs:
- **IndexedDB (`shopping-ledger`):** Stores parsed order summaries and scan session metadata.
- **`chrome.storage.local`:** Stores computed aggregate totals, overlay badge preferences, and schema version.

## 3. Permissions Used & Why
Shopping Ledger requests only the minimum permissions required to function:
- **`storage`:** Persist your computed spend totals and settings locally.
- **`tabs` & `scripting`:** Inject the order parser into your active Flipkart orders tab *only when you click Scan*, and inject the optional badge when enabled.
- **`downloads`:** Save your locally generated `shopping-ledger-export.csv` file to your computer when you click **Export to CSV**.
- **Optional Host Permission (`https://www.flipkart.com/*`):** Requested on-demand only when you initiate a scan or enable the on-page badge.

## 4. Your Control Over Your Data
- **Export:** You can export your stored order data to CSV at any time using the **Export to CSV** button in the popup.
- **Delete:** You can delete all stored data at any time by clearing the extension's site data in Chrome DevTools (**Application → Storage → Clear site data**) or by uninstalling the extension.
