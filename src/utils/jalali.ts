/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export const JALALI_MONTH_NAMES = [
  'فروردین',
  'اردیبهشت',
  'خرداد',
  'تیر',
  'مرداد',
  'شهریور',
  'مهر',
  'آبان',
  'آذر',
  'دی',
  'بهمن',
  'اسفند',
];

export const JALALI_WEEKDAY_NAMES = [
  'شنبه',
  'یکشنبه',
  'دوشنبه',
  'سه‌شنبه',
  'چهارشنبه',
  'پنجشنبه',
  'جمعه',
];

export const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

export function toPersianDigits(value: number | string | undefined | null): string {
  if (value === undefined || value === null) return '';
  return value
    .toString()
    .replace(/[0-9]/g, (w) => PERSIAN_DIGITS[parseInt(w, 10)]);
}

export function toEnglishDigits(value: string): string {
  return value.replace(/[۰-۹٠-٩]/g, (digit) => {
    const code = digit.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  });
}

/** Format an integer monetary amount. All application ledger values are Iranian Rials. */
export function formatRial(amount: number | undefined | null): string {
  if (amount === undefined || amount === null || !Number.isFinite(amount)) return '۰';
  const parts = Math.round(amount).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return toPersianDigits(parts);
}

// Check leap year in Solar Hijri
export function isJalaliLeapYear(jy: number): boolean {
  const breaks = [-61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178];
  let jp = breaks[0];
  let jump = 0;
  if (jy < jp || jy >= breaks[breaks.length - 1]) {
    const d = jy - 474;
    return (((d % 2820) + 474 + 38) * 682) % 2816 < 682;
  }
  for (let i = 1; i < breaks.length; i++) {
    const jm = breaks[i];
    jump = jm - jp;
    if (jy < jm) break;
    jp = jm;
  }
  let n = jy - jp;
  if (jump - n < 6) n = n - jump + ((jump + 4) >> 2) * 33;
  let leap = ((n + 1) % 33) - 1;
  if (leap === -1) leap = 4;
  return leap % 4 === 0;
}

export function getDaysInJalaliMonth(year: number, month: number): number {
  if (month <= 6) return 31;
  if (month <= 11) return 30;
  return isJalaliLeapYear(year) ? 30 : 29;
}

// Convert Gregorian to Jalali
export function gregorianToJalali(gy: number, gm: number, gd: number): [number, number, number] {
  const g_d_m = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  let gy2 = gm > 2 ? gy + 1 : gy;
  let days =
    355666 +
    (365 * gy) +
    Math.floor((gy2 + 3) / 4) -
    Math.floor((gy2 + 99) / 100) +
    Math.floor((gy2 + 399) / 400) +
    gd +
    g_d_m[gm - 1];
  let jy = -1595 + (33 * Math.floor(days / 12053));
  days %= 12053;
  jy += 4 * Math.floor(days / 1461);
  days %= 1461;
  if (days > 365) {
    jy += Math.floor((days - 1) / 365);
    days = (days - 1) % 365;
  }
  let jm: number;
  let jd: number;
  if (days < 186) {
    jm = 1 + Math.floor(days / 31);
    jd = 1 + (days % 31);
  } else {
    jm = 7 + Math.floor((days - 186) / 30);
    jd = 1 + ((days - 186) % 30);
  }
  return [jy, jm, jd];
}

// Convert Jalali to Gregorian
export function jalaliToGregorian(jy: number, jm: number, jd: number): [number, number, number] {
  if (!Number.isInteger(jy) || !Number.isInteger(jm) || !Number.isInteger(jd) ||
      jm < 1 || jm > 12 || jd < 1 || jd > getDaysInJalaliMonth(jy, jm)) {
    throw new RangeError('تاریخ شمسی معتبر نیست.');
  }

  // Persian month 1 begins in March; the middle of Jalali month N is near
  // Gregorian month N+2 (zero-based). Scan around that anchor using ICU data.
  const gregorianYear = jy + 621 + (jm >= 10 ? 1 : 0);
  const gregorianMonth = (jm + 2) % 12;
  const anchor = new Date(Date.UTC(gregorianYear, gregorianMonth, 15));
  const formatter = new Intl.DateTimeFormat('en-u-ca-persian-nu-latn', {
    timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric',
  });
  for (let offset = -45; offset <= 45; offset += 1) {
    const candidate = new Date(anchor.getTime() + offset * 86400000);
    const parts = Object.fromEntries(formatter.formatToParts(candidate)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, Number(part.value)]));
    if (parts.year === jy && parts.month === jm && parts.day === jd) {
      return [candidate.getUTCFullYear(), candidate.getUTCMonth() + 1, candidate.getUTCDate()];
    }
  }
  throw new RangeError('تبدیل تاریخ شمسی به میلادی برای این تاریخ ممکن نشد.');
}
// Get Persian day of week: 0=Saturday (شنبه), ..., 6=Friday (جمعه)
export function getJalaliDayOfWeek(jy: number, jm: number, jd: number): number {
  const [gy, gm, gd] = jalaliToGregorian(jy, jm, jd);
  const gDay = new Date(Date.UTC(gy, gm - 1, gd)).getUTCDay();
  return (gDay + 1) % 7;
}

export interface JalaliCalendarDay {
  dayNumber: number;
  isCurrentMonth: boolean;
  isToday: boolean;
  isHoliday: boolean; // Friday or national holiday
  hasOccasion: boolean;
  occasionText?: string;
  appointmentsCount: number;
  fullDateJalali: string; // YYYY/MM/DD
}

const OFFICIAL_HOLIDAYS_1405: Record<string, string> = {
  '1405/01/01':'عید فطر و آغاز نوروز','1405/01/02':'تعطیل عید فطر و نوروز','1405/01/03':'عید نوروز','1405/01/04':'عید نوروز','1405/01/12':'روز جمهوری اسلامی ایران','1405/01/13':'روز طبیعت','1405/01/25':'شهادت امام جعفر صادق (ع)',
  '1405/03/06':'عید سعید قربان','1405/03/14':'عید غدیر خم و رحلت امام خمینی','1405/03/15':'قیام ۱۵ خرداد','1405/04/03':'تاسوعای حسینی','1405/04/04':'عاشورای حسینی',
  '1405/05/13':'اربعین حسینی','1405/05/21':'رحلت پیامبر (ص) و شهادت امام حسن مجتبی (ع)','1405/05/22':'شهادت امام رضا (ع)','1405/05/30':'شهادت امام حسن عسکری (ع)','1405/06/08':'میلاد پیامبر (ص) و امام جعفر صادق (ع)',
  '1405/08/22':'شهادت حضرت فاطمه زهرا (س)','1405/10/02':'میلاد امام علی (ع) و روز پدر','1405/10/16':'مبعث پیامبر اکرم (ص)','1405/11/04':'میلاد امام مهدی (عج)','1405/11/22':'پیروزی انقلاب اسلامی','1405/12/09':'شهادت امام علی (ع)','1405/12/19':'عید سعید فطر','1405/12/20':'تعطیل روز دوم عید فطر','1405/12/29':'روز ملی شدن صنعت نفت ایران'
};
export function getOfficialHoliday(year:number,month:number,day:number):string|undefined {
  if(year!==1405)return undefined;
  return OFFICIAL_HOLIDAYS_1405[`${year}/${String(month).padStart(2,'0')}/${String(day).padStart(2,'0')}`];
}
// Generate calendar days matrix for month
export function generateJalaliMonthDays(
  year: number,
  month: number,
  appointmentsMap: Record<string, number> = {}
): JalaliCalendarDay[] {
  const daysInMonth = getDaysInJalaliMonth(year, month);
  const firstDayOfWeek = getJalaliDayOfWeek(year, month, 1); // 0=Sat..6=Fri

  const days: JalaliCalendarDay[] = [];

  const todayStr = toEnglishDigits(getCurrentJalaliDate());

  // Previous month trailing days
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;
  const daysInPrevMonth = getDaysInJalaliMonth(prevYear, prevMonth);

  for (let i = firstDayOfWeek - 1; i >= 0; i--) {
    const dayNum = daysInPrevMonth - i;
    const dateStr = `${prevYear}/${String(prevMonth).padStart(2, '0')}/${String(dayNum).padStart(2, '0')}`;
    const weekday = getJalaliDayOfWeek(prevYear, prevMonth, dayNum);
    const officialHoliday = getOfficialHoliday(prevYear, prevMonth, dayNum);
    const isFriday = weekday === 6;
    days.push({
      dayNumber: dayNum,
      isCurrentMonth: false,
      isToday: dateStr === todayStr,
      isHoliday: isFriday || Boolean(officialHoliday),
      hasOccasion: Boolean(officialHoliday),
      occasionText: officialHoliday || (isFriday ? 'تعطیلی هفتگی جمعه' : ''),
      appointmentsCount: appointmentsMap[dateStr] || 0,
      fullDateJalali: dateStr,
    });
  }

  // Current month days
  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${year}/${String(month).padStart(2, '0')}/${String(d).padStart(2, '0')}`;
    const weekday = (firstDayOfWeek + d - 1) % 7;
    const isFri = weekday === 6;

    const officialHoliday = getOfficialHoliday(year, month, d);
    const isHoliday = isFri || Boolean(officialHoliday);
    const hasOccasion = Boolean(officialHoliday);
    const occasionText = officialHoliday || (isFri ? 'تعطیلی هفتگی جمعه' : '');

    days.push({
      dayNumber: d,
      isCurrentMonth: true,
      isToday: dateStr === todayStr,
      isHoliday,
      hasOccasion,
      occasionText,
      appointmentsCount: appointmentsMap[dateStr] || 0,
      fullDateJalali: dateStr,
    });
  }

  // Next month leading days to complete grid (42 cells: 6 weeks)
  const totalCells = days.length <= 35 ? 35 : 42;
  const nextDaysNeeded = totalCells - days.length;
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;

  for (let d = 1; d <= nextDaysNeeded; d++) {
    const dateStr = `${nextYear}/${String(nextMonth).padStart(2, '0')}/${String(d).padStart(2, '0')}`;
    const weekday = getJalaliDayOfWeek(nextYear, nextMonth, d);
    const officialHoliday = getOfficialHoliday(nextYear, nextMonth, d);
    const isFriday = weekday === 6;
    days.push({
      dayNumber: d,
      isCurrentMonth: false,
      isToday: dateStr === todayStr,
      isHoliday: isFriday || Boolean(officialHoliday),
      hasOccasion: Boolean(officialHoliday),
      occasionText: officialHoliday || (isFriday ? 'تعطیلی هفتگی جمعه' : ''),
      appointmentsCount: appointmentsMap[dateStr] || 0,
      fullDateJalali: dateStr,
    });
  }

  return days;
}

/** Masks a national identifier on printed documents unless the caller has explicit reveal permission. */
export function maskIranianNationalId(value: string | undefined | null): string {
  if (typeof value !== 'string') return '**********';
  const normalized = toEnglishDigits(value).replace(/\s/g, '');
  if (!/^\d{10}$/.test(normalized)) return '**********';
  return `${normalized.slice(0, 3)}****${normalized.slice(-3)}`;
}

// Iranian National ID validation
export function isValidIranianNationalId(code: string): boolean {
  if (!code || code.length !== 10 || !/^\d{10}$/.test(code)) return false;
  // Reject identical digits like 1111111111
  if (/^(\d)\1{9}$/.test(code)) return false;

  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += parseInt(code.charAt(i), 10) * (10 - i);
  }
  const remainder = sum % 11;
  const lastDigit = parseInt(code.charAt(9), 10);
  return remainder < 2 ? lastDigit === remainder : lastDigit === 11 - remainder;
}

// Section 14.2: Persian / Arabic character normalizer for robust search
export function normalizePersianText(str: string | undefined | null): string {
  if (!str) return '';
  return str
    .trim()
    .replace(/[ي]/g, 'ی')
    .replace(/[ك]/g, 'ک')
    .replace(/[آأإ]/g, 'ا')
    .replace(/[ة]/g, 'ه')
    .replace(/[۰-۹]/g, (w) => PERSIAN_DIGITS.indexOf(w).toString())
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * Format valid Rial digits but preserve invalid input so validation can reject it.
 * Never silently strip a minus sign, decimal separator, or other invalid character.
 */
export function formatRialInputPreservingInvalid(val: string | undefined | null): string {
  if (val === undefined || val === null || val === '') return '';
  const normalized = toEnglishDigits(val).trim().replace(/[٬،,\s]/g, '');
  if (!normalized) return '';
  if (!/^\d+$/.test(normalized)) return val;
  const amount = Number(normalized);
  if (!Number.isSafeInteger(amount)) return val;
  return formatRial(amount);
}

// Section 14.7: Format input string with 3-digit commas (e.g. 12,500,000)
export function formatCurrencyWithCommas(val: string | number | undefined | null): string {
  if (val === undefined || val === null || val === '') return '';
  const cleanStr = toEnglishDigits(val.toString()).replace(/[^\d]/g, '');
  if (!cleanStr) return '';
  return cleanStr.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Parse a formatted Rial input without changing its unit or silently truncating invalid values. */
export function parseRialInput(val: string | undefined | null): number {
  if (val === undefined || val === null || val.trim() === '') return 0;
  const normalized = toEnglishDigits(val).trim().replace(/[٬،,\s]/g, '');
  if (!/^\d+$/.test(normalized)) return Number.NaN;
  const amount = Number(normalized);
  return Number.isSafeInteger(amount) ? amount : Number.NaN;
}

// Section 14.4: Official Calendar Metadata
export const OFFICIAL_CALENDAR_METADATA = {
  source: 'مرکز تقویم مؤسسه ژئوفیزیک دانشگاه تهران و شورای مرکز تقویم کشور',
  lastUpdateDate: '۱۴۰۴/۰۱/۱۵',
  coveredYears: ['۱۴۰۵'],
  version: 'تقویم رسمی ۱۴۰۵؛ مصوب شورای فرهنگ عمومی و تنظیم‌شده توسط مرکز تقویم دانشگاه تهران',
  offlineStatus: 'داده‌ها محلی و آفلاین ذخیره شده‌اند (بدون وابستگی به اینترنت)',
};


/** Current Tehran-local Solar Hijri date in Persian digits (YYYY/MM/DD). */
export function getCurrentJalaliDate(): string {
  const parts = new Intl.DateTimeFormat('en-u-ca-persian', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const values: Record<string, string> = {};
  parts.forEach((part) => { if (part.type !== 'literal') values[part.type] = part.value; });
  return toPersianDigits(`${values.year}/${values.month.padStart(2, '0')}/${values.day.padStart(2, '0')}`);
}

const CALENDAR_BOUNDARY_FORMATTERS = new Map<string, Intl.DateTimeFormat>();

function getCalendarBoundaryParts(date: Date, timeZone: string): Record<string, number> {
  let formatter = CALENDAR_BOUNDARY_FORMATTERS.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    CALENDAR_BOUNDARY_FORMATTERS.set(timeZone, formatter);
  }
  return Object.fromEntries(
    formatter.formatToParts(date)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, Number(part.value)] as [string, number]),
  );
}

/**
 * Milliseconds until the next midnight in an IANA timezone.
 * Resolve the target UTC offset iteratively so DST transitions do not cause
 * early/late maintenance runs or a fixed-24-hour drift.
 */
export function millisecondsUntilNextCalendarDay(
  now: Date = new Date(),
  timeZone = 'Asia/Tehran',
): number {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new TypeError('A valid current Date is required.');
  }
  if (typeof timeZone !== 'string' || timeZone.trim() === '') {
    throw new TypeError('An IANA timezone is required.');
  }

  const current = getCalendarBoundaryParts(now, timeZone);
  const nextLocalMidnightAsUtc = Date.UTC(
    current.year,
    current.month - 1,
    current.day + 1,
  );

  const offsetAt = (instantMs: number): number => {
    const instant = new Date(instantMs);
    const parts = getCalendarBoundaryParts(instant, timeZone);
    const localAsUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    );
    return localAsUtc - Math.floor(instantMs / 1000) * 1000;
  };

  let targetInstant = nextLocalMidnightAsUtc - offsetAt(now.getTime());
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const adjusted = nextLocalMidnightAsUtc - offsetAt(targetInstant);
    if (adjusted === targetInstant) break;
    targetInstant = adjusted;
  }

  const delay = targetInstant - now.getTime();
  if (!Number.isFinite(delay) || delay <= 0) {
    throw new RangeError('Could not resolve the next calendar-day boundary.');
  }
  return Math.ceil(delay);
}

/** Current Tehran-local time in Persian digits (HH:mm). */
export function getCurrentTehranTime(): string {
  return new Intl.DateTimeFormat('fa-IR', {
    timeZone: 'Asia/Tehran',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date());
}


/** Hash a password with PBKDF2-SHA256 and a per-password random salt. */
export const CURRENT_PASSWORD_HASH_ITERATIONS = 600_000;
const MIN_PASSWORD_HASH_ITERATIONS = 100_000;
const MAX_PASSWORD_HASH_ITERATIONS = 1_000_000;
const PASSWORD_HASH_BYTES = 32;

function encodePasswordHashBytes(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function decodePasswordHashBytes(value: string): Uint8Array {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Error('Invalid base64');
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** New credentials use PBKDF2-HMAC-SHA256 with the current OWASP work factor. */
export async function hashPassword(password: string): Promise<string> {
  if (typeof password !== 'string' || password.length < 5 || password.length > 128) {
    throw new Error('Password must contain between 5 and 128 characters.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2',
    hash: 'SHA-256',
    salt,
    iterations: CURRENT_PASSWORD_HASH_ITERATIONS,
  }, key, PASSWORD_HASH_BYTES * 8);
  return `pbkdf2$${CURRENT_PASSWORD_HASH_ITERATIONS}$${encodePasswordHashBytes(salt)}$${encodePasswordHashBytes(new Uint8Array(bits))}`;
}

/** True when a valid older PBKDF2 hash should be upgraded after successful authentication. */
export function needsPasswordRehash(storedHash?: string): boolean {
  if (!storedHash) return false;
  const [scheme, iterationText] = storedHash.split('$');
  const iterations = Number(iterationText);
  return scheme === 'pbkdf2' && Number.isSafeInteger(iterations) &&
    iterations >= MIN_PASSWORD_HASH_ITERATIONS && iterations < CURRENT_PASSWORD_HASH_ITERATIONS;
}

/** Verify current and legacy PBKDF2 hashes while rejecting hostile work factors and malformed salts. */
export async function verifyPassword(password: string, storedHash?: string): Promise<boolean> {
  if (typeof password !== 'string' || password.length > 128 || !storedHash || storedHash.length > 512) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 4) return false;
  const [scheme, iterationText, saltText, expectedText] = parts;
  const iterations = Number(iterationText);
  if (scheme !== 'pbkdf2' || !/^\d+$/.test(iterationText) ||
      !Number.isSafeInteger(iterations) || iterations < MIN_PASSWORD_HASH_ITERATIONS ||
      iterations > MAX_PASSWORD_HASH_ITERATIONS) return false;

  try {
    const salt = decodePasswordHashBytes(saltText);
    const expected = decodePasswordHashBytes(expectedText);
    if (salt.length < 16 || salt.length > 64 || expected.length !== PASSWORD_HASH_BYTES) return false;
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    // WebCrypto's TypeScript definitions require a real ArrayBuffer, not an ArrayBufferLike view.
    const saltBuffer = new ArrayBuffer(salt.byteLength);
    new Uint8Array(saltBuffer).set(salt);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: saltBuffer,
      iterations,
    }, key, PASSWORD_HASH_BYTES * 8));
    let difference = bits.length ^ expected.length;
    for (let index = 0; index < PASSWORD_HASH_BYTES; index += 1) difference |= bits[index] ^ expected[index];
    return difference === 0;
  } catch {
    return false;
  }
}
