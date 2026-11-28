import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword } from '../src/security/identity-crypto.mjs';
import { registerUserPasswordCommands } from '../src/commands/user-password.mjs';

const MANAGER = '00000000-0000-4000-8000-000000000001';
const TARGET = '00000000-0000-4000-8000-000000000002';
const SESSION = '00000000-0000-4000-8000-000000000003';

function commands() {
  const registry = new Map();
  registerUserPasswordCommands(registry);
  return registry;
}

test('password commands use their distinct canonical permission IDs and Manager boundary', async () => {
  const registry = commands();
  assert.equal(registry.get('user.password.reset').permissionId, 'user.password.reset');
  assert.equal(await registry.get('user.password.reset').assertScope({ actor: { isManager: true } }), true);
  assert.equal(await registry.get('user.password.reset').assertScope({ actor: { isManager: false } }), false);
  assert.equal(registry.get('user.password.change_own').permissionId, 'user.password.change_own');
  assert.equal(await registry.get('user.password.change_own').assertScope({ actor: { isManager: false } }), true);
});

test('Manager reset refuses Manager targets, increments auth version and revokes every target session', async () => {
  const command = commands().get('user.password.reset');
  const calls = [];
  const client = {
    async query(sql, values = []) {
      const query = String(sql).replace(/\s+/g, ' ').trim();
      calls.push({ query, values });
      if (query.includes('FROM dr.users WHERE user_id = $1::uuid FOR UPDATE')) {
        return { rowCount: 1, rows: [{ user_id: TARGET, is_manager: false, is_active: true }] };
      }
      if (query.startsWith('UPDATE dr.users SET password_hash')) {
        return { rowCount: 1, rows: [{ user_id: TARGET, auth_version: 5 }] };
      }
      if (query.startsWith('UPDATE dr.user_sessions')) return { rowCount: 3, rows: [] };
      throw new Error('Unexpected SQL: ' + query);
    },
  };
  const output = await command.operation({
    client,
    payload: { userId: TARGET, newPassword: '12345', reason: 'درخواست بازنشانی رمز از طرف کاربر' },
  });
  assert.equal(output.result.authVersion, 5);
  assert.equal(output.result.revokedSessionCount, 3);
  const passwordWrite = calls.find((entry) => entry.query.startsWith('UPDATE dr.users SET password_hash'));
  assert.ok(passwordWrite);
  assert.notEqual(passwordWrite.values[1], '12345');
  assert.equal(output.auditDetails.reason, 'درخواست بازنشانی رمز از طرف کاربر');
  assert.equal(JSON.stringify(output).includes('12345'), false);
});

test('Manager reset cannot reset a Manager account', async () => {
  const command = commands().get('user.password.reset');
  await assert.rejects(
    command.operation({
      client: { async query() { return { rowCount: 1, rows: [{ user_id: MANAGER, is_manager: true, is_active: true }] }; } },
      payload: { userId: MANAGER, newPassword: '12345', reason: 'مدیر باید رمز خود را تغییر دهد' },
    }),
    (error) => error.code === 'MANAGER_PASSWORD_RESET_NOT_ALLOWED' && error.status === 403,
  );
});

test('own password change verifies current password, retains current session and revokes other sessions', async () => {
  const command = commands().get('user.password.change_own');
  const currentPassword = '12345';
  const currentHash = await hashPassword(currentPassword);
  const calls = [];
  const client = {
    async query(sql, values = []) {
      const query = String(sql).replace(/\s+/g, ' ').trim();
      calls.push({ query, values });
      if (query.includes('FROM dr.users WHERE user_id = $1::uuid FOR UPDATE')) {
        return { rowCount: 1, rows: [{ user_id: TARGET, password_hash: currentHash, auth_version: 4, is_active: true }] };
      }
      if (query.startsWith('UPDATE dr.users SET password_hash')) {
        return { rowCount: 1, rows: [{ user_id: TARGET, auth_version: 5 }] };
      }
      if (query.startsWith('UPDATE dr.user_sessions SET auth_version_snapshot')) return { rowCount: 1, rows: [{ session_id: SESSION }] };
      if (query.startsWith('UPDATE dr.user_sessions SET revoked_at')) return { rowCount: 2, rows: [] };
      throw new Error('Unexpected SQL: ' + query);
    },
  };
  const output = await command.operation({
    client,
    actor: { userId: TARGET, sessionId: SESSION },
    payload: { currentPassword, newPassword: 'abcde' },
  });
  assert.equal(output.result.currentSessionPreserved, true);
  assert.equal(output.result.revokedOtherSessionCount, 2);
  assert.equal(calls.some((entry) => entry.query.includes('session_id <> $2::uuid')), true);
  assert.equal(calls.some((entry) => entry.query.includes('auth_version_snapshot = $3')), true);
});

test('own password change refuses a wrong current password before any write', async () => {
  const command = commands().get('user.password.change_own');
  const currentHash = await hashPassword('Correct-current-password-2026');
  const calls = [];
  const client = {
    async query(sql) {
      const query = String(sql).replace(/\s+/g, ' ').trim();
      calls.push(query);
      if (query.includes('FROM dr.users WHERE user_id = $1::uuid FOR UPDATE')) {
        return { rowCount: 1, rows: [{ user_id: TARGET, password_hash: currentHash, auth_version: 4, is_active: true }] };
      }
      throw new Error('No writes expected: ' + query);
    },
  };
  await assert.rejects(
    command.operation({
      client,
      actor: { userId: TARGET, sessionId: SESSION },
      payload: { currentPassword: 'Wrong-current-password-2026', newPassword: 'abcde' },
    }),
    (error) => error.code === 'CURRENT_PASSWORD_INCORRECT' && error.status === 403,
  );
  assert.equal(calls.some((query) => query.startsWith('UPDATE ')), false);
});

test('password commands reject four-character values before database access', async () => {
  const reset = commands().get('user.password.reset');
  const own = commands().get('user.password.change_own');
  const noDatabase = {
    async query() { throw new Error('Database must not be reached for invalid password input.'); },
  };

  await assert.rejects(
    reset.operation({
      client: noDatabase,
      payload: { userId: TARGET, newPassword: '1234', reason: 'درخواست معتبر بازنشانی رمز' },
    }),
    (error) => error.code === 'INVALID_NEW_PASSWORD' && error.status === 400,
  );
  await assert.rejects(
    own.operation({
      client: noDatabase,
      actor: { userId: TARGET, sessionId: SESSION },
      payload: { currentPassword: '1234', newPassword: '12345' },
    }),
    (error) => error.code === 'INVALID_CURRENT_PASSWORD' && error.status === 400,
  );
  await assert.rejects(
    own.operation({
      client: noDatabase,
      actor: { userId: TARGET, sessionId: SESSION },
      payload: { currentPassword: '12345', newPassword: '1234' },
    }),
    (error) => error.code === 'INVALID_NEW_PASSWORD' && error.status === 400,
  );
});
