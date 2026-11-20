'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createClinicStorageSetManyIpcHandler } = require('./storage-write-handler.cjs');

function createHandler({ requireStorage, store }) {
  return createClinicStorageSetManyIpcHandler({
    requireStorage: requireStorage || (() => ({ store, session: { role: 'manager', permissions: [] } })),
    restrictedInstallmentSelectionBySender: new Map(),
    preserveWorkDaySnapshot: (_store, incoming) => incoming,
  });
}

test('authorization and domain rejections are returned as non-recovery write errors', () => {
  const handler = createHandler({
    requireStorage: () => { throw new Error('مجوز نشست معتبر نیست.'); },
  });
  const result = handler({ sender: { id: 1 } }, { patients: [] });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'WRITE_REJECTED');
  assert.match(result.error, /مجوز نشست/);
});

test('SQLite constraint failures do not masquerade as database corruption', () => {
  const handler = createHandler({
    store: {
      getItem: () => '[]',
      setMany: () => {
        const error = new Error('FOREIGN KEY constraint failed');
        error.code = 'SQLITE_CONSTRAINT_FOREIGNKEY';
        throw error;
      },
    },
  });
  const result = handler({ sender: { id: 2 } }, { identity: { name: 'Test' } });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'WRITE_REJECTED');
});

test('confirmed SQLite corruption is classified for recovery', () => {
  const handler = createHandler({
    store: {
      getItem: () => '[]',
      setMany: () => {
        const error = new Error('database disk image is malformed');
        error.code = 'SQLITE_CORRUPT';
        throw error;
      },
    },
  });
  const result = handler({ sender: { id: 3 } }, { identity: { name: 'Test' } });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'STORAGE_CORRUPT');
});

test('disk and SQLite availability failures are not labeled as corruption', () => {
  const handler = createHandler({
    store: {
      getItem: () => '[]',
      setMany: () => {
        const error = new Error('database or disk is full');
        error.code = 'SQLITE_FULL';
        throw error;
      },
    },
  });
  const result = handler({ sender: { id: 4 } }, { identity: { name: 'Test' } });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'STORAGE_UNAVAILABLE');
});
