import test from 'node:test';
import assert from 'node:assert/strict';
import { runMigrations } from '../src/background/db.js';
import { SCHEMA_VERSION } from '../src/shared/constants.js';

function createMockStorage(initial = {}) {
  const data = structuredClone(initial);
  return {
    _data: data,
    async get(key) {
      return key in data ? { [key]: structuredClone(data[key]) } : {};
    },
    async set(patch) {
      Object.assign(data, structuredClone(patch));
    },
  };
}

test('runMigrations: upgrades fresh install from version 0 to SCHEMA_VERSION', async () => {
  const storage = createMockStorage();
  let dbOpened = false;
  const result = await runMigrations({
    storage,
    ensureDb: async () => { dbOpened = true; },
  });

  assert.equal(dbOpened, true);
  assert.deepEqual(result, { migrated: true, from: 0, to: SCHEMA_VERSION });
  assert.equal(storage._data.settings.schemaVersion, SCHEMA_VERSION);
});

test('runMigrations: no-op when stored schemaVersion already matches SCHEMA_VERSION', async () => {
  const storage = createMockStorage({
    settings: { schemaVersion: SCHEMA_VERSION, customFlag: true },
  });
  let dbOpened = false;
  const result = await runMigrations({
    storage,
    ensureDb: async () => { dbOpened = true; },
  });

  assert.equal(dbOpened, false);
  assert.deepEqual(result, { migrated: false, from: SCHEMA_VERSION, to: SCHEMA_VERSION });
  assert.equal(storage._data.settings.customFlag, true);
});

test('runMigrations: preserves existing settings fields during upgrade', async () => {
  const storage = createMockStorage({
    settings: { schemaVersion: 0, theme: 'dark' },
  });
  await runMigrations({
    storage,
    ensureDb: async () => {},
  });

  assert.equal(storage._data.settings.schemaVersion, SCHEMA_VERSION);
  assert.equal(storage._data.settings.theme, 'dark');
});
