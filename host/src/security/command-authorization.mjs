import { createHash, randomUUID } from 'node:crypto';
import { hashOpaqueToken } from './identity-crypto.mjs';
import { acquireUserPermissionSetSharedTransactionLock } from './permission-set-lock.mjs';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ACCESS_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const COMMAND_PATTERN = /^[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*$/;
const MAX_REQUEST_BYTES = 24 * 1024;
const MAX_RESPONSE_BYTES = 64 * 1024;
const MAX_AUDIT_DETAILS_BYTES = 16 * 1024;

export class CommandAuthorizationError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.name = 'CommandAuthorizationError';
    this.code = code;
    this.status = status;
  }
}

function requireUuid(value, field) {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    throw new CommandAuthorizationError('INVALID_' + field.toUpperCase());
  }
  return value;
}

function validateCommand(value) {
  if (typeof value !== 'string' || value.length < 3 || value.length > 160
    || !COMMAND_PATTERN.test(value)) {
    throw new CommandAuthorizationError('INVALID_COMMAND');
  }
  return value;
}

function serializeSnapshot(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new CommandAuthorizationError('INVALID_COMMAND_RESULT', 500);
  }
  let encoded;
  try {
    encoded = JSON.stringify(value);
  } catch {
    throw new CommandAuthorizationError('INVALID_COMMAND_RESULT', 500);
  }
  if (typeof encoded !== 'string' || Buffer.byteLength(encoded, 'utf8') > MAX_RESPONSE_BYTES) {
    throw new CommandAuthorizationError('COMMAND_RESULT_TOO_LARGE', 500);
  }
  try {
    return JSON.parse(encoded);
  } catch {
    throw new CommandAuthorizationError('INVALID_COMMAND_RESULT', 500);
  }
}

function serializeCommandOutput(value) {
  const wrapped = value && typeof value === 'object' && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype
    && Object.keys(value).sort().join(',') === 'auditDetails,result';
  if (!wrapped) return { snapshot: serializeSnapshot(value), auditDetails: {} };
  const snapshot = serializeSnapshot(value.result);
  const auditDetails = serializeSnapshot(value.auditDetails);
  const detailsBytes = Buffer.byteLength(JSON.stringify(auditDetails), 'utf8');
  if (detailsBytes > MAX_AUDIT_DETAILS_BYTES) {
    throw new CommandAuthorizationError('AUDIT_DETAILS_TOO_LARGE', 500);
  }
  return { snapshot, auditDetails };
}

/**
 * Single transaction boundary for future typed Host business commands.
 * operation and assertScope are trusted server-side functions. Actor identity,
 * Manager status and permission grants are resolved only from PostgreSQL.
 */
export async function executeAuthorizedCommand(pool, input = {}) {
  if (!pool || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool with connect() is required.');
  }
  if (typeof input.operation !== 'function') {
    throw new TypeError('A trusted Host command operation is required.');
  }
  if (typeof input.assertScope !== 'function') {
    throw new TypeError('Every Host command requires an explicit resource-scope evaluator.');
  }

  const accessToken = input.accessToken;
  if (typeof accessToken !== 'string' || !ACCESS_TOKEN_PATTERN.test(accessToken)) {
    throw new CommandAuthorizationError('AUTHENTICATION_REQUIRED', 401);
  }
  const deviceId = requireUuid(input.deviceId, 'device_id');
  const commandId = validateCommand(input.commandId);
  const permissionId = validateCommand(input.permissionId === undefined ? commandId : input.permissionId);
  if (commandId !== permissionId) {
    throw new CommandAuthorizationError('COMMAND_PERMISSION_MISMATCH', 500);
  }
  const idempotencyKey = requireUuid(input.idempotencyKey, 'idempotency_key');
  let requestBodyBytes;
  try {
    requestBodyBytes = input.requestBodyBytes === undefined
      ? Buffer.alloc(0)
      : Buffer.from(input.requestBodyBytes);
  } catch {
    throw new CommandAuthorizationError('INVALID_REQUEST_BODY');
  }
  if (requestBodyBytes.byteLength > MAX_REQUEST_BYTES) {
    throw new CommandAuthorizationError('REQUEST_TOO_LARGE', 413);
  }
  const requestSha256 = createHash('sha256').update(requestBodyBytes).digest('hex');
  const requestId = randomUUID();
  const entityType = input.entityType === undefined ? 'command' : input.entityType;
  if (typeof entityType !== 'string' || entityType.length < 1 || entityType.length > 80
    || !/^[a-z][a-z0-9_]*$/.test(entityType)) {
    throw new CommandAuthorizationError('INVALID_ENTITY_TYPE');
  }
  const maxExecutionMs = input.maxExecutionMs === undefined ? 5000 : input.maxExecutionMs;
  if (!Number.isSafeInteger(maxExecutionMs) || maxExecutionMs < 100 || maxExecutionMs > 10_000) {
    throw new CommandAuthorizationError('INVALID_COMMAND_TIMEOUT');
  }

  const tokenHash = hashOpaqueToken(accessToken);
  const client = await pool.connect();
  let transactionOpen = false;
  try {
    await client.query('BEGIN');
    transactionOpen = true;
    await client.query(
      "SELECT set_config('statement_timeout', $1, true)",
      [maxExecutionMs + 'ms'],
    );

    // Keep the established user -> device -> session lock order.
    const candidate = await client.query(
      'SELECT session_id, user_id FROM dr.user_sessions ' +
      'WHERE access_token_hash = $1 AND device_id = $2',
      [tokenHash, deviceId],
    );
    if (candidate.rowCount !== 1) {
      throw new CommandAuthorizationError('AUTHENTICATION_REQUIRED', 401);
    }

    const userResult = await client.query(
      'SELECT user_id, username, display_name, is_manager, auth_version ' +
      'FROM dr.users WHERE user_id = $1 AND is_active = TRUE FOR UPDATE',
      [candidate.rows[0].user_id],
    );
    if (userResult.rowCount !== 1) {
      throw new CommandAuthorizationError('AUTHENTICATION_REQUIRED', 401);
    }

    const deviceResult = await client.query(
      "SELECT device_id FROM dr.devices WHERE device_id = $1 AND status = 'active' FOR UPDATE",
      [deviceId],
    );
    if (deviceResult.rowCount !== 1) {
      throw new CommandAuthorizationError('AUTHENTICATION_REQUIRED', 401);
    }

    const sessionResult = await client.query(
      'SELECT session_id, user_id, device_id, auth_version_snapshot ' +
      'FROM dr.user_sessions WHERE session_id = $1 AND access_token_hash = $2 ' +
      'AND device_id = $3 AND revoked_at IS NULL AND expires_at > clock_timestamp() FOR UPDATE',
      [candidate.rows[0].session_id, tokenHash, deviceId],
    );
    const user = userResult.rows[0];
    if (sessionResult.rowCount !== 1
      || sessionResult.rows[0].user_id !== user.user_id
      || sessionResult.rows[0].device_id !== deviceId
      || sessionResult.rows[0].auth_version_snapshot !== user.auth_version) {
      throw new CommandAuthorizationError('AUTHENTICATION_REQUIRED', 401);
    }

    // Shared lock spans permission evaluation and the complete mutation. The
    // Manager grant editor takes the matching exclusive lock for its target.
    if (!user.is_manager) {
      await acquireUserPermissionSetSharedTransactionLock(client, user.user_id);
    }

    const permission = await client.query(
      'SELECT assignable FROM dr.permission_catalogue WHERE permission_id = $1',
      [permissionId],
    );
    if (permission.rowCount !== 1) {
      throw new CommandAuthorizationError('UNKNOWN_COMMAND', 400);
    }

    if (!user.is_manager) {
      if (permission.rows[0].assignable !== true) {
        throw new CommandAuthorizationError('PERMISSION_DENIED', 403);
      }
      const grant = await client.query(
        'SELECT 1 FROM dr.user_permission_grants WHERE user_id = $1 AND permission_id = $2 FOR SHARE',
        [user.user_id, permissionId],
      );
      if (grant.rowCount !== 1) {
        throw new CommandAuthorizationError('PERMISSION_DENIED', 403);
      }
    }

    const actor = Object.freeze({
      userId: user.user_id,
      username: user.username,
      displayName: user.display_name,
      isManager: user.is_manager,
      deviceId,
      sessionId: sessionResult.rows[0].session_id,
    });
    const scopeAllowed = await input.assertScope({
      client,
      actor,
      commandId,
      resource: input.resource === undefined ? null : input.resource,
      payload: input.scopePayload === undefined ? null : input.scopePayload,
    });
    if (scopeAllowed !== true) {
      throw new CommandAuthorizationError('RESOURCE_SCOPE_DENIED', 403);
    }

    const lockIdentity = actor.userId + ':' + commandId + ':' + idempotencyKey;
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [lockIdentity],
    );
    const previous = await client.query(
      'SELECT request_sha256, response_snapshot FROM dr.idempotency_records ' +
      'WHERE actor_user_id = $1 AND command_id = $2 AND idempotency_key = $3',
      [actor.userId, commandId, idempotencyKey],
    );
    if (previous.rowCount === 1) {
      if (String(previous.rows[0].request_sha256).trim() !== requestSha256) {
        throw new CommandAuthorizationError('IDEMPOTENCY_KEY_REUSED', 409);
      }
      const snapshot = serializeSnapshot(previous.rows[0].response_snapshot);
      await client.query(
        'UPDATE dr.user_sessions SET last_seen_at = clock_timestamp() WHERE session_id = $1',
        [actor.sessionId],
      );
      await client.query(
        'UPDATE dr.devices SET last_seen_at = clock_timestamp() WHERE device_id = $1',
        [deviceId],
      );
      await client.query('COMMIT');
      transactionOpen = false;
      return snapshot;
    }

    const operationOutput = await input.operation({ client, actor, requestId, commandId });
    const { snapshot, auditDetails } = serializeCommandOutput(operationOutput);
    const entityId = snapshot.entityId === undefined ? null : snapshot.entityId;
    if (entityId !== null && (typeof entityId !== 'string' || !UUID_PATTERN.test(entityId))) {
      throw new CommandAuthorizationError('INVALID_COMMAND_ENTITY_ID', 500);
    }

    await client.query(
      'INSERT INTO dr.audit_events ' +
      '(event_id, actor_user_id, command_id, entity_type, entity_id, request_id, details) ' +
      "VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)",
      [
        randomUUID(),
        actor.userId,
        commandId,
        entityType,
        entityId,
        requestId,
        JSON.stringify({ ...auditDetails, requestId, outcome: 'committed' }),
      ],
    );
    await client.query(
      'INSERT INTO dr.idempotency_records ' +
      '(idempotency_id, actor_user_id, command_id, idempotency_key, request_sha256, response_snapshot) ' +
      'VALUES ($1, $2, $3, $4, $5, $6::jsonb)',
      [randomUUID(), actor.userId, commandId, idempotencyKey, requestSha256, JSON.stringify(snapshot)],
    );
    await client.query(
      'UPDATE dr.user_sessions SET last_seen_at = clock_timestamp() WHERE session_id = $1',
      [actor.sessionId],
    );
    await client.query(
      'UPDATE dr.devices SET last_seen_at = clock_timestamp() WHERE device_id = $1',
      [deviceId],
    );

    await client.query('COMMIT');
    transactionOpen = false;
    return snapshot;
  } catch (error) {
    if (transactionOpen) {
      try { await client.query('ROLLBACK'); } catch { /* Preserve the original failure. */ }
    }
    throw error;
  } finally {
    client.release();
  }
}
