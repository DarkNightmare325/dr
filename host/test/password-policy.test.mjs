import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidPasswordLength,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
} from '../src/security/password-policy.mjs';

test('password policy preserves the clinic five-character minimum', () => {
  assert.equal(MIN_PASSWORD_LENGTH, 5);
  assert.equal(isValidPasswordLength('1234'), false);
  assert.equal(isValidPasswordLength('12345'), true);
});

test('password policy counts Unicode code points and rejects blank or oversized values', () => {
  assert.equal(isValidPasswordLength('۱۲۳۴۵'), true);
  assert.equal(isValidPasswordLength('😀😀😀😀😀'), true);
  assert.equal(isValidPasswordLength('     '), false);
  assert.equal(isValidPasswordLength('x'.repeat(MAX_PASSWORD_LENGTH)), true);
  assert.equal(isValidPasswordLength('x'.repeat(MAX_PASSWORD_LENGTH + 1)), false);
  assert.equal(isValidPasswordLength(null), false);
});
