import test from 'node:test';
import assert from 'node:assert/strict';
import { ordersToCsv } from '../src/shared/csv.js';

test('verified cells retain exact paise and civil date; legacy values have separate columns', () => {
  const order = {
    platform: 'flipkart.com', orderId: 'OD123456789', status: 'returned', verified: true,
    placedAt: Date.UTC(2024, 10, 27), grossAmountPaise: 17301, refundAmountPaise: 501,
    netAmountPaise: 16800, itemCount: 1,
    legacyRecord: { placedAt: Date.UTC(2026, 1, 3), grossAmountPaise: 999 },
  };
  const [header, row] = ordersToCsv([order]).split('\r\n');
  assert.match(header, /verification,legacyPlacedAt,legacyGrossPaise,legacyRefundPaise$/);
  assert.equal(row, 'flipkart.com,OD123456789,2024-11-27,returned,17301,501,16800,1,verified,2026-02-03,999,');
});

test('legacy-only order is traceable and current financial columns remain blank', () => {
  const [, row] = ordersToCsv([{ platform: 'flipkart.com', orderId: 'OD123456789',
    status: 'delivered', grossAmountPaise: 50000, refundAmountPaise: 0 }]).split('\r\n');
  assert.equal(row, 'flipkart.com,OD123456789,,delivered,,,,,needs review,,50000,0');
});

test('CSV cells escape punctuation and line breaks', () => {
  assert.match(ordersToCsv([{ orderId: 'something,"else"\nnext' }]), /"something,""else""\nnext"/);
});
