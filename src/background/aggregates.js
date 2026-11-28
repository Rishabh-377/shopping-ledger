import { getAllOrders, putOrder, getByDedupeKey } from './db.js';
import { computeAggregates, mergeOrder } from '../shared/metrics.js';

export async function rebuildAggregates(platform) {
  const orders = await getAllOrders(platform);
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

export async function upsertOrder(incoming) {
  const existing = await getByDedupeKey(incoming.dedupeKey);
  const merged = mergeOrder(existing, incoming, { isReSync: true });
  await putOrder(merged);
  return existing ? 'updated' : 'new';
}
