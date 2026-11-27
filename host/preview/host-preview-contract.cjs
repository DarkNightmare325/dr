const { createHash, createPublicKey } = require('node:crypto');
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_CREATE_FIELDS = new Set([
  'firstName', 'lastName', 'nationalId', 'fatherName', 'birthDateJalali',
  'gender', 'phone', 'mobile', 'address', 'organizationName', 'job',
  'education', 'maritalStatus', 'acquaintance', 'referrer',
  'imagingHandedToReception', 'notes',
]);

function errorWithCode(code) {
  const error = new TypeError(code);
  error.code = code;
  return error;
}

function normalizeSearch(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.length > 80 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw errorWithCode('INVALID_SEARCH');
  }
  return value.trim();
}

function validateCreateRequest(idempotencyKey, payload) {
  if (typeof idempotencyKey !== 'string' || !UUID_PATTERN.test(idempotencyKey)) {
    throw errorWithCode('INVALID_IDEMPOTENCY_KEY');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || Object.getPrototypeOf(payload) !== Object.prototype) {
    throw errorWithCode('INVALID_PATIENT_PAYLOAD');
  }
  for (const key of Object.keys(payload)) {
    if (!ALLOWED_CREATE_FIELDS.has(key)) throw errorWithCode('UNEXPECTED_PATIENT_FIELD');
  }

  const limits = {
    firstName: 120, lastName: 120, nationalId: 32, fatherName: 120,
    birthDateJalali: 24, gender: 12, phone: 40, mobile: 40, address: 1500,
    organizationName: 160, job: 160, education: 120, maritalStatus: 80,
    acquaintance: 200, referrer: 200, notes: 4000,
  };
  for (const [field, maxLength] of Object.entries(limits)) {
    if (payload[field] !== undefined && payload[field] !== null
      && (typeof payload[field] !== 'string' || payload[field].length > maxLength)) {
      throw errorWithCode('INVALID_' + field.replace(/[A-Z]/g, (letter) => '_' + letter).toUpperCase());
    }
  }
  if (typeof payload.firstName !== 'string' || !payload.firstName.trim()
    || typeof payload.lastName !== 'string' || !payload.lastName.trim()
    || typeof payload.nationalId !== 'string' || !payload.nationalId.trim()) {
    throw errorWithCode('REQUIRED_PATIENT_FIELDS_MISSING');
  }
  if (payload.imagingHandedToReception !== undefined
    && typeof payload.imagingHandedToReception !== 'boolean') {
    throw errorWithCode('INVALID_IMAGING_HANDOFF');
  }
  return Object.freeze({
    idempotencyKey,
    payload: Object.freeze({ ...payload }),
  });
}


function validateEnrollmentRequest(value) {
  const expected = ['deviceName','fingerprintSha256','publicKeyPem','version'];
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.getPrototypeOf(value) !== Object.prototype
    || Object.keys(value).sort().join(',') !== expected.join(',')
    || value.version !== 1
    || typeof value.deviceName !== 'string'
    || value.deviceName.trim().length < 2 || value.deviceName.trim().length > 120
    || /[\u0000-\u001f\u007f]/.test(value.deviceName)
    || typeof value.publicKeyPem !== 'string' || value.publicKeyPem.length < 80 || value.publicKeyPem.length > 16_384
    || typeof value.fingerprintSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.fingerprintSha256)) {
    throw errorWithCode('INVALID_ENROLLMENT_REQUEST');
  }
  let key;
  try { key = createPublicKey(value.publicKeyPem); } catch { throw errorWithCode('INVALID_ENROLLMENT_REQUEST'); }
  if (key.asymmetricKeyType !== 'ed25519') throw errorWithCode('INVALID_ENROLLMENT_REQUEST');
  const fingerprint = createHash('sha256').update(key.export({ type: 'spki', format: 'der' })).digest('hex');
  if (fingerprint !== value.fingerprintSha256) throw errorWithCode('ENROLLMENT_FINGERPRINT_MISMATCH');
  return Object.freeze({ ...value, deviceName: value.deviceName.trim() });
}

function validateEnrollmentChallenge(value) {
  const expected = ['challenge','challengeId','deviceName','devicePublicKeyFingerprint','expiresAt','version'];
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.getPrototypeOf(value) !== Object.prototype
    || Object.keys(value).sort().join(',') !== expected.join(',')
    || value.version !== 1
    || typeof value.challengeId !== 'string' || !UUID_PATTERN.test(value.challengeId)
    || typeof value.challenge !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value.challenge)
    || typeof value.deviceName !== 'string' || value.deviceName.trim().length < 2 || value.deviceName.length > 120
    || typeof value.devicePublicKeyFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(value.devicePublicKeyFingerprint)
    || typeof value.expiresAt !== 'string' || !Number.isFinite(Date.parse(value.expiresAt))
    || Date.parse(value.expiresAt) <= Date.now()) {
    throw errorWithCode('INVALID_ENROLLMENT_CHALLENGE');
  }
  return Object.freeze({ ...value });
}

module.exports = { normalizeSearch, validateCreateRequest, validateEnrollmentRequest, validateEnrollmentChallenge };
