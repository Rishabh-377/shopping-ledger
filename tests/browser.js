import { runFlipkartScan } from '../src/background/scanner.js';
import { commitScan, getAllOrders, openDb, runMigrations } from '../src/background/db.js';
import { makeDedupeKey } from '../src/shared/schema.js';

const platform = 'flipkart.com';
const key = `aggregates:${platform}`;
const storage = { settings: { schemaVersion: 1, keep: true } };
const check = (condition, message) => { if (!condition) throw new Error(message); };
const a = { key: 'item:A', gross: 30000, refund: 2000, status: 'returned' };
const b = { key: 'item:B', gross: 20000, refund: 0, status: 'delivered' };
const order = (orderId, lines) => ({ orderId, lines, placedAt: Date.UTC(2024, 11, 1) });
const orderId = 'OD432198765432109800';
let observation = { orders: [order(orderId, [a, b])], errors: ['PAGE_LIMIT'], pagesScraped: 1 };
globalThis.chrome = {
  storage: { local: {
    get: async key => ({ [key]: structuredClone(storage[key]) }),
    set: async patch => Object.assign(storage, structuredClone(patch)),
  } },
  scripting: { executeScript: async () => [{ result: observation }] },
};

async function run() {
  const db = await openDb();
  const dedupeKey = await makeDedupeKey(platform, orderId);
  await new Promise((resolve, reject) => {
    const tx = db.transaction('orders', 'readwrite');
    tx.objectStore('orders').add({
      id: 'original', orderId, dedupeKey, platform,
      grossAmountPaise: 99999999, refundAmountPaise: 90000, placedAt: Date.UTC(2026, 0, 1),
    });
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
  await runMigrations();
  check(storage.settings.schemaVersion === 2 && storage.settings.keep, 'Migration lost existing settings.');
  await runFlipkartScan(1);
  const [partial] = await getAllOrders(platform);
  check(partial.grossAmountPaise === 99999999 && partial.needsReview, 'Partial scan overwrote historical values.');
  check(storage[key].lastSyncStatus === 'partial' && storage[key].lifetime.netSpendPaise === 0,
    'Partial scan published unverified spend.');

  observation = { ...observation, errors: [] };
  await runFlipkartScan(1);
  check(storage[key].lifetime.netSpendPaise === 48000, 'Verified spend is incorrect.');
  const [clean] = await getAllOrders(platform);
  check(clean.id === 'original' && clean.legacyRecord.grossAmountPaise === 99999999,
    'Repair lost the original record.');
  observation.orders = [order(orderId, [a])];
  await runFlipkartScan(1);
  check(storage[key].lifetime.netSpendPaise === 48000, 'Re-scan dropped the unseen seller split.');

  const candidateId = 'OD432198765432109801';
  const candidate = {
    ...order(candidateId, [b]), id: 'candidate', platform,
    dedupeKey: await makeDedupeKey(platform, candidateId),
  };
  const session = { id: 'failed-scan', ordersNew: 0, ordersUpdated: 0 };
  let rejected = false;
  try {
    // The second read succeeds, but its write cannot be cloned. The first write must roll back.
    await commitScan([candidate, { ...candidate, id: 'unclonable', dedupeKey: 'unclonable',
      lines: [{ ...b, invalidField: () => null }] }], session, { completeHistory: true });
  } catch (error) {
    rejected = error.name === 'DataCloneError';
  }
  check(rejected && (await getAllOrders(platform)).length === 1, 'A failed transaction left partial writes.');

  await Promise.all([
    commitScan([candidate], { ...session, id: 'parallel-1' }),
    commitScan([{ ...candidate, id: 'different-id', lines: [a] }], { ...session, id: 'parallel-2' }),
  ]);
  const rows = await getAllOrders(platform);
  check(rows.length === 2 && rows.find(row => row.id === candidate.id).lines.length === 2,
    'Concurrent transactions lost a seller split or inserted a duplicate.');

  observation = null;
  let failed = false;
  try { await runFlipkartScan(1); } catch { failed = true; }
  check(failed && storage[key].lastSyncStatus === 'failed', 'Injection failure was reported as a clean scan.');
}

globalThis.browserTestResult = await run().then(
  () => ({ ok: true }),
  error => ({ ok: false, error: error.stack }),
);
document.body.textContent = globalThis.browserTestResult.ok ? 'Passed' : globalThis.browserTestResult.error;
