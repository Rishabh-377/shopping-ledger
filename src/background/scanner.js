import { FLIPKART } from '../shared/platformConfigs.js';
import { makeDedupeKey } from '../shared/schema.js';
import { commitScan, putSession } from './db.js';
import { rebuildAggregates } from './aggregates.js';
import { scanOrderPage } from '../content/flipkart-parser.js';

export async function runFlipkartScan(tabId) {
  const session = {
    id: crypto.randomUUID(), platform: FLIPKART.id, startedAt: Date.now(),
    ordersSeen: 0, ordersNew: 0, ordersUpdated: 0, errors: [], status: 'running',
  };
  await rebuildAggregates(FLIPKART.id, { lastSyncStatus: 'running' });
  // A bounded pagination run can outlast the MV3 worker's idle timer.
  const keepAlive = setInterval(() => {
    chrome.runtime.getPlatformInfo().catch(() => {});
  }, 25000);
  let committed;
  try {
    await putSession(session);
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId },
      func: scanOrderPage,
      args: [{ maxPages: FLIPKART.maxPages, pageSettleMs: FLIPKART.pageSettleMs, pageTimeoutMs: FLIPKART.pageTimeoutMs }],
    });
    const parsed = injection?.result;
    if (!Array.isArray(parsed?.orders) || !Array.isArray(parsed.errors)) {
      throw new Error('The order page did not return a scan result.');
    }
    session.ordersSeen = parsed.orders.length;
    session.pagesScraped = parsed.pagesScraped;
    session.errors = parsed.errors;
    session.status = session.errors.length ? 'partial' : 'completed';
    session.completedAt = Date.now();
    const completeHistory = !session.errors.some(code => [
      'PAGE_LIMIT', 'PAGINATION_STALLED', 'NAVIGATION_REQUIRED', 'NO_ORDER_CARDS',
      'UNSUPPORTED_ORDER_CARD', 'UNRECOGNIZED_ORDER_LINK',
    ].includes(code));
    const orders = await Promise.all(parsed.orders.map(async order => ({
      ...order, id: crypto.randomUUID(), platform: FLIPKART.id,
      dedupeKey: await makeDedupeKey(FLIPKART.id, order.orderId),
    })));
    committed = await commitScan(orders, session, { completeHistory });
    const aggregates = await rebuildAggregates(FLIPKART.id, {
      lastSyncedAt: committed.completedAt,
      lastSyncStatus: committed.status === 'partial' ? 'partial' : 'ok',
    });
    return { ...committed, unverifiedOrders: aggregates.unverifiedOrders };
  } catch (error) {
    const result = committed ?? session;
    await Promise.allSettled([
      putSession({ ...result, status: 'failed', completedAt: Date.now(), errors: [...result.errors, 'SCAN_FAILED'] }),
      rebuildAggregates(FLIPKART.id, { lastSyncStatus: 'failed' }),
    ]);
    throw error;
  } finally {
    clearInterval(keepAlive);
  }
}
