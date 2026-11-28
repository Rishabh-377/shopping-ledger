import { FLIPKART } from '../shared/platformConfigs.js';
import { upsertOrder } from './aggregates.js';
import { uuid } from '../shared/schema.js';
import { putSession } from './db.js';

export async function runFlipkartScan(tabId) {
  const session = {
    id: uuid(), platform: FLIPKART.id, startedAt: Date.now(),
    ordersSeen: 0, ordersNew: 0, ordersUpdated: 0,
    sellerCardsMerged: 0, superCoinsScraped: false,
    errors: [], status: 'running',
  };
  await putSession(session);

  try {
    // No args — parser reads its own config. See PROJECT_CONTEXT.md §"constraints".
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      files: ['src/content/flipkart-parser.js'],
    });

    const parsed = result?.result?.orders ?? [];
    session.ordersSeen = parsed.length;
    session.errors = result?.result?.errors ?? [];

    for (const raw of parsed) {
      const outcome = await upsertOrder(raw);
      if (outcome === 'new') session.ordersNew++; else session.ordersUpdated++;
      if (raw.sellerSplitCount > 1) session.sellerCardsMerged++;
    }

    session.status = session.errors.length ? 'partial' : 'completed';
    session.completedAt = Date.now();
    await putSession(session);

    const key = `aggregates:${FLIPKART.id}`;
    const cur = (await chrome.storage.local.get(key))[key] || {};
    await chrome.storage.local.set({
      [key]: {
        ...cur,
        lastSyncedAt: Date.now(),
        lastSyncStatus: session.status === 'partial' ? 'partial' : 'ok',
        lastSyncError: session.errors[0]?.code,
      },
    });
    return session;
  } catch (err) {
    session.status = 'failed';
    session.completedAt = Date.now();
    session.errors.push({ at: Date.now(), code: 'SCAN_FAILED', message: String(err?.message || err) });
    await putSession(session);
    const key = `aggregates:${FLIPKART.id}`;
    const cur = (await chrome.storage.local.get(key))[key] || {};
    await chrome.storage.local.set({
      [key]: { ...cur, lastSyncStatus: 'failed', lastSyncError: String(err?.message || err) },
    });
    throw err;
  }
}
