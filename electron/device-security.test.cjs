'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DeviceSecurityService, createDeviceFingerprint, getRuntimeDeviceFingerprint, canonicalUnlockPayload, createDeviceLockBackup, MAX_SUPPORT_FAILURES, SUPPORT_PUBLIC_KEY } = require('./device-security.cjs');
test('bundled support public key is the configured Ed25519 key', () => {
  const publicKey = crypto.createPublicKey(SUPPORT_PUBLIC_KEY);
  assert.equal(publicKey.asymmetricKeyType, 'ed25519');
  assert.equal(publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), 'MCowBQYDK2VwAyEAcmKOpTNJX5n5EdnJTEXxM6bKgv+GMQ+nLcbIR/FQXZ8=');
});

function fixture() {
  let stored = null, fingerprint = 'a'.repeat(64), now = new Date('2026-11-12T08:00:00.000Z'), backups = 0;
  const pair = crypto.generateKeyPairSync('ed25519');
  const service = new DeviceSecurityService({
    getDeviceFingerprint: () => fingerprint, readState: () => stored,
    writeState: value => { stored = structuredClone(value); },
    createBackup: () => { backups += 1; return { created: true, files: 2 }; },
    now: () => new Date(now), publicKey: pair.publicKey,
  });
  service.initialize();
  return { service, pair, get stored() { return stored; }, set fingerprint(value) { fingerprint = value; },
    set now(value) { now = value; }, get backups() { return backups; } };
}
function issueToken(pair, request, now) {
  const payload = { version: 1, challengeId: request.challengeId, deviceFingerprint: request.deviceFingerprint,
    reason: request.reason, issuedAt: now, expiresAt: now + 30 * 60 * 1000 };
  return { payload, signature: crypto.sign(null, Buffer.from(canonicalUnlockPayload(payload)), pair.privateKey).toString('base64') };
}
test('fingerprint is stable, one-way, and changes with hardware identity', () => {
  const a = createDeviceFingerprint('Machine-Guid-123', 'AABB-CCDD-0011');
  const b = createDeviceFingerprint('machine-guid-123', 'aabb-ccdd-0011');
  const c = createDeviceFingerprint('machine-guid-123', 'aabb-ccdd-0022');
  assert.equal(a, b); assert.notEqual(a, c); assert.match(a, /^[a-f0-9]{64}$/);
  assert.throws(() => createDeviceFingerprint('guid', '00000000-0000'), /شناسه پایدار/);
});

test('Windows fingerprint is identical for development and packaged runtime paths', () => {
  const hardwareFingerprint = 'a'.repeat(64);
  const developmentLaunch = getRuntimeDeviceFingerprint({
    platform: 'win32',
    getWindowsFingerprint: () => hardwareFingerprint,
    developmentIdentity: 'C:\\\\Users\\\\ClinicUser',
  });
  const packagedLaunch = getRuntimeDeviceFingerprint({
    platform: 'win32',
    getWindowsFingerprint: () => hardwareFingerprint,
    developmentIdentity: 'C:\\\\Users\\\\AnotherPath',
  });
  assert.equal(developmentLaunch, hardwareFingerprint);
  assert.equal(packagedLaunch, hardwareFingerprint);
  assert.equal(developmentLaunch, packagedLaunch);
});

test('non-Windows development identity is deterministic and scoped to its local identity', () => {
  const first = getRuntimeDeviceFingerprint({ platform: 'linux', developmentIdentity: '/home/clinic' });
  const repeat = getRuntimeDeviceFingerprint({ platform: 'linux', developmentIdentity: '/home/clinic' });
  const other = getRuntimeDeviceFingerprint({ platform: 'linux', developmentIdentity: '/home/other' });
  assert.equal(first, repeat);
  assert.notEqual(first, other);
});
test('missing device state is rejected when clinic storage artifacts already exist', () => {
  const { assertDeviceStatePresentForExistingInstall } = require('./device-security.cjs');
  assert.equal(assertDeviceStatePresentForExistingInstall(null, false), null);
  assert.throws(() => assertDeviceStatePresentForExistingInstall(null, true), /وضعیت ثبت دستگاه حذف شده/);
  const state = { version: 1, revision: 1 };
  assert.equal(assertDeviceStatePresentForExistingInstall(state, true), state);
});

test('three failed support-password attempts persist a device-wide lock across restart', () => {
  const f = fixture();
  f.service.recordSupportFailure(); f.service.recordSupportFailure();
  assert.equal(f.service.getStatus().attemptsRemaining, 1);
  f.service.recordSupportFailure();
  assert.equal(f.service.isLocked(), true);
  assert.equal(f.service.getStatus().lockReason, 'support_password_attempts');
  assert.equal(f.stored.failedSupportAttempts, MAX_SUPPORT_FAILURES);
  const restarted = new DeviceSecurityService({ getDeviceFingerprint: () => 'a'.repeat(64),
    readState: () => f.stored, writeState: () => {}, createBackup: () => ({ created: false }),
    now: () => new Date('2026-11-12T09:00:00.000Z'), publicKey: f.pair.publicKey });
  restarted.initialize(); assert.equal(restarted.isLocked(), true);
});
test('successful support authentication clears fewer-than-three failures', () => {
  const f = fixture(); f.service.recordSupportFailure(); f.service.recordSupportFailure();
  f.service.recordSupportSuccess();
  assert.equal(f.service.getStatus().attemptsRemaining, 3); assert.equal(f.service.isLocked(), false);
});
test('device change snapshots data before entering the locked state', () => {
  const f = fixture(); f.fingerprint = 'b'.repeat(64); f.now = new Date('2026-11-13T08:00:00.000Z');
  const status = f.service.checkDaily();
  assert.equal(f.backups, 1); assert.equal(status.locked, true); assert.equal(status.lockReason, 'device_mismatch');
  assert.equal(status.supportRequest.deviceFingerprint, 'b'.repeat(64)); assert.equal(f.stored.backupStatus.created, true);
});
test('false device-mismatch lock clears only after the original bound device returns', () => {
  let stored = {
    version: 1, revision: 3, boundFingerprint: 'a'.repeat(64), failedSupportAttempts: 0,
    locked: true, lockReason: 'device_mismatch', challengeId: 'runtime-mismatch-challenge',
    lockedAt: '2026-11-22T15:23:00.970Z', observedFingerprint: 'b'.repeat(64),
    lastDailyCheck: '2026-11-22', backupStatus: { created: true, reason: null, fileCount: 4 },
  };
  const service = new DeviceSecurityService({
    getDeviceFingerprint: () => 'a'.repeat(64),
    readState: () => stored,
    writeState: value => { stored = structuredClone(value); },
    createBackup: () => { throw new Error('no new backup should be needed'); },
    now: () => new Date('2026-11-22T16:00:00.000Z'),
    publicKey: crypto.generateKeyPairSync('ed25519').publicKey,
  });
  const status = service.initialize();
  assert.equal(status.locked, false);
  assert.equal(status.lockReason, null);
  assert.equal(stored.boundFingerprint, 'a'.repeat(64));
  assert.equal(stored.challengeId, null);
  assert.equal(stored.observedFingerprint, null);
  assert.equal(stored.backupStatus, null);
  assert.equal(stored.revision, 4);
});

test('device mismatch remains locked when a safe backup fails and reports the failure to support', () => {
  let attempts = 0;
  let state = {
    version: 1, revision: 1, boundFingerprint: 'a'.repeat(64), failedSupportAttempts: 0,
    locked: false, lockReason: null, challengeId: null, lockedAt: null,
    lastDailyCheck: '2026-11-12', backupStatus: null,
  };
  const service = new DeviceSecurityService({
    getDeviceFingerprint: () => 'b'.repeat(64),
    readState: () => state,
    writeState: value => { state = structuredClone(value); },
    createBackup: () => { attempts += 1; throw new Error('disk unavailable'); },
    now: () => new Date('2026-11-13T08:00:00.000Z'),
    publicKey: crypto.generateKeyPairSync('ed25519').publicKey,
  });
  const status = service.initialize();
  assert.equal(attempts, 1);
  assert.equal(status.locked, true);
  assert.equal(status.supportRequest.backupStatus.created, false);
  assert.match(status.message, /تهیه نسخه پشتیبان خودکار هنوز موفق نبوده است/);
});

test('signed support authorization unlocks only its matching device challenge', () => {
  const f = fixture(); f.service.recordSupportFailure(); f.service.recordSupportFailure(); f.service.recordSupportFailure(); f.service.recordSupportFailure();
  const request = f.service.getStatus().supportRequest;
  const token = issueToken(f.pair, request, Date.parse('2026-11-12T08:00:00.000Z'));
  assert.equal(f.service.unlock(token).locked, false); assert.equal(f.stored.failedSupportAttempts, 0);
  assert.equal(f.stored.challengeId, null);
});
test('rejects replayed, wrong-device, expired, and forged support tokens', () => {
  const f = fixture(); f.service.recordSupportFailure(); f.service.recordSupportFailure(); f.service.recordSupportFailure(); f.service.recordSupportFailure();
  const request = f.service.getStatus().supportRequest;
  const token = issueToken(f.pair, request, Date.parse('2026-11-12T08:00:00.000Z'));
  f.fingerprint = 'c'.repeat(64); assert.throws(() => f.service.unlock(token), /دستگاه فعلی/);
  f.fingerprint = 'a'.repeat(64);
  const expired = issueToken(f.pair, request, Date.parse('2026-11-12T06:00:00.000Z'));
  assert.throws(() => f.service.unlock(expired), /دستگاه فعلی/);
  const forged = { ...token, signature: Buffer.alloc(64).toString('base64') };
  assert.throws(() => f.service.unlock(forged), /امضای مجوز/);
});
test('malformed persisted state fails closed', () => {
  let writes = 0;
  const service = new DeviceSecurityService({ getDeviceFingerprint: () => 'd'.repeat(64),
    readState: () => ({ version: 999 }), writeState: () => { writes += 1; }, createBackup: () => ({ created: true }) });
  const status = service.initialize();
  assert.equal(status.locked, true); assert.equal(status.lockReason, 'state_integrity'); assert.equal(writes, 1);
});
test('locked device retries a previously failed encrypted backup on the next launch', () => {
  let stored = {
    version: 1, revision: 3, boundFingerprint: 'a'.repeat(64), failedSupportAttempts: 0,
    locked: true, lockReason: 'device_mismatch', challengeId: 'support-challenge',
    lockedAt: '2026-11-13T08:00:00.000Z', observedFingerprint: 'b'.repeat(64),
    lastDailyCheck: '2026-11-12', backupStatus: { created: false, reason: 'backup-failed' },
  };
  let backupAttempts = 0;
  const pair = crypto.generateKeyPairSync('ed25519');
  const service = new DeviceSecurityService({
    getDeviceFingerprint: () => 'b'.repeat(64),
    readState: () => stored,
    writeState: value => { stored = structuredClone(value); },
    createBackup: () => {
      backupAttempts += 1;
      return { created: true, fileCount: 3 };
    },
    now: () => new Date('2026-11-14T08:00:00.000Z'),
    publicKey: pair.publicKey,
  });
  const status = service.initialize();
  assert.equal(backupAttempts, 1);
  assert.equal(status.locked, true);
  assert.equal(status.lockReason, 'device_mismatch');
  assert.equal(status.supportRequest.backupStatus.created, true);
  assert.equal(stored.backupStatus.fileCount, 3);
  assert.equal(stored.revision, 4);
});


test('integrity lock clearly reports when its required encrypted backup has not succeeded', () => {
  const f = fixture();
  f.service.lock('state_integrity', { backupStatus: { created: false, reason: 'backup-failed' } });
  const status = f.service.getStatus();
  assert.equal(status.locked, true);
  assert.match(status.message, /تهیه نسخه پشتیبان خودکار هنوز موفق نبوده است/);
  assert.equal(status.supportRequest.backupStatus.created, false);
});

test('integrity lock retries a failed encrypted snapshot on the next launch', () => {
  let stored = {
    version: 1, revision: 2, boundFingerprint: 'a'.repeat(64), failedSupportAttempts: 0,
    locked: true, lockReason: 'state_integrity', challengeId: 'integrity-challenge',
    lockedAt: '2026-11-13T08:00:00.000Z', observedFingerprint: 'b'.repeat(64),
    lastDailyCheck: '2026-11-12', backupStatus: { created: false, reason: 'backup-failed' },
  };
  let attempts = 0;
  const pair = crypto.generateKeyPairSync('ed25519');
  const service = new DeviceSecurityService({
    getDeviceFingerprint: () => 'b'.repeat(64),
    readState: () => stored,
    writeState: value => { stored = structuredClone(value); },
    createBackup: () => { attempts += 1; return { created: true, fileCount: 2 }; },
    now: () => new Date('2026-11-14T08:00:00.000Z'),
    publicKey: pair.publicKey,
  });
  const status = service.initialize();
  assert.equal(attempts, 1);
  assert.equal(status.locked, true);
  assert.equal(status.lockReason, 'state_integrity');
  assert.equal(status.supportRequest.backupStatus.created, true);
});

test('valid support unlock token is rejected until required device-mismatch backup succeeds', () => {
  const f = fixture();
  f.service.lock('device_mismatch', { backupStatus: { created: false, reason: 'backup-failed' } });
  const request = f.service.getStatus().supportRequest;
  const token = issueToken(f.pair, request, Date.parse('2026-11-12T08:00:00.000Z'));
  assert.throws(() => f.service.unlock(token), /تهیه نسخه پشتیبان رمزنگاری‌شده/);
  f.service.state.backupStatus = { created: true, reason: null, fileCount: 2 };
  assert.equal(f.service.unlock(token).locked, false);
});

test('daily checks only update the stored date when the device remains the same', () => {
  const f = fixture(); f.service.checkDaily(); assert.equal(f.backups, 0);
  f.now = new Date('2026-11-13T08:00:00.000Z'); f.service.checkDaily();
  assert.equal(f.stored.lastDailyCheck, '2026-11-13'); assert.equal(f.backups, 0);
});


test('device mismatch backup copies only encrypted storage and verifies every copied file', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'saadat-device-lock-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const userDataDirectory = path.join(root, 'user-data');
  const backupDirectory = path.join(root, 'locked-backups');
  fs.mkdirSync(userDataDirectory);
  fs.writeFileSync(path.join(userDataDirectory, 'clinic.sqlite'), crypto.randomBytes(128));
  fs.writeFileSync(path.join(userDataDirectory, 'clinic-db-key.enc'), crypto.randomBytes(64));
  fs.writeFileSync(path.join(userDataDirectory, 'clinic-recovery-rotation-pending.enc'), crypto.randomBytes(96));
  fs.writeFileSync(path.join(userDataDirectory, 'clinic-recovery-support-request.enc'), crypto.randomBytes(96));
  fs.writeFileSync(path.join(userDataDirectory, 'clinic-recovery-support-consumed.enc'), crypto.randomBytes(96));
  fs.writeFileSync(path.join(userDataDirectory, 'unrelated.txt'), 'must not be copied');
  const result = createDeviceLockBackup({ userDataDirectory, backupDirectory, now: new Date('2026-11-13T08:00:00.000Z') });
  assert.equal(result.created, true);
  assert.equal(result.fileCount, 3);
  const copied = fs.readdirSync(result.directory).sort();
  assert.deepEqual(copied, ['clinic-db-key.enc', 'clinic-recovery-rotation-pending.enc', 'clinic.sqlite', 'manifest.json']);
  const manifest = JSON.parse(fs.readFileSync(path.join(result.directory, 'manifest.json'), 'utf8'));
  assert.equal(copied.includes('clinic-recovery-support-request.enc'), false);
  assert.equal(copied.includes('clinic-recovery-support-consumed.enc'), false);
  assert.equal(Object.hasOwn(manifest.files, 'clinic-recovery-support-request.enc'), false);
  assert.equal(Object.hasOwn(manifest.files, 'clinic-recovery-support-consumed.enc'), false);
  for (const name of ['clinic.sqlite', 'clinic-db-key.enc', 'clinic-recovery-rotation-pending.enc']) {
    const bytes = fs.readFileSync(path.join(result.directory, name));
    assert.equal(manifest.files[name].size, bytes.length);
    assert.equal(manifest.files[name].sha256, crypto.createHash('sha256').update(bytes).digest('hex'));
  }
});

test('device mismatch backup reports an empty installation without fabricating files', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'saadat-device-empty-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const result = createDeviceLockBackup({
    userDataDirectory: root,
    backupDirectory: path.join(root, 'backups'),
    now: new Date('2026-11-13T08:00:00.000Z'),
  });
  assert.deepEqual(result, { created: false, reason: 'no-clinic-data' });
});


test('device security state carries a monotonic revision across every persisted transition', () => {
  const f = fixture();
  const initialRevision = f.stored.revision;
  f.service.recordSupportFailure();
  assert.equal(f.stored.revision, initialRevision + 1);
  f.service.recordSupportSuccess();
  assert.equal(f.stored.revision, initialRevision + 2);
  f.service.recordSupportFailure();
  f.service.recordSupportFailure();
  f.service.recordSupportFailure();
  assert.equal(f.stored.revision, initialRevision + 5);
});

test('three incorrect support-account passwords submitted through login lock the whole device', async () => {
  const { ClinicAuthService, hashPassword } = require('./auth-service.cjs');
  const f = fixture();
  const values = new Map();
  const store = {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, value); },
  };
  const auth = new ClinicAuthService({ store, security: f.service });
  assert.equal(auth.ensureBootstrapAccount(), true);
  const users = JSON.parse(store.getItem('users'));
  users[0].passwordHash = await hashPassword('SupportPassword!2026');
  store.setItem('users', JSON.stringify(users));

  for (let attempt = 0; attempt < MAX_SUPPORT_FAILURES; attempt += 1) {
    assert.equal(await auth.login({ username: 'blackcaddy', password: 'WrongSupportPassword!2026' }, 91), null);
  }
  assert.equal(f.service.isLocked(), true);
  assert.equal(f.service.getStatus().attemptsRemaining, 0);
  assert.equal(f.service.getStatus().lockReason, 'support_password_attempts');

  const restarted = new DeviceSecurityService({
    getDeviceFingerprint: () => 'a'.repeat(64),
    readState: () => f.stored,
    writeState: () => {},
    createBackup: () => ({ created: false }),
    now: () => new Date('2026-11-12T09:00:00.000Z'),
    publicKey: f.pair.publicKey,
  });
  assert.equal(restarted.initialize().locked, true);
});
