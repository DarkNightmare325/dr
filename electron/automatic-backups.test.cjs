'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createAutomaticBackup, localBackupDate, millisecondsUntilNextCalendarDay } = require('./automatic-backups.cjs');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'saadat-auto-backup-'));
  const databasePath = path.join(root, 'clinic.sqlite');
  const keyPath = path.join(root, 'clinic-db-key.enc');
  const backupDirectory = path.join(root, 'backups');
  fs.writeFileSync(databasePath, crypto.randomBytes(128));
  fs.writeFileSync(keyPath, crypto.randomBytes(64));
  const calls = [];
  const store = { db: { pragma(value) { calls.push(value); return [{ busy: 0 }]; } } };
  return { root, databasePath, keyPath, backupDirectory, store, calls };
}

test('uses Tehran calendar date for the daily backup slot regardless of Windows timezone', () => {
  assert.equal(localBackupDate(new Date('2026-11-11T20:45:00.000Z')), '2026-11-12');
  assert.equal(localBackupDate(new Date('2026-11-12T19:00:00.000Z')), '2026-11-12');
  assert.equal(localBackupDate(new Date('2026-11-12T20:31:00.000Z')), '2026-11-13');
});


test('daily maintenance timer targets Tehran midnight without waking every 15 minutes', () => {
  assert.equal(millisecondsUntilNextCalendarDay(new Date('2026-11-12T20:29:00.000Z'), 'Asia/Tehran'), 60_000);
  assert.equal(millisecondsUntilNextCalendarDay(new Date('2026-11-12T20:30:01.000Z'), 'Asia/Tehran'), 86_399_000);
});

test('daily maintenance boundary follows daylight-saving offset changes', () => {
  assert.equal(millisecondsUntilNextCalendarDay(new Date('2026-03-08T06:59:30.000Z'), 'America/New_York'),
    21 * 60 * 60 * 1000 + 30 * 1000);
});

test('daily maintenance scheduler rejects invalid dates and timezones', () => {
  assert.throws(() => millisecondsUntilNextCalendarDay(new Date(Number.NaN)), /valid current Date/);
  assert.throws(() => millisecondsUntilNextCalendarDay(new Date(), 'Not/A_Timezone'), /time zone|timezone/i);
});

test('creates an atomic database and protected-key snapshot with integrity manifest', (t) => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  fs.writeFileSync(f.databasePath, crypto.randomBytes(3 * 1024 * 1024 + 17));
  const now = new Date('2026-11-11T20:45:00.000Z');
  const result = createAutomaticBackup({ ...f, now });
  assert.equal(result.created, true);
  assert.deepEqual(f.calls, ['wal_checkpoint(TRUNCATE)']);
  const folder = result.directory;
  assert.deepEqual(fs.readdirSync(folder).sort(), ['clinic-db-key.enc', 'clinic.sqlite', 'manifest.json']);
  assert.deepEqual(fs.readFileSync(path.join(folder, 'clinic.sqlite')), fs.readFileSync(f.databasePath));
  assert.deepEqual(fs.readFileSync(path.join(folder, 'clinic-db-key.enc')), fs.readFileSync(f.keyPath));
  const manifest = JSON.parse(fs.readFileSync(path.join(folder, 'manifest.json'), 'utf8'));
  assert.equal(manifest.scope, 'same-windows-user');
  assert.equal(manifest.files.database.sha256, crypto.createHash('sha256').update(fs.readFileSync(path.join(folder, 'clinic.sqlite'))).digest('hex'));
  assert.equal(manifest.files.protectedKey.sha256, crypto.createHash('sha256').update(fs.readFileSync(path.join(folder, 'clinic-db-key.enc'))).digest('hex'));
});

test('does not overwrite an existing daily snapshot', (t) => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  const options = { ...f, now: new Date('2026-11-11T20:45:00.000Z') };
  assert.equal(createAutomaticBackup(options).created, true);
  assert.equal(createAutomaticBackup(options).created, false);
  assert.equal(f.calls.length, 1);
});

test('refuses to copy a live database when WAL checkpoint reports busy', (t) => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  f.store.db.pragma = () => [{ busy: 1 }];
  assert.throws(() => createAutomaticBackup({ ...f, now: new Date('2026-11-11T20:45:00.000Z') }), /به تعویق افتاد/);
  assert.equal(fs.existsSync(f.backupDirectory), true);
  assert.deepEqual(fs.readdirSync(f.backupDirectory), []);
});

test('retains only the newest seven dated backups', (t) => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  fs.mkdirSync(f.backupDirectory, { recursive: true });
  for (let day = 1; day <= 9; day += 1) {
    const name = `2026-11-${String(day).padStart(2, '0')}`;
    fs.mkdirSync(path.join(f.backupDirectory, name));
  }
  const result = createAutomaticBackup({ ...f, now: new Date('2026-11-09T20:45:00.000Z') });
  assert.equal(result.created, true);
  const retained = fs.readdirSync(f.backupDirectory).filter(name => /^\d{4}-\d{2}-\d{2}$/.test(name)).sort();
  assert.deepEqual(retained, ['2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08', '2026-11-09', '2026-11-10']);
});

test('requires both database and protected key before creating a snapshot', (t) => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  fs.unlinkSync(f.keyPath);
  assert.throws(() => createAutomaticBackup({ ...f, now: new Date(2026, 10, 12) }), /کلید محافظت‌شده/);
  assert.equal(fs.existsSync(f.backupDirectory), false);
});
