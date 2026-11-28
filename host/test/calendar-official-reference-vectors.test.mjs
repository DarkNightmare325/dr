import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addJalaliDays,
  daysInJalaliMonth,
  getJalaliDayOfWeek,
  gregorianToJalali,
  jalaliToGregorianIsoDate,
} from '../src/calendar/jalali-date.mjs';

// Weekday indexes follow this module's contract: 0=Saturday ... 6=Friday.
// For 1405, the original Institute of Geophysics Calendar Center PDF was
// announced at:
// https://calendar.ut.ac.ir/documents/2139738/7092644/Calendar-1405.pdf
// The transcribed monthly anchors are visible in the final-copy rendering at:
// https://www.avazehgostar.com/file/pdf/calendar_1405
const OFFICIAL_1405_MONTH_STARTS = Object.freeze([
  ['1405-01-01', '2026-03-21', 0], // Saturday
  ['1405-02-01', '2026-04-21', 3], // Tuesday
  ['1405-03-01', '2026-05-22', 6], // Friday
  ['1405-04-01', '2026-06-22', 2], // Monday
  ['1405-05-01', '2026-07-23', 5], // Thursday
  ['1405-06-01', '2026-08-23', 1], // Sunday
  ['1405-07-01', '2026-09-23', 4], // Wednesday
  ['1405-08-01', '2026-10-23', 6], // Friday
  ['1405-09-01', '2026-11-22', 1], // Sunday
  ['1405-10-01', '2026-12-22', 3], // Tuesday
  ['1405-11-01', '2027-01-21', 5], // Thursday
  ['1405-12-01', '2027-02-20', 0], // Saturday
]);

test('1405 month-start dates match the published calendar weekday and Gregorian anchors', () => {
  for (const [jalali, gregorian, weekday] of OFFICIAL_1405_MONTH_STARTS) {
    assert.equal(jalaliToGregorianIsoDate(jalali), gregorian, jalali + ' Gregorian date');
    assert.equal(getJalaliDayOfWeek(jalali), weekday, jalali + ' weekday');
    const [year, month, day] = gregorian.split('-').map(Number);
    assert.equal(gregorianToJalali(year, month, day), jalali, jalali + ' round trip');
  }
});

test('all 365 dates in 1405 traverse continuously and round-trip to Gregorian civil dates', () => {
  assert.equal(daysInJalaliMonth(1405, 12), 29);
  const start = Date.UTC(2026, 2, 21);
  for (let offset = 0; offset < 365; offset += 1) {
    const jalali = addJalaliDays('1405-01-01', offset);
    const expectedGregorian = new Date(start + offset * 86_400_000).toISOString().slice(0, 10);
    assert.equal(getJalaliDayOfWeek(jalali), offset % 7, jalali + ' weekday sequence');
    assert.equal(jalaliToGregorianIsoDate(jalali), expectedGregorian, jalali + ' Gregorian sequence');
    const [year, month, day] = expectedGregorian.split('-').map(Number);
    assert.equal(gregorianToJalali(year, month, day), jalali, jalali + ' Gregorian reverse conversion');
  }
  assert.equal(addJalaliDays('1405-01-01', 364), '1405-12-29');
  assert.equal(jalaliToGregorianIsoDate('1405-12-29'), '2027-03-20');
});

test('1406 new-year anchor follows the published equinox and first-day date', () => {
  // The published 1406 equinox is 2027-03-20 at 23:54:43 Iran time;
  // the first Jalali civil date is Sunday, 2027-03-21.
  assert.equal(jalaliToGregorianIsoDate('1406-01-01'), '2027-03-21');
  assert.equal(getJalaliDayOfWeek('1406-01-01'), 1);
  assert.equal(gregorianToJalali(2027, 3, 21), '1406-01-01');
});
