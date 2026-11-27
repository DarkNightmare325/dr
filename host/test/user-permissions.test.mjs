import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePermissionEditPayload, registerUserPermissionEditCommand } from '../src/commands/user-permissions.mjs';
import { registerUserPermissionViewQuery } from '../src/queries/user-permissions.mjs';

const MANAGER = '00000000-0000-4000-8000-000000000001';
const TARGET = '00000000-0000-4000-8000-000000000002';
const REQUEST = '00000000-0000-4000-8000-000000000003';
const PAYLOAD = {
  targetUserId: TARGET,
  expectedGrantVersion: '3',
  grantPermissionIds: ['patient.profile.create'],
  revokePermissionIds: ['patient.profile.edit'],
  reason: 'تغییر وظایف کاربر طبق دستور مدیر',
};

test('permission edit validates bounded, explicit and disjoint changes', () => {
  assert.equal(normalizePermissionEditPayload(PAYLOAD).expectedGrantVersion, '3');
  for (const bad of [
    { ...PAYLOAD, expectedGrantVersion: 3 },
    { ...PAYLOAD, grantPermissionIds: ['patient.profile.create', 'patient.profile.create'] },
    { ...PAYLOAD, grantPermissionIds: ['user.password.reset'] },
    { ...PAYLOAD, grantPermissionIds: ['patient.profile.create'], revokePermissionIds: ['patient.profile.create'] },
    { ...PAYLOAD, grantPermissionIds: null },
    { ...PAYLOAD, reason: 'short' },
    { ...PAYLOAD, other: true },
  ]) assert.throws(() => normalizePermissionEditPayload(bad));
});

test('Manager permission editor locks target set, applies changes, and returns private audit metadata', async () => {
  const registry = new Map();
  registerUserPermissionEditCommand(registry);
  const command = registry.get('user.permissions.edit');
  assert.equal(await command.assertScope({ actor: { isManager: true } }), true);
  assert.equal(await command.assertScope({ actor: { isManager: false } }), false);

  const calls = [];
  let versionReads = 0;
  const client = {
    async query(sql, values = []) {
      const query = String(sql).replace(/\s+/g, ' ').trim();
      calls.push({ sql: query, values });
      if (query.includes('FROM dr.users WHERE user_id = $1::uuid FOR UPDATE')) {
        return { rowCount: 1, rows: [{ user_id: TARGET, is_manager: false }] };
      }
      if (query.includes('pg_advisory_xact_lock(hashtextextended')) return { rowCount: 1, rows: [] };
      if (query.includes('FROM dr.user_permission_set_versions')) {
        versionReads += 1;
        return { rowCount: 1, rows: [{ grant_version: versionReads === 1 ? '3' : '5' }] };
      }
      if (query.includes('FROM dr.permission_catalogue')) {
        return { rowCount: 2, rows: [
          { permission_id: 'patient.profile.create', assignable: true },
          { permission_id: 'patient.profile.edit', assignable: true },
        ] };
      }
      if (query.startsWith('INSERT INTO dr.user_permission_grants')) {
        return { rowCount: 1, rows: [{ permission_id: 'patient.profile.create' }] };
      }
      if (query.startsWith('DELETE FROM dr.user_permission_grants')) {
        return { rowCount: 1, rows: [{ permission_id: 'patient.profile.edit' }] };
      }
      throw new Error('Unexpected SQL: ' + query);
    },
  };
  const output = await command.operation({
    client,
    actor: { userId: MANAGER, isManager: true },
    requestId: REQUEST,
    payload: PAYLOAD,
  });
  const result = output.result;
  assert.equal(result.grantVersion, '5');
  assert.deepEqual(result.grantedPermissionIds, ['patient.profile.create']);
  assert.deepEqual(result.revokedPermissionIds, ['patient.profile.edit']);
  assert.equal(output.auditDetails.reason, PAYLOAD.reason);

  const rowLock = calls.findIndex((call) => call.sql.includes('FROM dr.users WHERE user_id = $1::uuid FOR UPDATE'));
  const setLock = calls.findIndex((call) => call.sql.includes('pg_advisory_xact_lock(hashtextextended'));
  const versionRead = calls.findIndex((call) => call.sql.includes('FROM dr.user_permission_set_versions'));
  assert.ok(rowLock >= 0 && rowLock < setLock && setLock < versionRead);
});

test('stale permission-set version is rejected before grant changes', async () => {
  const registry = new Map();
  registerUserPermissionEditCommand(registry);
  const command = registry.get('user.permissions.edit');
  const calls = [];
  const client = {
    async query(sql) {
      const query = String(sql).replace(/\s+/g, ' ').trim();
      calls.push(query);
      if (query.includes('FROM dr.users WHERE user_id = $1::uuid FOR UPDATE')) {
        return { rowCount: 1, rows: [{ user_id: TARGET, is_manager: false }] };
      }
      if (query.includes('pg_advisory_xact_lock(hashtextextended')) return { rowCount: 1, rows: [] };
      if (query.includes('FROM dr.user_permission_set_versions')) {
        return { rowCount: 1, rows: [{ grant_version: '9' }] };
      }
      throw new Error('Unexpected SQL: ' + query);
    },
  };
  await assert.rejects(
    command.operation({ client, actor: { userId: MANAGER, isManager: true }, requestId: REQUEST, payload: PAYLOAD }),
    (error) => error.code === 'PERMISSION_SET_VERSION_CONFLICT' && error.status === 409,
  );
  assert.equal(calls.some((query) => query.startsWith('INSERT INTO dr.user_permission_grants')), false);
  assert.equal(calls.some((query) => query.startsWith('DELETE FROM dr.user_permission_grants')), false);
});

test('Manager permission view returns catalogue grant state, provenance, and version', async () => {
  const registry = new Map();
  registerUserPermissionViewQuery(registry);
  const query = registry.get('user.permissions.view');
  assert.equal(await query.assertScope({ actor: { isManager: true } }), true);
  assert.equal(await query.assertScope({ actor: { isManager: false } }), false);

  const calls = [];
  const result = await query.query({
    client: {
      async query(sql) {
        const statement = String(sql).replace(/\s+/g, ' ').trim();
        calls.push(statement);
        if (statement.startsWith('SELECT is_manager FROM dr.users')) {
          return { rowCount: 1, rows: [{ is_manager: false }] };
        }
        if (statement.startsWith('SELECT p.permission_id')) {
          return { rowCount: 2, rows: [
            { permission_id: 'patient.profile.create', description: 'Create', assignable: true, is_granted: true, grant_version: '5', granted_at: '2026-11-27', granted_by_user_id: MANAGER },
            { permission_id: 'patient.profile.edit', description: 'Edit', assignable: true, is_granted: false, grant_version: '5', granted_at: null, granted_by_user_id: null },
          ] };
        }
        throw new Error('Unexpected SQL: ' + statement);
      },
    },
    criteria: { targetUserId: TARGET },
    page: { limit: 10, cursor: null },
  });
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].grantVersion, '5');
  assert.equal(result.items[0].isGranted, true);
  assert.equal(result.items[1].isGranted, false);
  assert.equal(result.nextCursor, null);
  assert.ok(calls[1].includes('LEFT JOIN dr.user_permission_grants'));
});
