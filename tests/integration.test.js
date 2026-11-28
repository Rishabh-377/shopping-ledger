/**
 * tests/integration.test.js
 * Tests the upsert → aggregate pipeline by mocking db.js and chrome.storage.local.
 *
 * Uses Node's built-in test runner mock capabilities to stub out IndexedDB-dependent
 * db.js functions and the chrome.storage.local API.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeAggregates, mergeOrder } from '../src/shared/metrics.js';

// ——— In-memory mock of db.js + chrome.storage.local ———

function createMockEnv() {
  const orderStore = new Map();   // dedupeKey → order
  const storageData = {};         // chrome.storage.local mock

  const db = {
    getByDedupeKey: async (k) => orderStore.get(k) ?? null,
    putOrder: async (o) => { orderStore.set(o.dedupeKey, o); return o; },
    getAllOrders: async (platform) => {
      const all = [...orderStore.values()];
      return platform ? all.filter(o => o.platform === platform) : all;
    },
  };

  const chrome = {
    storage: {
      local: {
        _data: storageData,
        get: async (key) => {
          const result = {};
          if (typeof key === 'string') {
            if (key in storageData) result[key] = storageData[key];
          }
          return result;
        },
        set: async (obj) => { Object.assign(storageData, obj); },
      },
    },
  };

  // upsertOrder reimplemented with mocked db
  async function upsertOrder(incoming) {
    const existing = await db.getByDedupeKey(incoming.dedupeKey);
    const merged = mergeOrder(existing, incoming, { isReSync: true });
    await db.putOrder(merged);
    return existing ? 'updated' : 'new';
  }

  // rebuildAggregates reimplemented with mocked db + chrome.storage
  async function rebuildAggregates(platform) {
    const orders = await db.getAllOrders(platform);
    const agg = computeAggregates(orders);
    const key = `aggregates:${platform}`;
    const prev = (await chrome.storage.local.get(key))[key] || {};
    await chrome.storage.local.set({
      [key]: {
        platform, currency: 'INR', ...agg,
        lastSyncedAt: prev.lastSyncedAt ?? 0,
        lastSyncStatus: prev.lastSyncStatus ?? 'ok',
        lastSyncError: prev.lastSyncError,
      },
    });
    return agg;
  }

  return { db, chrome, upsertOrder, rebuildAggregates, orderStore, storageData };
}

function makeOrder(overrides = {}) {
  const id = crypto.randomUUID();
  return {
    id,
    orderId: 'OD123',
    platform: 'flipkart.com',
    dedupeKey: `dedupe-${overrides.orderId ?? 'OD123'}`,
    placedAt: Date.UTC(2024, 5, 15),
    placedAtLocal: '2024-06-15T00:00:00.000Z',
    placedAtPrecision: 'datetime',
    currency: 'INR',
    grossAmountPaise: 100000,
    refundAmountPaise: 0,
    netAmountPaise: 100000,
    status: 'delivered',
    counted: true,
    sellerSplitCount: 1,
    source: 'dom',
    confidence: 'high',
    scrapedAt: Date.now(),
    lastStatusUpdate: Date.now(),
    ...overrides,
  };
}

// ——— Tests ———

test('upsertOrder: insert new order returns "new"', async () => {
  const { upsertOrder, orderStore } = createMockEnv();
  const o = makeOrder();
  const result = await upsertOrder(o);
  assert.equal(result, 'new');
  assert.equal(orderStore.size, 1);
  assert.equal(orderStore.get(o.dedupeKey).orderId, 'OD123');
});

test('upsertOrder: insert duplicate returns "updated" and preserves original id', async () => {
  const { upsertOrder, orderStore } = createMockEnv();
  const o1 = makeOrder({ id: 'original-uuid' });
  const o2 = makeOrder({ id: 'new-uuid', grossAmountPaise: 100000 });
  await upsertOrder(o1);
  const result = await upsertOrder(o2);
  assert.equal(result, 'updated');
  assert.equal(orderStore.size, 1);
  const stored = orderStore.get(o1.dedupeKey);
  assert.equal(stored.id, 'original-uuid', 'Must preserve original primary key');
  assert.equal(stored.grossAmountPaise, 100000, 'Gross should not double');
});

test('upsertOrder: re-sync does not inflate gross spend', async () => {
  const { upsertOrder, orderStore } = createMockEnv();
  const o = makeOrder({ grossAmountPaise: 50000, netAmountPaise: 50000 });
  await upsertOrder(o);
  await upsertOrder({ ...o, id: crypto.randomUUID() }); // re-scan produces new UUID
  await upsertOrder({ ...o, id: crypto.randomUUID() }); // third scan
  const stored = orderStore.get(o.dedupeKey);
  assert.equal(stored.grossAmountPaise, 50000, 'Gross must remain 50000 after 3 scans');
});

test('upsertOrder: status upgrades but does not regress', async () => {
  const { upsertOrder, orderStore } = createMockEnv();
  const o1 = makeOrder({ status: 'shipped' });
  await upsertOrder(o1);
  // Upgrade to delivered
  const o2 = makeOrder({ id: crypto.randomUUID(), status: 'delivered' });
  await upsertOrder(o2);
  assert.equal(orderStore.get(o1.dedupeKey).status, 'delivered');
  // Attempt regression back to shipped
  const o3 = makeOrder({ id: crypto.randomUUID(), status: 'shipped' });
  await upsertOrder(o3);
  assert.equal(orderStore.get(o1.dedupeKey).status, 'delivered', 'Status must not regress');
});

test('upsertOrder: refunds only increase', async () => {
  const { upsertOrder, orderStore } = createMockEnv();
  const o1 = makeOrder({ refundAmountPaise: 20000 });
  await upsertOrder(o1);
  // Re-scan sees lower refund
  const o2 = makeOrder({ id: crypto.randomUUID(), refundAmountPaise: 5000 });
  await upsertOrder(o2);
  assert.equal(orderStore.get(o1.dedupeKey).refundAmountPaise, 20000, 'Refund must not decrease');
  // Re-scan sees higher refund
  const o3 = makeOrder({ id: crypto.randomUUID(), refundAmountPaise: 30000 });
  await upsertOrder(o3);
  assert.equal(orderStore.get(o1.dedupeKey).refundAmountPaise, 30000, 'Refund must increase');
});

test('rebuildAggregates: computes correct totals from stored orders', async () => {
  const { upsertOrder, rebuildAggregates, storageData } = createMockEnv();

  await upsertOrder(makeOrder({
    orderId: 'OD001', dedupeKey: 'dk-001',
    grossAmountPaise: 100000, refundAmountPaise: 0, netAmountPaise: 100000,
    status: 'delivered',
  }));
  await upsertOrder(makeOrder({
    orderId: 'OD002', dedupeKey: 'dk-002',
    grossAmountPaise: 50000, refundAmountPaise: 10000, netAmountPaise: 40000,
    status: 'delivered',
  }));
  await upsertOrder(makeOrder({
    orderId: 'OD003', dedupeKey: 'dk-003',
    grossAmountPaise: 30000, refundAmountPaise: 0, netAmountPaise: 30000,
    status: 'cancelled',
  }));

  const agg = await rebuildAggregates('flipkart.com');
  assert.equal(agg.lifetime.ordersPlaced, 3);
  assert.equal(agg.lifetime.ordersFulfilled, 2);
  // Only non-cancelled counted: 100000 + 50000 gross, 10000 refund
  assert.equal(agg.lifetime.grossSpendPaise, 150000);
  assert.equal(agg.lifetime.refundPaise, 10000);
  assert.equal(agg.lifetime.netSpendPaise, 140000);

  // Verify storage was written
  const stored = storageData['aggregates:flipkart.com'];
  assert.ok(stored, 'Aggregates should be stored in chrome.storage.local');
  assert.equal(stored.platform, 'flipkart.com');
  assert.equal(stored.lifetime.netSpendPaise, 140000);
});

test('full pipeline: insert → aggregate → re-insert duplicate → re-aggregate → totals stable', async () => {
  const { upsertOrder, rebuildAggregates, storageData } = createMockEnv();

  const order1 = makeOrder({
    orderId: 'OD100', dedupeKey: 'dk-100',
    grossAmountPaise: 75000, netAmountPaise: 75000, status: 'delivered',
  });
  const order2 = makeOrder({
    orderId: 'OD200', dedupeKey: 'dk-200',
    grossAmountPaise: 25000, netAmountPaise: 25000, status: 'delivered',
  });

  // Initial insert
  assert.equal(await upsertOrder(order1), 'new');
  assert.equal(await upsertOrder(order2), 'new');

  const agg1 = await rebuildAggregates('flipkart.com');
  assert.equal(agg1.lifetime.netSpendPaise, 100000);
  assert.equal(agg1.lifetime.ordersPlaced, 2);

  // Re-scan: duplicate insert with new UUIDs
  assert.equal(await upsertOrder({ ...order1, id: crypto.randomUUID() }), 'updated');
  assert.equal(await upsertOrder({ ...order2, id: crypto.randomUUID() }), 'updated');

  const agg2 = await rebuildAggregates('flipkart.com');
  assert.equal(agg2.lifetime.netSpendPaise, 100000, 'Net spend must remain stable after re-scan');
  assert.equal(agg2.lifetime.ordersPlaced, 2, 'Order count must remain stable');
  assert.equal(agg2.lifetime.ordersFulfilled, 2);
});

test('rebuildAggregates: empty store returns zero aggregates', async () => {
  const { rebuildAggregates, storageData } = createMockEnv();
  const agg = await rebuildAggregates('flipkart.com');
  assert.equal(agg.lifetime.ordersPlaced, 0);
  assert.equal(agg.lifetime.netSpendPaise, 0);
  const stored = storageData['aggregates:flipkart.com'];
  assert.ok(stored, 'Even empty aggregates should be stored');
  assert.equal(stored.lastSyncStatus, 'ok');
});
