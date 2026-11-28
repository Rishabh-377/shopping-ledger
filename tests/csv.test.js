import test from 'node:test';
import assert from 'node:assert/strict';
import { ordersToCsv } from '../src/shared/csv.js';

const EXPECTED_HEADER = 'platform,orderId,placedAt,status,grossPaise,refundPaise,netPaise,itemCount';

test('ordersToCsv: empty array returns header row only', () => {
  assert.equal(ordersToCsv([]), EXPECTED_HEADER);
});

test('ordersToCsv: formats standard orders with exact column order', () => {
  const ts = Date.UTC(2024, 10, 27, 10, 30, 0);
  const csv = ordersToCsv([
    {
      platform: 'flipkart.com',
      orderId: 'OD123456789',
      placedAt: ts,
      status: 'delivered',
      grossAmountPaise: 17300,
      refundAmountPaise: 0,
      netAmountPaise: 17300,
      sellerSplitCount: 1,
    },
    {
      platform: 'flipkart.com',
      orderId: 'OD987654321',
      placedAt: ts,
      status: 'returned',
      grossAmountPaise: 50000,
      refundAmountPaise: 50000,
      netAmountPaise: 0,
      itemCount: 2,
    },
  ]);

  const lines = csv.split('\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], EXPECTED_HEADER);
  assert.equal(
    lines[1],
    `flipkart.com,OD123456789,${new Date(ts).toISOString()},delivered,17300,0,17300,1`
  );
  assert.equal(
    lines[2],
    `flipkart.com,OD987654321,${new Date(ts).toISOString()},returned,50000,50000,0,2`
  );
});

test('ordersToCsv: escapes commas, double quotes, and newlines properly', () => {
  const csv = ordersToCsv([
    {
      platform: 'flipkart, "india"',
      orderId: 'OD,123\n456',
      placedAt: '2024-11-27',
      status: 'delivered',
      grossAmountPaise: 10000,
      refundAmountPaise: 0,
      netAmountPaise: 10000,
      itemCount: 1,
    },
  ]);

  const lines = csv.split('\n');
  assert.equal(lines[0], EXPECTED_HEADER);
  // Second field contains an embedded newline so the whole record spans lines[1]..lines[2]
  const body = csv.slice(EXPECTED_HEADER.length + 1);
  assert.equal(
    body,
    '"flipkart, ""india""","OD,123\n456",2024-11-27,delivered,10000,0,10000,1'
  );
});
