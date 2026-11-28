import test from 'node:test';
import assert from 'node:assert/strict';
import { registerUserAccountLifecycleCommands } from '../src/commands/user-account-lifecycle.mjs';

const MANAGER = '00000000-0000-4000-8000-000000000001';
const STAFF = '00000000-0000-4000-8000-000000000002';
const USER = '00000000-0000-4000-8000-000000000003';
const REQUEST = '00000000-0000-4000-8000-000000000004';

function createRegistry() {
  const registry = new Map();
  registerUserAccountLifecycleCommands(registry);
  return registry;
}

test('account lifecycle handlers are fixed Manager-only permissions', async () => {
  const registry = createRegistry();
  for (const permissionId of [
    'user.account.create',
    'user.account.status.change',
    'user.role.label.change',
  ]) {
    const command = registry.get(permissionId);
    assert.equal(command.permissionId, permissionId);
    assert.equal(await command.assertScope({ actor: { isManager: true } }), true);
    assert.equal(await command.assertScope({ actor: { isManager: false } }), false);
  }
});

test('account creation hashes password, requires active staff and assigns no permissions', async () => {
  const command = createRegistry().get('user.account.create');
  const plainPassword = '12345';
  const calls = [];
  const client = {
    async query(sql, values = []) {
      const query = String(sql).replace(/\s+/g, ' ').trim();
      calls.push({ query, values });
      if (query.includes('FROM dr.staff_members')) {
        return { rowCount: 1, rows: [{ id: STAFF, full_name: 'Clinic Staff', status: 'active' }] };
      }
      if (query.startsWith('INSERT INTO dr.users')) {
        return {
          rowCount: 1,
          rows: [{ user_id: USER, username: 'Reception.One', display_name: 'Reception One', role_label: 'منشی' }],
        };
      }
      throw new Error('Unexpected SQL: ' + query);
    },
  };
  const output = await command.operation({
    client,
    payload: {
      staffId: STAFF,
      username: 'Reception.One',
      displayName: 'Reception One',
      initialPassword: plainPassword,
      roleLabel: 'منشی',
    },
  });
  assert.equal(output.result.entityId, USER);
  assert.equal(output.result.username, 'Reception.One');
  assert.equal(Object.hasOwn(output.result, 'password'), false);
  assert.equal(Object.hasOwn(output.auditDetails, 'initialPassword'), false);
  const insert = calls.find((entry) => entry.query.startsWith('INSERT INTO dr.users'));
  assert.ok(insert);
  assert.notEqual(insert.values[4], plainPassword);
  assert.equal(calls.some((entry) => entry.query.includes('dr.user_permission_grants')), false);
});

test('inactive staff cannot receive a login account', async () => {
  const command = createRegistry().get('user.account.create');
  const client = {
    async query(sql) {
      if (String(sql).includes('FROM dr.staff_members')) {
        return { rowCount: 1, rows: [{ id: STAFF, full_name: 'Former Staff', status: 'inactive' }] };
      }
      throw new Error('Account insert must not be reached.');
    },
  };
  await assert.rejects(
    command.operation({
      client,
      payload: {
        staffId: STAFF,
        username: 'former.user',
        displayName: 'Former User',
        initialPassword: 'Long-random-installation-password-2026',
      },
    }),
    (error) => error.code === 'STAFF_NOT_ACTIVE' && error.status === 409,
  );
});

test('deactivation increments auth version and revokes all active sessions', async () => {
  const command = createRegistry().get('user.account.status.change');
  const calls = [];
  const client = {
    async query(sql, values = []) {
      const query = String(sql).replace(/\s+/g, ' ').trim();
      calls.push({ query, values });
      if (query.includes('FROM dr.users WHERE user_id = $1::uuid FOR UPDATE')) {
        return { rowCount: 1, rows: [{ user_id: USER, is_active: true, is_manager: false, staff_id: STAFF }] };
      }
      if (query.startsWith('UPDATE dr.users SET is_active')) {
        return { rowCount: 1, rows: [{ user_id: USER, is_active: false, auth_version: 2 }] };
      }
      if (query.startsWith('UPDATE dr.user_sessions')) return { rowCount: 2, rows: [] };
      throw new Error('Unexpected SQL: ' + query);
    },
  };
  const output = await command.operation({
    client,
    payload: { userId: USER, isActive: false, reason: 'پایان همکاری با این کارمند' },
  });
  assert.equal(output.result.isActive, false);
  assert.equal(output.result.authVersion, 2);
  assert.equal(output.result.revokedSessionCount, 2);
  assert.equal(calls.some((entry) => entry.query.startsWith('UPDATE dr.user_sessions')), true);
});

test('status changes cannot deactivate a Manager account', async () => {
  const command = createRegistry().get('user.account.status.change');
  const client = {
    async query() {
      return { rowCount: 1, rows: [{ user_id: MANAGER, is_active: true, is_manager: true, staff_id: null }] };
    },
  };
  await assert.rejects(
    command.operation({
      client,
      payload: { userId: MANAGER, isActive: false, reason: 'مدیر اصلی باید فعال بماند' },
    }),
    (error) => error.code === 'MANAGER_STATUS_CHANGE_NOT_ALLOWED' && error.status === 403,
  );
});

test('role label changes are descriptive and never edit effective permission grants', async () => {
  const command = createRegistry().get('user.role.label.change');
  const calls = [];
  const client = {
    async query(sql, values = []) {
      const query = String(sql).replace(/\s+/g, ' ').trim();
      calls.push({ query, values });
      if (query.startsWith('SELECT user_id::text AS user_id, role_label')) {
        return { rowCount: 1, rows: [{ user_id: USER, role_label: 'کاربر' }] };
      }
      if (query.startsWith('UPDATE dr.users SET role_label')) {
        return { rowCount: 1, rows: [{ user_id: USER, role_label: 'مسئول فنی' }] };
      }
      throw new Error('Unexpected SQL: ' + query);
    },
  };
  const output = await command.operation({
    client,
    payload: { userId: USER, roleLabel: 'مسئول فنی', reason: 'تغییر عنوان شغلی در مطب' },
  });
  assert.equal(output.result.roleLabel, 'مسئول فنی');
  assert.equal(output.auditDetails.effectivePermissionsChanged, false);
  assert.equal(calls.some((entry) => entry.query.includes('user_permission_grants')), false);
});

test('account creation rejects four-character passwords before database access', async () => {
  const command = createRegistry().get('user.account.create');
  const client = {
    async query() { throw new Error('Database must not be reached for invalid password input.'); },
  };
  await assert.rejects(
    command.operation({
      client,
      payload: {
        staffId: STAFF,
        username: 'short.password',
        displayName: 'Short Password',
        initialPassword: '1234',
      },
    }),
    (error) => error.code === 'INVALID_INITIAL_PASSWORD' && error.status === 400,
  );
});
