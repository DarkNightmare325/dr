'use strict';
const fs = require('node:fs');
const path = require('node:path');

function readCompletedMigrationMarker(markerPath) {
  if (!fs.existsSync(markerPath)) return false;
  let marker;
  try { marker = JSON.parse(fs.readFileSync(markerPath, 'utf8')); }
  catch { throw new Error('نشانگر مهاجرت SQLite خراب است؛ ورود خودکار اطلاعات قدیمی متوقف شد.'); }
  if (!marker || marker.version !== 1 || marker.status !== 'complete' ||
      typeof marker.completedAt !== 'string' || !Number.isFinite(Date.parse(marker.completedAt))) {
    throw new Error('ساختار نشانگر مهاجرت SQLite معتبر نیست؛ ورود خودکار اطلاعات قدیمی متوقف شد.');
  }
  return true;
}
function writeCompletedMigrationMarker(markerPath, { replaceInvalid = false } = {}) {
  if (fs.existsSync(markerPath)) {
    try {
      if (readCompletedMigrationMarker(markerPath)) return;
    } catch (error) {
      if (!replaceInvalid) throw error;
      const archivePath = markerPath + '.corrupt-' + Date.now() + '.bak';
      fs.copyFileSync(markerPath, archivePath, fs.constants.COPYFILE_EXCL);
    }
  }
  fs.mkdirSync(path.dirname(markerPath), { recursive: true });
  const temporary = markerPath + '.tmp-' + process.pid + '-' + Date.now();
  const descriptor = fs.openSync(temporary, 'wx', 0o600);
  try {
    fs.writeFileSync(descriptor, JSON.stringify({ version: 1, status: 'complete', completedAt: new Date().toISOString() }), 'utf8');
    fs.fsyncSync(descriptor);
  } finally { fs.closeSync(descriptor); }
  fs.renameSync(temporary, markerPath);
}
function hasPersistedDataMarker(markerPath) { return fs.existsSync(markerPath); }
function writePersistedDataMarker(markerPath) {
  if (fs.existsSync(markerPath)) return;
  fs.mkdirSync(path.dirname(markerPath), { recursive: true });
  const descriptor = fs.openSync(markerPath, 'wx', 0o600);
  try { fs.writeFileSync(descriptor, 'clinic-sqlite-data-v1', 'utf8'); fs.fsyncSync(descriptor); }
  finally { fs.closeSync(descriptor); }
}
function assertPersistedDatabasePresent({ hasPersistedData, databasePath, keyPath }) {
  if (hasPersistedData && (!fs.existsSync(databasePath) || !fs.existsSync(keyPath))) {
    throw new Error('دیتابیس یا کلید رمزنگاری پس از ثبت اطلاعات پیدا نشد؛ برای جلوگیری از بازگشت اطلاعات قدیمی، ورود خودکار غیرفعال شد. از بخش بازیابی نسخه پشتیبان استفاده کنید.');
  }
}
module.exports = { readCompletedMigrationMarker, writeCompletedMigrationMarker, hasPersistedDataMarker, writePersistedDataMarker, assertPersistedDatabasePresent };
