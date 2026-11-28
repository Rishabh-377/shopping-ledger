/**
 * tests/parser.test.js
 * Tests the core parsing logic from flipkart-parser.js using a mock DOM.
 *
 * Since the parser is an IIFE designed for the browser, we extract and
 * re-implement the pure functions (statusOf, paise, parseDate, parseCard,
 * seller-split merging) here and test them against fixture data.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

// ——— Extracted parser internals (must stay in sync with flipkart-parser.js) ———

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

const statusOf = t => {
  for (const [re, s] of STATUS_MAP) if (re.test(t)) return s;
  return 'placed';
};

const paise = t => {
  if (!t) return null;
  const m = String(t).replace(/[₹,\s]/g, '').match(/\d+(\.\d{1,2})?/);
  return m ? Math.round(Number(m[0]) * 100) : null;
};

const MAX_ORDER_PAISE = 1000000 * 100;

function parseDate(text) {
  const m = text.match(
    /(?:(?:placed|ordered|delivered|arrived|returned|cancelled|refunded|shipped|packed)\s*(?:on)?|by)[:\s]*(?:(?:mon|tue|wed|thu|fri|sat|sun),?\s*)?([0-9]{1,2}\s+[a-z]{3,9}(?:,?\s+[0-9]{4})?|[a-z]{3,9}\s+[0-9]{1,2}(?:,?\s+[0-9]{4})?)/i
  );
  if (m) {
    const raw = m[1].replace(',', '').trim();
    const hasYear = /\b\d{4}\b/.test(raw);
    const dateStr = hasYear ? raw : `${raw} ${new Date().getFullYear()}`;
    const ts = Date.parse(dateStr);
    if (Number.isFinite(ts)) return { placedAt: ts, confidence: 'high' };
  }
  return { placedAt: Date.now(), confidence: 'low' };
}

function parseCard(text, href, imgCount = 0) {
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

  const rawGross =
    text.match(/\b(?:total|amount paid)\s*[:\-]?\s*₹\s*([\d,]+(?:\.\d{1,2})?)/i)?.[1]
    ?? text.match(/₹\s*([\d,]+(?:\.\d{1,2})?)/)?.[1]
    ?? text.match(/\b(?:total|amount paid)\s*:\s*([\d,]+(?:\.\d{1,2})?)/i)?.[1];
  const parsedGross = paise(rawGross);
  const gross = parsedGross != null && parsedGross <= MAX_ORDER_PAISE ? parsedGross : null;

  const refund = paise(text.match(/refund(?:ed)?[:\s]*₹?\s*([\d,]+(?:\.\d{1,2})?)/i)?.[1]) ?? 0;
  const { placedAt, confidence } = parseDate(text);

  const itemsMatch = text.match(/\b(\d+)\s+items?\b/i);
  const itemCount = itemsMatch ? Math.max(1, parseInt(itemsMatch[1], 10)) : Math.max(1, imgCount);

  if (!id || gross == null) return null;

  return { orderId: id, gross, refund, placedAt, status: statusOf(text), confidence, sellerSplitCount: 1, itemCount };
}

function mergeSplits(rawCards) {
  const byId = new Map();
  for (const r of rawCards) {
    const prev = byId.get(r.orderId);
    if (!prev) { byId.set(r.orderId, { ...r }); continue; }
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
  return [...byId.values()];
}

// ——— statusOf tests ———

test('statusOf: "Delivered on Fri Nov 27" → delivered', () => {
  assert.equal(statusOf('Delivered on Fri Nov 27 Your item has been delivered'), 'delivered');
});

test('statusOf: "Arriving today by 11 pm" → shipped', () => {
  assert.equal(statusOf('Arriving today by 11 pm\nYour item is on the way'), 'shipped');
});

test('statusOf: "Cancelled on Aug 24" → cancelled', () => {
  assert.equal(statusOf('Cancelled on Aug 24\nYour order has been cancelled'), 'cancelled');
});

test('statusOf: "Replacement Completed" → returned', () => {
  assert.equal(statusOf('Replacement Completed\nSorry, your order was cancelled as the shipment was lost in transit.'), 'returned');
});

test('statusOf: "Order Confirmed" → placed', () => {
  assert.equal(statusOf('Order Confirmed\nYour order has been placed'), 'placed');
});

test('statusOf: unknown label defaults to placed', () => {
  assert.equal(statusOf('Some unknown status text with no known keywords'), 'placed');
});

// ——— paise tests ———

test('paise: "₹173" → 17300', () => {
  assert.equal(paise('173'), 17300);
});

test('paise: "1,499.50" → 149950', () => {
  assert.equal(paise('1,499.50'), 149950);
});

test('paise: null input → null', () => {
  assert.equal(paise(null), null);
});

test('paise: empty string → null', () => {
  assert.equal(paise(''), null);
});

// ——— parseDate tests ———

test('parseDate: "Delivered on Nov 27, 2024" → high confidence with year', () => {
  const result = parseDate('Delivered on Nov 27, 2024');
  assert.equal(result.confidence, 'high');
  const d = new Date(result.placedAt);
  assert.equal(d.getMonth(), 10); // Nov = 10
  assert.equal(d.getFullYear(), 2024);
});

test('parseDate: "Delivered on Fri Nov 27" → high confidence, current year', () => {
  const result = parseDate('Delivered on Fri Nov 27');
  assert.equal(result.confidence, 'high');
  const d = new Date(result.placedAt);
  assert.equal(d.getFullYear(), new Date().getFullYear());
});

test('parseDate: no date at all → low confidence', () => {
  const result = parseDate('Some random text with no date');
  assert.equal(result.confidence, 'low');
});

// ——— parseCard tests (modern Flipkart: order ID from URL, price as ₹X) ———

test('parseCard: standard delivered order from URL href', () => {
  const text = 'Bugveda Rat Repellent Spray Herbal & Non...\n₹1,000\nDelivered on Fri Nov 27 Your item has been delivered';
  const href = '/order_details?order_id=OD432198765432109800&item_id=123';
  const card = parseCard(text, href);
  assert.ok(card, 'Card should be parsed');
  assert.equal(card.orderId, 'OD432198765432109800');
  assert.equal(card.gross, 100000);
  assert.equal(card.status, 'delivered');
  assert.equal(card.confidence, 'high');
});

test('parseCard: cancelled order', () => {
  const text = 'Pigeon Electric Kettle\n₹500\nCancelled on Aug 24\nYour order has been cancelled';
  const href = '/order_details?order_id=OD111222333444555600';
  const card = parseCard(text, href);
  assert.ok(card, 'Card should be parsed');
  assert.equal(card.orderId, 'OD111222333444555600');
  assert.equal(card.gross, 50000);
  assert.equal(card.status, 'cancelled');
});

test('parseCard: missing price → returns null', () => {
  const text = 'Some product with no price\nDelivered on Nov 27';
  const href = '/order_details?order_id=OD999888777666555400';
  const card = parseCard(text, href);
  assert.equal(card, null);
});

test('parseCard: legacy text-based order ID (no href)', () => {
  const text = 'Order ID: OD123456789012345678\nSome Product\n₹750\nDelivered on 15 Jan 2024';
  const card = parseCard(text, '');
  assert.ok(card, 'Card should be parsed');
  assert.equal(card.orderId, 'OD123456789012345678');
  assert.equal(card.gross, 75000);
});

// ——— Seller-split merging ———

test('multi-seller split merges correctly: same orderId, two cards', () => {
  const card1 = parseCard(
    'Product A\n₹300\nDelivered on Nov 20, 2024',
    '/order_details?order_id=OD555666777888999000'
  );
  const card2 = parseCard(
    'Product B\n₹300\nDelivered on Nov 20, 2024',
    '/order_details?order_id=OD555666777888999000'
  );
  assert.ok(card1 && card2);
  const merged = mergeSplits([card1, card2]);
  assert.equal(merged.length, 1, 'Should merge into 1 order');
  assert.equal(merged[0].orderId, 'OD555666777888999000');
  assert.equal(merged[0].gross, 60000); // 300 + 300 = 600 → 60000 paise
  assert.equal(merged[0].sellerSplitCount, 2);
});

test('three distinct orders remain separate after merge', () => {
  const c1 = parseCard('P1\n₹100\nDelivered on Nov 1, 2024', '/order_details?order_id=OD000000000000000001');
  const c2 = parseCard('P2\n₹200\nDelivered on Nov 2, 2024', '/order_details?order_id=OD000000000000000002');
  const c3 = parseCard('P3\n₹300\nDelivered on Nov 3, 2024', '/order_details?order_id=OD000000000000000003');
  assert.ok(c1 && c2 && c3);
  const merged = mergeSplits([c1, c2, c3]);
  assert.equal(merged.length, 3, 'Three distinct orders should stay separate');
});

test('replacement pair sharing orderId in DOM does not double-count gross', () => {
  const cancelled = parseCard(
    'Pigeon Kettle\n₹485\nCancelled on Aug 24',
    '/order_details?order_id=OD3844000000000001'
  );
  const replacement = parseCard(
    'Pigeon Kettle\n₹485\nReplacement Completed',
    '/order_details?order_id=OD3844000000000001'
  );
  assert.ok(cancelled && replacement);
  const merged = mergeSplits([cancelled, replacement]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].gross, 48500);
  assert.equal(merged[0].sellerSplitCount, 1);
});

// ——— Refund extraction ———

test('parseCard: extracts refund amount from text', () => {
  const text = 'Some Product\n₹1,500\nRefunded ₹500\nDelivered on Nov 10, 2024';
  const href = '/order_details?order_id=OD777888999000111222';
  const card = parseCard(text, href);
  assert.ok(card);
  assert.equal(card.gross, 150000);
  assert.equal(card.refund, 50000);
});

// ——— Bug fixes: cancelled date without year, astronomical price cap, itemCount ———

test('parseDate: "Cancelled on Aug 26" (no year) → August 26 of current year, high confidence', () => {
  const result = parseDate('Cancelled on Aug 26\nYour order has been cancelled');
  assert.equal(result.confidence, 'high');
  const d = new Date(result.placedAt);
  assert.equal(d.getFullYear(), new Date().getFullYear());
  assert.equal(d.getMonth(), 7); // August = 7
  assert.equal(d.getDate(), 26);
});

test('parseCard: rejects astronomical gross amounts > ₹10,00,000 and ignores non-₹ numbers after "Total"', () => {
  // 1. Unrealistic single-order ₹ amount (> 10,00,000 INR)
  const overCap = parseCard(
    'Ad / Glitch Card\n₹18,57,960\nDelivered on Nov 10, 2024',
    '/order_details?order_id=OD888888888888888888'
  );
  assert.equal(overCap, null);

  // 2. Product name containing "Total" followed by a number, with actual ₹ price later
  const totalInTitle = parseCard(
    'Total Care 185796 Pack\n₹538\nDelivered on Nov 10, 2024',
    '/order_details?order_id=OD999999999999999999'
  );
  assert.ok(totalInTitle);
  assert.equal(totalInTitle.gross, 53800);
});

test('parseCard: extracts itemCount from "N items" text, img count, or defaults to 1', () => {
  const basket = parseCard(
    'Minutes Basket · 3 items\n₹499\nDelivered on Nov 15',
    '/order_details?order_id=OD101010101010101010',
    1
  );
  assert.equal(basket.itemCount, 3);

  const multiImg = parseCard(
    'Two products\n₹900\nDelivered on Nov 15',
    '/order_details?order_id=OD202020202020202020',
    2
  );
  assert.equal(multiImg.itemCount, 2);

  const single = parseCard(
    'Single product\n₹173\nDelivered on Nov 15',
    '/order_details?order_id=OD303030303030303030',
    0
  );
  assert.equal(single.itemCount, 1);
});
