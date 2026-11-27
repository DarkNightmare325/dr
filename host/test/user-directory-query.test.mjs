import test from 'node:test';
import assert from 'node:assert/strict';
import { createCoreQueryRegistry } from '../src/queries/user-directory.mjs';

const FIRST_ID = '00000000-0000-4000-8000-000000000001';
const SECOND_ID = '00000000-0000-4000-8000-000000000002';

function row(userId, username, normalized = username.toLowerCase()) {
  return {
    user_id: userId,
    username,
    username_normalized: normalized,
    display_name: username + ' Display',
    is_active: true,
    is_manager: username === 'ClinicOwner',
    role_label: username === 'ClinicOwner' ? 'مدیر اصلی' : 'منشی',
    created_at: new Date('2026-11-27T10:00:00.000Z'),
    password_hash: 'must-never-be-selected-or-returned',
  };
}

test('core query registry registers canonical user and patient directory queries', async () => {
  const registry = createCoreQueryRegistry();
  assert.equal(registry.has('user.directory.view'), true);
  assert.equal(registry.has('patient.directory.search'), true);
  assert.equal(registry.has('user.permissions.view'), true);
  const query = registry.get('user.directory.view');
  assert.equal(query.permissionId, 'user.directory.view');
  assert.equal(await query.assertScope({ actor: { isManager: true } }), true);
  assert.equal(await query.assertScope({ actor: { isManager: false } }), false);
});

test('user directory uses bounded keyset paging and returns a safe projection only', async () => {
  const query = createCoreQueryRegistry().get('user.directory.view');
  const calls = [];
  const firstRows = [row(FIRST_ID, 'ClinicOwner'), row(SECOND_ID, 'ClinicReception')];
  const firstPage = await query.query({
    client: {
      async query(sql, parameters) {
        calls.push({ sql, parameters });
        return { rows: firstRows };
      },
    },
    criteria: { search: 'clinic', includeInactive: false },
    page: { limit: 1, cursor: null },
  });

  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /ORDER BY username_normalized ASC, user_id ASC LIMIT \$5/);
  assert.match(calls[0].sql, /strpos\(lower\(username\), lower\(\$1\)\)/);
  assert.doesNotMatch(calls[0].sql, /created_at|password_hash|auth_version|user_permission_grants/);
  assert.deepEqual(calls[0].parameters, ['clinic', false, null, null, 2]);
  assert.equal(firstPage.items.length, 1);
  assert.equal(firstPage.items[0].userId, FIRST_ID);
  assert.equal(firstPage.items[0].username, 'ClinicOwner');
  assert.equal(firstPage.items[0].roleLabel, 'مدیر اصلی');
  assert.equal(Object.hasOwn(firstPage.items[0], 'createdAt'), false);
  assert.equal(Object.hasOwn(firstPage.items[0], 'passwordHash'), false);
  assert.equal(Object.hasOwn(firstPage.items[0], 'username_normalized'), false);
  assert.equal(typeof firstPage.nextCursor, 'string');

  const secondPage = await query.query({
    client: {
      async query(sql, parameters) {
        calls.push({ sql, parameters });
        return { rows: [firstRows[1]] };
      },
    },
    criteria: { search: 'clinic' },
    page: { limit: 1, cursor: firstPage.nextCursor },
  });
  assert.deepEqual(calls[1].parameters, ['clinic', false, 'clinicowner', FIRST_ID, 2]);
  assert.equal(secondPage.items.length, 1);
  assert.equal(secondPage.items[0].username, 'ClinicReception');
  assert.equal(secondPage.nextCursor, null);
});

test('user directory rejects unknown criteria, invalid flags and malformed cursors', async () => {
  const query = createCoreQueryRegistry().get('user.directory.view');
  const client = { query: async () => ({ rows: [] }) };
  await assert.rejects(
    () => query.query({ client, criteria: { includeSecrets: true }, page: { limit: 10, cursor: null } }),
    (error) => error.code === 'INVALID_QUERY_CRITERIA' && error.status === 400,
  );
  await assert.rejects(
    () => query.query({ client, criteria: { includeInactive: 'yes' }, page: { limit: 10, cursor: null } }),
    (error) => error.code === 'INVALID_QUERY_CRITERIA' && error.status === 400,
  );
  await assert.rejects(
    () => query.query({ client, criteria: {}, page: { limit: 10, cursor: 'not-a-cursor' } }),
    (error) => error.code === 'INVALID_QUERY_CURSOR' && error.status === 400,
  );
  await assert.rejects(
    () => query.query({ client, criteria: { search: 'x'.repeat(81) }, page: { limit: 10, cursor: null } }),
    (error) => error.code === 'INVALID_QUERY_CRITERIA' && error.status === 400,
  );
});
