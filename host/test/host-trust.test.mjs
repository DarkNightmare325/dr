import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import https from 'node:https';
import { createHostTrustBundle, createPinnedHttpsAgent, validateHostTrustBundle } from '../src/security/host-trust.mjs';
import { createHostServer } from '../src/host-server.mjs';

const certificatePem = await readFile(new URL('./fixtures/host-test-cert.pem', import.meta.url), 'utf8');
const privateKeyPem = await readFile(new URL('./fixtures/host-test-key.pem', import.meta.url), 'utf8');

function request(url, agent) {
  return new Promise((resolve, reject) => {
    const requestHandle = https.get(url, { agent }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve({
        statusCode: response.statusCode,
        headers: response.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    requestHandle.once('error', reject);
  });
}

test('Host trust bundle is bound to the exact leaf certificate and SPKI pin', () => {
  const bundle = createHostTrustBundle({ certificatePem, serverName: '127.0.0.1' });
  assert.equal(bundle.version, 1);
  assert.match(bundle.certificateSha256, /^[a-f0-9]{64}$/);
  assert.match(bundle.spkiPin, /^sha256\/[A-Za-z0-9+/]{43}=$/);
  assert.equal(validateHostTrustBundle(bundle, { expectedServerName: '127.0.0.1' }).serverName, '127.0.0.1');
  assert.throws(() => validateHostTrustBundle(bundle, { expectedServerName: 'localhost' }), /different server name/);
  assert.throws(() => validateHostTrustBundle({ ...bundle, certificateSha256: '0'.repeat(64) }), /does not match/);
  assert.throws(() => createHostTrustBundle({ certificatePem, serverName: 'wrong.example' }), /does not cover/);
  assert.throws(() => createHostTrustBundle({ certificatePem, serverName: '::1' }), /does not cover/);
  assert.throws(() => createHostTrustBundle({ certificatePem, serverName: 'host.example/path' }), /DNS name or IP address/);
});

test('pinned HTTPS client connects only to the expected Host certificate', async () => {
  const pool = { query: async () => ({ rows: [{ ready: 1 }] }) };
  const server = createHostServer({ pool, tlsOptions: { key: privateKeyPem, cert: certificatePem } });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const bundle = createHostTrustBundle({ certificatePem, serverName: '127.0.0.1' });
  const agent = createPinnedHttpsAgent(bundle);
  try {
    const response = await request('https://127.0.0.1:' + server.address().port + '/health/live', agent);
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['strict-transport-security'], 'max-age=31536000');
    assert.deepEqual(JSON.parse(response.body), { status: 'ok', service: 'dr-clinic-host-poc', apiVersion: 1 });
  } finally {
    agent.destroy();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('pinned HTTPS agent rejects a substituted public-key pin before connecting', () => {
  const bundle = createHostTrustBundle({ certificatePem, serverName: 'localhost' });
  assert.throws(() => createPinnedHttpsAgent({ ...bundle, spkiPin: `sha256/${'A'.repeat(43)}=` }), /does not match/);
});