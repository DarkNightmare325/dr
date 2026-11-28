const TRANSIENT_POSTGRES_CODES = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN',
  '57P03', '08000', '08001', '08003', '08004', '08006', '08007',
]);

function collectErrorCodes(error) {
  const codes = [];
  const pending = [error];
  const visited = new Set();
  while (pending.length > 0) {
    const current = pending.shift();
    if (!current || (typeof current !== 'object' && typeof current !== 'function') || visited.has(current)) continue;
    visited.add(current);
    if (typeof current.code === 'string') codes.push(current.code);
    if (current.cause) pending.push(current.cause);
    if (Array.isArray(current.errors)) pending.push(...current.errors);
  }
  return codes;
}

export function isTransientPostgresStartupError(error) {
  return collectErrorCodes(error).some((code) => TRANSIENT_POSTGRES_CODES.has(code));
}

function waitForRetry(delayMs, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason || new Error('PostgreSQL startup retry was cancelled.'));
      return;
    }
    const finish = () => {
      signal?.removeEventListener('abort', abort);
      resolve();
    };
    const abort = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      reject(signal.reason || new Error('PostgreSQL startup retry was cancelled.'));
    };
    const timer = setTimeout(finish, delayMs);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

export async function retryPostgresStartup(operation, {
  timeoutMs = 5 * 60 * 1000,
  initialDelayMs = 1_000,
  maxDelayMs = 5_000,
  sleep = (delayMs, signal) => waitForRetry(delayMs, signal),
  now = () => Date.now(),
  onRetry = () => {},
  signal,
} = {}) {
  if (typeof operation !== 'function') throw new TypeError('A PostgreSQL startup operation is required.');
  for (const [name, value] of Object.entries({ timeoutMs, initialDelayMs, maxDelayMs })) {
    if (!Number.isSafeInteger(value) || value < 1) throw new RangeError(name + ' must be a positive safe integer.');
  }
  if (initialDelayMs > maxDelayMs) throw new RangeError('initialDelayMs cannot exceed maxDelayMs.');
  if (typeof sleep !== 'function' || typeof now !== 'function' || typeof onRetry !== 'function') {
    throw new TypeError('Retry clock, sleep and callback values must be functions.');
  }

  const deadline = now() + timeoutMs;
  let attempt = 0;
  let delayMs = initialDelayMs;
  while (true) {
    if (signal?.aborted) throw signal.reason || new Error('PostgreSQL startup retry was cancelled.');
    try {
      return await operation();
    } catch (error) {
      const remainingMs = deadline - now();
      if (!isTransientPostgresStartupError(error) || remainingMs <= 0 || signal?.aborted) throw error;
      const nextDelayMs = Math.min(delayMs, remainingMs);
      attempt += 1;
      const errorCode = collectErrorCodes(error)[0] || 'TRANSIENT_CONNECTION_ERROR';
      try { onRetry({ attempt, delayMs: nextDelayMs, errorCode }); } catch { /* Logging must not alter retry behavior. */ }
      await sleep(nextDelayMs, signal);
      delayMs = Math.min(delayMs * 2, maxDelayMs);
    }
  }
}
