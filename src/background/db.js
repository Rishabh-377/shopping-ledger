const DB_NAME = 'shopping-ledger';
const DB_VERSION = 1;
let dbPromise = null;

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
