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

module.exports = { normalizeSearch, validateCreateRequest };
