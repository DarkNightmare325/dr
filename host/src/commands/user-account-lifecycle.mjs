import { randomUUID } from 'node:crypto';
import { hashPassword } from '../security/identity-crypto.mjs';
import { CommandAuthorizationError } from '../security/command-authorization.mjs';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function fail(code, status = 400) {
  throw new CommandAuthorizationError(code, status);
}

function requireObject(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || Object.getPrototypeOf(payload) !== Object.prototype) {
    fail('INVALID_USER_PAYLOAD');
  }
}

function requireExactKeys(payload, allowed) {
  for (const key of Object.keys(payload)) {
    if (!allowed.includes(key)) fail('UNEXPECTED_USER_FIELD');
  }
}

function cleanText(value, { min = 1, max, code, optional = false }) {
  if (value === undefined || value === null) {
    if (optional) return null;
    fail(code);
  }
  if (typeof value !== 'string') fail(code);
  const normalized = value.normalize('NFC').trim();
  if (normalized.length < min || normalized.length > max || /[\u0000-\u001f\u007f]/.test(normalized)) {
    fail(code);
  }
  return normalized;
}

function normalizeUserId(value) {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) fail('INVALID_USER_ID');
  return value.toLowerCase();
}

function normalizeUsername(value) {
  const username = cleanText(value, { min: 2, max: 80, code: 'INVALID_USERNAME' });
  return { username, usernameNormalized: username.toLowerCase() };
}

function normalizeReason(value) {
  return cleanText(value, { min: 8, max: 600, code: 'INVALID_USER_CHANGE_REASON' });
}

function normalizeInitialPassword(value) {
  if (typeof value !== 'string' || Array.from(value).length < 12
    || value.length > 1024 || value.trim() === '') {
    fail('INVALID_INITIAL_PASSWORD');
  }
  return value;
}

async function createUserAccount({ client, payload }) {
  requireObject(payload);
  requireExactKeys(payload, ['staffId', 'username', 'displayName', 'initialPassword', 'roleLabel']);

  const staffId = normalizeUserId(payload.staffId);
  const { username, usernameNormalized } = normalizeUsername(payload.username);
  const displayName = cleanText(payload.displayName, { min: 1, max: 160, code: 'INVALID_DISPLAY_NAME' });
  const initialPassword = normalizeInitialPassword(payload.initialPassword);
  const roleLabel = payload.roleLabel === undefined
    ? 'کاربر'
    : cleanText(payload.roleLabel, { min: 1, max: 80, code: 'INVALID_ROLE_LABEL' });

  const staff = await client.query(
    'SELECT id::text AS id, full_name, status FROM dr.staff_members WHERE id = $1::uuid FOR SHARE',
    [staffId],
  );
  if (staff.rowCount !== 1) fail('STAFF_NOT_FOUND', 404);
  if (staff.rows[0].status !== 'active') fail('STAFF_NOT_ACTIVE', 409);

  const passwordHash = await hashPassword(initialPassword);
  const userId = randomUUID();
  let inserted;
  try {
    inserted = await client.query(
      'INSERT INTO dr.users ' +
      '(user_id, username, username_normalized, display_name, password_hash, staff_id, role_label) ' +
      'VALUES ($1::uuid, $2, $3, $4, $5, $6::uuid, $7) ' +
      'RETURNING user_id::text AS user_id, username, display_name, role_label',
      [userId, username, usernameNormalized, displayName, passwordHash, staffId, roleLabel],
    );
  } catch (error) {
    if (error?.code === '23505' && error.constraint === 'users_username_normalized_key') {
      fail('USERNAME_ALREADY_EXISTS', 409);
    }
    if (error?.code === '23505' && error.constraint === 'users_staff_id_unique_idx') {
      fail('STAFF_ACCOUNT_ALREADY_EXISTS', 409);
    }
    throw error;
  }
  if (inserted.rowCount !== 1) throw new CommandAuthorizationError('USER_CREATE_FAILED', 500);

  return {
    result: {
      entityId: inserted.rows[0].user_id,
      username: inserted.rows[0].username,
      displayName: inserted.rows[0].display_name,
      roleLabel: inserted.rows[0].role_label,
    },
    auditDetails: {
      staffId,
      staffName: staff.rows[0].full_name,
      usernameNormalized,
      roleLabel,
      createdAsManager: false,
      initialPermissionGrants: [],
    },
  };
}

async function changeUserAccountStatus({ client, payload }) {
  requireObject(payload);
  requireExactKeys(payload, ['userId', 'isActive', 'reason']);
  const userId = normalizeUserId(payload.userId);
  if (typeof payload.isActive !== 'boolean') fail('INVALID_ACCOUNT_STATUS');
  const reason = normalizeReason(payload.reason);

  const target = await client.query(
    'SELECT user_id::text AS user_id, is_active, is_manager, staff_id::text AS staff_id ' +
    'FROM dr.users WHERE user_id = $1::uuid FOR UPDATE',
    [userId],
  );
  if (target.rowCount !== 1) fail('USER_NOT_FOUND', 404);
  if (target.rows[0].is_manager === true) fail('MANAGER_STATUS_CHANGE_NOT_ALLOWED', 403);
  if (target.rows[0].is_active === payload.isActive) fail('ACCOUNT_STATUS_UNCHANGED', 409);

  if (payload.isActive) {
    if (!target.rows[0].staff_id) fail('USER_STAFF_LINK_REQUIRED', 409);
    const staff = await client.query(
      'SELECT status FROM dr.staff_members WHERE id = $1::uuid FOR SHARE',
      [target.rows[0].staff_id],
    );
    if (staff.rowCount !== 1 || staff.rows[0].status !== 'active') fail('STAFF_NOT_ACTIVE', 409);
  }

  const updated = await client.query(
    'UPDATE dr.users SET is_active = $2, auth_version = auth_version + 1, ' +
    'updated_at = clock_timestamp() WHERE user_id = $1::uuid ' +
    'RETURNING user_id::text AS user_id, is_active, auth_version',
    [userId, payload.isActive],
  );
  if (updated.rowCount !== 1) throw new CommandAuthorizationError('USER_STATUS_UPDATE_FAILED', 500);

  const revoked = await client.query(
    "UPDATE dr.user_sessions SET revoked_at = clock_timestamp(), " +
    "revoke_reason = 'account_status_changed' " +
    'WHERE user_id = $1::uuid AND revoked_at IS NULL RETURNING session_id',
    [userId],
  );

  return {
    result: {
      entityId: userId,
      isActive: updated.rows[0].is_active,
      authVersion: updated.rows[0].auth_version,
      revokedSessionCount: revoked.rowCount,
    },
    auditDetails: {
      reason,
      wasActive: target.rows[0].is_active,
      isActive: updated.rows[0].is_active,
      revokedAllSessions: true,
      revokedSessionCount: revoked.rowCount,
    },
  };
}

async function changeUserRoleLabel({ client, payload }) {
  requireObject(payload);
  requireExactKeys(payload, ['userId', 'roleLabel', 'reason']);
  const userId = normalizeUserId(payload.userId);
  const roleLabel = cleanText(payload.roleLabel, { min: 1, max: 80, code: 'INVALID_ROLE_LABEL' });
  const reason = normalizeReason(payload.reason);

  const target = await client.query(
    'SELECT user_id::text AS user_id, role_label FROM dr.users WHERE user_id = $1::uuid FOR UPDATE',
    [userId],
  );
  if (target.rowCount !== 1) fail('USER_NOT_FOUND', 404);
  if (target.rows[0].role_label === roleLabel) fail('ROLE_LABEL_UNCHANGED', 409);

  const updated = await client.query(
    'UPDATE dr.users SET role_label = $2, updated_at = clock_timestamp() ' +
    'WHERE user_id = $1::uuid RETURNING user_id::text AS user_id, role_label',
    [userId, roleLabel],
  );
  if (updated.rowCount !== 1) throw new CommandAuthorizationError('ROLE_LABEL_UPDATE_FAILED', 500);

  return {
    result: { entityId: userId, roleLabel: updated.rows[0].role_label },
    auditDetails: {
      reason,
      previousRoleLabel: target.rows[0].role_label,
      newRoleLabel: updated.rows[0].role_label,
      effectivePermissionsChanged: false,
    },
  };
}

export function registerUserAccountLifecycleCommands(registry) {
  if (!(registry instanceof Map)) throw new TypeError('A command registry is required.');
  const definitions = [
    ['user.account.create', createUserAccount, 15_000],
    ['user.account.status.change', changeUserAccountStatus, 8_000],
    ['user.role.label.change', changeUserRoleLabel, 8_000],
  ];
  for (const [permissionId, operation, maxExecutionMs] of definitions) {
    if (registry.has(permissionId)) throw new TypeError('Duplicate user account lifecycle command: ' + permissionId);
    registry.set(permissionId, Object.freeze({
      permissionId,
      entityType: 'user',
      resource: 'user_account',
      maxExecutionMs,
      assertScope: async ({ actor }) => actor?.isManager === true,
      operation,
    }));
  }
  return registry;
}
