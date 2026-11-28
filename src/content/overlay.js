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
