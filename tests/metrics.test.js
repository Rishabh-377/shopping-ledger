import test from 'node:test';
import assert from 'node:assert/strict';
import { computeAggregates, mergeOrder } from '../src/shared/metrics.js';

const order = (over = {}) => ({
  id: crypto.randomUUID(), orderId: 'X1', platform: 'flipkart.com',
  placedAt: Date.UTC(2024, 0, 15), grossAmountPaise: 100000, refundAmountPaise: 0,
  netAmountPaise: 100000, status: 'delivered', counted: true, sellerSplitCount: 1, ...over,
});

test('cancelled orders excluded from net spend', () => {
  const agg = computeAggregates([order(), order({ status: 'cancelled', grossAmountPaise: 50000 })]);
  assert.equal(agg.lifetime.netSpendPaise, 100000);
  assert.equal(agg.lifetime.ordersPlaced, 2);
  assert.equal(agg.lifetime.ordersFulfilled, 1);
});

test('refunds reduce net spend', () => {
  const agg = computeAggregates([order({ refundAmountPaise: 30000, netAmountPaise: 70000 })]);
  assert.equal(agg.lifetime.netSpendPaise, 70000);
  assert.equal(agg.lifetime.refundPaise, 30000);
});

test('seller-split cards merge and sum gross', () => {
  const a = order({ grossAmountPaise: 40000, netAmountPaise: 40000 });
  const b = order({ grossAmountPaise: 60000, netAmountPaise: 60000 });
  const m = mergeOrder(a, b);
  assert.equal(m.grossAmountPaise, 100000);
  assert.equal(m.sellerSplitCount, 2);
});

test('status regression forbidden', () => {
  const delivered = order({ status: 'delivered' });
  const regressed = order({ status: 'shipped' });
  assert.equal(mergeOrder(delivered, regressed).status, 'delivered');
});

test('refunds only increase on re-sync', () => {
  const a = order({ refundAmountPaise: 20000 });
  const b = order({ refundAmountPaise: 5000 });
  assert.equal(mergeOrder(a, b).refundAmountPaise, 20000);
});

test('re-sync is idempotent and does not sum gross spend', () => {
  const existing = order({ id: 'uuid-1', grossAmountPaise: 52700, sellerSplitCount: 1 });
  const incoming = order({ id: 'uuid-2', grossAmountPaise: 52700, sellerSplitCount: 1 });
  const resynced = mergeOrder(existing, incoming, { isReSync: true });
  assert.equal(resynced.id, 'uuid-1');
  assert.equal(resynced.grossAmountPaise, 52700);
  assert.equal(resynced.sellerSplitCount, 1);
});

// --- Task 1: Expanded metrics tests ---

test('empty state returns zero for all metrics', () => {
  const agg = computeAggregates([]);
  assert.equal(agg.lifetime.ordersPlaced, 0);
  assert.equal(agg.lifetime.ordersFulfilled, 0);
  assert.equal(agg.lifetime.netSpendPaise, 0);
  assert.equal(agg.lifetime.grossSpendPaise, 0);
  assert.equal(agg.lifetime.refundPaise, 0);
  assert.equal(agg.lifetime.avgOrderValuePaise, 0);
  assert.deepEqual(agg.byMonth, {});
  assert.deepEqual(agg.byYear, {});
});

test('all cancelled orders: ordersPlaced counted, ordersFulfilled 0, netSpend 0', () => {
  const c1 = order({ status: 'cancelled', grossAmountPaise: 50000, netAmountPaise: 50000 });
  const c2 = order({ status: 'cancelled', grossAmountPaise: 30000, netAmountPaise: 30000 });
  const agg = computeAggregates([c1, c2]);
  assert.equal(agg.lifetime.ordersPlaced, 2);
  assert.equal(agg.lifetime.ordersFulfilled, 0);
  assert.equal(agg.lifetime.netSpendPaise, 0);
  assert.equal(agg.lifetime.grossSpendPaise, 0);
  assert.deepEqual(agg.byMonth, {});
  assert.deepEqual(agg.byYear, {});
});

test('month/year bucketing uses local timezone, not UTC', () => {
  // Jan 31 at 23:30 IST = Feb 1 at 18:00 UTC.
  // The order should land in Jan, not Feb, because we use local time.
  // We construct a Date at 23:30 local on Jan 31 2024.
  const jan31Late = new Date(2024, 0, 31, 23, 30, 0).getTime(); // local
  const o = order({
    placedAt: jan31Late,
    status: 'delivered',
    grossAmountPaise: 200000,
    refundAmountPaise: 0,
    netAmountPaise: 200000,
  });
  const agg = computeAggregates([o]);
  // Must be in Jan bucket
  assert.ok(agg.byMonth['2024-01'], 'Should have a 2024-01 bucket');
  assert.equal(agg.byMonth['2024-01'].netSpendPaise, 200000);
  // Must NOT be in Feb bucket
  assert.equal(agg.byMonth['2024-02'], undefined, 'Should NOT have a 2024-02 bucket');
  // Year bucket
  assert.ok(agg.byYear['2024'], 'Should have a 2024 bucket');
  assert.equal(agg.byYear['2024'].netSpendPaise, 200000);
});

test('mergeOrder with null existing returns incoming as-is', () => {
  const incoming = order({ id: 'new-id', grossAmountPaise: 10000 });
  const result = mergeOrder(null, incoming);
  assert.deepEqual(result, incoming);
});

test('re-sync preserves status regression guard and refund monotonicity', () => {
  const existing = order({ id: 'e1', status: 'delivered', refundAmountPaise: 15000 });
  const incoming = order({ id: 'e2', status: 'shipped', refundAmountPaise: 5000 });
  const resynced = mergeOrder(existing, incoming, { isReSync: true });
  assert.equal(resynced.status, 'delivered');
  assert.equal(resynced.refundAmountPaise, 15000);
  assert.equal(resynced.id, 'e1');
});

test('replacement pair (cancelled + returned) sharing orderId does not double-count gross', () => {
  const cancelledCard = order({ orderId: 'OD3844000000000001', status: 'cancelled', grossAmountPaise: 48500, netAmountPaise: 48500 });
  const returnedCard = order({ orderId: 'OD3844000000000001', status: 'returned', grossAmountPaise: 48500, netAmountPaise: 48500 });
  const merged = mergeOrder(cancelledCard, returnedCard);
  assert.equal(merged.grossAmountPaise, 48500);
});
