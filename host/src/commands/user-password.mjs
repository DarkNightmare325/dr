import { hashPassword, verifyPassword } from '../security/identity-crypto.mjs';
import { CommandAuthorizationError } from '../security/command-authorization.mjs';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function fail(code, status = 400) {
  throw new CommandAuthorizationError(code, status);
}

function requireObject(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || Object.getPrototypeOf(payload) !== Object.prototype) fail('INVALID_PASSWORD_PAYLOAD');
}

function requireExactKeys(payload, allowed) {
  for (const key of Object.keys(payload)) {
    if (!allowed.includes(key)) fail('UNEXPECTED_PASSWORD_FIELD');
  }
}

function requireUserId(value) {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) fail('INVALID_USER_ID');
  return value.toLowerCase();
}

function requireReason(value) {
  if (typeof value !== 'string') fail('PASSWORD_RESET_REASON_REQUIRED');
  const reason = value.normalize('NFC').trim();
  if (reason.length < 8 || reason.length > 600 || /[\u0000-\u001f\u007f]/.test(reason)) {
    fail('INVALID_PASSWORD_RESET_REASON');
  }
  return reason;
}

function requirePassword(value, code) {
  if (typeof value !== 'string' || Array.from(value).length < 12
    || value.length > 1024 || value.trim() === ''
    || /[\u0000-\u001f\u007f]/.test(value)) {
    fail(code);
  }
  return value;
}

async function resetOtherUserPassword({ client, payload }) {
  requireObject(payload);
  requireExactKeys(payload, ['userId', 'newPassword', 'reason']);
  const userId = requireUserId(payload.userId);
  const newPassword = requirePassword(payload.newPassword, 'INVALID_NEW_PASSWORD');
  const reason = requireReason(payload.reason);

  const target = await client.query(
    'SELECT user_id::text AS user_id, is_manager, is_active ' +
    'FROM dr.users WHERE user_id = $1::uuid FOR UPDATE',
    [userId],
  );
  if (target.rowCount !== 1) fail('USER_NOT_FOUND', 404);
  if (target.rows[0].is_manager === true) fail('MANAGER_PASSWORD_RESET_NOT_ALLOWED', 403);

  const newPasswordHash = await hashPassword(newPassword);
  const updated = await client.query(
    'UPDATE dr.users SET password_hash = $2, auth_version = auth_version + 1, ' +
    'updated_at = clock_timestamp() WHERE user_id = $1::uuid ' +
    'RETURNING user_id::text AS user_id, auth_version',
    [userId, newPasswordHash],
  );
  if (updated.rowCount !== 1) throw new CommandAuthorizationError('PASSWORD_RESET_FAILED', 500);

  const revoked = await client.query(
    "UPDATE dr.user_sessions SET revoked_at = clock_timestamp(), " +
    "revoke_reason = 'password_reset_by_manager' " +
    'WHERE user_id = $1::uuid AND revoked_at IS NULL RETURNING session_id',
    [userId],
  );

  return {
    result: {
      entityId: userId,
      authVersion: updated.rows[0].auth_version,
      revokedSessionCount: revoked.rowCount,
    },
    auditDetails: {
      reason,
      resetByManager: true,
      targetWasActive: target.rows[0].is_active,
      allSessionsRevoked: true,
      revokedSessionCount: revoked.rowCount,
    },
  };
}

async function changeOwnPassword({ client, actor, payload }) {
  requireObject(payload);
  requireExactKeys(payload, ['currentPassword', 'newPassword']);
  const currentPassword = requirePassword(payload.currentPassword, 'INVALID_CURRENT_PASSWORD');
  const newPassword = requirePassword(payload.newPassword, 'INVALID_NEW_PASSWORD');

  const current = await client.query(
    'SELECT user_id::text AS user_id, password_hash, auth_version, is_active ' +
    'FROM dr.users WHERE user_id = $1::uuid FOR UPDATE',
    [actor.userId],
  );
  if (current.rowCount !== 1 || current.rows[0].is_active !== true) {
    fail('AUTHENTICATION_REQUIRED', 401);
  }

  if (!await verifyPassword(currentPassword, current.rows[0].password_hash)) {
    fail('CURRENT_PASSWORD_INCORRECT', 403);
  }
  if (await verifyPassword(newPassword, current.rows[0].password_hash)) {
    fail('NEW_PASSWORD_MUST_DIFFER', 409);
  }

  const newPasswordHash = await hashPassword(newPassword);
  const updated = await client.query(
    'UPDATE dr.users SET password_hash = $2, auth_version = auth_version + 1, ' +
    'updated_at = clock_timestamp() WHERE user_id = $1::uuid ' +
    'RETURNING user_id::text AS user_id, auth_version',
    [actor.userId, newPasswordHash],
  );
  if (updated.rowCount !== 1) throw new CommandAuthorizationError('PASSWORD_CHANGE_FAILED', 500);

  // Keep only this verified session alive; bump its auth snapshot atomically.
  const currentSession = await client.query(
    'UPDATE dr.user_sessions SET auth_version_snapshot = $3 ' +
    'WHERE session_id = $1::uuid AND user_id = $2::uuid AND revoked_at IS NULL ' +
    'RETURNING session_id',
    [actor.sessionId, actor.userId, updated.rows[0].auth_version],
  );
  if (currentSession.rowCount !== 1) {
    throw new CommandAuthorizationError('CURRENT_SESSION_UNAVAILABLE', 401);
  }

  const revoked = await client.query(
    "UPDATE dr.user_sessions SET revoked_at = clock_timestamp(), " +
    "revoke_reason = 'password_changed' " +
    'WHERE user_id = $1::uuid AND session_id <> $2::uuid AND revoked_at IS NULL ' +
    'RETURNING session_id',
    [actor.userId, actor.sessionId],
  );

  return {
    result: {
      entityId: actor.userId,
      authVersion: updated.rows[0].auth_version,
      currentSessionPreserved: true,
      revokedOtherSessionCount: revoked.rowCount,
    },
    auditDetails: {
      passwordChangedByOwner: true,
      currentSessionPreserved: true,
      revokedOtherSessionCount: revoked.rowCount,
    },
  };
}

export function registerUserPasswordCommands(registry) {
  if (!(registry instanceof Map)) throw new TypeError('A command registry is required.');
  const definitions = [
    ['user.password.reset', resetOtherUserPassword, ({ actor }) => actor?.isManager === true, 15_000],
    ['user.password.change_own', changeOwnPassword, async () => true, 15_000],
  ];
  for (const [permissionId, operation, assertScope, maxExecutionMs] of definitions) {
    if (registry.has(permissionId)) throw new TypeError('Duplicate password command: ' + permissionId);
    registry.set(permissionId, Object.freeze({
      permissionId,
      entityType: 'user',
      resource: 'user_account',
      maxExecutionMs,
      assertScope,
      operation,
    }));
  }
  return registry;
}
