import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addJalaliDays,
  addJalaliMonths,
  daysInJalaliMonth,
  formatJalaliDate,
  getCurrentJalaliDate,
  getJalaliDayOfWeek,
  gregorianToJalali,
  isLeapJalaliYear,
  isValidJalaliDate,
  jalaliToGregorian,
  jalaliToGregorianIsoDate,
  normalizeJalaliDateInput,
  parseJalaliDate,
} from '../src/calendar/jalali-date.mjs';

test('canonical Jalali dates accept only real positive-year calendar days', () => {
  assert.equal(isValidJalaliDate('1405-01-01'), true);
  assert.equal(isValidJalaliDate('0001-01-01'), true);
  assert.equal(isValidJalaliDate('3177-12-29'), true);
  for (const invalid of [
    '0000-01-01', '3178-01-01', '1405-00-01', '1405-13-01',
    '1404-12-30', '1405-01-00', '1405-07-31', '1405-12-30', '۱۴۰۵-۰۱-۰۱',
    '1405/01/01', '1405-1-01', ' 1405-01-01',
  ]) assert.equal(isValidJalaliDate(invalid), false, invalid);
  assert.throws(() => parseJalaliDate('1405-12-30'), RangeError);
});

test('legacy Persian and Arabic-Indic date input normalizes to canonical ASCII', () => {
  assert.equal(normalizeJalaliDateInput('۱۴۰۵/۱/۱'), '1405-01-01');
  assert.equal(normalizeJalaliDateInput('١٤٠٥-٠٨-٢٠'), '1405-08-20');
  assert.throws(() => normalizeJalaliDateInput('1405-13-01'), RangeError);
});

test('Borkowski leap-year and month lengths match known year boundaries', () => {
  assert.equal(isLeapJalaliYear(1404), false);
  assert.equal(isLeapJalaliYear(1405), false);
  assert.equal(isLeapJalaliYear(1406), false);
  assert.equal(isLeapJalaliYear(1408), true);
  assert.equal(daysInJalaliMonth(1405, 12), 29);
  assert.equal(daysInJalaliMonth(1406, 12), 29);
  assert.equal(daysInJalaliMonth(1408, 12), 30);
});

test('official-year anchor dates and weekdays convert consistently', () => {
  assert.deepEqual(jalaliToGregorian('1405-01-01'), { year: 2026, month: 3, day: 21 });
  assert.equal(jalaliToGregorianIsoDate('1405-01-01'), '2026-03-21');
  assert.deepEqual(jalaliToGregorian('1405-08-20'), { year: 2026, month: 11, day: 11 });
  assert.deepEqual(jalaliToGregorian('1405-12-29'), { year: 2027, month: 3, day: 20 });
  assert.deepEqual(jalaliToGregorian('1406-01-01'), { year: 2027, month: 3, day: 21 });
  assert.equal(getJalaliDayOfWeek('1405-08-20'), 4);
  assert.equal(gregorianToJalali(2026, 11, 11), '1405-08-20');
});

test('day arithmetic crosses month and year boundaries without Gregorian milliseconds', () => {
  assert.equal(addJalaliDays('1405-12-29', 1), '1406-01-01');
  assert.equal(addJalaliDays('1406-01-01', -1), '1405-12-29');
  assert.equal(addJalaliDays('1405-01-01', 31), '1405-02-01');
  assert.equal(addJalaliDays('1405-01-01', -1), '1404-12-29');
});

test('month arithmetic clamps to the final day of a shorter Jalali month', () => {
  assert.equal(addJalaliMonths('1405-06-31', 1), '1405-07-30');
  assert.equal(addJalaliMonths('1405-11-30', 1), '1405-12-29');
  assert.equal(addJalaliMonths('1406-11-30', 1), '1406-12-29');
  assert.equal(addJalaliMonths('1408-11-30', 1), '1408-12-30');
  assert.equal(addJalaliMonths('1405-01-31', -1), '1404-12-29');
});

test('clinic-local current date uses Gregorian parts then the single Jalali engine', () => {
  const now = new Date('2026-03-20T22:00:00.000Z');
  assert.equal(getCurrentJalaliDate({ timeZone: 'Asia/Tehran', now }), '1405-01-01');
  assert.equal(getCurrentJalaliDate({ timeZone: 'UTC', now }), '1404-12-29');
  assert.throws(() => getCurrentJalaliDate({ timeZone: 'Not/A_Zone', now }), RangeError);
});

test('Jalali and Gregorian conversion round-trips every day across cycle and range boundaries', () => {
  const years = [1, 2, 4, 1399, 1400, 1403, 1404, 1405, 1406, 1407, 1408, 1634, 1635, 1636, 3176, 3177];
  for (const year of years) {
    for (let month = 1; month <= 12; month += 1) {
      for (let day = 1; day <= daysInJalaliMonth(year, month); day += 1) {
        const jalali = formatJalaliDate({ year, month, day });
        const gregorian = jalaliToGregorian(jalali);
        assert.equal(
          gregorianToJalali(gregorian.year, gregorian.month, gregorian.day),
          jalali,
          'round-trip mismatch for ' + jalali,
        );
      }
    }
  }
});

test('formatting rejects invalid numeric components', () => {
  assert.equal(formatJalaliDate({ year: 1405, month: 8, day: 20 }), '1405-08-20');
  assert.throws(() => formatJalaliDate({ year: 1405, month: 13, day: 1 }), RangeError);
  assert.throws(() => addJalaliMonths('1405-01-01', Number.MAX_SAFE_INTEGER), RangeError);
});
