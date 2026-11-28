'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { inspectEnrollmentMaterial } = require('../preview/enrollment-material.cjs');

const DEVICE_ID = '10000000-0000-4000-8000-000000000001';
const FINGERPRINT = 'a'.repeat(64);

async function fixture(t, state = {}) {
  const directory = await fsp.mkdtemp(path.join(os.tmpdir(), 'dr-host-enrollment-'));
  t.after(() => fsp.rm(directory, { recursive: true, force: true }));
  const paths = {
    deviceKeyPath: path.join(directory, 'device-identity.json'),
    trustPath: path.join(directory, 'host-trust.json'),
    pendingKeyPath: path.join(directory, 'device-identity.pending.json'),
    pendingRequestPath: path.join(directory, 'device-enrollment-request.json'),
  };
  if (state.device) await fsp.writeFile(paths.deviceKeyPath, JSON.stringify({ device: true }));
  if (state.trust) await fsp.writeFile(paths.trustPath, JSON.stringify({ trust: true }));
  if (state.pendingKey) await fsp.writeFile(paths.pendingKeyPath, JSON.stringify({ pending: true }));
  if (state.pendingRequest) await fsp.writeFile(paths.pendingRequestPath, JSON.stringify({ version: 1 }));
  const readTrustBundle = async (filePath) => {
    const value = JSON.parse(await fsp.readFile(filePath, 'utf8'));
    if (value.trust !== 'valid') throw Object.assign(new Error('invalid trust'), { code: 'HOST_TRUST_INVALID' });
    return value;
  };
  const loadDeviceKeyPair = async (filePath) => {
    const value = JSON.parse(await fsp.readFile(filePath, 'utf8'));
    if (value.device !== 'valid' && value.pending !== 'valid') {
      throw Object.assign(new Error('invalid key'), { code: 'HOST_DEVICE_IDENTITY_INVALID' });
    }
    return {
      deviceId: DEVICE_ID,
      fingerprintSha256: value.fingerprint || FINGERPRINT,
      publicKeyPem: 'public-key',
      privateKeyPem: 'private-key',
    };
  };
  const validateEnrollmentRequest = (value) => {
    if (!value || value.version !== 1 || typeof value.fingerprintSha256 !== 'string') {
      throw new Error('invalid request');
    }
    return value;
  };
  return {
    paths,
    options: {
      paths,
      existsSync: fs.existsSync,
      readFile: (filePath) => fsp.readFile(filePath, 'utf8'),
      readTrustBundle,
      loadDeviceKeyPair,
      validateEnrollmentRequest,
    },
  };
}

test('verified Host trust and a DPAPI-readable device identity are reported as configured', async (t) => {
  const value = await fixture(t, { device: true, trust: true });
  await fsp.writeFile(value.paths.deviceKeyPath, JSON.stringify({ device: 'valid' }));
  await fsp.writeFile(value.paths.trustPath, JSON.stringify({ trust: 'valid' }));
  const status = await inspectEnrollmentMaterial(value.options);
  assert.equal(status.deviceConfigured, true);
  assert.equal(status.trustConfigured, true);
  assert.equal(status.deviceError, null);
  assert.equal(status.trustError, null);
});

test('an existing but invalid Host trust file is not reported as configured', async (t) => {
  const value = await fixture(t, { trust: true });
  const status = await inspectEnrollmentMaterial(value.options);
  assert.equal(status.trustFilePresent, true);
  assert.equal(status.trustConfigured, false);
  assert.equal(status.trustError, 'HOST_TRUST_INVALID');
});

test('an existing but unreadable device key is distinguished from a missing device key', async (t) => {
  const value = await fixture(t, { device: true });
  const status = await inspectEnrollmentMaterial(value.options);
  assert.equal(status.deviceKeyFilePresent, true);
  assert.equal(status.deviceConfigured, false);
  assert.equal(status.deviceError, 'HOST_DEVICE_IDENTITY_INVALID');
});

test('a pending enrollment is ready only when request and DPAPI key both validate and match', async (t) => {
  const value = await fixture(t, { pendingKey: true, pendingRequest: true });
  await fsp.writeFile(value.paths.pendingKeyPath, JSON.stringify({ pending: 'valid' }));
  await fsp.writeFile(value.paths.pendingRequestPath, JSON.stringify({ version: 1, fingerprintSha256: FINGERPRINT }));
  const status = await inspectEnrollmentMaterial(value.options);
  assert.equal(status.pendingEnrollmentFilesPresent, true);
  assert.equal(status.pendingEnrollmentConfigured, true);
  assert.equal(status.pendingEnrollmentError, null);
});

test('partial or mismatched pending enrollment material is rejected', async (t) => {
  const partial = await fixture(t, { pendingKey: true });
  const partialStatus = await inspectEnrollmentMaterial(partial.options);
  assert.equal(partialStatus.pendingEnrollmentConfigured, false);
  assert.equal(partialStatus.pendingEnrollmentError, 'PENDING_ENROLLMENT_CORRUPT');

  const mismatch = await fixture(t, { pendingKey: true, pendingRequest: true });
  await fsp.writeFile(mismatch.paths.pendingKeyPath, JSON.stringify({ pending: 'valid', fingerprint: 'b'.repeat(64) }));
  await fsp.writeFile(mismatch.paths.pendingRequestPath, JSON.stringify({ version: 1, fingerprintSha256: FINGERPRINT }));
  const mismatchStatus = await inspectEnrollmentMaterial(mismatch.options);
  assert.equal(mismatchStatus.pendingEnrollmentConfigured, false);
  assert.equal(mismatchStatus.pendingEnrollmentError, 'PENDING_DEVICE_KEY_MISMATCH');
});
