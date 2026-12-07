import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { scanOrderPage } from '../src/content/flipkart-parser.js';

const origin = 'https://www.flipkart.com';
const orderId = 'OD432198765432109800';
const config = { maxPages: 8, pageSettleMs: 1, pageTimeoutMs: 30 };
const fields = (...lines) => lines.join('\n');

function card(text, itemId = 'A', id = orderId) {
  return {
    href: `${origin}/order_details?order_id=${id}${itemId === null ? '' : '&item_id=' + itemId}`,
    innerText: text, tagName: 'A',
    getClientRects: () => [1], querySelectorAll: () => [], matches: () => false,
  };
}

async function scan(pages, { stalled = false, options = {}, pathname = '/account/orders' } = {}) {
  let page = 0;
  const button = {
    tagName: 'BUTTON', innerText: 'Show more orders',
    getClientRects: () => [1], getAttribute: () => null,
    click() { if (!stalled) page++; },
  };
  const document = {
    body: { innerText: '' },
    querySelectorAll: selector => selector.startsWith('a[href') ? pages[page] :
      page < pages.length - 1 ? [button] : [],
  };
  // Re-create the serialized function exactly as the isolated MV3 execution world does.
  const result = await runInNewContext(`(${scanOrderPage.toString()})(options)`, {
    document, location: { pathname, origin, href: origin + pathname }, URL, setTimeout,
    options: { ...config, ...options },
  });
  return structuredClone(result);
}

test('reads scoped payment and purchase date, ignoring list price, savings and delivery date', async () => {
  const [order] = (await scan([[card(fields('Total Care 185796', 'MRP ₹3,000', 'Delivered on Jan 1, 2025',
    'Item amount paid', '₹1,234.56', 'You saved ₹100', 'Placed on 31 Dec 2024'))]])).orders;
  assert.equal(order.incomplete, false);
  assert.equal(order.placedAt, Date.UTC(2024, 11, 31));
  assert.equal(order.lines[0].gross, 123456);
  assert.equal(order.lines[0].status, 'delivered');
});

test('price without charge evidence and conflicting or malformed amounts need review', async () => {
  for (const price of ['₹500', 'Item total: ₹12,34', 'Item total: ₹4.567', 'Item total: -₹500',
    'Item total: ₹500\nItem total: ₹600', 'Order total paid: ₹500']) {
    const result = await scan([[card(fields(price, 'Delivered on Fri Nov 27'))]]);
    assert.equal(result.orders[0].incomplete, true, price);
    assert.equal(result.orders[0].placedAt, null);
    assert.ok(result.errors.includes('UNVERIFIED_ORDER'));
  }
});

test('invalid dates, delivery dates and yearless purchase dates never get inferred', async () => {
  for (const date of ['Placed on 29 Feb 2023', 'Delivered on Nov 27, 2024', 'Placed on Nov 27']) {
    const result = await scan([[card(fields('Item total ₹10', 'Delivered', date))]]);
    assert.equal(result.orders[0].placedAt, null);
    assert.ok(result.errors.includes('UNKNOWN_ORDER_DATE'));
  }
});

test('stable IDs deduplicate repeated DOM rows and retain equal-price seller lines across pages', async () => {
  const a = card('Item total ₹300\nDelivered\nPlaced on 20 Nov 2024');
  const b = card(a.innerText, 'B');
  const result = await scan([[a, a], [a, b], [b]]);
  assert.equal(result.pagesScraped, 3);
  assert.equal(result.orders[0].lines.length, 2);
  assert.deepEqual(result.errors, []);
});

test('conflicting observations for one stable item require review', async () => {
  const result = await scan([[card('Item total ₹500\nDelivered'), card('Item total ₹800\nDelivered')]]);
  assert.equal(result.orders[0].incomplete, true);
});

test('split refunds, cancellations and explicit free replacements are separate observations', async () => {
  const result = await scan([[
    card('Item total ₹500\nDelivered\nReturned\nItem refunded ₹150'),
    card('Item total ₹500\nCancelled\nItem refunded ₹500', 'B'),
    card('Replacement at no extra cost\nReplacement completed', 'C'),
  ]]);
  assert.equal(result.orders[0].incomplete, false);
  assert.deepEqual(result.orders[0].lines.map(({ gross, refund, status }) => [gross, refund, status]), [
    [50000, 15000, 'returned'], [0, 0, 'cancelled'], [0, 0, 'replacement'],
  ]);
});

test('ambiguous replacements, refunds and charged cancellations remain unresolved', async () => {
  for (const text of ['Replacement completed\nItem total ₹500', 'Returned\nItem total ₹500',
    'Refunded\nItem total ₹500\nRefunded ₹200', 'Cancelled\nItem total ₹500', 'Cancelled',
    'Returned\nItem total ₹500\nItem refunded ₹600']) {
    assert.equal((await scan([[card(text)]])).orders[0].incomplete, true, text);
  }
});

test('explicit order-level total is deduplicated and mixing scopes is unresolved', async () => {
  const total = card('Amount paid: ₹900\nDelivered', null);
  assert.equal((await scan([[total, total]])).orders[0].lines.length, 1);
  assert.equal((await scan([[total, card('Item total ₹900\nDelivered')]])).orders[0].incomplete, true);
});

test('stalls, cap, empty selectors and wrong routes are surfaced', async () => {
  const a = card('Item total ₹20\nDelivered');
  const b = card('Item total ₹10\nDelivered', 'B');
  assert.ok((await scan([[a], [b]], { stalled: true })).errors.includes('PAGINATION_STALLED'));
  assert.ok((await scan([[a], [b]], { options: { maxPages: 1 } })).errors.includes('PAGE_LIMIT'));
  assert.ok((await scan([[]])).errors.includes('NO_ORDER_CARDS'));
  await assert.rejects(scan([[a]], { pathname: '/login' }), /orders page/);
});
