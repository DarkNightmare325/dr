import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acquireUserPermissionSetExclusiveTransactionLock,
  acquireUserPermissionSetSharedSessionLock,
  acquireUserPermissionSetSharedTransactionLock,
  permissionSetLockIdentity,
  releaseUserPermissionSetSharedSessionLock,
} from '../src/security/permission-set-lock.mjs';

const USER_ID = '00000000-0000-4000-8000-000000000001';

test('permission-set lock identity is canonical and namespaced', () => {
  assert.equal(permissionSetLockIdentity(USER_ID.toUpperCase()), 'dr:user-permission-set:v1:' + USER_ID);
  assert.throws(() => permissionSetLockIdentity('bad'), TypeError);
});

test('shared and exclusive transaction locks use the same per-user key', async () => {
  const calls = [];
  const client = { async query(sql, values) { calls.push({ sql: String(sql), values }); return { rowCount: 1, rows: [] }; } };
  const shared = await acquireUserPermissionSetSharedTransactionLock(client, USER_ID);
  const exclusive = await acquireUserPermissionSetExclusiveTransactionLock(client, USER_ID);
  assert.equal(shared, exclusive);
  assert.ok(calls[0].sql.includes('pg_advisory_xact_lock_shared'));
  assert.ok(calls[1].sql.includes('pg_advisory_xact_lock('));
  assert.deepEqual(calls[0].values, calls[1].values);
});

test('read-query session lock exposes a verified release path', async () => {
  const calls = [];
  const client = { async query(sql, values) {
    calls.push({ sql: String(sql), values });
    return String(sql).includes('pg_advisory_unlock_shared')
      ? { rowCount: 1, rows: [{ released: true }] }
      : { rowCount: 1, rows: [] };
  } };
  const identity = await acquireUserPermissionSetSharedSessionLock(client, USER_ID);
  await releaseUserPermissionSetSharedSessionLock(client, identity);
  assert.ok(calls[0].sql.includes('pg_advisory_lock_shared'));
  assert.ok(calls[1].sql.includes('pg_advisory_unlock_shared'));
  await assert.rejects(releaseUserPermissionSetSharedSessionLock(client, 'bad'), TypeError);
});
