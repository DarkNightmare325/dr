import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createIdentityApi } from './identity-api.mjs';
import { createCoreQueryRegistry } from './queries/user-directory.mjs';
import { createCoreCommandRegistry } from './commands/registry.mjs';

const HEALTH_PATHS = new Set(['/health/live', '/health/ready']);

function writeJson(response, statusCode, body, { headOnly = false } = {}) {
  const payload = Buffer.from(JSON.stringify(body), 'utf8');
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'content-length': payload.byteLength,
    'cache-control': 'no-store, max-age=0',
    pragma: 'no-cache',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
    'cross-origin-resource-policy': 'same-origin',
  };
  if (response.socket?.encrypted) headers['strict-transport-security'] = 'max-age=31536000';
  response.writeHead(statusCode, headers);
  response.end(headOnly ? undefined : payload);
}

async function checkDatabase(pool, timeoutMs) {
  let timeout;
  try {
    await Promise.race([
      pool.query('SELECT 1 AS ready'),
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('readiness timeout')), timeoutMs);
        timeout.unref?.();
      }),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export function createHostServer({
  pool,
  tlsOptions,
  allowPlainHttpForTests = false,
  readinessTimeoutMs = 1200,
  onReadinessFailure = () => {},
  onIdentityError = () => {},
  isStartupReady = () => true,
} = {}) {
  if (!pool || typeof pool.query !== 'function') {
    throw new TypeError('A PostgreSQL-compatible pool with query() is required.');
  }
  if (typeof isStartupReady !== 'function') {
    throw new TypeError('isStartupReady must be a function.');
  }
  if (!Number.isSafeInteger(readinessTimeoutMs) || readinessTimeoutMs < 100 || readinessTimeoutMs > 10_000) {
    throw new RangeError('readinessTimeoutMs must be between 100 and 10000.');
  }

  const hasProtectedPfx = Buffer.isBuffer(tlsOptions?.pfx)
    && typeof tlsOptions.passphrase === 'string' && tlsOptions.passphrase.length >= 32;
  const hasPemPair = (typeof tlsOptions?.key === 'string' || Buffer.isBuffer(tlsOptions?.key))
    && (typeof tlsOptions?.cert === 'string' || Buffer.isBuffer(tlsOptions?.cert));
  if (tlsOptions !== undefined && tlsOptions !== null && !hasProtectedPfx && !hasPemPair) {
    throw new TypeError('HTTPS Host requires a validated PFX identity or a certificate/private-key pair.');
  }
  if (!tlsOptions && allowPlainHttpForTests !== true) {
    throw new Error('Plain HTTP is disabled. Supply a protected TLS identity; the HTTP-only option is reserved for isolated tests.');
  }

  const identityApi = typeof pool.connect === 'function'
    ? createIdentityApi({
      pool,
      queries: createCoreQueryRegistry(),
      commands: createCoreCommandRegistry(),
      onError: onIdentityError,
    })
    : null;
  const handler = async (request, response) => {
    let pathname;
    try {
      pathname = new URL(request.url || '/', 'http://127.0.0.1').pathname;
    } catch {
      writeJson(response, 400, { error: 'BAD_REQUEST' }, { headOnly: request.method === 'HEAD' });
      return;
    }

    const startupReady = (() => {
      try { return isStartupReady() === true; } catch { return false; }
    })();
    if (!HEALTH_PATHS.has(pathname) && !startupReady) {
      writeJson(response, 503, { error: 'HOST_STARTING' }, { headOnly: request.method === 'HEAD' });
      return;
    }

    if (identityApi && await identityApi.handle(request, response)) return;

    if (!HEALTH_PATHS.has(pathname)) {
      writeJson(response, 404, { error: 'NOT_FOUND' }, { headOnly: request.method === 'HEAD' });
      return;
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.setHeader('allow', 'GET, HEAD');
      writeJson(response, 405, { error: 'METHOD_NOT_ALLOWED' }, { headOnly: request.method === 'HEAD' });
      return;
    }

    if (pathname === '/health/live') {
      writeJson(response, 200, { status: 'ok', service: 'dr-clinic-host-poc', apiVersion: 1 }, { headOnly: request.method === 'HEAD' });
      return;
    }

    if (!startupReady) {
      try { onReadinessFailure(); } catch { /* Diagnostics must not alter the health response. */ }
      writeJson(response, 503, { status: 'not_ready' }, { headOnly: request.method === 'HEAD' });
      return;
    }
    const ready = await checkDatabase(pool, readinessTimeoutMs);
    if (!ready) {
      try { onReadinessFailure(); } catch { /* Diagnostics must not alter the health response. */ }
      writeJson(response, 503, { status: 'not_ready' }, { headOnly: request.method === 'HEAD' });
      return;
    }
    writeJson(response, 200, { status: 'ready' }, { headOnly: request.method === 'HEAD' });
  };

  const server = tlsOptions
    ? createHttpsServer({
      ...(hasProtectedPfx
        ? { pfx: tlsOptions.pfx, passphrase: tlsOptions.passphrase }
        : { key: tlsOptions.key, cert: tlsOptions.cert }),
      minVersion: 'TLSv1.2',
      maxVersion: 'TLSv1.3',
      ALPNProtocols: ['http/1.1'],
      maxHeaderSize: 8 * 1024,
    }, handler)
    : createServer({ maxHeaderSize: 8 * 1024 }, handler);

  server.requestTimeout = 5_000;
  server.headersTimeout = 6_000;
  server.keepAliveTimeout = 5_000;
  server.maxRequestsPerSocket = 1_000;
  server.on('clientError', (_error, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
  });
  return server;
}
