import { SCHEMA_VERSION } from '../shared/constants.js';
import { mergeOrder } from '../shared/metrics.js';

let dbPromise;
let migrationPromise;

export function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open('shopping-ledger', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      const orders = db.createObjectStore('orders', { keyPath: 'id' });
      orders.createIndex('byDedupeKey', 'dedupeKey', { unique: true });
      orders.createIndex('byPlatform', 'platform');
      orders.createIndex('byPlacedAt', 'placedAt');
      orders.createIndex('byPlatformPlacedAt', ['platform', 'placedAt']);
      orders.createIndex('byStatus', 'status');
      db.createObjectStore('sessions', { keyPath: 'id' });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); dbPromise = null; };
      db.onclose = () => { dbPromise = null; };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch(error => { dbPromise = null; throw error; });
  return dbPromise;
}

async function transact(stores, mode, operation) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let result;
    let failure;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure ?? tx.error ?? new Error('Ledger transaction aborted.'));
    const run = work => {
      try { work(); } catch (error) { failure = error; tx.abort(); }
    };
    run(() => operation(tx, value => { result = value; }, run));
  });
}

export function getAllOrders(platform) {
  return transact('orders', 'readonly', (tx, done) => {
    const store = tx.objectStore('orders');
    const request = platform ? store.index('byPlatform').getAll(platform) : store.getAll();
    request.onsuccess = () => done(request.result);
  });
}

export function putSession(session) {
  return transact('sessions', 'readwrite', tx => tx.objectStore('sessions').put(session));
}

export function commitScan(orders, session, options) {
  return transact(['orders', 'sessions'], 'readwrite', (tx, done, run) => {
    const store = tx.objectStore('orders');
    const result = { ...session, errors: [...(session.errors ?? [])] };
    let index = 0;
    function next() {
      if (index === orders.length) {
        tx.objectStore('sessions').put(result);
        done(result);
        return;
      }
      const incoming = orders[index++];
      const request = store.index('byDedupeKey').get(incoming.dedupeKey);
      request.onsuccess = () => run(() => {
        const existing = request.result;
        const merged = mergeOrder(existing, incoming, options);
        const write = store.put(merged);
        if (merged.needsReview) {
          result.status = 'partial';
          if (!result.errors.includes('UNRESOLVED_LEDGER_ORDER')) result.errors.push('UNRESOLVED_LEDGER_ORDER');
        }
        if (existing) result.ordersUpdated++; else result.ordersNew++;
        write.onsuccess = () => run(next);
      });
    }
    next();
  });
}

export async function runMigrations({
  storage = globalThis.chrome?.storage?.local, ensureDb = openDb,
} = {}) {
  const execute = async () => {
    const { settings = {} } = await storage.get('settings');
    const from = settings.schemaVersion ?? 0;
    if (from >= SCHEMA_VERSION) return { migrated: false, from, to: from };
    await ensureDb();
    await storage.set({ settings: { ...settings, schemaVersion: SCHEMA_VERSION } });
    return { migrated: true, from, to: SCHEMA_VERSION };
  };
  if (storage !== globalThis.chrome?.storage?.local || ensureDb !== openDb) return execute();
  migrationPromise ??= execute().catch(error => { migrationPromise = null; throw error; });
  return migrationPromise;
}
