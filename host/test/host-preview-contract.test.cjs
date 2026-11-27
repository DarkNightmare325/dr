const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeSearch, validateCreateRequest } = require('../preview/host-preview-contract.cjs');

const KEY = '10000000-0000-4000-8000-000000000099';
const PAYLOAD = Object.freeze({
  firstName: ' نرگس ',
  lastName: ' رضایی ',
  nationalId: '۱۲۳۴۵۶۷۸۹۰',
  birthDateJalali: '۱۴۰۵/۰۱/۰۲',
  gender: 'زن',
  mobile: '۰۹۱۲۱۲۳۴۵۶۷',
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
