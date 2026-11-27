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

async function readJsonBody(request) {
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
  if (size === 0) return {};

  const contentType = String(request.headers['content-type'] || '');
  if (!/^application\/json(?:\s*;\s*charset\s*=\s*["']?utf-8["']?)?$/i.test(contentType)) {
    throw new HttpError(415, 'JSON_REQUIRED');
  }

  let parsed;
  try {
    const bytes = Buffer.concat(chunks, size);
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

export function createIdentityApi({ pool, onError = () => {} } = {}) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL-compatible pool is required for the identity API.');
  }

  return Object.freeze({
    async handle(request, response) {
      let pathname;
      try {
        pathname = new URL(request.url || '/', 'http://127.0.0.1').pathname;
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
      if (!route) return false;
      if (request.method !== route.method) {
        methodNotAllowed(response, route.method);
        return true;
      }

      try {
        switch (route.key) {
          case 'deviceChallenge': {
            const body = await readJsonBody(request);
            assertAllowedKeys(body, []);
            const deviceId = requireDeviceId(request);
            const result = await issueDeviceAuthenticationChallenge(pool, { deviceId });
            if (!result) throw new HttpError(401, 'DEVICE_UNAVAILABLE');
            writeJson(response, 200, result);
            return true;
          }
          case 'login': {
            const deviceId = requireDeviceId(request);
            const body = await readJsonBody(request);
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
            });
            return true;
          }
          case 'logout': {
            const body = await readJsonBody(request);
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
            const body = await readJsonBody(request);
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
            const body = await readJsonBody(request);
            assertAllowedKeys(body, ['challenge', 'signature']);
            const result = await completeDeviceEnrollment(pool, body);
            writeJson(response, 201, result);
            return true;
          }
          case 'revokeDevice': {
            const { session } = await requireSession(pool, request);
            if (!session.isManager) throw new HttpError(403, 'MANAGER_REQUIRED');
            const body = await readJsonBody(request);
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
