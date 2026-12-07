(() => {
  // The worker may inject this file again on navigation or when the badge is enabled.
  if (globalThis.shoppingLedgerOverlay) return;
  globalThis.shoppingLedgerOverlay = true;
  const platform = 'flipkart.com';
  const key = `aggregates:${platform}`;
  const keys = ['overlayEnabled', 'overlayDismissedUntil', key];
  const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
  const host = document.createElement('div');
  host.id = 'sl-overlay';
  host.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:2147483647;font:13px/1.4 system-ui;background:#111;color:#fff;border-radius:10px;padding:10px 14px;box-shadow:0 4px 16px #0004;max-width:240px;';
  const shadow = host.attachShadow({ mode: 'closed' });
  const headline = document.createElement('strong');
  const warning = document.createElement('div');
  const dismiss = document.createElement('button');
  dismiss.textContent = '✕';
  dismiss.setAttribute('aria-label', 'Dismiss for seven days');
  dismiss.style.cssText = 'margin-left:8px;background:none;border:0;color:inherit;cursor:pointer;';
  warning.style.cssText = 'color:#fbbf24;font-size:11px;margin-top:4px;';
  shadow.append(headline, dismiss, warning);

  async function refresh() {
    const values = await chrome.storage.local.get(keys);
    const agg = values[key];
    if (!values.overlayEnabled?.[platform] || agg?.schemaVersion !== 2 ||
        (values.overlayDismissedUntil?.[platform] ?? 0) > Date.now()) {
      host.remove();
      return;
    }
    headline.textContent = `${money.format(agg.lifetime.netSpendPaise / 100)} verified · ${agg.lifetime.ordersFulfilled} fulfilled`;
    const notes = [];
    if (agg.unverifiedOrders) notes.push(`${agg.unverifiedOrders} orders excluded`);
    if (agg.lastSyncStatus !== 'ok') notes.push(`scan ${agg.lastSyncStatus}`);
    warning.textContent = notes.join(' · ');
    warning.hidden = !notes.length;
    if (!host.isConnected) document.documentElement.append(host);
  }

  const update = () => refresh().catch(error => console.warn('[shopping-ledger] badge unavailable', error));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && keys.some(key => key in changes)) update();
  });
  dismiss.addEventListener('click', async () => {
    try {
      const { overlayDismissedUntil = {} } = await chrome.storage.local.get('overlayDismissedUntil');
      overlayDismissedUntil[platform] = Date.now() + 7 * 24 * 3600 * 1000;
      await chrome.storage.local.set({ overlayDismissedUntil });
    } catch (error) {
      console.warn('[shopping-ledger] dismissal unavailable', error);
    }
  });
  update();
})();
