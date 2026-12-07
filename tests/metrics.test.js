import test from 'node:test';
import assert from 'node:assert/strict';
import { computeAggregates, mergeOrder } from '../src/shared/metrics.js';

const line = (key, fields = {}) => ({
  key, gross: 10000, refund: 0, status: 'delivered', ...fields,
});
const batch = (lines, fields = {}) => ({
  id: 'new', orderId: 'OD00123456', platform: 'flipkart.com', dedupeKey: 'dedupe',
  placedAt: Date.UTC(2024, 11, 31), lines, ...fields,
});

test('two seller lines sum independent refunds and a cancelled seller does not suppress the order', () => {
  const order = mergeOrder(null, batch([
    line('item:A', { refund: 2500 }),
    line('item:B', { refund: 3000 }),
    line('item:C', { status: 'cancelled', gross: 0 }),
    line('item:D', { status: 'replacement', gross: 0 }),
  ]));
  const aggregate = computeAggregates([order]);
  assert.equal(aggregate.lifetime.ordersPlaced, 1);
  assert.equal(aggregate.lifetime.ordersFulfilled, 1);
  assert.equal(aggregate.lifetime.grossSpendPaise, 20000);
  assert.equal(aggregate.lifetime.refundPaise, 5500);
  assert.equal(aggregate.lifetime.netSpendPaise, 14500);
  assert.equal(aggregate.byMonth['2024-12'].netSpendPaise, 14500);
});

test('idempotent re-scan preserves unseen splits, terminal status and known refund', () => {
  const first = mergeOrder(null, batch([line('item:A', { status: 'refunded', refund: 1000 }), line('item:B')]));
  const second = mergeOrder(first, batch([line('item:A', { status: 'shipped' })], { id: 'another', placedAt: null }));
  assert.equal(second.id, first.id);
  assert.equal(second.lines[0].status, 'refunded');
  assert.equal(second.netAmountPaise, 19000);
  assert.equal(second.placedAt, first.placedAt);
});

test('a verified cancellation updates one line and stays excluded when a stale observation reappears', () => {
  const first = mergeOrder(null, batch([line('item:A'), line('item:B')]));
  const cancelled = mergeOrder(first, batch([line('item:A', { gross: 0, status: 'cancelled' })]));
  const stale = mergeOrder(cancelled, batch([line('item:A')]));
  assert.equal(stale.netAmountPaise, 10000);
  assert.equal(stale.lines[0].status, 'cancelled');
});

test('verified legacy repair preserves original values, including suspect dates and refunds', () => {
  const legacy = { id: 'old', grossAmountPaise: 999999, refundAmountPaise: 80000, placedAt: 5 };
  const partial = mergeOrder(legacy, batch([line('item:A')]), { completeHistory: false });
  assert.equal(computeAggregates([legacy, partial]).unverifiedOrders, 2);
  const repaired = mergeOrder(partial, batch([line('item:A')], { placedAt: null }), { completeHistory: true });
  assert.equal(repaired.id, legacy.id);
  assert.deepEqual(repaired.legacyRecord, legacy);
  assert.equal(repaired.netAmountPaise, 10000);
  assert.equal(repaired.placedAt, null);
  const aggregate = computeAggregates([repaired]);
  assert.equal(aggregate.undatedOrders, 1);
  assert.deepEqual(aggregate.byMonth, {});
});

test('an incomplete new observation never becomes the basis for verified merge data', () => {
  const unresolved = mergeOrder(null, batch([line('item:B', { gross: null })], { incomplete: true }));
  const partial = mergeOrder(unresolved, batch([line('item:A')]));
  assert.equal(partial.needsReview, true);
  const verified = mergeOrder(partial, batch([line('item:A'), line('item:B', { gross: 5000 })]));
  assert.equal(verified.lines.length, 2);
  assert.equal(verified.netAmountPaise, 15000);
});

test('conflicting price and refund regressions are flagged and preserve committed evidence', () => {
  const first = mergeOrder(null, batch([line('item:A', { refund: 400 })]));
  for (const conflicting of [line('item:A', { gross: 20000 }), line('item:A', { refund: 300 })]) {
    const next = mergeOrder(first, batch([conflicting]));
    assert.equal(next.needsReview, true);
    assert.equal(next.refundAmountPaise, 400);
    assert.equal(computeAggregates([next]).lifetime.netSpendPaise, 0);
  }
});

test('conflicting purchase dates are omitted from buckets and do not discard verified spend', () => {
  const first = mergeOrder(null, batch([line('item:A')]));
  const next = mergeOrder(first, batch([line('item:A')], { placedAt: Date.UTC(2025, 0, 1) }));
  assert.equal(computeAggregates([next]).lifetime.netSpendPaise, 10000);
  assert.deepEqual(computeAggregates([next]).byYear, {});
});
