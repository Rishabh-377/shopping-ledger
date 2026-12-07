import { SCHEMA_VERSION } from '../shared/constants.js';
import { FLIPKART } from '../shared/platformConfigs.js';

const platform = FLIPKART.id;
const key = `aggregates:${platform}`;
const origins = [FLIPKART.origin + '/*'];
const byId = id => document.getElementById(id);
const status = byId('status');
const scan = byId('scan');
const toggle = byId('overlay-toggle');
const download = byId('export');
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
let scanning = false;

function render(agg) {
  const summary = byId('summary');
  summary.replaceChildren();
  const add = (value, className = '') => {
    const el = document.createElement('div');
    el.className = className;
    el.textContent = value;
    summary.append(el);
  };
  if (agg?.schemaVersion !== SCHEMA_VERSION) {
    add('No verified ledger yet. Open your Flipkart orders page and run a scan.');
    return;
  }
  const { lifetime, unverifiedOrders, undatedOrders, lastSyncStatus } = agg;
  download.classList.toggle('hidden', lifetime.ordersPlaced === 0);
  scan.disabled = scanning || lastSyncStatus === 'running';
  add(money.format(lifetime.netSpendPaise / 100), 'big');
  add(`Verified spend · ${lifetime.ordersFulfilled} fulfilled / ${lifetime.ordersPlaced} observed`);
  if (lifetime.refundPaise) add(`Gross ${money.format(lifetime.grossSpendPaise / 100)} − refunds ${money.format(lifetime.refundPaise / 100)}`, 'muted');
  if (unverifiedOrders) add(`${unverifiedOrders} orders need review and are excluded from spending.`, 'warn');
  if (undatedOrders) add(`${undatedOrders} orders have no verified purchase date.`, 'warn');
  if (lastSyncStatus !== 'ok') add(`Scan status · ${lastSyncStatus}`, 'warn');
}

async function request(type) {
  const response = await chrome.runtime.sendMessage({ type });
  if (!response?.ok) throw new Error(response?.error ?? 'Ledger service unavailable.');
  return response.data;
}

async function refresh() {
  const values = await chrome.storage.local.get([key, 'overlayEnabled']);
  toggle.checked = !!values.overlayEnabled?.[platform];
  render(values[key]);
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes[key] || changes.overlayEnabled)) {
    refresh().catch(error => { status.textContent = error.message; });
  }
});

scan.addEventListener('click', async () => {
  scanning = true;
  scan.disabled = true;
  try {
    if (!await chrome.permissions.request({ origins })) throw new Error('Flipkart access was declined.');
    status.textContent = 'Scanning… keep the Flipkart orders tab open.';
    const result = await request('SCAN_START');
    const counts = `${result.ordersNew} new, ${result.ordersUpdated} updated.`;
    status.textContent = result.status === 'partial'
      ? `Partial scan · ${counts} ${result.errors.map(code => code.toLowerCase().replaceAll('_', ' ')).join(', ')}.`
      : `Scan complete · ${counts}`;
  } catch (error) {
    status.textContent = error.message;
  } finally {
    scanning = false;
    scan.disabled = false;
    await refresh().catch(error => { status.textContent = error.message; });
  }
});

toggle.addEventListener('change', async () => {
  const enabled = toggle.checked;
  toggle.disabled = true;
  try {
    if (enabled && !await chrome.permissions.request({ origins })) throw new Error('Flipkart access was declined.');
    const { overlayEnabled = {}, overlayDismissedUntil = {} } =
      await chrome.storage.local.get(['overlayEnabled', 'overlayDismissedUntil']);
    await chrome.storage.local.set({
      overlayEnabled: { ...overlayEnabled, [platform]: enabled },
      ...(enabled ? { overlayDismissedUntil: { ...overlayDismissedUntil, [platform]: 0 } } : {}),
    });
  } catch (error) {
    toggle.checked = !enabled;
    status.textContent = error.message;
  } finally {
    toggle.disabled = false;
  }
});

download.addEventListener('click', async () => {
  try {
    await request('DOWNLOAD_CSV');
    status.textContent = 'CSV export started.';
  } catch (error) {
    status.textContent = error.message;
  }
});

request('GET_AGGREGATES').then(refresh).catch(error => { status.textContent = error.message; });
