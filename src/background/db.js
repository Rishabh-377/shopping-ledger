import { SCHEMA_VERSION } from '../shared/constants.js';

const DB_NAME = 'shopping-ledger';
const DB_VERSION = 1;
let dbPromise = null;
let migrationPromise = null;

export function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('orders')) {
        const s = db.createObjectStore('orders', { keyPath: 'id' });
        s.createIndex('byDedupeKey', 'dedupeKey', { unique: true });
        s.createIndex('byPlatform', 'platform');
        s.createIndex('byPlacedAt', 'placedAt');
        s.createIndex('byPlatformPlacedAt', ['platform', 'placedAt']);
        s.createIndex('byStatus', 'status');
      }
      if (!db.objectStoreNames.contains('sessions')) {
        db.createObjectStore('sessions', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}
const tx = (db, s, m) => db.transaction(s, m).objectStore(s);

export async function getByDedupeKey(k) {
  const db = await openDb();
  return new Promise((res, rej) => {
    const r = tx(db, 'orders', 'readonly').index('byDedupeKey').get(k);
    r.onsuccess = () => res(r.result || null);
    r.onerror = () => rej(r.error);
  });
}
export async function putOrder(o) {
  const db = await openDb();
  return new Promise((res, rej) => {
    const r = tx(db, 'orders', 'readwrite').put(o);
    r.onsuccess = () => res(o);
    r.onerror = () => rej(r.error);
  });
}
export async function getAllOrders(platform) {
  const db = await openDb();
  return new Promise((res, rej) => {
    const s = tx(db, 'orders', 'readonly');
    const src = platform ? s.index('byPlatform') : s;
    const r = platform ? src.getAll(platform) : src.getAll();
    r.onsuccess = () => res(r.result || []);
    r.onerror = () => rej(r.error);
  });
}
export async function putSession(s) {
  const db = await openDb();
  return new Promise((res, rej) => {
    const r = tx(db, 'sessions', 'readwrite').put(s);
    r.onsuccess = () => res(s);
    r.onerror = () => rej(r.error);
  });
}
export async function clearAll() {
  const db = await openDb();
  return new Promise((res, rej) => {
    const t = db.transaction(['orders', 'sessions'], 'readwrite');
    t.objectStore('orders').clear();
    t.objectStore('sessions').clear();
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
  });
}

const MIGRATIONS = [
  {
    version: 1,
    up: async ({ ensureDb }) => {
      // v1 baseline: ensures IndexedDB object stores & indexes exist without altering existing orders.
      await ensureDb();
    },
  },
];

/**
 * Checks stored settings.schemaVersion against SCHEMA_VERSION and runs any pending
 * migrations sequentially while preserving existing orders.
 */
export async function runMigrations({
  storage = globalThis.chrome?.storage?.local,
  ensureDb = openDb,
  targetVersion = SCHEMA_VERSION,
} = {}) {
  const defaultStorage = globalThis.chrome?.storage?.local;
  const isDefaultCall = storage === defaultStorage && targetVersion === SCHEMA_VERSION;

  if (migrationPromise && isDefaultCall) {
    return migrationPromise;
  }

  const exec = async () => {
    const { settings = {} } = await storage.get('settings');
    const storedVersion = settings.schemaVersion ?? 0;

    if (storedVersion >= targetVersion) {
      return { migrated: false, from: storedVersion, to: storedVersion };
    }

    for (const step of MIGRATIONS) {
      if (step.version > storedVersion && step.version <= targetVersion) {
        await step.up({ ensureDb, storage });
      }
    }

    await storage.set({
      settings: { ...settings, schemaVersion: targetVersion },
    });

    return { migrated: true, from: storedVersion, to: targetVersion };
  };

  if (isDefaultCall) {
    migrationPromise = exec().catch(err => {
      migrationPromise = null;
      throw err;
    });
    return migrationPromise;
  }

  return exec();
}
