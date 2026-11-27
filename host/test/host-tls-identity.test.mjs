import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { X509Certificate } from 'node:crypto';
import {
  defaultHostTlsIdentityFilePath,
  loadHostTlsIdentity,
  provisionHostTlsIdentity,
} from '../src/security/host-tls-identity.mjs';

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

    await assert.rejects(
      () => provisionHostTlsIdentity({ filePath: identityPath }),
      /already exists/,
    );
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
});
