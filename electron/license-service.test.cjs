'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { OfflineLicenseService, signLicenseRequest, LICENSE_PRODUCT, LICENSE_PUBLIC_KEY } = require('./license-service.cjs');
const { SUPPORT_PUBLIC_KEY } = require('./device-security.cjs');

function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'saadat-license-'));
  const licensePath = path.join(directory, 'license.json');
  const pair = crypto.generateKeyPairSync('ed25519');
  let fingerprint = 'a'.repeat(64);
  const service = new OfflineLicenseService({ licensePath, getDeviceFingerprint: () => fingerprint, publicKey: pair.publicKey });
  return { service, pair, directory, licensePath, set fingerprint(value) { fingerprint = value; } };
}

test('vendor license key is separate from the support unlock key', () => {
  assert.notEqual(LICENSE_PUBLIC_KEY, SUPPORT_PUBLIC_KEY);
  assert.equal(crypto.createPublicKey(LICENSE_PUBLIC_KEY).asymmetricKeyType, 'ed25519');
});

test('unlicensed installation exposes a device-bound activation request', () => {
  const f = fixture();
  const status = f.service.getStatus();
  assert.equal(status.licensed, false);
  assert.equal(status.request.product, LICENSE_PRODUCT);
  assert.equal(status.request.deviceFingerprint, 'a'.repeat(64));
  assert.match(status.request.requestId, /^[a-f0-9]{64}$/);
});

test('owner-signed license activates only its requesting device', () => {
  const f = fixture();
  const token = signLicenseRequest(f.service.createRequest(), f.pair.privateKey, 'کلینیک آزمایشی');
  const activated = f.service.activate(token);
  assert.equal(activated.licensed, true);
  assert.equal(f.service.getStatus().licensed, true);
  assert.equal(f.service.getStatus().customerName, 'کلینیک آزمایشی');
  f.fingerprint = 'b'.repeat(64);
  assert.equal(f.service.getStatus().licensed, false);
});

test('license is perpetual and has no expiry check', () => {
  const f = fixture();
  const token = signLicenseRequest(f.service.createRequest(), f.pair.privateKey);
  f.service.activate(token);
  assert.equal(f.service.getStatus().licensed, true);
});

test('rejects forged, altered, wrong-product, and malformed licenses', () => {
  const f = fixture();
  const good = signLicenseRequest(f.service.createRequest(), f.pair.privateKey);
  assert.throws(() => f.service.activate({ ...good, signature: Buffer.alloc(64).toString('base64') }), /امضای مالک/);
  assert.throws(() => f.service.activate({ ...good, payload: { ...good.payload, product: 'other-app' } }), /اطلاعات فایل مجوز/);
  assert.throws(() => f.service.activate({ payload: {}, signature: 'bad' }), /اطلاعات فایل مجوز/);
  assert.equal(f.service.getStatus().licensed, false);
});

test('a copied license cannot activate another fingerprint', () => {
  const f = fixture();
  const token = signLicenseRequest(f.service.createRequest(), f.pair.privateKey);
  f.fingerprint = 'c'.repeat(64);
  assert.throws(() => f.service.activate(token), /دستگاه دیگری/);
});

test('activation overwrites a malformed local license file only after validation', () => {
  const f = fixture();
  fs.writeFileSync(f.licensePath, '{"broken":true}', 'utf8');
  const token = signLicenseRequest(f.service.createRequest(), f.pair.privateKey);
  assert.equal(f.service.activate(token).licensed, true);
  assert.equal(f.service.getStatus().licensed, true);
  fs.rmSync(f.directory, { recursive: true, force: true });
});
