import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePasswordChange } from './passwordPolicy';
import { CURRENT_PASSWORD_HASH_ITERATIONS, hashPassword, needsPasswordRehash, verifyPassword } from './jalali';

test('requires the current password', () => {
  assert.equal(validatePasswordChange('', 'A-long-password1', 'A-long-password1'), 'ابتدا رمز عبور فعلی را وارد کنید.');
});

test('requires a sufficiently long, different password', () => {
  assert.equal(validatePasswordChange('123456', '1234', '1234'), 'رمز جدید باید حداقل ۵ نویسه داشته باشد.');
  assert.equal(validatePasswordChange('123456', '12345', '12345'), null);
  assert.equal(validatePasswordChange('A-long-password1', 'A-long-password1', 'A-long-password1'), 'رمز جدید باید با رمز فعلی متفاوت باشد.');
});

test('requires matching confirmation and accepts valid changes', () => {
  assert.equal(validatePasswordChange('123456', 'A-long-password1', 'different-password'), 'تکرار رمز جدید با آن مطابقت ندارد.');
  assert.equal(validatePasswordChange('123456', 'A-long-password1', 'A-long-password1'), null);
});

test('new password hashes use the current PBKDF2 work factor and reject short passwords', async () => {
  await assert.rejects(() => hashPassword('1234'));
  const minimumLengthHash = await hashPassword('12345');
  assert.equal(await verifyPassword('12345', minimumLengthHash), true);
  const encoded = await hashPassword('A-long-password1');
  assert.equal(Number(encoded.split('$')[1]), CURRENT_PASSWORD_HASH_ITERATIONS);
  assert.equal(await verifyPassword('A-long-password1', encoded), true);
  assert.equal(await verifyPassword('wrong-password', encoded), false);
  assert.equal(needsPasswordRehash(encoded), false);
});

test('legacy 310k PBKDF2 hashes remain valid and are marked for rehash', async () => {
  const password = 'Legacy-Password-123';
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const derived = new Uint8Array(await crypto.subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 310000,
  }, key, 256));
  const encode = (bytes: Uint8Array) => {
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    return btoa(binary);
  };
  const legacyHash = `pbkdf2$310000$${encode(salt)}$${encode(derived)}`;
  assert.equal(await verifyPassword(password, legacyHash), true);
  assert.equal(needsPasswordRehash(legacyHash), true);
  assert.equal(await verifyPassword('bad', legacyHash), false);
});

test('malformed or excessive PBKDF2 work factors fail closed', async () => {
  assert.equal(await verifyPassword('A-long-password1', 'pbkdf2$999999999999$YWJj$YWJj'), false);
  assert.equal(await verifyPassword('A-long-password1', 'pbkdf2$NaN$YWJj$YWJj'), false);
  assert.equal(await verifyPassword('A-long-password1', 'pbkdf2$310000$YWJj$YWJj'), false);
  assert.equal(await verifyPassword('A-long-password1', 'not-a-password-hash'), false);
});
