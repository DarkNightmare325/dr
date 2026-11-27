import { createServer } from 'node:http';
import { createIdentityApi } from './identity-api.mjs';

const HEALTH_PATHS = new Set(['/health/live', '/health/ready']);

function writeJson(response, statusCode, body, { headOnly = false } = {}) {
  const payload = Buffer.from(JSON.stringify(body), 'utf8');
  response.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': payload.byteLength,
    'cache-control': 'no-store, max-age=0',
    pragma: 'no-cache',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
    'cross-origin-resource-policy': 'same-origin',
  });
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

export function createHostServer({ pool, readinessTimeoutMs = 1200, onReadinessFailure = () => {}, onIdentityError = () => {} } = {}) {
  if (!pool || typeof pool.query !== 'function') {
    throw new TypeError('A PostgreSQL-compatible pool with query() is required.');
  }
  if (!Number.isSafeInteger(readinessTimeoutMs) || readinessTimeoutMs < 100 || readinessTimeoutMs > 10_000) {
    throw new RangeError('readinessTimeoutMs must be between 100 and 10000.');
  }

  const identityApi = typeof pool.connect === 'function' ? createIdentityApi({ pool, onError: onIdentityError }) : null;
  const server = createServer({ maxHeaderSize: 8 * 1024 }, async (request, response) => {
    let pathname;
    try {
      pathname = new URL(request.url || '/', 'http://127.0.0.1').pathname;
    } catch {
      writeJson(response, 400, { error: 'BAD_REQUEST' }, { headOnly: request.method === 'HEAD' });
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

    const ready = await checkDatabase(pool, readinessTimeoutMs);
    if (!ready) {
      try { onReadinessFailure(); } catch { /* Diagnostics must not alter the health response. */ }
      writeJson(response, 503, { status: 'not_ready' }, { headOnly: request.method === 'HEAD' });
      return;
    }
    writeJson(response, 200, { status: 'ready' }, { headOnly: request.method === 'HEAD' });
  });

  server.requestTimeout = 5_000;
  server.headersTimeout = 6_000;
  server.keepAliveTimeout = 5_000;
  server.maxRequestsPerSocket = 1_000;
  server.on('clientError', (_error, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
  });
  return server;
}
