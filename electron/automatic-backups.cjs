'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function localBackupDate(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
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

module.exports = { createAutomaticBackup, localBackupDate };
