(async () => {
  const CFG = { maxPages: 40, settleMs: 1200 };   // hardcoded; see PROJECT_CONTEXT.md
  const STATUS_MAP = [
    [/order\s*confirmed/i, 'placed'],
    [/packed|packing/i, 'processing'],
    [/ready to (ship|dispatch)|out for pickup/i, 'ready_to_dispatch'],
    [/shipped|out for delivery|arriving|on the way/i, 'shipped'],
    [/delivered/i, 'delivered'],
    [/return requested/i, 'return_requested'],
    [/replacement completed|return(ed)? completed|returned/i, 'returned'],
    [/refund completed|refunded/i, 'refunded'],
    [/cancelled/i, 'cancelled'],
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

  function parseDate(text) {
    // With 4-digit year: "Delivered on Nov 27, 2024" or "Ordered on 15 Jan 2024"
    let m = text.match(/(?:(?:placed|ordered|delivered|arrived|returned)\s*(?:on)?|by)[:\s]*(?:(?:mon|tue|wed|thu|fri|sat|sun),?\s*)?([0-9]{1,2}\s+[a-z]{3,9},?\s+[0-9]{4}|[a-z]{3,9}\s+[0-9]{1,2},?\s+[0-9]{4})/i);
    if (m) {
      const ts = Date.parse(m[1].replace(',', ''));
      if (Number.isFinite(ts)) return { placedAt: ts, confidence: 'high' };
    }
    // Without year: "Delivered on Fri Nov 27" or "Delivered on Nov 16"
    m = text.match(/(?:(?:placed|ordered|delivered|arrived|returned)\s*(?:on)?|by)[:\s]*(?:(?:mon|tue|wed|thu|fri|sat|sun),?\s*)?([a-z]{3,9}\s+[0-9]{1,2}|[0-9]{1,2}\s+[a-z]{3,9})/i);
    if (m) {
      const year = new Date().getFullYear();
      const ts = Date.parse(`${m[1]} ${year}`.replace(',', ''));
      if (Number.isFinite(ts)) return { placedAt: ts, confidence: 'high' };
    }
    return { placedAt: Date.now(), confidence: 'low' };
  }

  function findCards() {
    // 1. Modern Flipkart cards: links containing order_details, view-order, or order_id=
    const orderAnchors = [...document.querySelectorAll('a[href*="order_details"], a[href*="view-order"], a[href*="order_id="]')];

    // 2. Legacy/text fallback: nodes with "Order ID" in textContent
    const textNodes = [...document.querySelectorAll('div,li,article,section')];
    const textAnchors = textNodes.filter(n =>
      /order\s*id/i.test(n.textContent || '') &&
      ![...n.children].some(c => /order\s*id/i.test(c.textContent || '')));

    const cards = [];
    const seen = new Set();

    for (const a of orderAnchors) {
      let node = a;
      // If the <a> doesn't contain a price or text, walk up slightly to find the card container
      for (let d = 0; d < 4 && node.parentElement && node.parentElement.tagName !== 'BODY'; d++) {
        if (/₹\s*\d+/.test(node.innerText || '')) break;
        node = node.parentElement;
      }
      if (!seen.has(node)) {
        seen.add(node);
        cards.push(node);
      }
    }

    for (const a of textAnchors) {
      let node = a;
      for (let d = 0; d < 8 && node.parentElement; d++) {
        if (node.textContent.length > 40) break;
        node = node.parentElement;
      }
      if (!seen.has(node) && !cards.some(c => c.contains(node) || node.contains(c))) {
        seen.add(node);
        cards.push(node);
      }
    }

    return cards;
  }

  function parseCard(card) {
    const text = card.innerText || '';

    // 1. Order ID: href first (URL query param or path), then text
    const href = card.getAttribute('href') || card.querySelector('a[href*="order"]')?.getAttribute('href') || '';
    let id = null;
    if (href) {
      try {
        const u = new URL(href, 'https://www.flipkart.com');
        id = u.searchParams.get('order_id');
        if (!id) {
          const m = u.pathname.match(/(?:view-order|order_details)\/([A-Z0-9]+)/i);
          if (m) id = m[1];
        }
      } catch {}
      if (!id) {
        id = href.match(/order_id=([A-Z0-9]+)/i)?.[1] || null;
      }
    }
    if (!id) {
      id = text.match(/order\s*id[:\s]*([A-Z0-9]{8,})/i)?.[1] || null;
    }

    // 2. Gross price: "total/amount paid: ₹..." or plain "₹..."
    const gross = paise(text.match(/(?:total|amount paid)[:\s]*₹?\s*([\d,]+(?:\.\d{1,2})?)/i)?.[1])
      ?? paise(text.match(/₹\s*([\d,]+(?:\.\d{1,2})?)/)?.[1]);

    // 3. Refund:
    const refund = paise(text.match(/refund(?:ed)?[:\s]*₹?\s*([\d,]+(?:\.\d{1,2})?)/i)?.[1]) ?? 0;

    // 4. Date & confidence:
    const { placedAt, confidence } = parseDate(text);

    if (!id || gross == null) {
      errors.push({ code: 'CARD_UNPARSED', snippet: text.slice(0, 120) });
      return null;
    }

    return {
      orderId: id,
      gross,
      refund,
      placedAt,
      status: statusOf(text),
      confidence,
    };
  }

  let pages = 0;
  while (pages < CFG.maxPages) {
    const showMore = [...document.querySelectorAll('button,a,div[role="button"]')]
      .find(el => /show more orders?|view more orders?|load more/i.test(el.innerText || ''));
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
    const isReplacementPair =
      (prev.status === 'cancelled' && r.status === 'returned') ||
      (prev.status === 'returned' && r.status === 'cancelled');
    if (isReplacementPair) {
      prev.gross = Math.max(prev.gross, r.gross);
    } else {
      prev.gross += r.gross;
      prev.sellerSplitCount += 1;
    }
    prev.refund = Math.max(prev.refund, r.refund);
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
