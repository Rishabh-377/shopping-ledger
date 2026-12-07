import { getAllOrders } from './db.js';
import { computeAggregates } from '../shared/metrics.js';
import { SCHEMA_VERSION } from '../shared/constants.js';

export async function rebuildAggregates(platform, sync = {}) {
  const key = `aggregates:${platform}`;
  const previous = (await chrome.storage.local.get(key))[key];
  const orders = await getAllOrders(platform);
  const previousSync = previous?.schemaVersion === SCHEMA_VERSION ? previous : {};
  const agg = {
    ...computeAggregates(orders),
    schemaVersion: SCHEMA_VERSION, platform, currency: 'INR',
    lastSyncedAt: previousSync.lastSyncedAt ?? 0,
    lastSyncStatus: previousSync.lastSyncStatus ?? 'unverified',
    ...sync,
  };
  await chrome.storage.local.set({ [key]: agg });
  return agg;
}
