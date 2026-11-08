import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePasswordChange } from './passwordPolicy';

test('requires the current password', () => {
  assert.equal(validatePasswordChange('', 'A-long-password1', 'A-long-password1'), 'ابتدا رمز عبور فعلی را وارد کنید.');
});

test('requires a sufficiently long, different password', () => {
  assert.equal(validatePasswordChange('123456', 'short', 'short'), 'رمز جدید باید حداقل ۱۰ نویسه داشته باشد.');
  assert.equal(validatePasswordChange('A-long-password1', 'A-long-password1', 'A-long-password1'), 'رمز جدید باید با رمز فعلی متفاوت باشد.');
});

test('requires matching confirmation and accepts valid changes', () => {
  assert.equal(validatePasswordChange('123456', 'A-long-password1', 'different-password'), 'تکرار رمز جدید با آن مطابقت ندارد.');
  assert.equal(validatePasswordChange('123456', 'A-long-password1', 'A-long-password1'), null);
});
