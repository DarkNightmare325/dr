import { CommandAuthorizationError } from '../security/command-authorization.mjs';
import { acquireUserPermissionSetExclusiveTransactionLock } from '../security/permission-set-lock.mjs';

const COMMAND_ID = 'user.permissions.edit';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PERMISSION_ID_PATTERN = /^[a-z][a-z0-9_]*(?:[.][a-z0-9_]+)*$/;
const MAX_PERMISSION_COUNT = 162;
const MAX_BIGINT = 9_223_372_036_854_775_807n;

function invalid(code) {
  throw new CommandAuthorizationError(code, 400);
}

function containsControlCharacters(value) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function normalizePermissionIds(value, field) {
  if (!Array.isArray(value) || value.length > MAX_PERMISSION_COUNT) invalid('INVALID_' + field);
  const seen = new Set();
  for (const permissionId of value) {
    if (typeof permissionId !== 'string' || permissionId.length > 160
      || !PERMISSION_ID_PATTERN.test(permissionId) || seen.has(permissionId)) invalid('INVALID_' + field);
    seen.add(permissionId);
  }
  return value.slice();
}

export function normalizePermissionEditPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || Object.getPrototypeOf(payload) !== Object.prototype) invalid('PERMISSION_EDIT_OBJECT_REQUIRED');
  const allowed = ['targetUserId', 'expectedGrantVersion', 'grantPermissionIds', 'revokePermissionIds', 'reason'];
  for (const key of Object.keys(payload)) if (!allowed.includes(key)) invalid('UNEXPECTED_PERMISSION_EDIT_FIELD');
  if (typeof payload.targetUserId !== 'string' || !UUID_PATTERN.test(payload.targetUserId)) invalid('INVALID_TARGET_USER_ID');
  if (typeof payload.expectedGrantVersion !== 'string'
    || !/^(0|[1-9][0-9]{0,18})$/.test(payload.expectedGrantVersion)
    || BigInt(payload.expectedGrantVersion) > MAX_BIGINT) invalid('INVALID_EXPECTED_GRANT_VERSION');

  const grantPermissionIds = normalizePermissionIds(
    payload.grantPermissionIds === undefined ? [] : payload.grantPermissionIds, 'GRANT_PERMISSION_IDS',
  );
  const revokePermissionIds = normalizePermissionIds(
    payload.revokePermissionIds === undefined ? [] : payload.revokePermissionIds, 'REVOKE_PERMISSION_IDS',
  );
  if (grantPermissionIds.length + revokePermissionIds.length > MAX_PERMISSION_COUNT) invalid('TOO_MANY_PERMISSION_CHANGES');
  if (grantPermissionIds.length === 0 && revokePermissionIds.length === 0) invalid('EMPTY_PERMISSION_CHANGE');
  const grantSet = new Set(grantPermissionIds);
  if (revokePermissionIds.some((permissionId) => grantSet.has(permissionId))) invalid('OVERLAPPING_PERMISSION_CHANGE');
  if (typeof payload.reason !== 'string') invalid('PERMISSION_CHANGE_REASON_REQUIRED');
  const reason = payload.reason.normalize('NFC').trim();
  if (reason.length < 8 || reason.length > 600 || containsControlCharacters(reason)) invalid('INVALID_PERMISSION_CHANGE_REASON');

  return Object.freeze({
    targetUserId: payload.targetUserId.toLowerCase(),
    expectedGrantVersion: payload.expectedGrantVersion,
    grantPermissionIds,
    revokePermissionIds,
    reason,
  });
}

async function editUserPermissions({ client, actor, payload }) {
  const value = normalizePermissionEditPayload(payload);
  const target = await client.query(
    'SELECT user_id::text AS user_id, is_manager FROM dr.users WHERE user_id = $1::uuid FOR UPDATE',
    [value.targetUserId],
  );
  if (target.rowCount !== 1) throw new CommandAuthorizationError('USER_NOT_FOUND', 404);
  if (target.rows[0].is_manager === true) throw new CommandAuthorizationError('MANAGER_GRANTS_ARE_IMPLICIT', 409);

  // Lock order is target user row -> exclusive permission-set lock -> version/catalogue/grant rows.
  await acquireUserPermissionSetExclusiveTransactionLock(client, value.targetUserId);
  const before = await client.query(
    'SELECT grant_set_version::text AS grant_version FROM dr.user_permission_set_versions WHERE user_id = $1::uuid',
    [value.targetUserId],
  );
  if (before.rowCount !== 1) throw new CommandAuthorizationError('PERMISSION_SET_STATE_MISSING', 500);
  const currentVersion = before.rows[0].grant_version;
  if (currentVersion !== value.expectedGrantVersion) {
    throw new CommandAuthorizationError('PERMISSION_SET_VERSION_CONFLICT', 409);
  }

  const requestedIds = [...value.grantPermissionIds, ...value.revokePermissionIds];
  const catalogue = await client.query(
    'SELECT permission_id, assignable FROM dr.permission_catalogue WHERE permission_id = ANY($1::text[]) ORDER BY permission_id',
    [requestedIds],
  );
  if (catalogue.rowCount !== requestedIds.length) throw new CommandAuthorizationError('UNKNOWN_PERMISSION_ID', 400);
  if (catalogue.rows.some((row) => row.assignable !== true)) {
    throw new CommandAuthorizationError('PERMISSION_NOT_ASSIGNABLE', 403);
  }

  let granted = { rows: [] };
  let revoked = { rows: [] };
  if (value.grantPermissionIds.length > 0) {
    granted = await client.query(
      'INSERT INTO dr.user_permission_grants (user_id, permission_id, granted_by_user_id) ' +
      'SELECT $1::uuid, requested.permission_id, $3::uuid FROM unnest($2::text[]) AS requested(permission_id) ' +
      'ON CONFLICT (user_id, permission_id) DO NOTHING RETURNING permission_id',
      [value.targetUserId, value.grantPermissionIds, actor.userId],
    );
  }
  if (value.revokePermissionIds.length > 0) {
    revoked = await client.query(
      'DELETE FROM dr.user_permission_grants WHERE user_id = $1::uuid AND permission_id = ANY($2::text[]) RETURNING permission_id',
      [value.targetUserId, value.revokePermissionIds],
    );
  }

  const grantedPermissionIds = granted.rows.map((row) => row.permission_id).sort();
  const revokedPermissionIds = revoked.rows.map((row) => row.permission_id).sort();
  if (grantedPermissionIds.length + revokedPermissionIds.length === 0) {
    throw new CommandAuthorizationError('PERMISSION_SET_UNCHANGED', 409);
  }

  const after = await client.query(
    'SELECT grant_set_version::text AS grant_version FROM dr.user_permission_set_versions WHERE user_id = $1::uuid',
    [value.targetUserId],
  );
  if (after.rowCount !== 1) throw new CommandAuthorizationError('PERMISSION_SET_STATE_MISSING', 500);

  // The executor stores this metadata in its single transaction-scoped audit event.
  // It strips auditDetails from the public response and from the idempotency snapshot.
  return {
    result: {
      entityId: value.targetUserId,
      grantVersion: after.rows[0].grant_version,
      grantedPermissionIds,
      revokedPermissionIds,
    },
    auditDetails: {
      reason: value.reason,
      grantVersionBefore: currentVersion,
      grantVersionAfter: after.rows[0].grant_version,
      grantedPermissionIds,
      revokedPermissionIds,
    },
  };
}

export function registerUserPermissionEditCommand(registry) {
  if (!(registry instanceof Map) || registry.has(COMMAND_ID)) {
    throw new TypeError('A command registry without user-permission edit is required.');
  }
  registry.set(COMMAND_ID, Object.freeze({
    permissionId: COMMAND_ID,
    entityType: 'user',
    resource: 'user_permission_set',
    maxExecutionMs: 8000,
    assertScope: async ({ actor }) => actor?.isManager === true,
    operation: editUserPermissions,
  }));
  return registry;
}
