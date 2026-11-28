# Shopping Ledger

Local-only browser extension showing lifetime spend and order count per
shopping platform. Flipkart is the only supported platform in v0.1.

## Install (unpacked)
1. chrome://extensions → Developer mode
2. Load unpacked → select this folder
3. Open https://www.flipkart.com/account/orders
4. Click the toolbar icon → enable "Show badge on Flipkart" → "Scan my Flipkart orders"

## Privacy
All data lives in chrome.storage.local and IndexedDB on your device.
Nothing is transmitted. No accounts, no servers, no analytics.

## Limitations
- Desktop web only (app purchases not counted)
- Flipkart selectors are heuristic and may need tuning
- SuperCoins are not deducted from spend
