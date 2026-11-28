import { createHash } from 'node:crypto';
import { verifyDeviceRequest } from './security/identity-crypto.mjs';
import { executeAuthorizedQuery, QueryAuthorizationError } from './security/query-authorization.mjs';
import { CommandAuthorizationError, executeAuthorizedCommand } from './security/command-authorization.mjs';
import {
  authenticateUserSession,
  completeDeviceEnrollment,
  IdentityError,
  issueDeviceAuthenticationChallenge,
  issueDeviceEnrollmentChallenge,
  loginWithPassword,
  revokeDevice,
  revokeUserSession,
} from './security/identity-store.mjs';

const MAX_REQUEST_BODY_BYTES = 24 * 1024;
const DEVICE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BEARER_PATTERN = /^Bearer ([A-Za-z0-9_-]{43})$/;
const DEVICE_NONCE_PATTERN = /^[A-Za-z0-9_-]{22}$/;
const DEVICE_REQUEST_CLOCK_SKEW_MS = 60_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const COMMAND_PATTERN = /^[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*$/;

const ROUTES = new Map([
  ['/api/v1/auth/device-challenge', { method: 'POST', key: 'deviceChallenge' }],
  ['/api/v1/auth/login', { method: 'POST', key: 'login' }],
  ['/api/v1/auth/session', { method: 'GET', key: 'session' }],
  ['/api/v1/auth/logout', { method: 'POST', key: 'logout' }],
  ['/api/v1/devices/enrollment-challenges', { method: 'POST', key: 'enrollmentChallenge' }],
  ['/api/v1/devices/enroll', { method: 'POST', key: 'completeEnrollment' }],
]);

class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

function writeJson(response, status, body, extraHeaders = {}) {
  if (response.destroyed || response.writableEnded) return;
  const payload = Buffer.from(JSON.stringify(body), 'utf8');
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': payload.byteLength,
    'cache-control': 'no-store, max-age=0',
    pragma: 'no-cache',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
    'cross-origin-resource-policy': 'same-origin',
    ...extraHeaders,
  });
  response.end(payload);
}

function methodNotAllowed(response, allowedMethod) {
  writeJson(response, 405, { error: 'METHOD_NOT_ALLOWED' }, { allow: allowedMethod });
}

async function readRequestBodyBytes(request) {
  const declaredLength = request.headers['content-length'];
  if (declaredLength !== undefined) {
    if (!/^\d+$/.test(String(declaredLength))) {
      request.resume();
      throw new HttpError(400, 'INVALID_CONTENT_LENGTH');
    }
    if (Number(declaredLength) > MAX_REQUEST_BODY_BYTES) {
      request.resume();
      throw new HttpError(413, 'REQUEST_TOO_LARGE');
    }
  }

  const encoding = request.headers['content-encoding'];
  if (encoding && encoding.toLowerCase() !== 'identity') {
    request.resume();
    throw new HttpError(415, 'UNSUPPORTED_CONTENT_ENCODING');
  }

  const chunks = [];
  let size = 0;
  let tooLarge = false;
  for await (const chunk of request) {
    const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += value.byteLength;
    if (size > MAX_REQUEST_BODY_BYTES) {
      tooLarge = true;
      continue;
    }
    chunks.push(value);
  }
  if (tooLarge) throw new HttpError(413, 'REQUEST_TOO_LARGE');
  const bytes = size === 0 ? Buffer.alloc(0) : Buffer.concat(chunks, size);
  request.rawBody = bytes;
  if (size > 0) {
    const contentType = String(request.headers['content-type'] || '');
    if (!/^application\/json(?:\s*;\s*charset\s*=\s*["']?utf-8["']?)?$/i.test(contentType)) {
      throw new HttpError(415, 'JSON_REQUIRED');
    }
  }
  return bytes;
}

async function readJsonBody(request) {
  const bytes = await readRequestBodyBytes(request);
  if (bytes.byteLength === 0) return {};
  let parsed;
  try {
    const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    parsed = JSON.parse(source);
  } catch {
    throw new HttpError(400, 'INVALID_JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, 'JSON_OBJECT_REQUIRED');
  }
  return parsed;
}

async function verifySignedDeviceRequest(pool, request, pathname) {
  const deviceId = requireDeviceId(request);
  const timestampText = request.headers['x-dr-device-timestamp'];
  const nonce = request.headers['x-dr-device-nonce'];
  const signature = request.headers['x-dr-device-signature'];
  if (typeof timestampText !== 'string' || !/^\d{13}$/.test(timestampText)
    || typeof nonce !== 'string' || !DEVICE_NONCE_PATTERN.test(nonce)
    || typeof signature !== 'string') {
    throw new HttpError(401, 'DEVICE_PROOF_REQUIRED');
  }
  const timestamp = Number(timestampText);
  if (!Number.isSafeInteger(timestamp) || Math.abs(Date.now() - timestamp) > DEVICE_REQUEST_CLOCK_SKEW_MS) {
    throw new HttpError(401, 'DEVICE_PROOF_REQUIRED');
  }

  const device = await pool.query(
    "SELECT device_public_key_pem FROM dr.devices WHERE device_id = $1 AND status = 'active'",
    [deviceId],
  );
  if (device.rowCount !== 1 || !verifyDeviceRequest(device.rows[0].device_public_key_pem, {
    deviceId,
    method: request.method,
    path: pathname,
    timestamp: timestampText,
    nonce,
    body: request.rawBody || Buffer.alloc(0),
  }, signature)) {
    throw new HttpError(401, 'DEVICE_PROOF_REQUIRED');
  }

  const nonceHash = createHash('sha256').update(nonce, 'utf8').digest('hex');
  const consumed = await pool.query(
    'SELECT dr.consume_device_request_nonce($1, $2, $3::timestamptz) AS accepted',
    [deviceId, nonceHash, new Date(timestamp).toISOString()],
  );
  if (consumed.rows[0]?.accepted !== true) {
    throw new HttpError(401, 'DEVICE_PROOF_REJECTED');
  }
}
function parseCommandEnvelope(requestBodyBytes) {
  if (!Buffer.isBuffer(requestBodyBytes) || requestBodyBytes.byteLength === 0) {
    throw new HttpError(400, 'COMMAND_BODY_REQUIRED');
  }
  let source;
  try {
    source = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(requestBodyBytes));
  } catch {
    throw new HttpError(400, 'INVALID_COMMAND_BODY');
  }
  if (!source || typeof source !== 'object' || Array.isArray(source)
    || Object.getPrototypeOf(source) !== Object.prototype) {
    throw new HttpError(400, 'COMMAND_OBJECT_REQUIRED');
  }
  for (const key of Object.keys(source)) {
    if (!['version', 'idempotencyKey', 'payload'].includes(key)) {
      throw new HttpError(400, 'UNEXPECTED_COMMAND_FIELD');
    }
  }
  if (source.version !== 1) throw new HttpError(400, 'UNSUPPORTED_COMMAND_VERSION');
  if (typeof source.idempotencyKey !== 'string' || !UUID_PATTERN.test(source.idempotencyKey)) {
    throw new HttpError(400, 'INVALID_IDEMPOTENCY_KEY');
  }
  if (!source.payload || typeof source.payload !== 'object' || Array.isArray(source.payload)
    || Object.getPrototypeOf(source.payload) !== Object.prototype) {
    throw new HttpError(400, 'COMMAND_PAYLOAD_OBJECT_REQUIRED');
  }
  return Object.freeze({ idempotencyKey: source.idempotencyKey, payload: source.payload });
}

function assertAllowedKeys(value, allowedKeys) {
  for (const key of Object.keys(value)) {
    if (!allowedKeys.includes(key)) throw new HttpError(400, 'UNEXPECTED_FIELD');
  }
}

function requireDeviceId(request) {
  const deviceId = request.headers['x-dr-device-id'];
  if (typeof deviceId !== 'string' || !DEVICE_ID_PATTERN.test(deviceId)) {
    throw new HttpError(400, 'DEVICE_ID_REQUIRED');
  }
  return deviceId;
}

function readBearerToken(request) {
  const authorization = request.headers.authorization;
  if (typeof authorization !== 'string') return null;
  return BEARER_PATTERN.exec(authorization)?.[1] || null;
}

async function requireSession(pool, request) {
  const accessToken = readBearerToken(request);
  const deviceId = requireDeviceId(request);
  if (!accessToken) throw new HttpError(401, 'AUTHENTICATION_REQUIRED');
  const session = await authenticateUserSession(pool, { accessToken, deviceId });
  if (!session) throw new HttpError(401, 'AUTHENTICATION_REQUIRED');
  return { accessToken, session };
}

function mapIdentityError(error) {
  if (error instanceof HttpError) return { status: error.status, code: error.code };
  if (error instanceof QueryAuthorizationError) return { status: error.status, code: error.code };
  if (error instanceof CommandAuthorizationError) return { status: error.status, code: error.code };
  if (error instanceof IdentityError) {
    const statusByCode = {
      INVALID_INPUT: 400,
      INVALID_DEVICE_KEY: 400,
      INVALID_CHALLENGE: 401,
      INVALID_PROOF: 401,
      CHALLENGE_UNAVAILABLE: 409,
      DEVICE_KEY_ALREADY_REGISTERED: 409,
      MANAGER_REQUIRED: 403,
    };
    return { status: statusByCode[error.code] || 400, code: error.code };
  }
  return { status: 500, code: 'INTERNAL_ERROR' };
}

export function createIdentityApi({ pool, queries = new Map(), commands = new Map(), onError = () => {} } = {}) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL-compatible pool is required for the identity API.');
  }

  if (!(queries instanceof Map)) throw new TypeError('Host query registry must be a Map.');
  const queryRegistry = new Map();
  for (const [queryId, definition] of queries) {
    if (typeof queryId !== 'string' || !/^[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*$/.test(queryId)
      || !definition || definition.permissionId !== queryId
      || typeof definition.query !== 'function' || typeof definition.assertScope !== 'function') {
      throw new TypeError('Host query registry entries must use an exact query/permission ID and trusted handlers.');
    }
    queryRegistry.set(queryId, Object.freeze({ ...definition }));
  }

  if (!(commands instanceof Map)) throw new TypeError('Host command registry must be a Map.');
  const commandRegistry = new Map();
  for (const [commandId, definition] of commands) {
    if (typeof commandId !== 'string' || !COMMAND_PATTERN.test(commandId)
      || !definition || definition.permissionId !== commandId
      || typeof definition.operation !== 'function' || typeof definition.assertScope !== 'function'
      || typeof definition.entityType !== 'string' || !/^[a-z][a-z0-9_]*$/.test(definition.entityType)) {
      throw new TypeError('Host command registry entries must use an exact command/permission ID and trusted handlers.');
    }
    commandRegistry.set(commandId, Object.freeze({ ...definition }));
  }

  return Object.freeze({
    async handle(request, response) {
      let pathname;
      try {
        const parsedUrl = new URL(request.url || '/', 'http://127.0.0.1');
        if (parsedUrl.search || parsedUrl.hash) throw new Error('Query and fragment are not supported.');
        pathname = parsedUrl.pathname;
      } catch {
        writeJson(response, 400, { error: 'BAD_REQUEST' });
        return true;
      }

      let route = ROUTES.get(pathname);
      if (!route) {
        const revokeMatch = pathname.match(/^\/api\/v1\/devices\/([0-9a-f-]{36})\/revoke$/i);
        if (revokeMatch && DEVICE_ID_PATTERN.test(revokeMatch[1])) {
          route = { method: 'POST', key: 'revokeDevice', deviceId: revokeMatch[1] };
        }
      }
      if (!route) {
        const queryMatch = pathname.match(/^\/api\/v1\/queries\/([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*)$/);
        if (queryMatch) route = { method: 'POST', key: 'query', queryId: queryMatch[1] };
      }
      if (!route) {
        const commandMatch = pathname.match(/^\/api\/v1\/commands\/([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*)$/);
        if (commandMatch) route = { method: 'POST', key: 'command', commandId: commandMatch[1] };
      }
      if (!route) return false;
      if (route.key === 'query' && !queryRegistry.has(route.queryId)) {
        writeJson(response, 404, { error: 'NOT_FOUND' });
        return true;
      }
      if (route.key === 'command' && !commandRegistry.has(route.commandId)) {
        writeJson(response, 404, { error: 'NOT_FOUND' });
        return true;
      }
      if (request.method !== route.method) {
        methodNotAllowed(response, route.method);
        return true;
      }

      try {
        const signedEnvelopeRoute = route.key === 'query' || route.key === 'command';
        const requestBodyBytes = signedEnvelopeRoute ? await readRequestBodyBytes(request) : null;
        const body = signedEnvelopeRoute ? {} : await readJsonBody(request);
        // Completing an approved one-time enrollment challenge is the sole route
        // for a not-yet-enrolled device; its Ed25519 challenge proof is its trust.
        if (route.key !== 'completeEnrollment') {
          await verifySignedDeviceRequest(pool, request, pathname);
        }
        switch (route.key) {
          case 'deviceChallenge': {
            assertAllowedKeys(body, []);
            const deviceId = requireDeviceId(request);
            const result = await issueDeviceAuthenticationChallenge(pool, { deviceId });
            if (!result) throw new HttpError(401, 'DEVICE_UNAVAILABLE');
            writeJson(response, 200, result);
            return true;
          }
          case 'login': {
            const deviceId = requireDeviceId(request);
            assertAllowedKeys(body, ['username', 'password', 'challenge', 'signature']);
            const result = await loginWithPassword(pool, { ...body, deviceId });
            if (!result) throw new HttpError(401, 'AUTHENTICATION_FAILED');
            writeJson(response, 200, result);
            return true;
          }
          case 'session': {
            const { session } = await requireSession(pool, request);
            writeJson(response, 200, {
              sessionId: session.sessionId,
              userId: session.userId,
              deviceId: session.deviceId,
              username: session.username,
              displayName: session.displayName,
              isManager: session.isManager,
              effectivePermissions: session.effectivePermissions,
            });
            return true;
          }
          case 'logout': {
            assertAllowedKeys(body, []);
            const { accessToken, session } = await requireSession(pool, request);
            const revoked = await revokeUserSession(pool, { accessToken, deviceId: session.deviceId });
            if (!revoked) throw new HttpError(401, 'AUTHENTICATION_REQUIRED');
            writeJson(response, 200, { loggedOut: true });
            return true;
          }
          case 'enrollmentChallenge': {
            const { session } = await requireSession(pool, request);
            if (!session.isManager) throw new HttpError(403, 'MANAGER_REQUIRED');
            assertAllowedKeys(body, ['deviceName', 'publicKeyPem']);
            const result = await issueDeviceEnrollmentChallenge(pool, {
              managerUserId: session.userId,
              deviceName: body.deviceName,
              publicKeyPem: body.publicKeyPem,
            });
            writeJson(response, 200, result);
            return true;
          }
          case 'completeEnrollment': {
            assertAllowedKeys(body, ['challenge', 'signature']);
            const result = await completeDeviceEnrollment(pool, body);
            writeJson(response, 201, result);
            return true;
          }
          case 'query': {
            const definition = queryRegistry.get(route.queryId);
            const result = await executeAuthorizedQuery(pool, {
              accessToken: readBearerToken(request),
              deviceId: requireDeviceId(request),
              queryId: route.queryId,
              permissionId: definition.permissionId,
              requestBodyBytes,
              resource: definition.resource,
              scopePayload: envelope.payload,
              assertScope: definition.assertScope,
              query: definition.query,
              maxExecutionMs: definition.maxExecutionMs,
            });
            writeJson(response, 200, result);
            return true;
          }
          case 'command': {
            const envelope = parseCommandEnvelope(requestBodyBytes);
            const definition = commandRegistry.get(route.commandId);
            const result = await executeAuthorizedCommand(pool, {
              accessToken: readBearerToken(request),
              deviceId: requireDeviceId(request),
              commandId: route.commandId,
              permissionId: definition.permissionId,
              idempotencyKey: envelope.idempotencyKey,
              requestBodyBytes,
              entityType: definition.entityType,
              resource: definition.resource,
              assertScope: definition.assertScope,
              maxExecutionMs: definition.maxExecutionMs,
              operation: (context) => definition.operation({ ...context, payload: envelope.payload }),
            });
            writeJson(response, 200, { version: 1, commandId: route.commandId, result });
            return true;
          }
          case 'revokeDevice': {
            const { session } = await requireSession(pool, request);
            if (!session.isManager) throw new HttpError(403, 'MANAGER_REQUIRED');
            assertAllowedKeys(body, ['reason']);
            const revoked = await revokeDevice(pool, {
              managerUserId: session.userId,
              deviceId: route.deviceId,
              reason: body.reason,
            });
            if (!revoked) throw new HttpError(404, 'DEVICE_NOT_FOUND');
            writeJson(response, 200, { revoked: true, deviceId: route.deviceId });
            return true;
          }
          default:
            writeJson(response, 404, { error: 'NOT_FOUND' });
            return true;
        }
      } catch (error) {
        const mapped = mapIdentityError(error);
        if (mapped.status === 500) {
          try { onError(error); } catch { /* Error reporting must not leak into the response. */ }
        }
        writeJson(response, mapped.status, { error: mapped.code });
        return true;
      }
    },
  });
}
