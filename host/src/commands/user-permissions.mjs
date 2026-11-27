import { CommandAuthorizationError } from '../security/command-authorization.mjs';
import { acquireUserPermissionSetExclusiveTransactionLock } from '../security/permission-set-lock.mjs';

const COMMAND_ID = 'user.permissions.edit';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PERMISSION_ID_PATTERN = /^[a-z][a-z0-9_]*(?:[.][a-z0-9_]+)*$/;
const MAX_PERMISSION_COUNT = 256;
const MAX_SCOPE_IDS = 500;
const MAX_BIGINT = 9_223_372_036_854_775_807n;
const SCOPE_TYPES = Object.freeze([
  { key: 'patient', table: 'dr.user_patient_scope_grants', column: 'patient_id' },
  { key: 'doctor', table: 'dr.user_doctor_scope_grants', column: 'doctor_staff_id' },
  { key: 'insurer', table: 'dr.user_insurer_scope_grants', column: 'insurer_id' },
  { key: 'staff', table: 'dr.user_staff_scope_grants', column: 'staff_id' },
]);

function invalid(code) { throw new CommandAuthorizationError(code, 400); }
function containsControlCharacters(value) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}
function normalizeIds(value, field, pattern, limit) {
  if (!Array.isArray(value) || value.length > limit) invalid('INVALID_' + field);
  const seen = new Set();
  for (const id of value) {
    if (typeof id !== 'string' || !pattern.test(id) || seen.has(id)) invalid('INVALID_' + field);
    seen.add(id);
  }
  return value.map((id) => id.toLowerCase());
}
function normalizeVersion(value, code) {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(value)
    || BigInt(value) > MAX_BIGINT) invalid(code);
  return value;
}
function normalizeScopeChanges(payload) {
  const changes = {};
  let count = 0;
  for (const { key } of SCOPE_TYPES) {
    const grantKey = 'grant' + key[0].toUpperCase() + key.slice(1) + 'Ids';
    const revokeKey = 'revoke' + key[0].toUpperCase() + key.slice(1) + 'Ids';
    const grants = normalizeIds(payload[grantKey] === undefined ? [] : payload[grantKey], grantKey.toUpperCase(), UUID_PATTERN, MAX_SCOPE_IDS);
    const revokes = normalizeIds(payload[revokeKey] === undefined ? [] : payload[revokeKey], revokeKey.toUpperCase(), UUID_PATTERN, MAX_SCOPE_IDS);
    if (grants.some((id) => revokes.includes(id))) invalid('OVERLAPPING_RESOURCE_SCOPE_CHANGE');
    changes[key] = { grants, revokes };
    count += grants.length + revokes.length;
  }
  if (count > MAX_SCOPE_IDS) invalid('TOO_MANY_RESOURCE_SCOPE_CHANGES');
  const expectedScopeVersion = payload.expectedScopeVersion === undefined
    ? null : normalizeVersion(payload.expectedScopeVersion, 'INVALID_EXPECTED_SCOPE_VERSION');
  if (count > 0 && expectedScopeVersion === null) invalid('EXPECTED_SCOPE_VERSION_REQUIRED');
  if (count === 0 && expectedScopeVersion !== null) invalid('UNEXPECTED_SCOPE_VERSION');
  return { changes, expectedScopeVersion, count };
}
export function normalizePermissionEditPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || Object.getPrototypeOf(payload) !== Object.prototype) invalid('PERMISSION_EDIT_OBJECT_REQUIRED');
  const allowed = [
    'targetUserId', 'expectedGrantVersion', 'grantPermissionIds', 'revokePermissionIds',
    'expectedScopeVersion', 'grantPatientIds', 'revokePatientIds',
    'grantDoctorIds', 'revokeDoctorIds', 'grantInsurerIds', 'revokeInsurerIds', 'grantStaffIds', 'revokeStaffIds', 'reason',
  ];
  for (const key of Object.keys(payload)) if (!allowed.includes(key)) invalid('UNEXPECTED_PERMISSION_EDIT_FIELD');
  if (typeof payload.targetUserId !== 'string' || !UUID_PATTERN.test(payload.targetUserId)) invalid('INVALID_TARGET_USER_ID');
  const expectedGrantVersion = normalizeVersion(payload.expectedGrantVersion, 'INVALID_EXPECTED_GRANT_VERSION');
  const grantPermissionIds = normalizeIds(payload.grantPermissionIds === undefined ? [] : payload.grantPermissionIds, 'GRANT_PERMISSION_IDS', PERMISSION_ID_PATTERN, MAX_PERMISSION_COUNT);
  const revokePermissionIds = normalizeIds(payload.revokePermissionIds === undefined ? [] : payload.revokePermissionIds, 'REVOKE_PERMISSION_IDS', PERMISSION_ID_PATTERN, MAX_PERMISSION_COUNT);
  if (grantPermissionIds.length + revokePermissionIds.length > MAX_PERMISSION_COUNT) invalid('TOO_MANY_PERMISSION_CHANGES');
  if (grantPermissionIds.some((id) => revokePermissionIds.includes(id))) invalid('OVERLAPPING_PERMISSION_CHANGE');
  const scope = normalizeScopeChanges(payload);
  if (grantPermissionIds.length + revokePermissionIds.length + scope.count === 0) invalid('EMPTY_PERMISSION_CHANGE');
  if (typeof payload.reason !== 'string') invalid('PERMISSION_CHANGE_REASON_REQUIRED');
  const reason = payload.reason.normalize('NFC').trim();
  if (reason.length < 8 || reason.length > 600 || containsControlCharacters(reason)) invalid('INVALID_PERMISSION_CHANGE_REASON');
  return Object.freeze({
    targetUserId: payload.targetUserId.toLowerCase(), expectedGrantVersion,
    grantPermissionIds, revokePermissionIds, scopeChanges: scope.changes,
    expectedScopeVersion: scope.expectedScopeVersion, scopeChangeCount: scope.count, reason,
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
  await acquireUserPermissionSetExclusiveTransactionLock(client, value.targetUserId);

  const before = await client.query(
    'SELECT grant_set_version::text AS grant_version FROM dr.user_permission_set_versions WHERE user_id = $1::uuid',
    [value.targetUserId],
  );
  if (before.rowCount !== 1) throw new CommandAuthorizationError('PERMISSION_SET_STATE_MISSING', 500);
  const currentVersion = before.rows[0].grant_version;
  if (currentVersion !== value.expectedGrantVersion) throw new CommandAuthorizationError('PERMISSION_SET_VERSION_CONFLICT', 409);

  let scopeVersionBefore = null;
  if (value.scopeChangeCount > 0) {
    const scopeVersion = await client.query(
      'SELECT scope_set_version::text AS scope_version FROM dr.user_resource_scope_set_versions WHERE user_id = $1::uuid',
      [value.targetUserId],
    );
    if (scopeVersion.rowCount !== 1) throw new CommandAuthorizationError('RESOURCE_SCOPE_STATE_MISSING', 500);
    scopeVersionBefore = scopeVersion.rows[0].scope_version;
    if (scopeVersionBefore !== value.expectedScopeVersion) throw new CommandAuthorizationError('RESOURCE_SCOPE_VERSION_CONFLICT', 409);
  }

  const requestedIds = [...value.grantPermissionIds, ...value.revokePermissionIds];
  const catalogue = await client.query(
    'SELECT permission_id, assignable FROM dr.permission_catalogue WHERE permission_id = ANY($1::text[]) ORDER BY permission_id',
    [requestedIds],
  );
  if (catalogue.rowCount !== requestedIds.length) throw new CommandAuthorizationError('UNKNOWN_PERMISSION_ID', 400);
  const assignableById = new Map(catalogue.rows.map((row) => [row.permission_id, row.assignable === true]));
  if (value.grantPermissionIds.some((permissionId) => assignableById.get(permissionId) !== true)) {
    throw new CommandAuthorizationError('PERMISSION_NOT_ASSIGNABLE', 403);
  }

  let granted = { rows: [] }, revoked = { rows: [] };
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

  const scopeGranted = {}, scopeRevoked = {};
  for (const scopeType of SCOPE_TYPES) {
    const change = value.scopeChanges[scopeType.key];
    let inserted = { rows: [] }, deleted = { rows: [] };
    if (change.grants.length > 0) {
      inserted = await client.query(
        'INSERT INTO ' + scopeType.table + ' (user_id, ' + scopeType.column + ', granted_by_user_id, reason) ' +
        'SELECT $1::uuid, requested.scope_id, $3::uuid, $4::text ' +
        'FROM unnest($2::uuid[]) AS requested(scope_id) ' +
        'ON CONFLICT (user_id, ' + scopeType.column + ') DO NOTHING RETURNING ' + scopeType.column + '::text AS scope_id',
        [value.targetUserId, change.grants, actor.userId, value.reason],
      );
    }
    if (change.revokes.length > 0) {
      deleted = await client.query(
        'DELETE FROM ' + scopeType.table + ' WHERE user_id = $1::uuid AND ' + scopeType.column +
        ' = ANY($2::uuid[]) RETURNING ' + scopeType.column + '::text AS scope_id',
        [value.targetUserId, change.revokes],
      );
    }
    scopeGranted[scopeType.key] = inserted.rows.map((row) => row.scope_id).sort();
    scopeRevoked[scopeType.key] = deleted.rows.map((row) => row.scope_id).sort();
  }

  const grantedPermissionIds = granted.rows.map((row) => row.permission_id).sort();
  const revokedPermissionIds = revoked.rows.map((row) => row.permission_id).sort();
  const anyScopeChanged = Object.values(scopeGranted).some((ids) => ids.length > 0)
    || Object.values(scopeRevoked).some((ids) => ids.length > 0);
  if (grantedPermissionIds.length + revokedPermissionIds.length === 0 && !anyScopeChanged) {
    throw new CommandAuthorizationError('PERMISSION_SET_UNCHANGED', 409);
  }

  const after = await client.query(
    'SELECT grant_set_version::text AS grant_version FROM dr.user_permission_set_versions WHERE user_id = $1::uuid',
    [value.targetUserId],
  );
  if (after.rowCount !== 1) throw new CommandAuthorizationError('PERMISSION_SET_STATE_MISSING', 500);

  let scopeVersionAfter = null;
  if (value.scopeChangeCount > 0) {
    const scopeAfter = await client.query(
      'SELECT scope_set_version::text AS scope_version FROM dr.user_resource_scope_set_versions WHERE user_id = $1::uuid',
      [value.targetUserId],
    );
    if (scopeAfter.rowCount !== 1) throw new CommandAuthorizationError('RESOURCE_SCOPE_STATE_MISSING', 500);
    scopeVersionAfter = scopeAfter.rows[0].scope_version;
  }

  return {
    result: {
      entityId: value.targetUserId,
      grantVersion: after.rows[0].grant_version,
      grantedPermissionIds,
      revokedPermissionIds,
      ...(scopeVersionAfter === null ? {} : { scopeVersion: scopeVersionAfter }),
      ...(anyScopeChanged ? { grantedResourceScopeIds: scopeGranted, revokedResourceScopeIds: scopeRevoked } : {}),
    },
    auditDetails: {
      reason: value.reason,
      grantVersionBefore: currentVersion,
      grantVersionAfter: after.rows[0].grant_version,
      grantedPermissionIds,
      revokedPermissionIds,
      ...(scopeVersionBefore === null ? {} : {
        scopeSetVersionBefore: scopeVersionBefore,
        scopeSetVersionAfter: scopeVersionAfter,
        grantedResourceScopeIds: scopeGranted,
        revokedResourceScopeIds: scopeRevoked,
      }),
    },
  };
}

export function registerUserPermissionEditCommand(registry) {
  if (!(registry instanceof Map) || registry.has(COMMAND_ID)) throw new TypeError('A command registry without user-permission edit is required.');
  registry.set(COMMAND_ID, Object.freeze({
    permissionId: COMMAND_ID, entityType: 'user', resource: 'user_permission_set',
    maxExecutionMs: 10000,
    assertScope: async ({ actor }) => actor?.isManager === true,
    operation: editUserPermissions,
  }));
  return registry;
}
