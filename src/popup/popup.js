import { ordersToCsv } from '../shared/csv.js';

const P = 'flipkart.com';
const rupees = p => '₹' + ((p || 0) / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 });

async function refresh() {
  const { [`aggregates:${P}`]: agg } = await chrome.storage.local.get(`aggregates:${P}`);
  const { overlayEnabled = {} } = await chrome.storage.local.get('overlayEnabled');
  document.getElementById('overlay-toggle').checked = !!overlayEnabled[P];
  const exportBtn = document.getElementById('export');
  const el = document.getElementById('summary');
  if (!agg) {
    exportBtn.classList.add('hidden');
    el.textContent = 'No data yet. Run a scan on your Flipkart orders page.';
    return;
  }
  exportBtn.classList.toggle('hidden', !(agg.lifetime?.ordersPlaced > 0));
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
  const hasPermission = await chrome.permissions.contains({ origins: ['https://www.flipkart.com/*'] });
  if (!hasPermission) {
    const granted = await chrome.permissions.request({ origins: ['https://www.flipkart.com/*'] });
    if (!granted) {
      s.textContent = 'Flipkart permission denied. Access is required to scan orders.';
      return;
    }
  }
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

document.getElementById('export').addEventListener('click', async () => {
  const s = document.getElementById('status');
  const res = await chrome.runtime.sendMessage({ type: 'GET_ALL_ORDERS' });
  if (!res?.ok) {
    s.textContent = `Export failed: ${res?.error || 'unknown error'}`;
    return;
  }
  const csv = ordersToCsv(res.data || []);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'shopping-ledger-export.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  s.textContent = `Exported ${res.data?.length || 0} orders to CSV.`;
});

refresh();
