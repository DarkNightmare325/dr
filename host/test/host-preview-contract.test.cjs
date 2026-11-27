const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeSearch, validateCreateRequest, validateEnrollmentRequest, validateEnrollmentChallenge } = require('../preview/host-preview-contract.cjs');
const { createHash, generateKeyPairSync } = require('node:crypto');
function testDeviceKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' });
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const fingerprintSha256 = createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('hex');
  return { publicKeyPem, privateKeyPem, fingerprintSha256 };
}

const KEY = '10000000-0000-4000-8000-000000000099';
const PAYLOAD = Object.freeze({
  firstName: ' نرگس ',
  lastName: ' رضایی ',
  nationalId: '۱۲۳۴۵۶۷۸۹۰',
  birthDateJalali: '۱۴۰۵/۰۱/۰۲',
  gender: 'زن',
  mobile: '۰۹۱۲۱۲۳۴۵۶۷',
});


test('Host Preview enrollment request validates Ed25519 public-key fingerprint', () => {
  const keyPair = testDeviceKeyPair();
  const request = validateEnrollmentRequest({
    version: 1,
    deviceName: 'پذیرش ۲',
    publicKeyPem: keyPair.publicKeyPem,
    fingerprintSha256: keyPair.fingerprintSha256,
  });
  assert.equal(request.deviceName, 'پذیرش ۲');
  assert.throws(() => validateEnrollmentRequest({
    version: 1,
    deviceName: 'پذیرش ۲',
    publicKeyPem: keyPair.publicKeyPem,
    fingerprintSha256: '0'.repeat(64),
  }), (error) => error.code === 'ENROLLMENT_FINGERPRINT_MISMATCH');
  assert.throws(() => validateEnrollmentRequest({
    version: 1, deviceName: 'bad\nname', publicKeyPem: keyPair.publicKeyPem,
    fingerprintSha256: keyPair.fingerprintSha256,
  }), (error) => error.code === 'INVALID_ENROLLMENT_REQUEST');
});

test('Host Preview enrollment challenge requires an unexpired, well-shaped one-time token', () => {
  const challenge = validateEnrollmentChallenge({
    version: 1,
    challengeId: '10000000-0000-4000-8000-000000000099',
    challenge: 'A'.repeat(43),
    deviceName: 'پذیرش ۲',
    devicePublicKeyFingerprint: 'a'.repeat(64),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  assert.equal(challenge.version, 1);
  assert.throws(() => validateEnrollmentChallenge({
    ...challenge, expiresAt: new Date(Date.now() - 1000).toISOString(),
  }), (error) => error.code === 'INVALID_ENROLLMENT_CHALLENGE');
});

test('Host Preview trims search terms and permits an empty directory search', () => {
  assert.equal(normalizeSearch('  ۱۲۳۴۵۶  '), '۱۲۳۴۵۶');
  assert.equal(normalizeSearch('  '), '');
  assert.equal(normalizeSearch(undefined), '');
});

test('Host Preview rejects malformed, oversized and control-character search terms', () => {
  assert.throws(() => normalizeSearch(123), (error) => error.code === 'INVALID_SEARCH');
  assert.throws(() => normalizeSearch('x'.repeat(81)), (error) => error.code === 'INVALID_SEARCH');
  assert.throws(() => normalizeSearch('a\nb'), (error) => error.code === 'INVALID_SEARCH');
});

test('Host Preview accepts Persian patient data and preserves idempotency identity', () => {
  const value = validateCreateRequest(KEY, PAYLOAD);
  assert.equal(value.idempotencyKey, KEY);
  assert.equal(value.payload.nationalId, PAYLOAD.nationalId);
  assert.equal(value.payload.firstName, PAYLOAD.firstName);
  assert.equal(Object.isFrozen(value), true);
  assert.equal(Object.isFrozen(value.payload), true);
});

test('Host Preview rejects renderer-controlled server fields and invalid idempotency keys', () => {
  assert.throws(() => validateCreateRequest('not-a-uuid', PAYLOAD),
    (error) => error.code === 'INVALID_IDEMPOTENCY_KEY');
  assert.throws(() => validateCreateRequest(KEY, { ...PAYLOAD, fileNumber: 700 }),
    (error) => error.code === 'UNEXPECTED_PATIENT_FIELD');
  assert.throws(() => validateCreateRequest(KEY, { ...PAYLOAD, createdAtUtc: 'forged' }),
    (error) => error.code === 'UNEXPECTED_PATIENT_FIELD');
});

test('Host Preview validates required names and value types', () => {
  assert.throws(() => validateCreateRequest(KEY, { ...PAYLOAD, firstName: ' ' }),
    (error) => error.code === 'REQUIRED_PATIENT_FIELDS_MISSING');
  assert.throws(() => validateCreateRequest(KEY, { ...PAYLOAD, address: { value: 'x' } }),
    (error) => error.code === 'INVALID_ADDRESS');
});
