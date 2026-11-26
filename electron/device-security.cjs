'use strict';
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const fs = require('node:fs');
const path = require('node:path');
function hashFile(filePath) { return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex'); }
function createDeviceLockBackup({ userDataDirectory, backupDirectory, now = new Date(), reason = 'device_mismatch' }) {
  if (typeof userDataDirectory !== 'string' || typeof backupDirectory !== 'string') throw new TypeError('Device-lock backup paths are required.');
  // Pending support challenges are one-time authorization state, not clinic data; never restore them from a backup.
  const candidates = ['clinic.sqlite', 'clinic.sqlite-wal', 'clinic.sqlite-shm', 'clinic-db-key.enc',
    'clinic-data.enc', 'clinic-sqlite-migration.json', 'clinic-sqlite-data-present',
    'clinic-recovery-key.enc', 'clinic-recovery-code-pending.enc', 'clinic-recovery-enrolled.json',
    'clinic-recovery-export-receipt.enc',
    'clinic-recovery-rotation-pending.enc'];
  const present = candidates.filter(name => {
    try { return fs.statSync(path.join(userDataDirectory, name)).isFile(); } catch { return false; }
  });
  if (present.length === 0) return { created: false, reason: 'no-clinic-data' };
  fs.mkdirSync(backupDirectory, { recursive: true, mode: 0o700 });
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const destination = path.join(backupDirectory, 'device-lock-' + stamp + '-' + crypto.randomUUID());
  const temporary = destination + '.tmp';
  fs.mkdirSync(temporary, { mode: 0o700 });
  try {
    const files = {};
    for (const name of present) {
      const source = path.join(userDataDirectory, name), target = path.join(temporary, name);
      fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
      const sourceHash = hashFile(source), targetHash = hashFile(target), size = fs.statSync(target).size;
      if (sourceHash !== targetHash || size !== fs.statSync(source).size) throw new Error('اعتبارسنجی نسخه پشتیبان پیش از قفل ناموفق بود.');
      files[name] = { size, sha256: targetHash };
    }
    const manifest = { version: 1, createdAt: now.toISOString(), reason,
      scope: 'encrypted-local-clinic-storage', files };
    const manifestPath = path.join(temporary, 'manifest.json');
    const fd = fs.openSync(manifestPath, 'wx', 0o600);
    try { fs.writeFileSync(fd, JSON.stringify(manifest, null, 2), 'utf8'); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    fs.renameSync(temporary, destination);
    return { created: true, directory: destination, fileCount: present.length };
  } catch (error) {
    fs.rmSync(temporary, { recursive: true, force: true });
    throw error;
  }
}

const DEVICE_SECURITY_VERSION = 1;
const MAX_SUPPORT_FAILURES = 3;
const SUPPORT_PUBLIC_KEY = '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAcmKOpTNJX5n5EdnJTEXxM6bKgv+GMQ+nLcbIR/FQXZ8=\n-----END PUBLIC KEY-----';
function sha256(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function createDeviceFingerprint(machineGuid, hardwareUuid) {
  const machine = String(machineGuid || '').trim().toLowerCase();
  const hardware = String(hardwareUuid || '').trim().toLowerCase();
  if (!machine || !hardware || /^0+$/.test(hardware.replace(/-/g, '')) || /^f+$/.test(hardware.replace(/-/g, ''))) {
    throw new Error('شناسه پایدار دستگاه ویندوز در دسترس نیست.');
  }
  return sha256('saadat-clinic-device-v1\0' + machine + '\0' + hardware);
}
function getWindowsDeviceFingerprint() {
  if (process.platform !== 'win32') throw new Error('ثبت شناسه دستگاه فقط روی ویندوز پشتیبانی می‌شود.');
  const machineOutput = execFileSync('reg.exe', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'],
    { encoding: 'utf8', windowsHide: true, timeout: 5000 });
  const machineMatch = machineOutput.match(/\bMachineGuid\s+REG_SZ\s+([^\r\n]+)/i);
  const machineGuid = machineMatch?.[1]?.trim();
  const hardwareOutput = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '(Get-CimInstance -ClassName Win32_ComputerSystemProduct -ErrorAction Stop).UUID'],
    { encoding: 'utf8', windowsHide: true, timeout: 8000 });
  const hardwareUuid = hardwareOutput.trim().split(/\r?\n/).pop()?.trim();
  return createDeviceFingerprint(machineGuid, hardwareUuid);
}

/**
 * Keep device binding stable between the unpackaged Electron development launcher
 * and the installed Windows application. Both must use the same hardware identity.
 * Non-Windows development runs use a deterministic local identity.
 */
function getRuntimeDeviceFingerprint({
  platform = process.platform,
  getWindowsFingerprint = getWindowsDeviceFingerprint,
  developmentIdentity = '',
} = {}) {
  if (platform === 'win32') {
    if (typeof getWindowsFingerprint !== 'function') {
      throw new TypeError('Windows device fingerprint provider is required.');
    }
    return getWindowsFingerprint();
  }
  return sha256('saadat-clinic-device-development-v2\\0' + String(platform) + '\\0' + String(developmentIdentity));
}
function localDate(now) {
  const date = now instanceof Date ? now : new Date(now);
  return String(date.getFullYear()) + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
}
function isFingerprint(value) { return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value); }
function assertDeviceStatePresentForExistingInstall(state, hasExistingClinicData) {
  if ((state === null || state === undefined) && hasExistingClinicData === true) {
    throw new Error('وضعیت ثبت دستگاه حذف شده یا در دسترس نیست؛ برای جلوگیری از استفاده غیرمجاز، فعال‌سازی مجدد لازم است.');
  }
  return state ?? null;
}
function isValidState(state) {
  return Boolean(state && typeof state === 'object' && !Array.isArray(state) &&
    state.version === DEVICE_SECURITY_VERSION && Number.isSafeInteger(state.revision) && state.revision >= 1 && isFingerprint(state.boundFingerprint) &&
    Number.isInteger(state.failedSupportAttempts) && state.failedSupportAttempts >= 0 &&
    state.failedSupportAttempts <= MAX_SUPPORT_FAILURES && typeof state.locked === 'boolean' &&
    typeof state.lastDailyCheck === 'string' &&
    (state.locked
      ? typeof state.lockReason === 'string' && typeof state.challengeId === 'string' && typeof state.lockedAt === 'string'
      : state.lockReason === null && state.challengeId === null));
}
function canonicalUnlockPayload(payload) {
  return JSON.stringify({
    version: payload.version, challengeId: payload.challengeId, deviceFingerprint: payload.deviceFingerprint,
    reason: payload.reason, issuedAt: payload.issuedAt, expiresAt: payload.expiresAt,
  });
}
class DeviceSecurityService {
  constructor({ getDeviceFingerprint, readState, writeState, createBackup, now = () => new Date(), publicKey = SUPPORT_PUBLIC_KEY }) {
    if (typeof getDeviceFingerprint !== 'function' || typeof readState !== 'function' ||
        typeof writeState !== 'function' || typeof createBackup !== 'function') {
      throw new TypeError('Device security requires fingerprint, persistence, and backup adapters.');
    }
    this.getDeviceFingerprint = getDeviceFingerprint;
    this.readState = readState;
    this.writeState = writeState;
    this.createBackup = createBackup;
    this.now = now;
    this.publicKey = publicKey;
    this.state = null;
    this.currentFingerprint = null;
  }
  makeInitialState(fingerprint) {
    return { version: DEVICE_SECURITY_VERSION, boundFingerprint: fingerprint, failedSupportAttempts: 0,
      locked: false, lockReason: null, challengeId: null, lockedAt: null, lastDailyCheck: localDate(this.now()), backupStatus: null };
  }
  persist() {
    this.state.revision = (Number.isSafeInteger(this.state.revision) ? this.state.revision : 0) + 1;
    this.writeState(this.state);
  }
  lock(reason, extra = {}) {
    if (this.state?.locked) return this.getStatus();
    this.state = { ...(this.state || this.makeInitialState(this.currentFingerprint)), locked: true,
      lockReason: reason, challengeId: crypto.randomUUID(), lockedAt: this.now().toISOString(), ...extra };
    this.persist();
    return this.getStatus();
  }
  lockForDeviceMismatch(currentFingerprint) {
    let backupStatus = { created: false, reason: 'not-attempted' };
    try {
      backupStatus = this.createBackup({ reason: 'device_mismatch', previousFingerprint: this.state.boundFingerprint, currentFingerprint });
    } catch (error) {
      backupStatus = { created: false, reason: 'backup-failed', message: error instanceof Error ? error.message.slice(0, 300) : 'unknown' };
    }
    this.currentFingerprint = currentFingerprint;
    return this.lock('device_mismatch', { observedFingerprint: currentFingerprint, backupStatus });
  }
  initialize() {
    let fingerprint;
    try {
      fingerprint = this.getDeviceFingerprint();
      if (!isFingerprint(fingerprint)) throw new Error('Device fingerprint is malformed.');
      this.currentFingerprint = fingerprint;
    } catch {
      this.currentFingerprint = null;
      this.state = this.makeInitialState('0'.repeat(64));
      return this.lock('device_identity_unavailable', { observedFingerprint: null, backupStatus: { created: false, reason: 'device-identity-unavailable' } });
    }
    let stored;
    try { stored = this.readState(); }
    catch {
      this.state = this.makeInitialState(fingerprint);
      return this.lock('state_integrity', { backupStatus: this.tryBackup('state_integrity') });
    }
    if (stored === null || stored === undefined) {
      this.state = this.makeInitialState(fingerprint);
      this.persist();
      return this.getStatus();
    }
    if (!isValidState(stored)) {
      this.state = this.makeInitialState(fingerprint);
      return this.lock('state_integrity', { backupStatus: this.tryBackup('state_integrity') });
    }
    this.state = stored;
    if (this.state.locked) {
      // A device-mismatch lock caused by an alternate runtime identity (for example,
      // launching the unpackaged app) can safely clear only on the original bound device.
      // Never auto-clear integrity or support-authentication locks.
      if (this.state.lockReason === 'device_mismatch' && this.state.boundFingerprint === fingerprint) {
        this.state = { ...this.state, failedSupportAttempts: 0,
          locked: false, lockReason: null, challengeId: null, lockedAt: null,
          observedFingerprint: null, backupStatus: null, lastDailyCheck: localDate(this.now()) };
        this.persist();
        return this.getStatus();
      }
      // A moved installation can also fail DPAPI decryption on the new Windows device.
      // Keep the lock and retry the encrypted snapshot on each launch until it succeeds or confirms no clinic data.
      if (['device_mismatch', 'state_integrity', 'device_identity_unavailable'].includes(this.state.lockReason) &&
          this.state.backupStatus?.created !== true &&
          this.state.backupStatus?.reason !== 'no-clinic-data') {
        this.state.backupStatus = this.tryBackup(this.state.lockReason);
        this.persist();
      }
      return this.getStatus();
    }
    if (stored.boundFingerprint !== fingerprint) return this.lockForDeviceMismatch(fingerprint);
    const today = localDate(this.now());
    if (stored.lastDailyCheck !== today) { this.state.lastDailyCheck = today; this.persist(); }
    return this.getStatus();
  }
  tryBackup(reason) {
    try { return this.createBackup({ reason, currentFingerprint: this.currentFingerprint }); }
    catch (error) { return { created: false, reason: 'backup-failed', message: error instanceof Error ? error.message.slice(0, 300) : 'unknown' }; }
  }
  checkDaily() {
    if (!this.state) return this.initialize();
    if (this.state.locked) return this.getStatus();
    const today = localDate(this.now());
    if (this.state.lastDailyCheck === today) return this.getStatus();
    let fingerprint;
    try {
      fingerprint = this.getDeviceFingerprint();
      if (!isFingerprint(fingerprint)) throw new Error('Device fingerprint is malformed.');
    } catch { return this.lock('device_identity_unavailable', { backupStatus: this.tryBackup('device_identity_unavailable') }); }
    this.currentFingerprint = fingerprint;
    if (fingerprint !== this.state.boundFingerprint) return this.lockForDeviceMismatch(fingerprint);
    this.state.lastDailyCheck = today;
    this.persist();
    return this.getStatus();
  }
  recordSupportFailure() {
    if (!this.state || this.state.locked) return this.getStatus();
    this.state.failedSupportAttempts = Math.min(MAX_SUPPORT_FAILURES, this.state.failedSupportAttempts + 1);
    if (this.state.failedSupportAttempts >= MAX_SUPPORT_FAILURES) return this.lock('support_password_attempts');
    this.persist();
    return this.getStatus();
  }
  recordSupportSuccess() {
    if (!this.state || this.state.locked) return this.getStatus();
    if (this.state.failedSupportAttempts !== 0) { this.state.failedSupportAttempts = 0; this.persist(); }
    return this.getStatus();
  }
  isLocked() { return Boolean(this.state?.locked); }
  getStatus() {
    if (!this.state) return Object.freeze({ locked: false, attemptsRemaining: MAX_SUPPORT_FAILURES, supportRequest: null });
    const locked = Boolean(this.state.locked);
    const rawBackup = this.state.backupStatus;
    const backupStatus = rawBackup && typeof rawBackup === 'object' ? Object.freeze({
      created: rawBackup.created === true,
      reason: typeof rawBackup.reason === 'string' ? rawBackup.reason : null,
      fileCount: Number.isSafeInteger(rawBackup.fileCount) ? rawBackup.fileCount : null,
    }) : null;
    const supportRequest = locked ? Object.freeze({
      version: DEVICE_SECURITY_VERSION, challengeId: this.state.challengeId,
      deviceFingerprint: this.currentFingerprint || this.state.observedFingerprint || this.state.boundFingerprint,
      reason: this.state.lockReason, createdAt: this.state.lockedAt, backupStatus,
    }) : null;
    const backupRequired = ['device_mismatch', 'state_integrity', 'device_identity_unavailable'].includes(this.state.lockReason);
    const backupFailed = locked && backupRequired &&
      backupStatus?.created !== true && backupStatus?.reason !== 'no-clinic-data';
    return Object.freeze({
      locked, lockReason: locked ? this.state.lockReason : null,
      attemptsRemaining: Math.max(0, MAX_SUPPORT_FAILURES - this.state.failedSupportAttempts),
      supportRequest,
      message: !locked ? null : backupFailed
        ? 'وضعیت امنیتی یا شناسه دستگاه قابل تأیید نیست و نرم‌افزار قفل شد؛ تهیه نسخه پشتیبان خودکار هنوز موفق نبوده است. اطلاعات اصلی حذف نشده‌اند؛ برنامه در اجرای بعدی دوباره برای پشتیبان‌گیری تلاش می‌کند. برای بررسی و فعال‌سازی با پشتیبان تماس بگیرید.'
        : 'نرم‌افزار روی این دستگاه قفل شده است. برای دریافت مجوز بازگشایی با پشتیبان نرم‌افزار تماس بگیرید.',
    });
  }
  unlock(token) {
    if (!this.state?.locked) throw new Error('دستگاه در وضعیت قفل نیست.');
    const snapshotRequired = ['device_mismatch', 'state_integrity', 'device_identity_unavailable'].includes(this.state.lockReason);
    if (snapshotRequired && this.state.backupStatus?.created !== true &&
        this.state.backupStatus?.reason !== 'no-clinic-data') {
      throw new Error('تا زمان تهیه نسخه پشتیبان رمزنگاری‌شده، بازگشایی نرم‌افزار مجاز نیست.');
    }
    if (!token || typeof token !== 'object' || Array.isArray(token) || !token.payload ||
        typeof token.payload !== 'object' || typeof token.signature !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(token.signature)) {
      throw new Error('مجوز بازگشایی معتبر نیست.');
    }
    const payload = token.payload;
    const now = this.now().getTime();
    const currentFingerprint = this.getDeviceFingerprint();
    if (payload.version !== DEVICE_SECURITY_VERSION || payload.challengeId !== this.state.challengeId ||
        payload.deviceFingerprint !== currentFingerprint || payload.reason !== this.state.lockReason ||
        !Number.isSafeInteger(payload.issuedAt) || !Number.isSafeInteger(payload.expiresAt) ||
        payload.issuedAt > now + 5 * 60 * 1000 || payload.expiresAt <= now ||
        payload.expiresAt - payload.issuedAt > 60 * 60 * 1000) {
      throw new Error('این مجوز برای درخواست یا دستگاه فعلی صادر نشده یا اعتبار زمانی آن پایان یافته است.');
    }
    const signature = Buffer.from(token.signature, 'base64');
    if (!crypto.verify(null, Buffer.from(canonicalUnlockPayload(payload)), this.publicKey, signature)) {
      throw new Error('امضای مجوز بازگشایی معتبر نیست.');
    }
    this.currentFingerprint = currentFingerprint;
    this.state = { ...this.state, boundFingerprint: currentFingerprint, failedSupportAttempts: 0,
      locked: false, lockReason: null, challengeId: null, lockedAt: null, observedFingerprint: null,
      backupStatus: null, lastDailyCheck: localDate(this.now()) };
    this.persist();
    return this.getStatus();
  }
}
module.exports = { DeviceSecurityService, createDeviceFingerprint, getWindowsDeviceFingerprint, getRuntimeDeviceFingerprint,
  canonicalUnlockPayload, createDeviceLockBackup, assertDeviceStatePresentForExistingInstall, SUPPORT_PUBLIC_KEY, MAX_SUPPORT_FAILURES };
