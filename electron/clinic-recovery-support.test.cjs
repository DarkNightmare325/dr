'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createSupportRecoveryRequest, canonicalSupportRecoveryPayload, verifySupportRecoveryToken } =
  require('./clinic-recovery-support.cjs');
const now = 1_800_000_000_000;
function signed(request, overrides, privateKey) {
  const payload = {
    version: 1, purpose: 'clinic-manager-password-recovery', challengeId: request.challengeId,
    clinicId: request.clinicId, envelopeRevision: request.envelopeRevision,
    deviceFingerprint: request.deviceFingerprint, issuedAt: now + 1000,
    expiresAt: now + 10 * 60 * 1000, ...overrides,
  };
  return { payload, signature: crypto.sign(null, Buffer.from(canonicalSupportRecoveryPayload(payload)), privateKey).toString('base64') };
}
function makeRequest() {
  return createSupportRecoveryRequest({
    clinicId: 'c2bd5e40-9b12-4c22-9f0f-52af9a815fd1',
    envelopeRevision: 3, deviceFingerprint: 'a'.repeat(64), now,
  });
}
test('creates a clinic/device/revision-bound support request with bounded lifetime', () => {
  const request = makeRequest();
  assert.equal(request.purpose, 'clinic-manager-password-recovery');
  assert.equal(request.challengeId.length, 64);
  assert.equal(request.expiresAt - request.createdAt, 24 * 60 * 60 * 1000);
});
test('verifies a valid Ed25519 one-time support authorization', () => {
  const pair = crypto.generateKeyPairSync('ed25519'), request = makeRequest();
  const token = signed(request, {}, pair.privateKey);
  assert.deepEqual(verifySupportRecoveryToken({ token, request, publicKey: pair.publicKey, now: now + 2000 }), {
    challengeId: request.challengeId, clinicId: request.clinicId,
    envelopeRevision: request.envelopeRevision, deviceFingerprint: request.deviceFingerprint,
  });
});
test('rejects different clinic, challenge, revision or device fields', () => {
  const pair = crypto.generateKeyPairSync('ed25519'), request = makeRequest();
  for (const override of [
    { clinicId: 'b2bd5e40-9b12-4c22-9f0f-52af9a815fd1' },
    { challengeId: 'b'.repeat(64) }, { envelopeRevision: 4 }, { deviceFingerprint: 'b'.repeat(64) },
  ]) {
    assert.throws(() => verifySupportRecoveryToken({
      token: signed(request, override, pair.privateKey), request, publicKey: pair.publicKey, now: now + 2000,
    }), /این مجوز/);
  }
});
test('rejects expired requests/tokens, excessive token lifetime and wrong purpose', () => {
  const pair = crypto.generateKeyPairSync('ed25519'), request = makeRequest();
  const token = signed(request, {}, pair.privateKey);
  assert.throws(() => verifySupportRecoveryToken({
    token, request, publicKey: pair.publicKey, now: request.expiresAt + 1,
  }), /منقضی/);
  assert.throws(() => verifySupportRecoveryToken({
    token: signed(request, { expiresAt: now + 90 * 60 * 1000 }, pair.privateKey),
    request, publicKey: pair.publicKey, now: now + 2000,
  }), /این مجوز/);
  assert.throws(() => verifySupportRecoveryToken({
    token: signed(request, { purpose: 'device-unlock' }, pair.privateKey),
    request, publicKey: pair.publicKey, now: now + 2000,
  }), /این مجوز/);
});
test('rejects tampered signatures and tokens signed by another key', () => {
  const pair = crypto.generateKeyPairSync('ed25519'), other = crypto.generateKeyPairSync('ed25519'), request = makeRequest();
  const valid = signed(request, {}, pair.privateKey);
  assert.throws(() => verifySupportRecoveryToken({
    token: { ...valid, signature: crypto.sign(null, Buffer.from('tampered'), pair.privateKey).toString('base64') },
    request, publicKey: pair.publicKey, now: now + 2000,
  }), /امضای/);
  assert.throws(() => verifySupportRecoveryToken({
    token: signed(request, {}, other.privateKey), request, publicKey: pair.publicKey, now: now + 2000,
  }), /امضای/);
});
