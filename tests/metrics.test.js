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
