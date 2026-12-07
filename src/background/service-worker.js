import { FLIPKART } from '../shared/platformConfigs.js';
import { rebuildAggregates } from './aggregates.js';
import { getAllOrders, runMigrations } from './db.js';
import { runFlipkartScan } from './scanner.js';
import { ordersToCsv } from '../shared/csv.js';

const key = `aggregates:${FLIPKART.id}`;
const origins = [FLIPKART.origin + '/*'];
let initialization;
let scan;

function initialize() {
  initialization ??= (async () => {
    await runMigrations();
    const previous = (await chrome.storage.local.get(key))[key];
    await rebuildAggregates(FLIPKART.id, previous?.lastSyncStatus === 'running'
      ? { lastSyncStatus: 'interrupted' } : {});
  })().catch(error => { initialization = null; throw error; });
  return initialization;
}

async function injectOverlay(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['src/content/overlay.js'] });
}

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status !== 'complete' || !tab.url?.startsWith(FLIPKART.origin + '/')) return;
  (async () => {
    const { overlayEnabled } = await chrome.storage.local.get('overlayEnabled');
    if (!overlayEnabled?.[FLIPKART.id]) return;
    await initialize();
    await injectOverlay(tabId);
  })().catch(error => console.warn('[shopping-ledger] badge unavailable', error));
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.overlayEnabled?.newValue?.[FLIPKART.id]) return;
  (async () => {
    await initialize();
    const tabs = await chrome.tabs.query({ url: origins });
    await Promise.allSettled(tabs.map(tab => injectOverlay(tab.id)));
  })().catch(error => console.warn('[shopping-ledger] badge unavailable', error));
});

async function handleMessage(message) {
  await initialize();
  switch (message?.type) {
    case 'GET_AGGREGATES':
      return (await chrome.storage.local.get(key))[key];
    case 'DOWNLOAD_CSV': {
      const csv = ordersToCsv(await getAllOrders());
      return chrome.downloads.download({
        url: 'data:text/csv;charset=utf-8,' + encodeURIComponent(csv),
        filename: 'shopping-ledger-export.csv', saveAs: true,
      });
    }
    case 'SCAN_START': {
      if (scan) throw new Error('A scan is already running.');
      scan = (async () => {
        if (!await chrome.permissions.contains({ origins })) throw new Error('Grant Flipkart access first.');
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        const url = tab?.url ? new URL(tab.url) : null;
        if (url?.origin !== FLIPKART.origin || !/^\/account\/orders\/?$/.test(url.pathname)) {
          throw new Error('Open your Flipkart orders page first.');
        }
        return runFlipkartScan(tab.id);
      })();
      try { return await scan; } finally { scan = null; }
    }
    default:
      throw new Error('Unknown ledger request.');
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.url !== chrome.runtime.getURL('src/popup/popup.html')) return false;
  handleMessage(message).then(
    data => respond({ ok: true, data }),
    error => respond({ ok: false, error: String(error.message ?? error) }),
  );
  return true;
});
