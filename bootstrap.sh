#!/usr/bin/env bash
set -euo pipefail

# Writes the v0.1 scaffold IN-PLACE (current directory).
# Expects PROJECT_CONTEXT.md to already exist at the same level.
# Idempotent — safe to re-run; overwrites files.

if [[ ! -f PROJECT_CONTEXT.md ]]; then
  echo "⚠  PROJECT_CONTEXT.md not found in $(pwd)."
  echo "   Run this from the workspace root where PROJECT_CONTEXT.md lives."
  exit 1
fi

mkdir -p src/shared src/background src/content src/popup tests

# ---------- manifest ----------
cat > manifest.json <<'EOF'
{
  "manifest_version": 3,
  "name": "Shopping Ledger",
  "version": "0.1.0",
  "description": "Local-only lifetime spend and order count per shopping platform. No data leaves your device.",
  "minimum_chrome_version": "114",
  "permissions": ["storage", "scripting", "tabs"],
  "optional_host_permissions": ["https://www.flipkart.com/*"],
  "background": { "service_worker": "src/background/service-worker.js", "type": "module" },
  "action": { "default_popup": "src/popup/popup.html", "default_title": "Shopping Ledger" },
  "content_security_policy": { "extension_pages": "script-src 'self'; object-src 'self'" }
}
EOF

cat > .gitignore <<'EOF'
node_modules/
*.log
.DS_Store
tests/fixtures/**/*.html
EOF

cat > package.json <<'EOF'
{ "name": "shopping-ledger", "version": "0.1.0", "type": "module", "private": true }
EOF

cat > README.md <<'EOF'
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
EOF

# ---------- shared ----------
cat > src/shared/constants.js <<'EOF'
export const SCHEMA_VERSION = 1;
export const PLATFORMS = Object.freeze({ FLIPKART: 'flipkart.com' });
export const ORDER_STATUS = Object.freeze({
  PLACED: 'placed', PROCESSING: 'processing', READY_TO_DISPATCH: 'ready_to_dispatch',
  SHIPPED: 'shipped', DELIVERED: 'delivered', CANCELLED: 'cancelled',
  RETURN_REQUESTED: 'return_requested', RETURNED: 'returned', REFUNDED: 'refunded',
});
export const NON_COUNTED = new Set([ORDER_STATUS.CANCELLED]);
export const FULFILLED = new Set([
  ORDER_STATUS.DELIVERED, ORDER_STATUS.RETURNED, ORDER_STATUS.REFUNDED,
]);
export const STATUS_RANK = {
  placed: 1, processing: 2, ready_to_dispatch: 3, shipped: 4,
  delivered: 5, return_requested: 6, returned: 7, refunded: 8,
  cancelled: 9,
};
EOF

cat > src/shared/schema.js <<'EOF'
export async function sha256Hex(input) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
export async function makeDedupeKey(platform, orderId) {
  return sha256Hex(`${platform}:${orderId}`);
}
export function uuid() { return crypto.randomUUID(); }
export function parseRupeesToPaise(text) {
  if (text == null) return null;
  const cleaned = String(text).replace(/[₹,\s]/g, '');
  const m = cleaned.match(/-?\d+(\.\d{1,2})?/);
  if (!m) return null;
  const rupees = Number(m[0]);
  if (!Number.isFinite(rupees)) return null;
  return Math.round(rupees * 100);
}
EOF

cat > src/shared/metrics.js <<'EOF'
import { NON_COUNTED, FULFILLED, STATUS_RANK } from './constants.js';

export function computeAggregates(orders, now = Date.now()) {
  const counted = orders.filter(o => !NON_COUNTED.has(o.status));
  let grossSpendPaise = 0, refundPaise = 0, fulfilled = 0, superCoins = 0;
  const byMonth = {}, byYear = {};

  for (const o of counted) {
    grossSpendPaise += o.grossAmountPaise || 0;
    refundPaise += o.refundAmountPaise || 0;
    if (o.superCoinsEarned) superCoins += o.superCoinsEarned;
    if (FULFILLED.has(o.status)) fulfilled++;

    const d = new Date(o.placedAt);
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const y = String(d.getFullYear());
    const net = o.netAmountPaise || 0;

    byMonth[ym] ??= { netSpendPaise: 0, ordersFulfilled: 0 };
    byMonth[ym].netSpendPaise += net;
    if (FULFILLED.has(o.status)) byMonth[ym].ordersFulfilled++;

    byYear[y] ??= { netSpendPaise: 0, ordersFulfilled: 0 };
    byYear[y].netSpendPaise += net;
    if (FULFILLED.has(o.status)) byYear[y].ordersFulfilled++;
  }

  const netSpendPaise = grossSpendPaise - refundPaise;
  return {
    computedAt: now,
    lifetime: {
      ordersPlaced: orders.length,
      ordersFulfilled: fulfilled,
      netSpendPaise,
      grossSpendPaise,
      refundPaise,
      avgOrderValuePaise: counted.length ? Math.round(netSpendPaise / counted.length) : 0,
    },
    byMonth, byYear,
    superCoinsEarned: superCoins || undefined,
  };
}

export function mergeOrder(existing, incoming) {
  if (!existing) return incoming;
  const keepIncoming = (STATUS_RANK[incoming.status] ?? 0) >= (STATUS_RANK[existing.status] ?? 0);
  const grossAmountPaise = existing.grossAmountPaise + incoming.grossAmountPaise;
  const refundAmountPaise = Math.max(existing.refundAmountPaise, incoming.refundAmountPaise);
  return {
    ...existing,
    grossAmountPaise,
    refundAmountPaise,
    netAmountPaise: grossAmountPaise - refundAmountPaise,
    status: keepIncoming ? incoming.status : existing.status,
    counted: !NON_COUNTED.has(keepIncoming ? incoming.status : existing.status),
    sellerSplitCount: (existing.sellerSplitCount || 1) + 1,
    itemCount: (existing.itemCount || 0) + (incoming.itemCount || 0),
    superCoinsEarned: (existing.superCoinsEarned || 0) + (incoming.superCoinsEarned || 0) || undefined,
    lastStatusUpdate: Date.now(),
  };
}
EOF

cat > src/shared/platformConfigs.js <<'EOF'
export const FLIPKART = {
  id: 'flipkart.com',
  origin: 'https://www.flipkart.com',
  ordersUrl: 'https://www.flipkart.com/account/orders',
  maxPages: 40,
  pageSettleMs: 1200,
};
EOF

# ---------- background ----------
cat > src/background/db.js <<'EOF'
const DB_NAME = 'shopping-ledger';
const DB_VERSION = 1;
let dbPromise = null;

export function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('orders')) {
        const s = db.createObjectStore('orders', { keyPath: 'id' });
        s.createIndex('byDedupeKey', 'dedupeKey', { unique: true });
        s.createIndex('byPlatform', 'platform');
        s.createIndex('byPlacedAt', 'placedAt');
        s.createIndex('byPlatformPlacedAt', ['platform', 'placedAt']);
        s.createIndex('byStatus', 'status');
      }
      if (!db.objectStoreNames.contains('sessions')) {
        db.createObjectStore('sessions', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}
const tx = (db, s, m) => db.transaction(s, m).objectStore(s);

export async function getByDedupeKey(k) {
  const db = await openDb();
  return new Promise((res, rej) => {
    const r = tx(db, 'orders', 'readonly').index('byDedupeKey').get(k);
    r.onsuccess = () => res(r.result || null);
    r.onerror = () => rej(r.error);
  });
}
export async function putOrder(o) {
  const db = await openDb();
  return new Promise((res, rej) => {
    const r = tx(db, 'orders', 'readwrite').put(o);
    r.onsuccess = () => res(o);
    r.onerror = () => rej(r.error);
  });
}
export async function getAllOrders(platform) {
  const db = await openDb();
  return new Promise((res, rej) => {
    const s = tx(db, 'orders', 'readonly');
    const src = platform ? s.index('byPlatform') : s;
    const r = platform ? src.getAll(platform) : src.getAll();
    r.onsuccess = () => res(r.result || []);
    r.onerror = () => rej(r.error);
  });
}
export async function putSession(s) {
  const db = await openDb();
  return new Promise((res, rej) => {
    const r = tx(db, 'sessions', 'readwrite').put(s);
    r.onsuccess = () => res(s);
    r.onerror = () => rej(r.error);
  });
}
export async function clearAll() {
  const db = await openDb();
  return new Promise((res, rej) => {
    const t = db.transaction(['orders', 'sessions'], 'readwrite');
    t.objectStore('orders').clear();
    t.objectStore('sessions').clear();
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
  });
}
EOF

cat > src/background/aggregates.js <<'EOF'
import { getAllOrders, putOrder, getByDedupeKey } from './db.js';
import { computeAggregates, mergeOrder } from '../shared/metrics.js';

export async function rebuildAggregates(platform) {
  const orders = await getAllOrders(platform);
  const agg = computeAggregates(orders);
  const key = `aggregates:${platform}`;
  const prev = (await chrome.storage.local.get(key))[key] || {};
  await chrome.storage.local.set({
    [key]: {
      platform, currency: 'INR', ...agg,
      lastSyncedAt: prev.lastSyncedAt ?? 0,
      lastSyncStatus: prev.lastSyncStatus ?? 'ok',
      lastSyncError: prev.lastSyncError,
    },
  });
  return agg;
}

export async function upsertOrder(incoming) {
  const existing = await getByDedupeKey(incoming.dedupeKey);
  const merged = mergeOrder(existing, incoming);
  await putOrder(merged);
  return existing ? 'updated' : 'new';
}
EOF

cat > src/background/scanner.js <<'EOF'
import { FLIPKART } from '../shared/platformConfigs.js';
import { upsertOrder } from './aggregates.js';
import { uuid } from '../shared/schema.js';
import { putSession } from './db.js';

export async function runFlipkartScan(tabId) {
  const session = {
    id: uuid(), platform: FLIPKART.id, startedAt: Date.now(),
    ordersSeen: 0, ordersNew: 0, ordersUpdated: 0,
    sellerCardsMerged: 0, superCoinsScraped: false,
    errors: [], status: 'running',
  };
  await putSession(session);

  try {
    // No args — parser reads its own config. See PROJECT_CONTEXT.md §"constraints".
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      files: ['src/content/flipkart-parser.js'],
    });

    const parsed = result?.result?.orders ?? [];
    session.ordersSeen = parsed.length;
    session.errors = result?.result?.errors ?? [];

    for (const raw of parsed) {
      const outcome = await upsertOrder(raw);
      if (outcome === 'new') session.ordersNew++; else session.ordersUpdated++;
      if (raw.sellerSplitCount > 1) session.sellerCardsMerged++;
    }

    session.status = session.errors.length ? 'partial' : 'completed';
    session.completedAt = Date.now();
    await putSession(session);

    const key = `aggregates:${FLIPKART.id}`;
    const cur = (await chrome.storage.local.get(key))[key] || {};
    await chrome.storage.local.set({
      [key]: {
        ...cur,
        lastSyncedAt: Date.now(),
        lastSyncStatus: session.status === 'partial' ? 'partial' : 'ok',
        lastSyncError: session.errors[0]?.code,
      },
    });
    return session;
  } catch (err) {
    session.status = 'failed';
    session.completedAt = Date.now();
    session.errors.push({ at: Date.now(), code: 'SCAN_FAILED', message: String(err?.message || err) });
    await putSession(session);
    const key = `aggregates:${FLIPKART.id}`;
    const cur = (await chrome.storage.local.get(key))[key] || {};
    await chrome.storage.local.set({
      [key]: { ...cur, lastSyncStatus: 'failed', lastSyncError: String(err?.message || err) },
    });
    throw err;
  }
}
EOF

cat > src/background/service-worker.js <<'EOF'
import { PLATFORMS } from '../shared/constants.js';
import { rebuildAggregates } from './aggregates.js';
import { runFlipkartScan } from './scanner.js';

const AGG = p => `aggregates:${p}`;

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
              error: 'Flipkart permission not granted. Toggle "Show badge on Flipkart" first.',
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
EOF

# ---------- content ----------
cat > src/content/flipkart-parser.js <<'EOF'
(async () => {
  const CFG = { maxPages: 40, settleMs: 1200 };   // hardcoded; see PROJECT_CONTEXT.md
  const STATUS_MAP = [
    [/order\s*confirmed/i, 'placed'],
    [/packed|packing/i, 'processing'],
    [/ready to (ship|dispatch)|out for pickup/i, 'ready_to_dispatch'],
    [/shipped|out for delivery/i, 'shipped'],
    [/^delivered$|delivered on/i, 'delivered'],
    [/cancelled/i, 'cancelled'],
    [/return requested/i, 'return_requested'],
    [/return(ed)? completed|^returned$/i, 'returned'],
    [/refund completed|refunded/i, 'refunded'],
  ];
  const errors = [];
  const statusOf = t => { for (const [re, s] of STATUS_MAP) if (re.test(t)) return s; return 'placed'; };
  const paise = t => {
    if (!t) return null;
    const m = String(t).replace(/[₹,\s]/g, '').match(/\d+(\.\d{1,2})?/);
    return m ? Math.round(Number(m[0]) * 100) : null;
  };
  const sha256Hex = async s => {
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
  };

  function findCards() {
    const nodes = [...document.querySelectorAll('div,li,article,section')];
    const anchors = nodes.filter(n =>
      /order\s*id/i.test(n.textContent || '') &&
      ![...n.children].some(c => /order\s*id/i.test(c.textContent || '')));
    const cards = [], seen = new Set();
    for (const a of anchors) {
      let node = a;
      for (let d = 0; d < 8 && node.parentElement; d++) {
        if (node.textContent.length > 40) break;
        node = node.parentElement;
      }
      if (!seen.has(node)) { seen.add(node); cards.push(node); }
    }
    return cards;
  }

  function parseCard(card) {
    const text = card.innerText || '';
    const id = text.match(/order\s*id[:\s]*([A-Z0-9]{8,})/i)?.[1] || null;
    const gross = paise(text.match(/(?:total|amount paid)[:\s]*₹?\s*([\d,]+(?:\.\d{1,2})?)/i)?.[1]);
    const refund = paise(text.match(/refund(?:ed)?[:\s]*₹?\s*([\d,]+(?:\.\d{1,2})?)/i)?.[1]) ?? 0;
    const dateMatch = text.match(/(?:placed|ordered)\s*(?:on)?[:\s]*([0-9]{1,2}\s+\w{3,9},?\s+[0-9]{4})/i);
    const placedAt = dateMatch ? Date.parse(dateMatch[1].replace(',', '')) : NaN;
    if (!id || gross == null) {
      errors.push({ code: 'CARD_UNPARSED', snippet: text.slice(0, 120) });
      return null;
    }
    return { orderId: id, gross, refund,
      placedAt: Number.isFinite(placedAt) ? placedAt : Date.now(),
      status: statusOf(text),
      confidence: Number.isFinite(placedAt) ? 'high' : 'low' };
  }

  let pages = 0;
  while (pages < CFG.maxPages) {
    const showMore = [...document.querySelectorAll('button,a,div[role="button"]')]
      .find(el => /show more orders?|view more orders?/i.test(el.innerText || ''));
    if (!showMore) break;
    showMore.click();
    await new Promise(r => setTimeout(r, CFG.settleMs));
    pages++;
  }

  const raw = findCards().map(parseCard).filter(Boolean);
  const byId = new Map();
  for (const r of raw) {
    const prev = byId.get(r.orderId);
    if (!prev) { byId.set(r.orderId, { ...r, sellerSplitCount: 1 }); continue; }
    prev.gross += r.gross;
    prev.refund = Math.max(prev.refund, r.refund);
    prev.sellerSplitCount += 1;
  }

  const orders = [];
  for (const r of byId.values()) {
    orders.push({
      id: crypto.randomUUID(),
      orderId: r.orderId,
      platform: 'flipkart.com',
      dedupeKey: await sha256Hex(`flipkart.com:${r.orderId}`),
      placedAt: r.placedAt,
      placedAtLocal: new Date(r.placedAt).toISOString(),
      placedAtPrecision: 'datetime',
      currency: 'INR',
      grossAmountPaise: r.gross,
      refundAmountPaise: r.refund,
      netAmountPaise: r.gross - r.refund,
      status: r.status,
      counted: r.status !== 'cancelled',
      sellerSplitCount: r.sellerSplitCount,
      source: 'dom',
      confidence: r.confidence,
      scrapedAt: Date.now(),
      lastStatusUpdate: Date.now(),
    });
  }
  return { orders, errors, pagesScraped: pages + 1 };
})();
EOF

cat > src/content/overlay.js <<'EOF'
(() => {
  (async () => {
    if (document.getElementById('sl-overlay')) return;
    const P = 'flipkart.com';
    const store = await chrome.storage.local.get([
      'overlayEnabled', 'overlayDismissedUntil', `aggregates:${P}`,
    ]);
    if (!store.overlayEnabled?.[P]) return;
    if ((store.overlayDismissedUntil?.[P] ?? 0) > Date.now()) return;
    const agg = store[`aggregates:${P}`];
    if (!agg) return;

    const rupees = p => '₹' + ((p || 0) / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 });
    const host = document.createElement('div');
    host.id = 'sl-overlay';
    host.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:2147483647;font:13px/1.4 -apple-system,Segoe UI,Roboto,sans-serif;background:#111;color:#fff;border-radius:10px;padding:10px 14px;box-shadow:0 4px 16px rgba(0,0,0,.25);max-width:240px;';

    const refundLine = (agg.lifetime.refundPaise || 0) > 0
      ? `<div style="font-size:11px;opacity:.7;margin-top:2px">includes ${rupees(agg.lifetime.refundPaise)} refunded</div>`
      : '';

    host.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px">
        <strong>${rupees(agg.lifetime.netSpendPaise)} spent · ${agg.lifetime.ordersFulfilled} orders</strong>
        <button id="sl-close" aria-label="Dismiss" style="background:none;border:0;color:#fff;opacity:.6;cursor:pointer;font-size:14px">✕</button>
      </div>
      ${refundLine}
      ${agg.lastSyncStatus !== 'ok' ? '<div style="font-size:11px;color:#fbbf24;margin-top:4px">⚠ data may be stale</div>' : ''}
      <div style="font-size:10px;opacity:.45;margin-top:6px">local only · never uploaded</div>`;
    document.documentElement.appendChild(host);

    host.querySelector('#sl-close').addEventListener('click', async () => {
      host.remove();
      const { overlayDismissedUntil = {} } = await chrome.storage.local.get('overlayDismissedUntil');
      overlayDismissedUntil[P] = Date.now() + 7 * 24 * 3600 * 1000;
      await chrome.storage.local.set({ overlayDismissedUntil });
    });
  })();
})();
EOF

# ---------- popup ----------
cat > src/popup/popup.html <<'EOF'
<!doctype html>
<html><head><meta charset="utf-8"><link rel="stylesheet" href="popup.css"></head>
<body>
  <h1>Shopping Ledger</h1>
  <section id="summary">No data yet.</section>
  <label><input type="checkbox" id="overlay-toggle"> Show badge on Flipkart</label>
  <button id="scan">Scan my Flipkart orders</button>
  <p id="status" class="muted"></p>
  <p class="muted tiny">All data stays on this device.</p>
  <script type="module" src="popup.js"></script>
</body></html>
EOF

cat > src/popup/popup.js <<'EOF'
const P = 'flipkart.com';
const rupees = p => '₹' + ((p || 0) / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 });

async function refresh() {
  const { [`aggregates:${P}`]: agg } = await chrome.storage.local.get(`aggregates:${P}`);
  const { overlayEnabled = {} } = await chrome.storage.local.get('overlayEnabled');
  document.getElementById('overlay-toggle').checked = !!overlayEnabled[P];
  const el = document.getElementById('summary');
  if (!agg) { el.textContent = 'No data yet. Run a scan on your Flipkart orders page.'; return; }
  const net = agg.lifetime.netSpendPaise || 0;
  const gross = agg.lifetime.grossSpendPaise || 0;
  const ref = agg.lifetime.refundPaise || 0;
  el.innerHTML = `
    <div class="big">${rupees(net)}</div>
    <div>lifetime spend · ${agg.lifetime.ordersFulfilled} fulfilled / ${agg.lifetime.ordersPlaced} placed</div>
    ${ref ? `<div class="muted">gross ${rupees(gross)} − refunds ${rupees(ref)}</div>` : ''}
    <div class="muted tiny">Desktop web purchases only. App purchases not counted.</div>
    ${agg.lastSyncStatus !== 'ok' ? `<div class="warn">⚠ last scan was ${agg.lastSyncStatus}</div>` : ''}`;
}

document.getElementById('scan').addEventListener('click', async () => {
  const s = document.getElementById('status');
  s.textContent = 'Scanning… keep the Flipkart orders tab open.';
  const res = await chrome.runtime.sendMessage({ type: 'SCAN_START' });
  s.textContent = res.ok
    ? `Done: ${res.data.ordersNew} new, ${res.data.ordersUpdated} updated.`
    : `Scan failed: ${res.error}`;
  refresh();
});

document.getElementById('overlay-toggle').addEventListener('change', async (e) => {
  if (e.target.checked) {
    const granted = await chrome.permissions.request({ origins: ['https://www.flipkart.com/*'] });
    if (!granted) { e.target.checked = false; return; }
  }
  const { overlayEnabled = {} } = await chrome.storage.local.get('overlayEnabled');
  overlayEnabled[P] = e.target.checked;
  await chrome.storage.local.set({ overlayEnabled });
});

refresh();
EOF

cat > src/popup/popup.css <<'EOF'
body{font:13px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;width:300px;padding:14px;margin:0;background:#0f0f10;color:#eee}
h1{font-size:14px;margin:0 0 10px;letter-spacing:.3px}
.big{font-size:26px;font-weight:700;margin-bottom:2px}
button{width:100%;margin:6px 0;padding:8px;border-radius:8px;border:0;background:#2f6feb;color:#fff;cursor:pointer}
button:hover{background:#3b7bf7}
.muted{opacity:.65}
.tiny{font-size:10px;margin-top:4px}
.warn{color:#fbbf24;margin-top:4px}
label{display:flex;gap:8px;align-items:center;margin:10px 0}
EOF

# ---------- tests ----------
cat > tests/metrics.test.js <<'EOF'
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeAggregates, mergeOrder } from '../src/shared/metrics.js';

const order = (over = {}) => ({
  id: crypto.randomUUID(), orderId: 'X1', platform: 'flipkart.com',
  placedAt: Date.UTC(2024, 0, 15), grossAmountPaise: 100000, refundAmountPaise: 0,
  netAmountPaise: 100000, status: 'delivered', counted: true, sellerSplitCount: 1, ...over,
});

test('cancelled orders excluded from net spend', () => {
  const agg = computeAggregates([order(), order({ status: 'cancelled', grossAmountPaise: 50000 })]);
  assert.equal(agg.lifetime.netSpendPaise, 100000);
  assert.equal(agg.lifetime.ordersPlaced, 2);
  assert.equal(agg.lifetime.ordersFulfilled, 1);
});

test('refunds reduce net spend', () => {
  const agg = computeAggregates([order({ refundAmountPaise: 30000, netAmountPaise: 70000 })]);
  assert.equal(agg.lifetime.netSpendPaise, 70000);
  assert.equal(agg.lifetime.refundPaise, 30000);
});

test('seller-split cards merge and sum gross', () => {
  const a = order({ grossAmountPaise: 40000, netAmountPaise: 40000 });
  const b = order({ grossAmountPaise: 60000, netAmountPaise: 60000 });
  const m = mergeOrder(a, b);
  assert.equal(m.grossAmountPaise, 100000);
  assert.equal(m.sellerSplitCount, 2);
});

test('status regression forbidden', () => {
  const delivered = order({ status: 'delivered' });
  const regressed = order({ status: 'shipped' });
  assert.equal(mergeOrder(delivered, regressed).status, 'delivered');
});

test('refunds only increase on re-sync', () => {
  const a = order({ refundAmountPaise: 20000 });
  const b = order({ refundAmountPaise: 5000 });
  assert.equal(mergeOrder(a, b).refundAmountPaise, 20000);
});
EOF

echo ""
echo "✅ Scaffold written to: $(pwd)"
echo ""
echo "Files created:"
find . -maxdepth 3 -type f \( -name '*.js' -o -name '*.json' -o -name '*.html' -o -name '*.css' -o -name '*.md' \) | sort
echo ""
echo "Next: run 'node --test tests/' to verify all 5 tests pass."