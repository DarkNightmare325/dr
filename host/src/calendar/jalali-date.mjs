/**
 * Host-owned Solar Hijri date validation and arithmetic.
 *
 * Algorithm adapted from jalaali-js 2.0.1 (Borkowski), MIT License.
 * This module deliberately supports the product's canonical positive-year
 * range 0001..3177, rather than the upstream library's negative-year range.
 * Official annual holiday datasets are separate and are not implemented here.
 */

const BREAKS = Object.freeze([
  -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181,
  1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178,
]);

export const MIN_JALALI_YEAR = 1;
export const MAX_JALALI_YEAR = 3177;
export const DEFAULT_CLINIC_TIME_ZONE = 'Asia/Tehran';

function div(value, divisor) {
  // Match the upstream Borkowski implementation's integer division:
  // truncate toward zero, including when the Gregorian month adjustment is negative.
  return Math.trunc(value / divisor);
}

function mod(value, divisor) {
  return ((value % divisor) + divisor) % divisor;
}

function requireInteger(value, label) {
  if (!Number.isSafeInteger(value)) {
    throw new TypeError(label + ' must be a safe integer.');
  }
  return value;
}

function jalCal(year) {
  if (!Number.isInteger(year) || year < MIN_JALALI_YEAR || year > MAX_JALALI_YEAR) {
    throw new RangeError('Jalali year is outside the supported range 0001..3177.');
  }

  const gregorianYear = year + 621;
  let leapJ = -14;
  let previousBreak = BREAKS[0];
  let jump = 0;

  for (let index = 1; index < BREAKS.length; index += 1) {
    const currentBreak = BREAKS[index];
    jump = currentBreak - previousBreak;
    if (year < currentBreak) break;
    leapJ += div(jump, 33) * 8 + div(mod(jump, 33), 4);
    previousBreak = currentBreak;
  }

  const yearOffset = year - previousBreak;
  leapJ += div(yearOffset, 33) * 8 + div(mod(yearOffset, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - yearOffset === 4) leapJ += 1;

  const leapG = div(gregorianYear, 4)
    - div((div(gregorianYear, 100) + 1) * 3, 4) - 150;
  const marchDay = 20 + leapJ - leapG;

  let adjusted = yearOffset;
  if (jump - yearOffset < 6) {
    adjusted = yearOffset - jump + div(jump + 4, 33) * 33;
  }
  let leap = ((adjusted + 1) % 33 - 1) % 4;
  if (leap === -1) leap = 4;

  return { gregorianYear, marchDay, leap };
}

export function isLeapJalaliYear(year) {
  return jalCal(year).leap === 0;
}

export function daysInJalaliMonth(year, month) {
  requireInteger(year, 'year');
  requireInteger(month, 'month');
  if (year < MIN_JALALI_YEAR || year > MAX_JALALI_YEAR || month < 1 || month > 12) {
    throw new RangeError('Invalid Jalali year or month.');
  }
  if (month <= 6) return 31;
  if (month <= 11) return 30;
  return isLeapJalaliYear(year) ? 30 : 29;
}

function gregorianToJdn(year, month, day) {
  const value = div((year + div(month - 8, 6) + 100100) * 1461, 4)
    + div(153 * mod(month + 9, 12) + 2, 5)
    + day - 34840408;
  return value - div(div(year + 100100 + div(month - 8, 6), 100) * 3, 4) + 752;
}

function jdnToGregorian(jdn) {
  let value = 4 * jdn + 139361631;
  value += div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
  const dayOfYear = div(mod(value, 1461), 4) * 5 + 308;
  const day = div(mod(dayOfYear, 153), 5) + 1;
  const month = mod(div(dayOfYear, 153), 12) + 1;
  const year = div(value, 1461) - 100100 + div(8 - month, 6);
  return { year, month, day };
}

function jalaliToJdn({ year, month, day }) {
  const { gregorianYear, marchDay } = jalCal(year);
  return gregorianToJdn(gregorianYear, 3, marchDay)
    + (month - 1) * 31 - div(month, 7) * (month - 7) + day - 1;
}

const FIRST_SUPPORTED_JDN = jalaliToJdn({ year: MIN_JALALI_YEAR, month: 1, day: 1 });
const LAST_SUPPORTED_JDN = jalaliToJdn({
  year: MAX_JALALI_YEAR, month: 12, day: daysInJalaliMonth(MAX_JALALI_YEAR, 12),
});

function jdnToJalali(jdn) {
  if (!Number.isSafeInteger(jdn) || jdn < FIRST_SUPPORTED_JDN || jdn > LAST_SUPPORTED_JDN) {
    throw new RangeError('Date is outside the supported Jalali range 0001..3177.');
  }
  const gregorianYear = jdnToGregorian(jdn).year;
  const year = Math.min(gregorianYear - 621, MAX_JALALI_YEAR);
  const calendar = jalCal(year);
  const firstDayJdn = gregorianToJdn(calendar.gregorianYear, 3, calendar.marchDay);
  let offset = jdn - firstDayJdn;
  if (offset >= 0) {
    if (offset <= 185) {
      return { year, month: 1 + div(offset, 31), day: mod(offset, 31) + 1 };
    }
    offset -= 186;
  } else {
    offset += 179;
    if (calendar.leap === 1) offset += 1;
    const previousYear = year - 1;
    if (previousYear < MIN_JALALI_YEAR) {
      throw new RangeError('Date is outside the supported Jalali range 0001..3177.');
    }
    return { year: previousYear, month: 7 + div(offset, 30), day: mod(offset, 30) + 1 };
  }
  return { year, month: 7 + div(offset, 30), day: mod(offset, 30) + 1 };
}

export function formatJalaliDate({ year, month, day }) {
  if (!isValidJalaliParts(year, month, day)) {
    throw new RangeError('Invalid Jalali date.');
  }
  return [String(year).padStart(4, '0'), String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
}

function isValidJalaliParts(year, month, day) {
  if (!Number.isInteger(year) || year < MIN_JALALI_YEAR || year > MAX_JALALI_YEAR
    || !Number.isInteger(month) || month < 1 || month > 12
    || !Number.isInteger(day) || day < 1) return false;
  return day <= daysInJalaliMonth(year, month);
}

export function parseJalaliDate(value) {
  if (typeof value !== 'string') throw new TypeError('Jalali date must be a string.');
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new RangeError('Jalali date must use canonical ASCII YYYY-MM-DD.');
  const parts = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  if (!isValidJalaliParts(parts.year, parts.month, parts.day)) {
    throw new RangeError('Invalid Jalali calendar date.');
  }
  return Object.freeze(parts);
}

export function normalizeJalaliDateInput(value) {
  if (typeof value !== 'string') throw new TypeError('Jalali date input must be a string.');
  const ascii = value.trim()
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/\//g, '-');
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(ascii);
  if (!match) throw new RangeError('Jalali date input must be YYYY/MM/DD or YYYY-MM-DD.');
  return formatJalaliDate({
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  });
}

export function isValidJalaliDate(value) {
  try {
    parseJalaliDate(value);
    return true;
  } catch {
    return false;
  }
}

export function jalaliToGregorian(value) {
  const parts = typeof value === 'string' ? parseJalaliDate(value) : value;
  if (!parts || !isValidJalaliParts(parts.year, parts.month, parts.day)) {
    throw new RangeError('Invalid Jalali date.');
  }
  const jdn = jalaliToJdn(parts);
  return Object.freeze(jdnToGregorian(jdn));
}

export function jalaliToGregorianIsoDate(value) {
  const { year, month, day } = jalaliToGregorian(value);
  return [String(year).padStart(4, '0'), String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
}

export function gregorianToJalali(year, month, day) {
  requireInteger(year, 'Gregorian year');
  requireInteger(month, 'Gregorian month');
  requireInteger(day, 'Gregorian day');
  const monthLength = month === 2
    ? ((year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28)
    : ([4, 6, 9, 11].includes(month) ? 30 : 31);
  if (month < 1 || month > 12 || day < 1 || day > monthLength) {
    throw new RangeError('Invalid Gregorian date.');
  }
  const result = jdnToJalali(gregorianToJdn(year, month, day));
  return formatJalaliDate(result);
}

export function addJalaliDays(value, dayDelta) {
  const parts = parseJalaliDate(value);
  requireInteger(dayDelta, 'dayDelta');
  const next = jdnToJalali(jalaliToJdn(parts) + dayDelta);
  return formatJalaliDate(next);
}

export function addJalaliMonths(value, monthDelta) {
  const parts = parseJalaliDate(value);
  requireInteger(monthDelta, 'monthDelta');
  const monthIndex = parts.year * 12 + (parts.month - 1) + monthDelta;
  if (!Number.isSafeInteger(monthIndex)) {
    throw new RangeError('Month arithmetic exceeded the safe integer range.');
  }
  const year = div(monthIndex, 12);
  const month = mod(monthIndex, 12) + 1;
  if (year < MIN_JALALI_YEAR || year > MAX_JALALI_YEAR) {
    throw new RangeError('Month arithmetic exceeded the supported Jalali range.');
  }
  const day = Math.min(parts.day, daysInJalaliMonth(year, month));
  return formatJalaliDate({ year, month, day });
}

/** Returns 0=Saturday ... 6=Friday. */
export function getJalaliDayOfWeek(value) {
  const gregorian = jalaliToGregorian(value);
  const weekday = new Date(Date.UTC(gregorian.year, gregorian.month - 1, gregorian.day)).getUTCDay();
  return (weekday + 1) % 7;
}

/**
 * Gets the current clinic-local Jalali date. Intl is used only to obtain the
 * local Gregorian civil date; all Persian-calendar conversion is Borkowski.
 */
export function getCurrentJalaliDate({
  timeZone = DEFAULT_CLINIC_TIME_ZONE,
  now = new Date(),
} = {}) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new TypeError('now must be a valid Date.');
  }
  const parts = new Intl.DateTimeFormat('en-CA-u-ca-gregory-nu-latn', {
    timeZone,
    calendar: 'gregory',
    numberingSystem: 'latn',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const values = Object.fromEntries(parts
    .filter((part) => part.type !== 'literal')
    .map((part) => [part.type, Number(part.value)]));
  return gregorianToJalali(values.year, values.month, values.day);
}
