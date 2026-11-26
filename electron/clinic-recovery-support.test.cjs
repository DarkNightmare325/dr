'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createSupportRecoveryRequest, getSupportRecoveryChallengeId, revokePendingSupportRecoveryRequest, canonicalSupportRecoveryPayload, verifySupportRecoveryToken } =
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

const {
  CLINIC_RECOVERY_SUPPORT_PUBLIC_KEY,
  assertManagerRecoverySigningKeyMatches,
} = require('./clinic-recovery-support-public-key.cjs');
const { SUPPORT_PUBLIC_KEY: DEVICE_UNLOCK_PUBLIC_KEY } = require('./device-security.cjs');
const fs = require('node:fs');
const path = require('node:path');

test('manager-password recovery uses a dedicated public key, separate from device unlock', () => {
  const managerDer = CLINIC_RECOVERY_SUPPORT_PUBLIC_KEY.export({ type: 'spki', format: 'der' });
  const deviceDer = crypto.createPublicKey(DEVICE_UNLOCK_PUBLIC_KEY).export({ type: 'spki', format: 'der' });
  assert.notDeepEqual(managerDer, deviceDer);

  const mainSource = fs.readFileSync(path.join(__dirname, 'main.cjs'), 'utf8');
  assert.match(mainSource, /publicKey:\s*CLINIC_RECOVERY_SUPPORT_PUBLIC_KEY/);
  assert.doesNotMatch(mainSource, /publicKey:\s*SUPPORT_PUBLIC_KEY/);
});

test('manager-recovery signer rejects private keys that do not match the pinned public key', () => {
  const matching = crypto.generateKeyPairSync('ed25519');
  const different = crypto.generateKeyPairSync('ed25519');
  assert.equal(assertManagerRecoverySigningKeyMatches(matching.privateKey, matching.publicKey), true);
  assert.throws(
    () => assertManagerRecoverySigningKeyMatches(matching.privateKey, different.publicKey),
    /با کلید عمومی مورداعتماد نسخه برنامه مطابقت ندارد/
  );
  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  assert.throws(
    () => assertManagerRecoverySigningKeyMatches(rsa.privateKey, rsa.publicKey),
    /باید از نوع Ed25519 باشد/
  );
});
 
test('extracts the challenge id for revocation even after its request has expired', () => {
  const request = { ...makeRequest(), expiresAt: now - 1 };
  assert.equal(getSupportRecoveryChallengeId(request), request.challengeId);
  assert.throws(() => getSupportRecoveryChallengeId({ ...request, purpose: 'device-unlock' }), /برای ابطال معتبر نیست/);
  assert.throws(() => getSupportRecoveryChallengeId({ ...request, challengeId: '../bad' }), /برای ابطال معتبر نیست/);
});

test('pending support challenge revocation is idempotent after an interrupted cleanup', async () => {
  const request = { ...makeRequest(), expiresAt: now - 1 };
  const consumed = [];
  let consumeCalls = 0, removeCalls = 0;
  const dependencies = {
    readConsumedChallenges: async () => [...consumed],
    consumeChallenge: async id => { consumeCalls += 1; consumed.push(id); },
    removePendingRequest: async () => { removeCalls += 1; },
  };
  assert.equal(await revokePendingSupportRecoveryRequest(request, dependencies), request.challengeId);
  assert.equal(await revokePendingSupportRecoveryRequest(request, dependencies), request.challengeId);
  assert.equal(consumeCalls, 1);
  assert.equal(removeCalls, 2);
});

test('pending support challenge remains when consumption fails', async () => {
  const request = makeRequest();
  let removed = false;
  await assert.rejects(() => revokePendingSupportRecoveryRequest(request, {
    readConsumedChallenges: async () => [],
    consumeChallenge: async () => { throw new Error('ledger unavailable'); },
    removePendingRequest: async () => { removed = true; },
  }), /ledger unavailable/);
  assert.equal(removed, false);
});

test('direct manager recovery revokes support authorization before backup and serializes recovery mutations', () => {
  const mainSource = fs.readFileSync(path.join(__dirname, 'main.cjs'), 'utf8');
  const directStart = mainSource.indexOf("ipcMain.handle('clinic-auth:recover-manager-password',");
  const directEnd = mainSource.indexOf("ipcMain.handle('clinic-auth:create-user',", directStart);
  assert.ok(directStart >= 0 && directEnd > directStart);
  const directHandler = mainSource.slice(directStart, directEnd);
  const revokeIndex = directHandler.indexOf('revokePendingSupportRecoveryRequest(pendingRequest');
  const backupIndex = directHandler.indexOf("reason: 'manager-password-recovery'");
  assert.ok(revokeIndex >= 0 && backupIndex > revokeIndex);
  assert.match(directHandler, /supportRecoveryInProgress = true;[\\s\\S]*finally \\{[\\s\\S]*supportRecoveryInProgress = false;/);
  assert.match(mainSource, /clinic-auth:start-recovery-code-rotation'[\\s\\S]*?if \\(supportRecoveryInProgress\\)/);
  assert.match(mainSource, /clinic-auth:recover-manager-password-with-support'[\\s\\S]*?if \\(clinicRecoveryRotationInProgress\\)/);
});
