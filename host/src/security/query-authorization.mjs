import { randomUUID } from 'node:crypto';
import { hashOpaqueToken } from './identity-crypto.mjs';
import {
  acquireUserPermissionSetSharedSessionLock,
  permissionSetLockIdentity,
  releaseUserPermissionSetSharedSessionLock,
} from './permission-set-lock.mjs';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ACCESS_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const QUERY_PATTERN = /^[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*$/;
const CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,1024}$/;
const MAX_REQUEST_BYTES = 24 * 1024;
const MAX_RESPONSE_BYTES = 64 * 1024;
const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;

export class QueryAuthorizationError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.name = 'QueryAuthorizationError';
    this.code = code;
    this.status = status;
  }
}

function requireUuid(value, field) {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    throw new QueryAuthorizationError('INVALID_' + field.toUpperCase());
  }
  return value;
}

function validateQueryId(value) {
  if (typeof value !== 'string' || value.length < 3 || value.length > 160
    || !QUERY_PATTERN.test(value)) {
    throw new QueryAuthorizationError('INVALID_QUERY');
  }
  return value;
}

function toRequestBuffer(value) {
  if (value === undefined || value === null) return Buffer.alloc(0);
  try {
    if (Buffer.isBuffer(value) || typeof value === 'string' || value instanceof Uint8Array) {
      return Buffer.from(value);
    }
  } catch {
    // The common typed error below is intentionally returned without the input value.
  }
  throw new QueryAuthorizationError('INVALID_REQUEST_BODY');
}

/**
 * Parse the stable read-query envelope. Query-specific handlers must still
 * validate every field in criteria; renderer data is never executable SQL.
 */
export function parseQueryEnvelope(requestBodyBytes) {
  const bytes = toRequestBuffer(requestBodyBytes);
  if (bytes.byteLength > MAX_REQUEST_BYTES) {
    throw new QueryAuthorizationError('REQUEST_TOO_LARGE', 413);
  }

  let source = {};
  if (bytes.byteLength > 0) {
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      source = JSON.parse(text);
    } catch {
      throw new QueryAuthorizationError('INVALID_QUERY_BODY');
    }
  }

  if (!source || typeof source !== 'object' || Array.isArray(source)
    || Object.getPrototypeOf(source) !== Object.prototype) {
    throw new QueryAuthorizationError('QUERY_OBJECT_REQUIRED');
  }
  for (const key of Object.keys(source)) {
    if (!['version', 'criteria', 'page'].includes(key)) {
      throw new QueryAuthorizationError('UNEXPECTED_QUERY_FIELD');
    }
  }
  if (source.version !== undefined && source.version !== 1) {
    throw new QueryAuthorizationError('UNSUPPORTED_QUERY_VERSION');
  }
  if (source.version === undefined && bytes.byteLength > 0) {
    throw new QueryAuthorizationError('QUERY_VERSION_REQUIRED');
  }

  const criteria = source.criteria === undefined ? {} : source.criteria;
  if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria)
    || Object.getPrototypeOf(criteria) !== Object.prototype) {
    throw new QueryAuthorizationError('QUERY_CRITERIA_OBJECT_REQUIRED');
  }

  const suppliedPage = source.page === undefined ? {} : source.page;
  if (!suppliedPage || typeof suppliedPage !== 'object' || Array.isArray(suppliedPage)
    || Object.getPrototypeOf(suppliedPage) !== Object.prototype) {
    throw new QueryAuthorizationError('INVALID_QUERY_PAGE');
  }
  for (const key of Object.keys(suppliedPage)) {
    if (!['limit', 'cursor'].includes(key)) {
      throw new QueryAuthorizationError('UNEXPECTED_PAGE_FIELD');
    }
  }

  const limit = suppliedPage.limit === undefined ? DEFAULT_PAGE_SIZE : suppliedPage.limit;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
    throw new QueryAuthorizationError('INVALID_PAGE_SIZE');
  }
  const cursor = suppliedPage.cursor === undefined ? null : suppliedPage.cursor;
  if (cursor !== null && (typeof cursor !== 'string' || !CURSOR_PATTERN.test(cursor))) {
    throw new QueryAuthorizationError('INVALID_PAGE_CURSOR');
  }

  return Object.freeze({
    version: 1,
    criteria,
    page: Object.freeze({ limit, cursor }),
  });
}

function serializeQueryResult(value, { queryId, requestId, page }) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new QueryAuthorizationError('INVALID_QUERY_RESULT', 500);
  }
  for (const key of Object.keys(value)) {
    if (!['items', 'nextCursor', 'meta'].includes(key)) {
      throw new QueryAuthorizationError('INVALID_QUERY_RESULT', 500);
    }
  }
  if (!Array.isArray(value.items) || value.items.length > page.limit) {
    throw new QueryAuthorizationError('INVALID_QUERY_PAGE_RESULT', 500);
  }
  for (const item of value.items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)
      || Object.getPrototypeOf(item) !== Object.prototype) {
      throw new QueryAuthorizationError('INVALID_QUERY_ROW', 500);
    }
  }
  const nextCursor = value.nextCursor === undefined ? null : value.nextCursor;
  if (nextCursor !== null && (typeof nextCursor !== 'string' || !CURSOR_PATTERN.test(nextCursor))) {
    throw new QueryAuthorizationError('INVALID_QUERY_CURSOR_RESULT', 500);
  }

  if (value.meta !== undefined && (!value.meta || typeof value.meta !== 'object'
    || Array.isArray(value.meta) || Object.getPrototypeOf(value.meta) !== Object.prototype)) {
    throw new QueryAuthorizationError('INVALID_QUERY_META', 500);
  }
  const response = {
    version: 1,
    queryId,
    requestId,
    items: value.items,
    page: { limit: page.limit, nextCursor },
    ...(value.meta === undefined ? {} : { meta: value.meta }),
  };
  let encoded;
  try {
    encoded = JSON.stringify(response);
  } catch {
    throw new QueryAuthorizationError('INVALID_QUERY_RESULT', 500);
  }
  if (typeof encoded !== 'string' || Buffer.byteLength(encoded, 'utf8') > MAX_RESPONSE_BYTES) {
    throw new QueryAuthorizationError('QUERY_RESULT_TOO_LARGE', 500);
  }
  try {
    return JSON.parse(encoded);
  } catch {
    throw new QueryAuthorizationError('INVALID_QUERY_RESULT', 500);
  }
}

/**
 * Execute a trusted, typed Host read handler under a single authenticated
 * repeatable-read, read-only PostgreSQL transaction. Query and scope handlers
 * are registered by trusted Host code, never chosen by the Renderer.
 */
export async function executeAuthorizedQuery(pool, input = {}) {
  if (!pool || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool with connect() is required.');
  }
  if (typeof input.query !== 'function') {
    throw new TypeError('A trusted Host query handler is required.');
  }
  if (typeof input.assertScope !== 'function') {
    throw new TypeError('Every Host query requires an explicit resource-scope evaluator.');
  }

  const accessToken = input.accessToken;
  if (typeof accessToken !== 'string' || !ACCESS_TOKEN_PATTERN.test(accessToken)) {
    throw new QueryAuthorizationError('AUTHENTICATION_REQUIRED', 401);
  }
  const deviceId = requireUuid(input.deviceId, 'device_id');
  const queryId = validateQueryId(input.queryId);
  const permissionId = validateQueryId(input.permissionId === undefined ? queryId : input.permissionId);
  if (queryId !== permissionId) {
    throw new QueryAuthorizationError('QUERY_PERMISSION_MISMATCH', 500);
  }

  const envelope = parseQueryEnvelope(input.requestBodyBytes);
  const maxExecutionMs = input.maxExecutionMs === undefined ? 5000 : input.maxExecutionMs;
  if (!Number.isSafeInteger(maxExecutionMs) || maxExecutionMs < 100 || maxExecutionMs > 10_000) {
    throw new QueryAuthorizationError('INVALID_QUERY_TIMEOUT');
  }

  const tokenHash = hashOpaqueToken(accessToken);
  const requestId = randomUUID();
  const client = await pool.connect();
  let transactionOpen = false;
  let permissionLockIdentity = null;
  let priorStatementTimeout = null;
  let releaseError = null;
  try {
    // Resolve the account key before the repeatable-read snapshot, then hold a
    // session-level shared lock until the read transaction has completed.
    const timeoutSetting = await client.query(
      "SELECT current_setting('statement_timeout') AS statement_timeout",
    );
    if (timeoutSetting.rowCount !== 1 || typeof timeoutSetting.rows[0].statement_timeout !== 'string') {
      throw new QueryAuthorizationError('DATABASE_TIMEOUT_CONFIGURATION_UNAVAILABLE', 500);
    }
    priorStatementTimeout = timeoutSetting.rows[0].statement_timeout;
    await client.query("SELECT set_config('statement_timeout', $1, false)", [maxExecutionMs + 'ms']);
    const candidateHint = await client.query(
      'SELECT session_id, user_id FROM dr.user_sessions ' +
      'WHERE access_token_hash = $1 AND device_id = $2',
      [tokenHash, deviceId],
    );
    if (candidateHint.rowCount !== 1) {
      throw new QueryAuthorizationError('AUTHENTICATION_REQUIRED', 401);
    }
    permissionLockIdentity = permissionSetLockIdentity(candidateHint.rows[0].user_id);
    await acquireUserPermissionSetSharedSessionLock(client, candidateHint.rows[0].user_id);

    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    transactionOpen = true;
    await client.query(
      "SELECT set_config('statement_timeout', $1, true)",
      [maxExecutionMs + 'ms'],
    );

    const candidate = await client.query(
      'SELECT session_id, user_id FROM dr.user_sessions ' +
      'WHERE access_token_hash = $1 AND device_id = $2',
      [tokenHash, deviceId],
    );
    if (candidate.rowCount !== 1 || candidate.rows[0].user_id !== candidateHint.rows[0].user_id) {
      throw new QueryAuthorizationError('AUTHENTICATION_REQUIRED', 401);
    }

    const userResult = await client.query(
      'SELECT user_id, username, display_name, is_manager, auth_version ' +
      'FROM dr.users WHERE user_id = $1 AND is_active = TRUE',
      [candidate.rows[0].user_id],
    );
    if (userResult.rowCount !== 1) {
      throw new QueryAuthorizationError('AUTHENTICATION_REQUIRED', 401);
    }

    const deviceResult = await client.query(
      "SELECT device_id FROM dr.devices WHERE device_id = $1 AND status = 'active'",
      [deviceId],
    );
    if (deviceResult.rowCount !== 1) {
      throw new QueryAuthorizationError('AUTHENTICATION_REQUIRED', 401);
    }

    const sessionResult = await client.query(
      'SELECT session_id, user_id, device_id, auth_version_snapshot ' +
      'FROM dr.user_sessions WHERE session_id = $1 AND access_token_hash = $2 ' +
      'AND device_id = $3 AND revoked_at IS NULL AND expires_at > clock_timestamp()',
      [candidate.rows[0].session_id, tokenHash, deviceId],
    );
    const user = userResult.rows[0];
    if (sessionResult.rowCount !== 1
      || sessionResult.rows[0].user_id !== user.user_id
      || sessionResult.rows[0].device_id !== deviceId
      || sessionResult.rows[0].auth_version_snapshot !== user.auth_version) {
      throw new QueryAuthorizationError('AUTHENTICATION_REQUIRED', 401);
    }

    const permission = await client.query(
      'SELECT assignable FROM dr.permission_catalogue WHERE permission_id = $1',
      [permissionId],
    );
    if (permission.rowCount !== 1) {
      throw new QueryAuthorizationError('UNKNOWN_QUERY', 400);
    }

    if (!user.is_manager) {
      if (permission.rows[0].assignable !== true) {
        throw new QueryAuthorizationError('PERMISSION_DENIED', 403);
      }
      const grant = await client.query(
        'SELECT 1 FROM dr.user_permission_grants WHERE user_id = $1 AND permission_id = $2',
        [user.user_id, permissionId],
      );
      if (grant.rowCount !== 1) {
        throw new QueryAuthorizationError('PERMISSION_DENIED', 403);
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
      queryId,
      resource: input.resource === undefined ? null : input.resource,
      criteria: envelope.criteria,
    });
    if (scopeAllowed !== true) {
      throw new QueryAuthorizationError('RESOURCE_SCOPE_DENIED', 403);
    }

    const result = await input.query({
      client,
      actor,
      queryId,
      requestId,
      criteria: envelope.criteria,
      page: envelope.page,
    });
    const snapshot = serializeQueryResult(result, { queryId, requestId, page: envelope.page });
    await client.query('COMMIT');
    transactionOpen = false;
    return snapshot;
  } catch (error) {
    if (transactionOpen) {
      try { await client.query('ROLLBACK'); } catch { /* Preserve the original failure. */ }
    }
    throw error;
  } finally {
    if (permissionLockIdentity !== null) {
      try {
        await releaseUserPermissionSetSharedSessionLock(client, permissionLockIdentity);
      } catch (error) {
        // Never return a pooled connection that may still hold a session lock.
        releaseError = error;
      }
    }
    if (priorStatementTimeout !== null) {
      try {
        await client.query("SELECT set_config('statement_timeout', $1, false)", [priorStatementTimeout]);
      } catch (error) {
        releaseError = releaseError || error;
      }
    }
    client.release(releaseError || undefined);
  }
}
