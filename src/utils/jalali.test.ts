import test from 'node:test';
import assert from 'node:assert/strict';
import { formatRialInputPreservingInvalid, generateJalaliMonthDays, getOfficialHoliday, getJalaliDayOfWeek, jalaliToGregorian, maskIranianNationalId, millisecondsUntilNextCalendarDay, parseRialInput, toEnglishDigits } from './jalali';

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


test('daily workday rollover is scheduled for Tehran midnight, not by minute polling', () => {
  assert.equal(millisecondsUntilNextCalendarDay(new Date('2026-11-12T20:29:00.000Z')), 60_000);
  assert.equal(millisecondsUntilNextCalendarDay(new Date('2026-11-12T20:30:01.000Z')), 86_399_000);
});

test('calendar boundary calculation follows daylight-saving offset transitions', () => {
  assert.equal(
    millisecondsUntilNextCalendarDay(new Date('2026-03-08T06:59:30.000Z'), 'America/New_York'),
    21 * 60 * 60 * 1000 + 30 * 1000,
  );
});

test('calendar boundary calculation rejects invalid dates and timezones', () => {
  assert.throws(() => millisecondsUntilNextCalendarDay(new Date(Number.NaN)), /valid current Date/);
  assert.throws(
    () => millisecondsUntilNextCalendarDay(new Date('2026-11-12T20:29:00.000Z'), 'Invalid/Timezone'),
    /time zone|timezone/i,
  );
});

test('normalizes Persian and Arabic-Indic digits', () => {
  assert.equal(toEnglishDigits('۱۴۰۵/۰۸/۲۰'), '1405/08/20');
  assert.equal(toEnglishDigits('١٤٠٥/٠٨/٢٠'), '1405/08/20');
});

test('rejects invalid Jalali dates instead of silently producing a weekday', () => {
  assert.throws(() => jalaliToGregorian(1405, 13, 1), RangeError);
  assert.throws(() => jalaliToGregorian(1405, 8, 31), RangeError);
});

test('converts Jalali months across the Gregorian year without an off-by-one month', () => {
  assert.deepEqual(jalaliToGregorian(1405, 7, 1), [2026, 9, 23]);
  assert.deepEqual(jalaliToGregorian(1405, 8, 1), [2026, 10, 23]);
  assert.deepEqual(jalaliToGregorian(1405, 9, 1), [2026, 11, 22]);
  assert.equal(getJalaliDayOfWeek(1405, 8, 20), 4);
});

test('masks national identifiers in print views unless explicit reveal permission is present', () => {
  assert.equal(maskIranianNationalId('1234567891'), '123****891');
  assert.equal(maskIranianNationalId('۱۲۳۴۵۶۷۸۹۱'), '123****891');
  assert.equal(maskIranianNationalId('123456789'), '**********');
  assert.equal(maskIranianNationalId(undefined), '**********');
});

test('adjacent calendar days retain Friday and official holiday metadata', () => {
  const days = generateJalaliMonthDays(1405, 8, {
    '1405/08/22': 2,
    '1405/09/06': 3,
  });
  const officialHoliday = days.find((day) => day.fullDateJalali === '1405/08/22');
  assert.ok(officialHoliday);
  assert.equal(officialHoliday.isHoliday, true);
  assert.equal(officialHoliday.hasOccasion, true);
  assert.equal(officialHoliday.occasionText, getOfficialHoliday(1405, 8, 22));
  assert.equal(officialHoliday.appointmentsCount, 2);

  const nextFriday = days.find((day) => day.fullDateJalali === '1405/09/06');
  assert.ok(nextFriday);
  assert.equal(getJalaliDayOfWeek(1405, 9, 6), 6);
  assert.equal(nextFriday.isHoliday, true);
  assert.equal(nextFriday.occasionText, 'تعطیلی هفتگی جمعه');
  assert.equal(nextFriday.appointmentsCount, 3);
});

test('adjacent days are checked against the actual Jalali weekday, not hard-coded as working days', () => {
  const days = generateJalaliMonthDays(1405, 9);
  for (const day of days.filter((item) => !item.isCurrentMonth)) {
    const [year, month, date] = day.fullDateJalali.split('/').map(Number);
    const isFriday = getJalaliDayOfWeek(year, month, date) === 6;
    const officialHoliday = getOfficialHoliday(year, month, date);
    assert.equal(day.isHoliday, isFriday || Boolean(officialHoliday));
    assert.equal(day.hasOccasion, Boolean(officialHoliday));
  }
});

test('Rial input formatting preserves signs and decimals for strict validation', () => {
  assert.equal(formatRialInputPreservingInvalid('1234567'), '۱,۲۳۴,۵۶۷');
  assert.equal(parseRialInput(formatRialInputPreservingInvalid('1234567')), 1234567);
  assert.equal(formatRialInputPreservingInvalid('-1234'), '-1234');
  assert.ok(Number.isNaN(parseRialInput(formatRialInputPreservingInvalid('-1234'))));
  assert.equal(formatRialInputPreservingInvalid('123.5'), '123.5');
  assert.ok(Number.isNaN(parseRialInput(formatRialInputPreservingInvalid('123.5'))));
});
