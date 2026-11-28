import { PLATFORMS } from '../shared/constants.js';
import { rebuildAggregates } from './aggregates.js';
import { getAllOrders, runMigrations } from './db.js';
import { runFlipkartScan } from './scanner.js';

const AGG = p => `aggregates:${p}`;

runMigrations().catch(e => console.warn('[shopping-ledger] migration failed', e));

chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status !== 'complete' || !tab.url) return;
  if (!tab.url.startsWith('https://www.flipkart.com/')) return;
  const { overlayEnabled = {} } = await chrome.storage.local.get('overlayEnabled');
  if (!overlayEnabled[PLATFORMS.FLIPKART]) return;
  const { overlayDismissedUntil = {} } = await chrome.storage.local.get('overlayDismissedUntil');
  if ((overlayDismissedUntil[PLATFORMS.FLIPKART] ?? 0) > Date.now()) return;
  const k = AGG(PLATFORMS.FLIPKART);
  const agg = (await chrome.storage.local.get(k))[k];
  if (!agg) return;
  try {
    // No args — overlay reads its own data from chrome.storage.local.
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['src/content/overlay.js'],
    });
  } catch (e) { console.warn('[shopping-ledger] overlay inject failed', e); }
});

chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
  (async () => {
    try {
      switch (msg?.type) {
        case 'GET_AGGREGATES': {
          const k = AGG(msg.platform);
          return sendResponse({ ok: true, data: (await chrome.storage.local.get(k))[k] ?? null });
        }
        case 'GET_ALL_ORDERS': {
          const orders = await getAllOrders(msg.platform);
          return sendResponse({ ok: true, data: orders });
        }
        case 'DOWNLOAD_CSV': {
          if (typeof msg.csv !== 'string') {
            return sendResponse({ ok: false, error: 'Missing CSV payload.' });
          }
          const dataUri = 'data:text/csv;charset=utf-8,' + encodeURIComponent(msg.csv);
          const downloadId = await chrome.downloads.download({
            url: dataUri,
            filename: 'shopping-ledger-export.csv',
            saveAs: true,
          });
          return sendResponse({ ok: true, data: { downloadId } });
        }
        case 'SCAN_START': {
          const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
          if (!tab?.url?.startsWith('https://www.flipkart.com/')) {
            return sendResponse({ ok: false, error: 'Open your Flipkart orders page first.' });
          }
          const granted = await chrome.permissions.contains({
            origins: ['https://www.flipkart.com/*'],
          });
          if (!granted) {
            return sendResponse({
              ok: false,
              error: "Flipkart permission not granted. Click 'Scan my Flipkart orders' to grant it.",
            });
          }
          const session = await runFlipkartScan(tab.id);
          await rebuildAggregates(PLATFORMS.FLIPKART);
          return sendResponse({ ok: true, data: session });
        }
        case 'REBUILD_AGGREGATES': {
          await rebuildAggregates(msg.platform ?? PLATFORMS.FLIPKART);
          return sendResponse({ ok: true });
        }
        case 'UPDATE_SETTINGS': {
          await chrome.storage.local.set(msg.patch);
          return sendResponse({ ok: true });
        }
        default:
          return sendResponse({ ok: false, error: `unknown message ${msg?.type}` });
      }
    } catch (e) {
      sendResponse({ ok: false, error: String(e?.message || e) });
    }
  })();
  return true;
});
