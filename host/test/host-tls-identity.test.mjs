import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { X509Certificate } from 'node:crypto';
import https from 'node:https';
import { createHostServer } from '../src/host-server.mjs';
import { createHostTrustBundle, createPinnedHttpsAgent } from '../src/security/host-trust.mjs';
import {
  assertHostTlsCertificateName,
  defaultHostTlsIdentityFilePath,
  loadHostTlsIdentity,
  provisionHostTlsIdentity,
} from '../src/security/host-tls-identity.mjs';

const testCertificatePem = await readFile(new URL('./fixtures/host-test-cert.pem', import.meta.url), 'utf8');

test('Host TLS identity rejects a configured LAN name missing from certificate SAN', () => {
  const certificate = new X509Certificate(testCertificatePem);
  assert.equal(assertHostTlsCertificateName(certificate, '127.0.0.1'), true);
  assert.throws(
    () => assertHostTlsCertificateName(certificate, 'clinic-host.lan'),
    /does not cover the configured server name/,
  );
  assert.throws(
    () => assertHostTlsCertificateName(certificate, 'clinic-host.lan:48321'),
    /valid server name/,
  );
});

test('default Host TLS identity path is under the local application data directory', () => {
  const actual = defaultHostTlsIdentityFilePath({
    LOCALAPPDATA: 'C:\\Users\\ClinicUser\\AppData\\Local',
  });
  assert.equal(
    actual,
    path.join('C:\\Users\\ClinicUser\\AppData\\Local', 'DR Clinic', 'Host', 'host-tls-identity.json'),
  );
});

test('Host TLS identity provisioning refuses to run outside Windows', async () => {
  await assert.rejects(
    () => provisionHostTlsIdentity({
      filePath: path.join(os.tmpdir(), 'dr-host-tls-non-windows', 'identity.json'),
      platform: 'linux',
    }),
    /Windows only/,
  );
});

test('Windows Host TLS identity uses DPAPI LocalMachine and refuses overwrite', {
  skip: process.platform !== 'win32' ? 'Requires Windows certificate store and DPAPI LocalMachine' : false,
}, async () => {
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'dr-host-tls-test-'));
  const identityPath = path.join(temporaryRoot, 'Host', 'host-tls-identity.json');
  try {
    const provisioned = await provisionHostTlsIdentity({
      filePath: identityPath,
      dnsNames: ['localhost', '127.0.0.1'],
    });
    assert.equal(provisioned.filePath, identityPath);
    assert.deepEqual(provisioned.dnsNames, ['localhost', '127.0.0.1', '::1']);
    assert.match(provisioned.certificateSha256, /^[a-f0-9]{64}$/);
    assert.match(provisioned.spkiPin, /^sha256\/[A-Za-z0-9+/]{43}=$/);

    const serialized = await readFile(identityPath, 'utf8');
    assert.equal(serialized.includes('BEGIN PRIVATE KEY'), false);
    assert.equal(serialized.includes('BEGIN ENCRYPTED PRIVATE KEY'), false);
    const record = JSON.parse(serialized);
    assert.deepEqual(Object.keys(record).sort(), [
      'certificatePem', 'certificateSha256', 'createdAt', 'protectedPfx', 'spkiPin', 'version',
    ]);
    const certificate = new X509Certificate(record.certificatePem);
    assert.ok(certificate.checkHost('localhost'));
    assert.ok(certificate.checkIP('127.0.0.1'));
    assert.ok(certificate.checkIP('::1'));

    const loaded = await loadHostTlsIdentity({ filePath: identityPath });
    assert.ok(Buffer.isBuffer(loaded.pfx));
    assert.ok(loaded.pfx.length > 1024);
    assert.equal(loaded.certificateSha256, provisioned.certificateSha256);
    assert.equal(loaded.spkiPin, provisioned.spkiPin);

    const trustBundle = createHostTrustBundle({
      certificatePem: loaded.certificatePem,
      serverName: '127.0.0.1',
    });
    const pinnedAgent = createPinnedHttpsAgent(trustBundle);
    const server = createHostServer({
      pool: { query: async () => ({ rows: [{ ready: 1 }] }) },
      tlsOptions: loaded,
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    try {
      const response = await new Promise((resolve, reject) => {
        const request = https.get(
          `https://127.0.0.1:${server.address().port}/health/live`,
          { agent: pinnedAgent },
          (incoming) => {
            const chunks = [];
            incoming.on('data', (chunk) => chunks.push(chunk));
            incoming.on('end', () => resolve({
              statusCode: incoming.statusCode,
              headers: incoming.headers,
              body: Buffer.concat(chunks).toString('utf8'),
            }));
          },
        );
        request.once('error', reject);
      });
      assert.equal(response.statusCode, 200);
      assert.equal(response.headers['strict-transport-security'], 'max-age=31536000');
      assert.deepEqual(JSON.parse(response.body), {
        status: 'ok', service: 'dr-clinic-host-poc', apiVersion: 1,
      });
    } finally {
      pinnedAgent.destroy();
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }

    await assert.rejects(
      () => provisionHostTlsIdentity({ filePath: identityPath }),
      /already exists/,
    );
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
});
