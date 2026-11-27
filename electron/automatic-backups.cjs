'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const CALENDAR_PARTS_FORMATTERS = new Map();

function getCalendarParts(date, timeZone) {
  let formatter = CALENDAR_PARTS_FORMATTERS.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    CALENDAR_PARTS_FORMATTERS.set(timeZone, formatter);
  }
  return Object.fromEntries(formatter.formatToParts(date)
    .filter(part => part.type !== 'literal')
    .map(part => [part.type, Number(part.value)]));
}

function localBackupDate(date) {
  const values = getCalendarParts(date, 'Asia/Tehran');
  return `${values.year}-${String(values.month).padStart(2, '0')}-${String(values.day).padStart(2, '0')}`;
}

/** Resolve the next midnight in an IANA timezone, including UTC offset/DST changes. */
function millisecondsUntilNextCalendarDay(now = new Date(), timeZone = 'Asia/Tehran') {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new TypeError('A valid current Date is required.');
  }
  if (typeof timeZone !== 'string' || timeZone.trim() === '') {
    throw new TypeError('An IANA timezone is required.');
  }
  const current = getCalendarParts(now, timeZone);
  const nextLocalMidnightAsUtc = Date.UTC(current.year, current.month - 1, current.day + 1);

  function offsetAt(instantMs) {
    const instant = new Date(instantMs);
    const parts = getCalendarParts(instant, timeZone);
    const localAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day,
      parts.hour, parts.minute, parts.second);
    return localAsUtc - Math.floor(instantMs / 1000) * 1000;
  }

  let targetInstant = nextLocalMidnightAsUtc - offsetAt(now.getTime());
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const adjusted = nextLocalMidnightAsUtc - offsetAt(targetInstant);
    if (adjusted === targetInstant) break;
    targetInstant = adjusted;
  }
  const delay = targetInstant - now.getTime();
  if (!Number.isFinite(delay) || delay <= 0) throw new RangeError('Could not resolve the next calendar-day boundary.');
  return Math.ceil(delay);
}

/** Hash large database files with a fixed memory ceiling instead of readFileSync. */
function sha256(filePath) {
  const hash = crypto.createHash('sha256');
  const buffer = Buffer.allocUnsafe(256 * 1024);
  const descriptor = fs.openSync(filePath, 'r');
  try {
    let bytesRead;
    while ((bytesRead = fs.readSync(descriptor, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, bytesRead));
    }
    return hash.digest('hex');
  } finally {
    fs.closeSync(descriptor);
  }
}

function createAutomaticBackup({ store, databasePath, keyPath, backupDirectory, now = new Date(), retention = 7 }) {
  if (!store || !store.db || typeof store.db.pragma !== 'function') throw new Error('اتصال دیتابیس برای پشتیبان‌گیری آماده نیست.');
  if (!Number.isInteger(retention) || retention < 1 || retention > 90) throw new RangeError('مدت نگهداری نسخه‌های پشتیبان معتبر نیست.');
  if (!fs.existsSync(databasePath) || !fs.statSync(databasePath).isFile()) throw new Error('فایل دیتابیس برای پشتیبان‌گیری پیدا نشد.');
  if (!fs.existsSync(keyPath) || !fs.statSync(keyPath).isFile()) throw new Error('کلید محافظت‌شده دیتابیس برای پشتیبان‌گیری پیدا نشد.');

  const date = localBackupDate(now);
  fs.mkdirSync(backupDirectory, { recursive: true });
  const destination = path.join(backupDirectory, date);
  if (fs.existsSync(destination)) return { created: false, directory: destination, date };

  const checkpoint = store.db.pragma('wal_checkpoint(TRUNCATE)')[0];
  if (checkpoint && checkpoint.busy) throw new Error('دیتابیس در حال استفاده است؛ پشتیبان‌گیری تا نوبت بعد به تعویق افتاد.');

  const temporary = path.join(backupDirectory, `.tmp-${date}-${process.pid}-${crypto.randomUUID()}`);
  fs.mkdirSync(temporary, { mode: 0o700 });
  try {
    const databaseCopy = path.join(temporary, 'clinic.sqlite');
    const keyCopy = path.join(temporary, 'clinic-db-key.enc');
    fs.copyFileSync(databasePath, databaseCopy, fs.constants.COPYFILE_EXCL);
    fs.copyFileSync(keyPath, keyCopy, fs.constants.COPYFILE_EXCL);
    const manifest = {
      version: 1,
      createdAt: now.toISOString(),
      date,
      scope: 'same-windows-user',
      files: {
        database: { name: 'clinic.sqlite', size: fs.statSync(databaseCopy).size, sha256: sha256(databaseCopy) },
        protectedKey: { name: 'clinic-db-key.enc', size: fs.statSync(keyCopy).size, sha256: sha256(keyCopy) },
      },
    };
    const manifestPath = path.join(temporary, 'manifest.json');
    const descriptor = fs.openSync(manifestPath, 'wx', 0o600);
    try {
      fs.writeFileSync(descriptor, JSON.stringify(manifest, null, 2), 'utf8');
      fs.fsyncSync(descriptor);
    } finally {
      fs.closeSync(descriptor);
    }
    fs.renameSync(temporary, destination);
  } catch (error) {
    fs.rmSync(temporary, { recursive: true, force: true });
    throw error;
  }

  const datedDirectories = fs.readdirSync(backupDirectory, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(entry.name))
    .map(entry => entry.name)
    .sort()
    .reverse();
  for (const oldDate of datedDirectories.slice(retention)) {
    fs.rmSync(path.join(backupDirectory, oldDate), { recursive: true, force: true });
  }
  return { created: true, directory: destination, date };
}

module.exports = { createAutomaticBackup, localBackupDate, millisecondsUntilNextCalendarDay };
