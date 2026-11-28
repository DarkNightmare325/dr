import test from 'node:test';
import assert from 'node:assert/strict';
import { createHostServer } from '../src/host-server.mjs';

async function withServer(pool, run, options = {}) {
  const server = createHostServer({ pool, allowPlainHttpForTests: true, ...options });
  let base;
  try {
    // Fetch follows the browser forbidden-port list. Some customized OS
    // ephemeral-port ranges can return one of those ports even for listen(0).
    // Probe once and retry only that condition so the HTTP tests remain portable.
    for (let attempt = 0; attempt < 12; attempt += 1) {
      await new Promise((resolve, reject) => {
        const onError = (error) => reject(error);
        server.once('error', onError);
        server.listen(0, '127.0.0.1', () => {
          server.removeListener('error', onError);
          resolve();
        });
      });
      const address = server.address();
      if (!address || typeof address !== 'object' || !Number.isInteger(address.port)) {
        throw new Error('Test Host did not expose a valid loopback TCP port.');
      }
      base = `http://127.0.0.1:${address.port}`;
      try {
        const probe = await fetch(`${base}/health/live`);
        await probe.arrayBuffer();
        break;
      } catch (error) {
        await new Promise((resolve, reject) => server.close((closeError) => closeError ? reject(closeError) : resolve()));
        const causeMessage = error?.cause?.message || error?.message || '';
        if (!/bad port/i.test(causeMessage) || attempt === 11) throw error;
        base = null;
      }
    }
    if (!base) throw new Error('Could not allocate a Fetch-compatible loopback port for the Host test.');
    await run(base);
  } finally {
    if (server.listening) {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  }
}

test('live health is independent of PostgreSQL availability and leaks no infrastructure details', async () => {
  let queryCalls = 0;
  await withServer({ query: async () => { queryCalls += 1; throw new Error('db secret'); } }, async (base) => {
    const response = await fetch(`${base}/health/live`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      status: 'ok', service: 'dr-clinic-host-poc', apiVersion: 1,
    });
    assert.equal(response.headers.get('cache-control'), 'no-store, max-age=0');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(queryCalls, 0);
  });
});

test('ready health returns 200 only after a successful database probe', async () => {
  let sql;
  await withServer({ query: async (text) => { sql = text; return { rows: [{ ready: 1 }] }; } }, async (base) => {
    const response = await fetch(`${base}/health/ready`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ready' });
    assert.equal(sql, 'SELECT 1 AS ready');
  });
});

test('ready health returns generic 503 on database failure and does not expose the error', async () => {
  let diagnosticCount = 0;
  await withServer(
    { query: async () => { throw new Error('password=must-not-leak'); } },
    async (base) => {
      const response = await fetch(`${base}/health/ready`);
      const body = await response.text();
      assert.equal(response.status, 503);
      assert.equal(body, '{"status":"not_ready"}');
      assert.equal(body.includes('must-not-leak'), false);
    },
    { onReadinessFailure: () => { diagnosticCount += 1; } },
  );
  assert.equal(diagnosticCount, 1);
});

test('Host API and readiness stay closed until startup backfill completes', async () => {
  let startupReady = false;
  let queryCalls = 0;
  await withServer(
    { query: async () => { queryCalls += 1; return { rows: [{ ready: 1 }] }; } },
    async (base) => {
      const live = await fetch(base + '/health/live');
      assert.equal(live.status, 200);

      const readyBeforeBackfill = await fetch(base + '/health/ready');
      assert.equal(readyBeforeBackfill.status, 503);
      assert.deepEqual(await readyBeforeBackfill.json(), { status: 'not_ready' });
      assert.equal(queryCalls, 0);

      const apiBeforeBackfill = await fetch(base + '/api/v1/patients');
      assert.equal(apiBeforeBackfill.status, 503);
      assert.deepEqual(await apiBeforeBackfill.json(), { error: 'HOST_STARTING' });

      startupReady = true;
      const readyAfterBackfill = await fetch(base + '/health/ready');
      assert.equal(readyAfterBackfill.status, 200);
      assert.deepEqual(await readyAfterBackfill.json(), { status: 'ready' });
      assert.equal(queryCalls, 1);
    },
    { isStartupReady: () => startupReady },
  );
});

test('unknown routes and unsupported methods fail closed', async () => {
  await withServer({ query: async () => ({ rows: [{ ready: 1 }] }) }, async (base) => {
    const missing = await fetch(`${base}/patients`);
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { error: 'NOT_FOUND' });

    const method = await fetch(`${base}/health/live`, { method: 'POST' });
    assert.equal(method.status, 405);
    assert.equal(method.headers.get('allow'), 'GET, HEAD');
    assert.deepEqual(await method.json(), { error: 'METHOD_NOT_ALLOWED' });
  });
});

test('refuses a missing PostgreSQL pool, invalid timeouts and accidental plain HTTP', () => {
  assert.throws(() => createHostServer(), /pool with query/);
  assert.throws(
    () => createHostServer({ pool: { query() {} }, readinessTimeoutMs: 10, allowPlainHttpForTests: true }),
    /between 100 and 10000/,
  );
  assert.throws(() => createHostServer({ pool: { query() {} } }), /Plain HTTP is disabled/);
});

test('HEAD health requests return headers without a response body', async () => {
  await withServer({ query: async () => ({ rows: [{ ready: 1 }] }) }, async (base) => {
    const response = await fetch(`${base}/health/live`, { method: 'HEAD' });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-length'), String(Buffer.byteLength(JSON.stringify({
      status: 'ok', service: 'dr-clinic-host-poc', apiVersion: 1,
    }))));
    assert.equal(await response.text(), '');
  });
});
