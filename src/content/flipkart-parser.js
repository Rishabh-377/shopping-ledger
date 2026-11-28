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
