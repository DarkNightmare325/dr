import test from 'node:test';
import assert from 'node:assert/strict';
import { getJalaliDayOfWeek, jalaliToGregorian, maskIranianNationalId, toEnglishDigits } from './jalali';

test('20 Aban 1405 is Wednesday and maps to 11 November 2026', () => {
  assert.deepEqual(jalaliToGregorian(1405, 8, 20), [2026, 11, 11]);
  assert.equal(getJalaliDayOfWeek(1405, 8, 20), 4);
});

test('Jalali conversion round-trips known Nowruz and year-end dates', () => {
  assert.deepEqual(jalaliToGregorian(1405, 1, 1), [2026, 3, 21]);
  assert.deepEqual(jalaliToGregorian(1405, 10, 1), [2026, 12, 22]);
  assert.deepEqual(jalaliToGregorian(1405, 11, 1), [2027, 1, 21]);
  assert.deepEqual(jalaliToGregorian(1405, 12, 1), [2027, 2, 20]);
  assert.deepEqual(jalaliToGregorian(1405, 12, 29), [2027, 3, 20]);
});

test('normalizes Persian and Arabic-Indic digits', () => {
  assert.equal(toEnglishDigits('۱۴۰۵/۰۸/۲۰'), '1405/08/20');
  assert.equal(toEnglishDigits('١٤٠٥/٠٨/٢٠'), '1405/08/20');
});

test('rejects invalid Jalali dates instead of silently producing a weekday', () => {
  assert.throws(() => jalaliToGregorian(1405, 13, 1), RangeError);
  assert.throws(() => jalaliToGregorian(1405, 8, 31), RangeError);
});

test('masks national identifiers in print views unless explicit reveal permission is present', () => {
  assert.equal(maskIranianNationalId('1234567891'), '123****891');
  assert.equal(maskIranianNationalId('۱۲۳۴۵۶۷۸۹۱'), '123****891');
  assert.equal(maskIranianNationalId('123456789'), '**********');
  assert.equal(maskIranianNationalId(undefined), '**********');
});
