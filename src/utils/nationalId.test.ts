import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidIranianNationalId, toEnglishDigits } from './jalali';

test('accepts a valid Iranian national ID', () => {
  assert.equal(isValidIranianNationalId('1234567891'), true);
});

test('rejects an incorrect checksum and repeated digits', () => {
  assert.equal(isValidIranianNationalId('1234567890'), false);
  assert.equal(isValidIranianNationalId('1111111111'), false);
});

test('normalizes Persian digits before checksum validation', () => {
  assert.equal(isValidIranianNationalId(toEnglishDigits('۱۲۳۴۵۶۷۸۹۱')), true);
});

test('rejects values with the wrong length or non-digit characters', () => {
  assert.equal(isValidIranianNationalId('123456789'), false);
  assert.equal(isValidIranianNationalId('12345678a1'), false);
});
