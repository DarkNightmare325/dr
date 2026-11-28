import test from 'node:test';
import assert from 'node:assert/strict';
import { isTransientPostgresStartupError, retryPostgresStartup } from '../src/postgres-startup-retry.mjs';

test('PostgreSQL startup retries transient connection errors with bounded backoff', async () => {
  let calls = 0;
  const delays = [];
  const retries = [];
  const result = await retryPostgresStartup(async () => {
    calls += 1;
    if (calls < 3) throw Object.assign(new Error('connection refused'), { code: 'ECONNREFUSED' });
    return 'ready';
  }, {
    sleep: async (delayMs) => { delays.push(delayMs); },
    onRetry: (retry) => retries.push(retry),
  });
  assert.equal(result, 'ready');
  assert.equal(calls, 3);
  assert.deepEqual(delays, [1_000, 2_000]);
  assert.deepEqual(retries, [
    { attempt: 1, delayMs: 1_000, errorCode: 'ECONNREFUSED' },
    { attempt: 2, delayMs: 2_000, errorCode: 'ECONNREFUSED' },
  ]);
});

test('PostgreSQL startup recognises wrapped transient errors but rejects permanent failures', async () => {
  const wrapped = new Error('pool connection failed', {
    cause: Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }),
  });
  assert.equal(isTransientPostgresStartupError(wrapped), true);
  assert.equal(isTransientPostgresStartupError(Object.assign(new Error('bad password'), { code: '28P01' })), false);
  let calls = 0;
  await assert.rejects(() => retryPostgresStartup(async () => {
    calls += 1;
    throw Object.assign(new Error('invalid credentials'), { code: '28P01' });
  }, { sleep: async () => { throw new Error('must not sleep'); } }), /invalid credentials/);
  assert.equal(calls, 1);
});

test('PostgreSQL startup retry stops at its configured deadline', async () => {
  let clock = 0;
  let calls = 0;
  const delays = [];
  await assert.rejects(() => retryPostgresStartup(async () => {
    calls += 1;
    throw Object.assign(new Error('connection refused'), { code: 'ECONNREFUSED' });
  }, {
    timeoutMs: 1_200, initialDelayMs: 1_000, maxDelayMs: 5_000,
    now: () => clock,
    sleep: async (delayMs) => { delays.push(delayMs); clock += delayMs; },
  }), (error) => error.code === 'ECONNREFUSED');
  assert.equal(calls, 3);
  assert.deepEqual(delays, [1_000, 200]);
});

test('PostgreSQL startup retry supports cancellation during backoff', async () => {
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(() => retryPostgresStartup(async () => {
    calls += 1;
    throw Object.assign(new Error('connection refused'), { code: 'ECONNREFUSED' });
  }, {
    signal: controller.signal,
    sleep: async () => { controller.abort(new Error('cancelled')); },
  }), /cancelled/);
  assert.equal(calls, 1);
});
