const { app, BrowserWindow, shell, ipcMain, safeStorage, session, dialog } = require('electron');
const path = require('node:path');
const { registerHostPocIdentityBridge } = require('./host-poc-bridge.cjs');
const { isTrustedRendererUrl } = require('./trust.cjs');
const { DeviceSecurityService, getRuntimeDeviceFingerprint, createDeviceLockBackup, assertDeviceStatePresentForExistingInstall } = require('./device-security.cjs');
const { OfflineLicenseService } = require('./license-service.cjs');
const { mergeSafeUserUpdates, updateOwnToothNumberDisplay } = require('./user-management.cjs');
const { hasKeyPermission, canReadTreatmentTariffCatalog, hasScopedStaffSelectionPermission } = require('./storage-permissions.cjs');
const { createClinicStorageSetManyIpcHandler, assertActivityCollectionUsesPatch } = require('./storage-write-handler.cjs');
const { sanitizePatientList, sanitizeAppointmentList, sanitizeTreatmentList, canReadTreatmentHistory, sanitizePaymentList, sanitizeInsuranceReceiptList, sanitizeInstallmentPlanList, sanitizeRestrictedInstallmentPlans, getPatientInstallmentAccess, mergeRestrictedInstallmentPlanUpdates, getRestrictedInstallmentBalanceDeltas, getRestrictedInstallmentPaymentDeltas, validateRestrictedInstallmentReceipts, assertSingleInstallmentWriteAllowed, getCurrentJalaliDateTehran, createTreatmentFinancialAuditEvents, createFinancialAuditEvents, prepareTreatmentUpdateWithAudit, mergeSafeAuditUpdates, sanitizeStaffList, sanitizeShiftList, sanitizeClaimList, sanitizeInsurerList, sanitizeTariffList, mergePatientUpdates, calculatePatientBalanceDeltas, validateInsuranceClaimReceipts, mergeAppointments, mergeTreatments, validateReferralInsuranceCapTreatmentUpdates, mergePayments, mergeStaffUpdates, mergeClaims, mergeInsuranceReceipts, mergeExpenses, mergeInsurers, mergeTariffs, mergeDoctorCommissionPayments, authorizeWorkDayUpdate, createWorkDaySnapshotFromRecords } = require('./storage-authorization.cjs');

let mainWindow = null;
const TRUSTED_RENDERER_PATH = path.resolve(__dirname, '..', 'dist', 'index.html');

function getSenderWindow(event) {
  // Only the single, top-level application window may invoke native capabilities.
  if (event.senderFrame !== event.sender.mainFrame) return null;
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win !== mainWindow || win.isDestroyed()) return null;
  return win;
}

ipcMain.on('clinic-window:minimize', (event) => {
  getSenderWindow(event)?.minimize();
});

ipcMain.on('clinic-window:toggle-maximize', (event) => {
  const win = getSenderWindow(event);
  if (!win) return;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
});

ipcMain.on('clinic-window:close', (event) => {
  getSenderWindow(event)?.close();
});


const fs = require('node:fs');
const crypto = require('node:crypto');
const RENDERER_DIAGNOSTICS_FILE = () => path.join(app.getPath('userData'), 'renderer-diagnostics.log');

function writeRendererDiagnostic(eventName, detail) {
  try {
    const file = RENDERER_DIAGNOSTICS_FILE();
    try {
      if (fs.existsSync(file) && fs.statSync(file).size > 512 * 1024) {
        fs.writeFileSync(file, '[diagnostics rotated]\n', 'utf8');
      }
    } catch { /* Continue with append; diagnostics must never block the clinic UI. */ }
    let serialized = '';
    try {
      serialized = typeof detail === 'string' ? detail : JSON.stringify(detail);
    } catch {
      serialized = String(detail);
    }
    fs.appendFileSync(file,
      '[' + new Date().toISOString() + '] ' + eventName + ' ' + String(serialized || '').slice(0, 6000) + '\n',
      'utf8');
  } catch (error) {
    console.error('Could not write renderer diagnostics:', error?.message || error);
  }
}

const Database = require('better-sqlite3-multiple-ciphers');
const { ClinicSqliteStore, STORAGE_KEYS } = require('./sqlite-store.cjs');
const { createAutomaticBackup, millisecondsUntilNextCalendarDay } = require('./automatic-backups.cjs');
const { ClinicAuthService, verifyPassword } = require('./auth-service.cjs');
const { migratePermissionSchema, ACTIVE_PERMISSION_IDS } = require('./permission-migration.cjs');
const { createEncryptedBackup, createStorageSnapshot } = require('./portable-backup.cjs');
const {
  createRecoveryEnvelope, unwrapDatabaseKey, databaseKeysMatch,
  rotateRecoveryEnvelope, readRecoveryEnvelope, writeRecoveryEnvelope,
} = require('./clinic-recovery.cjs');
const {
  createSupportRecoveryRequest, validateSupportRecoveryRequest, getSupportRecoveryChallengeId,
  revokePendingSupportRecoveryRequest, verifySupportRecoveryToken,
} = require('./clinic-recovery-support.cjs');
const { CLINIC_RECOVERY_SUPPORT_PUBLIC_KEY } = require('./clinic-recovery-support-public-key.cjs');
const {
  writeTransferManifest,
  verifyTransferPackage,
  DATABASE_FILE_NAME: TRANSFER_DATABASE_FILE_NAME,
  RECOVERY_FILE_NAME: TRANSFER_RECOVERY_FILE_NAME,
} = require('./clinic-transfer-package.cjs');
const { normalizeLegacyStorageSnapshot } = require('./rial-currency-migration.cjs');
const { readCompletedMigrationMarker, writeCompletedMigrationMarker, hasPersistedDataMarker, writePersistedDataMarker, assertPersistedDatabasePresent } = require('./legacy-migration.cjs');

const DATABASE_FILE = () => path.join(app.getPath('userData'), 'clinic.sqlite');
const DATABASE_KEY_FILE = () => path.join(app.getPath('userData'), 'clinic-db-key.enc');
const LEGACY_STORAGE_FILE = () => path.join(app.getPath('userData'), 'clinic-data.enc');
const SQLITE_MIGRATION_MARKER = () => path.join(app.getPath('userData'), 'clinic-sqlite-migration.json');
const SQLITE_DATA_MARKER = () => path.join(app.getPath('userData'), 'clinic-sqlite-data-present');
const AUTOMATIC_BACKUP_DIRECTORY = () => path.join(app.getPath('userData'), 'automatic-backups');
const CLINIC_RECOVERY_ENVELOPE_FILE = () => path.join(app.getPath('userData'), 'clinic-recovery-key.enc');
const CLINIC_RECOVERY_PENDING_CODE_FILE = () => path.join(app.getPath('userData'), 'clinic-recovery-code-pending.enc');
const CLINIC_RECOVERY_ENROLLED_FILE = () => path.join(app.getPath('userData'), 'clinic-recovery-enrolled.json');
const CLINIC_RECOVERY_EXPORT_RECEIPT_FILE = () => path.join(app.getPath('userData'), 'clinic-recovery-export-receipt.enc');
const CLINIC_RECOVERY_ROTATION_PENDING_FILE = () => path.join(app.getPath('userData'), 'clinic-recovery-rotation-pending.enc');
const CLINIC_RECOVERY_SUPPORT_REQUEST_FILE = () => path.join(app.getPath('userData'), 'clinic-recovery-support-request.enc');
const CLINIC_RECOVERY_SUPPORT_CONSUMED_FILE = () => path.join(app.getPath('userData'), 'clinic-recovery-support-consumed.enc');
let automaticBackupTimer = null;
let deviceSecurityTimer = null;
let supportRecoveryInProgress = false;
let clinicRecoveryRotationInProgress = false;
let clinicTransferInProgress = false;

const AUTOMATIC_BACKUP_RETRY_DELAYS_MS = [5 * 60 * 1000, 15 * 60 * 1000, 60 * 60 * 1000];

// Event-driven daily maintenance avoids waking the Electron main process every 15 minutes.
function runDailyAutomaticBackup() {
  if (clinicTransferInProgress || clinicRecoveryRotationInProgress) return true;
  if (clinicRecoveryEnrollmentRequired || storageStartupError || !clinicStore || !clinicStore.hasStoredData()) return false;
  try {
    const result = createAutomaticBackup({
      store: clinicStore,
      databasePath: DATABASE_FILE(),
      keyPath: DATABASE_KEY_FILE(),
      backupDirectory: AUTOMATIC_BACKUP_DIRECTORY(),
      retention: 7,
    });
    if (result.created) console.info('Encrypted local clinic backup created for', result.date);
    return false;
  } catch (error) {
    console.error('Daily encrypted clinic backup was deferred:', error.message);
    return true;
  }
}

function scheduleNextAutomaticBackup(retryAttempt = null) {
  const retrying = Number.isSafeInteger(retryAttempt)
    && retryAttempt >= 0
    && retryAttempt < AUTOMATIC_BACKUP_RETRY_DELAYS_MS.length;
  const delay = retrying
    ? AUTOMATIC_BACKUP_RETRY_DELAYS_MS[retryAttempt]
    : millisecondsUntilNextCalendarDay(new Date(), 'Asia/Tehran');
  automaticBackupTimer = setTimeout(() => {
    automaticBackupTimer = null;
    const retryRequired = runDailyAutomaticBackup();
    if (retryRequired && (!retrying || retryAttempt + 1 < AUTOMATIC_BACKUP_RETRY_DELAYS_MS.length)) {
      scheduleNextAutomaticBackup(retrying ? retryAttempt + 1 : 0);
    } else {
      scheduleNextAutomaticBackup();
    }
  }, delay);
}

function runDailyDeviceSecurityCheck() {
  if (!deviceSecurity) return;
  const wasLocked = deviceSecurity.isLocked();
  const status = deviceSecurity.checkDaily();
  if (!wasLocked && status.locked) {
    clinicAuth?.clearAllSessions();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reload();
  }
}

function scheduleNextDeviceSecurityCheck() {
  const localTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const delay = millisecondsUntilNextCalendarDay(new Date(), localTimeZone);
  deviceSecurityTimer = setTimeout(() => {
    deviceSecurityTimer = null;
    runDailyDeviceSecurityCheck();
    scheduleNextDeviceSecurityCheck();
  }, delay);
}
let clinicStore = null;
let storageStartupError = null;
const restrictedInstallmentSelectionBySender = new Map();
let clinicAuth = null;
let clinicRecoveryEnrollmentRequired = false;
const managerRecoveryAttempts = new Map();
let deviceSecurity = null;
let offlineLicenseService = null;

async function assertSafeStorageAvailable() {
  const available = typeof safeStorage.isAsyncEncryptionAvailable === 'function'
    ? await safeStorage.isAsyncEncryptionAvailable()
    : safeStorage.isEncryptionAvailable();
  if (!available) throw new Error('رمزنگاری امن ویندوز در دسترس نیست؛ برای جلوگیری از ذخیره ناامن، برنامه متوقف شد.');
}

async function encryptWithSafeStorage(value) {
  if (typeof safeStorage.encryptStringAsync === 'function') return safeStorage.encryptStringAsync(value);
  return safeStorage.encryptString(value);
}

async function decryptWithSafeStorage(value) {
  if (typeof safeStorage.decryptStringAsync === 'function') {
    const decrypted = await safeStorage.decryptStringAsync(value);
    if (!decrypted || typeof decrypted.result !== 'string') throw new Error('رمزگشایی اطلاعات محافظت‌شده ناموفق بود.');
    return decrypted.result;
  }
  return safeStorage.decryptString(value);
}

const DEVICE_SECURITY_STATE_FILE = () => path.join(app.getPath('userData'), 'device-security.enc');
const DEVICE_SECURITY_REGISTRY_KEY = 'HKCU\\Software\\SaadatClinic\\DeviceSecurity';

function readRegistryDeviceState() {
  if (process.platform !== 'win32') return null;
  try {
    const output = require('node:child_process').execFileSync('reg.exe', [
      'query', DEVICE_SECURITY_REGISTRY_KEY, '/v', 'StateBlob',
    ], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    return output.match(/\bStateBlob\s+REG_SZ\s+([^\r\n]+)/i)?.[1]?.trim() || null;
  } catch { return null; }
}

function writeRegistryDeviceState(blob) {
  if (process.platform !== 'win32') return;
  try {
    require('node:child_process').execFileSync('reg.exe', [
      'add', DEVICE_SECURITY_REGISTRY_KEY, '/v', 'StateBlob', '/t', 'REG_SZ', '/d', blob, '/f',
    ], { encoding: 'utf8', windowsHide: true, timeout: 5000, stdio: 'pipe' });
  } catch {
    // The encrypted userData file remains the primary store; a missing registry mirror is repaired on next launch.
  }
}

function decodeProtectedDeviceState(blob) {
  if (typeof blob !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(blob)) throw new Error('Device security state encoding is invalid.');
  const decoded = JSON.parse(safeStorage.decryptString(Buffer.from(blob, 'base64')));
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) throw new Error('Device security state is invalid.');
  return decoded;
}

function writeProtectedDeviceState(state) {
  const file = DEVICE_SECURITY_STATE_FILE();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const blob = safeStorage.encryptString(JSON.stringify(state)).toString('base64');
  const temporary = file + '.tmp-' + process.pid + '-' + crypto.randomUUID();
  const fd = fs.openSync(temporary, 'wx', 0o600);
  try { fs.writeFileSync(fd, blob, 'utf8'); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
  fs.renameSync(temporary, file);
  writeRegistryDeviceState(blob);
}

function readProtectedDeviceState() {
  const file = DEVICE_SECURITY_STATE_FILE();
  let fileBlob = null;
  let fileReadError = null;
  try {
    if (fs.existsSync(file)) fileBlob = fs.readFileSync(file, 'utf8').trim();
  } catch (error) {
    fileReadError = error;
  }
  const registryBlob = readRegistryDeviceState();
  if (!fileBlob && !registryBlob) {
    if (fileReadError) throw fileReadError;
    return null;
  }

  // Each mirror is independently authenticated by Windows DPAPI. A damaged or stale
  // mirror must not invalidate the other mirror when the other one decrypts correctly.
  let fileState = null;
  let registryState = null;
  let fileError = null;
  let registryError = null;
  if (fileBlob) {
    try { fileState = decodeProtectedDeviceState(fileBlob); }
    catch (error) { fileError = error; }
  }
  if (registryBlob) {
    try { registryState = decodeProtectedDeviceState(registryBlob); }
    catch (error) { registryError = error; }
  }

  if (!fileState && !registryState) {
    throw new Error('Both protected device-security mirrors failed authentication.', {
      cause: fileError || registryError || undefined,
    });
  }

  let state = fileState || registryState;
  if (fileState && registryState && JSON.stringify(fileState) !== JSON.stringify(registryState)) {
    const fileRevision = Number.isSafeInteger(fileState.revision) ? fileState.revision : 0;
    const registryRevision = Number.isSafeInteger(registryState.revision) ? registryState.revision : 0;
    if (fileRevision === registryRevision) throw new Error('Authenticated device security mirrors conflict at the same revision.');
    state = fileRevision > registryRevision ? fileState : registryState;
  }

  // Repair missing, corrupt, or older mirrors from the newest authenticated copy.
  if (!fileState || !registryState ||
      (fileState && registryState && JSON.stringify(fileState) !== JSON.stringify(registryState))) {
    writeProtectedDeviceState(state);
  }
  return state;
}

function getApplicationDeviceFingerprint() {
  return getRuntimeDeviceFingerprint({
    platform: process.platform,
    developmentIdentity: app.getPath('home'),
  });
}

function initializeOfflineLicense() {
  offlineLicenseService = new OfflineLicenseService({
    licensePath: path.join(app.getPath('userData'), 'owner-license.json'),
    getDeviceFingerprint: getApplicationDeviceFingerprint,
  });
  return offlineLicenseService.getStatus();
}

function initializeDeviceSecurity() {
  deviceSecurity = new DeviceSecurityService({
    getDeviceFingerprint: getApplicationDeviceFingerprint,
    readState: () => assertDeviceStatePresentForExistingInstall(
      readProtectedDeviceState(),
      [DATABASE_FILE(), DATABASE_KEY_FILE(), LEGACY_STORAGE_FILE(), SQLITE_MIGRATION_MARKER(), SQLITE_DATA_MARKER()]
        .some(file => fs.existsSync(file))
    ),
    writeState: writeProtectedDeviceState,
    createBackup: ({ reason } = {}) => {
      // If SQLite is open, checkpoint WAL before copying its encrypted files.
      // A busy checkpoint must never be followed by an inconsistent raw snapshot.
      if (clinicStore && !storageStartupError && clinicStore.hasStoredData()) {
        const checkpoint = clinicStore.db.pragma('wal_checkpoint(TRUNCATE)')[0];
        if (checkpoint && checkpoint.busy) {
          throw new Error('دیتابیس هنوز در حال استفاده است؛ تهیه نسخه پشتیبان امن تا آزاد شدن دیتابیس به تعویق افتاد.');
        }
      }
      return createDeviceLockBackup({
        userDataDirectory: app.getPath('userData'),
        backupDirectory: path.join(app.getPath('userData'), 'device-lock-backups'),
        reason,
      });
    },
  });
  return deviceSecurity.initialize();
}

const RECOVERY_MARKER_FILE = () => path.join(app.getPath('userData'), 'clinic-recovery-pending.json');

function writeRecoveryMarker(marker) {
  const file = RECOVERY_MARKER_FILE();
  const temporary = file + '.tmp-' + process.pid + '-' + Date.now();
  const descriptor = fs.openSync(temporary, 'wx', 0o600);
  try {
    fs.writeFileSync(descriptor, JSON.stringify(marker), 'utf8');
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
  fs.renameSync(temporary, file);
}

async function restoreInterruptedStorageRecovery() {
  const markerFile = RECOVERY_MARKER_FILE();
  if (!fs.existsSync(markerFile)) return;
  let marker;
  try { marker = JSON.parse(fs.readFileSync(markerFile, 'utf8')); }
  catch { throw new Error('نشانگر بازیابی دیتابیس خراب است؛ فایل‌های بازیابی برای بررسی دستی حفظ شدند.'); }
  if (!marker || marker.version !== 1 || typeof marker.complete !== 'boolean' || !Array.isArray(marker.files)) {
    throw new Error('ساختار نشانگر بازیابی دیتابیس معتبر نیست؛ فایل‌های موجود حفظ شدند.');
  }
  if (marker.complete) {
    await fs.promises.unlink(markerFile);
    return;
  }

  const allowed = new Set([
    DATABASE_FILE(),
    DATABASE_FILE() + '-wal',
    DATABASE_FILE() + '-shm',
    DATABASE_KEY_FILE(),
    LEGACY_STORAGE_FILE(),
    SQLITE_MIGRATION_MARKER(),
    SQLITE_DATA_MARKER(),
    CLINIC_RECOVERY_ENVELOPE_FILE(),
    CLINIC_RECOVERY_PENDING_CODE_FILE(),
    CLINIC_RECOVERY_ENROLLED_FILE(),
    CLINIC_RECOVERY_EXPORT_RECEIPT_FILE(),
    CLINIC_RECOVERY_SUPPORT_REQUEST_FILE(),
    CLINIC_RECOVERY_ROTATION_PENDING_FILE(),
  ]);
  for (const entry of [...marker.files].reverse()) {
    if (!entry || !allowed.has(entry.original) ||
        (entry.backup !== null && (typeof entry.backup !== 'string' ||
          !entry.backup.startsWith(entry.original + '.recovery-') || !entry.backup.endsWith('.bak')))) {
      throw new Error('مسیر فایل در نشانگر بازیابی معتبر نیست؛ برای جلوگیری از حذف اشتباه، عملیات متوقف شد.');
    }
    if (entry.backup && fs.existsSync(entry.backup)) {
      if (fs.existsSync(entry.original)) await fs.promises.unlink(entry.original);
      await fs.promises.rename(entry.backup, entry.original);
    } else if (entry.backup === null && fs.existsSync(entry.original)) {
      await fs.promises.unlink(entry.original);
    }
  }
  await fs.promises.unlink(markerFile);
}

async function writeKeyFile(filePath, encrypted) {
  const temporary = filePath + '.tmp-' + process.pid + '-' + Date.now();
  const handle = await fs.promises.open(temporary, 'wx', 0o600);
  try {
    await handle.writeFile(encrypted);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await fs.promises.rename(temporary, filePath);
}

async function loadDatabaseEncryptionKey() {
  const keyFile = DATABASE_KEY_FILE();
  const databaseFile = DATABASE_FILE();
  if (fs.existsSync(keyFile)) {
    let envelope;
    try {
      envelope = JSON.parse(await decryptWithSafeStorage(fs.readFileSync(keyFile)));
    } catch {
      throw new Error('کلید رمزنگاری دیتابیس قابل بازیابی نیست؛ فایل‌های موجود حفظ شدند و دیتابیس جدید ساخته نشد.');
    }
    if (!envelope || envelope.version !== 1 || typeof envelope.key !== 'string') {
      throw new Error('ساختار کلید رمزنگاری دیتابیس معتبر نیست.');
    }
    const key = Buffer.from(envelope.key, 'base64');
    if (key.length !== 32) throw new Error('طول کلید رمزنگاری دیتابیس معتبر نیست.');
    return key;
  }

  // Never generate a replacement key for an existing database: that would make its data inaccessible.
  if (fs.existsSync(databaseFile)) {
    throw new Error('فایل دیتابیس وجود دارد اما کلید محافظت‌شده آن پیدا نشد؛ از بازنویسی دیتابیس جلوگیری شد.');
  }

  const key = crypto.randomBytes(32);
  const envelope = JSON.stringify({ version: 1, key: key.toString('base64') });
  const encrypted = await encryptWithSafeStorage(envelope);
  await fs.promises.mkdir(path.dirname(keyFile), { recursive: true });
  await writeKeyFile(keyFile, encrypted);
  return key;
}

async function archiveClinicRecoveryFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const archivePath = filePath + '.invalid-' + Date.now() + '-' + crypto.randomUUID() + '.bak';
  await fs.promises.rename(filePath, archivePath);
}

async function issueNewClinicRecoveryEnrollment(databaseKey) {
  const generated = createRecoveryEnvelope(databaseKey);
  const pendingPath = CLINIC_RECOVERY_PENDING_CODE_FILE();
  const envelopePath = CLINIC_RECOVERY_ENVELOPE_FILE();
  const enrolledPath = CLINIC_RECOVERY_ENROLLED_FILE();
  const receiptPath = CLINIC_RECOVERY_EXPORT_RECEIPT_FILE();
  const encryptedPendingCode = await encryptWithSafeStorage(generated.code);
  if (fs.existsSync(pendingPath)) await archiveClinicRecoveryFile(pendingPath);
  if (fs.existsSync(envelopePath)) await archiveClinicRecoveryFile(envelopePath);
  if (fs.existsSync(enrolledPath)) await archiveClinicRecoveryFile(enrolledPath);
  if (fs.existsSync(receiptPath)) await archiveClinicRecoveryFile(receiptPath);
  await writeKeyFile(pendingPath, encryptedPendingCode);
  writeRecoveryEnvelope(envelopePath, generated.envelope);
  clinicRecoveryEnrollmentRequired = true;
}

async function initializeClinicRecoverySystem(databaseKey) {
  if (!Buffer.isBuffer(databaseKey) || databaseKey.length !== 32) {
    throw new Error('کلید دیتابیس برای آماده‌سازی بازیابی معتبر نیست.');
  }
  const envelopePath = CLINIC_RECOVERY_ENVELOPE_FILE();
  const pendingPath = CLINIC_RECOVERY_PENDING_CODE_FILE();
  const enrolledPath = CLINIC_RECOVERY_ENROLLED_FILE();
  const hasEnvelope = fs.existsSync(envelopePath);
  const hasPending = fs.existsSync(pendingPath);
  const hasEnrolledMarker = fs.existsSync(enrolledPath);
  const rotationPath = CLINIC_RECOVERY_ROTATION_PENDING_FILE();

  if (fs.existsSync(rotationPath) && hasEnvelope) {
    try {
      const staged = JSON.parse(await decryptWithSafeStorage(fs.readFileSync(rotationPath)));
      const activeEnvelope = readRecoveryEnvelope(envelopePath);
      const candidate = staged?.envelope;
      if (staged && staged.version === 1 && typeof staged.code === 'string' &&
          candidate && candidate.clinicId === activeEnvelope.clinicId &&
          (candidate.revision === activeEnvelope.revision + 1 || candidate.revision === activeEnvelope.revision) &&
          databaseKeysMatch(unwrapDatabaseKey(staged.code, candidate), databaseKey)) {
        clinicRecoveryEnrollmentRequired = true;
        return;
      }
    } catch {
      // A malformed staged rotation never replaces the active envelope; keep it for inspection.
    }
    await archiveClinicRecoveryFile(rotationPath);
  }

  if (hasEnrolledMarker && hasEnvelope) {
    try {
      const marker = JSON.parse(fs.readFileSync(enrolledPath, 'utf8'));
      const envelope = readRecoveryEnvelope(envelopePath);
      if (marker && marker.version === 1 && marker.clinicId === envelope.clinicId &&
          marker.revision === envelope.revision && typeof marker.confirmedAt === 'string') {
        if (hasPending) await archiveClinicRecoveryFile(pendingPath);
        clinicRecoveryEnrollmentRequired = false;
        return;
      }
    } catch {
      // The DPAPI-protected database key is already open. Reissue only the recovery credential;
      // never replace, clear, or re-encrypt the clinic database.
    }
  }

  if (!hasEnrolledMarker && hasEnvelope && hasPending) {
    try {
      const pendingCode = await decryptWithSafeStorage(fs.readFileSync(pendingPath));
      const envelope = readRecoveryEnvelope(envelopePath);
      const recoveredKey = unwrapDatabaseKey(pendingCode, envelope);
      if (databaseKeysMatch(recoveredKey, databaseKey)) {
        clinicRecoveryEnrollmentRequired = true;
        return;
      }
    } catch {
      // A broken pending recovery code is recoverable while the current DPAPI key still opens the DB.
    }
  }

  // Missing, malformed, or inconsistent recovery metadata is repaired with the already-open DB key.
  // The old recovery files are preserved as .bak files and the manager must save/confirm a new code.
  await issueNewClinicRecoveryEnrollment(databaseKey);
}

function createClinicRecoveryAuditEvent(action, details, actorId = 'system-recovery', actorName = 'بازیابی امن مطب') {
  return {
    id: 'log_recovery_' + crypto.randomUUID(),
    timestampJalali: getCurrentJalaliDateTehran() + ' - ' + new Date().toLocaleTimeString('fa-IR'),
    actorId,
    actorName,
    module: 'امنیت و بازیابی',
    action,
    target: 'حساب مدیر مطب',
    details,
    outcome: 'success',
  };
}

async function getVerifiedPendingRecoveryCode() {
  if (!clinicRecoveryEnrollmentRequired || !clinicStore || storageStartupError) {
    throw new Error('کد بازیابی در وضعیت انتظار تأیید نیست.');
  }
  const databaseKey = await loadDatabaseEncryptionKey();
  const rotationPath = CLINIC_RECOVERY_ROTATION_PENDING_FILE();
  if (fs.existsSync(rotationPath)) {
    let staged;
    try { staged = JSON.parse(await decryptWithSafeStorage(fs.readFileSync(rotationPath))); }
    catch { throw new Error('اطلاعات تعویض کد بازیابی قابل خواندن نیست؛ کد قبلی همچنان فعال است.'); }
    const activeEnvelope = readRecoveryEnvelope(CLINIC_RECOVERY_ENVELOPE_FILE());
    const candidate = staged?.envelope;
    if (!staged || staged.version !== 1 || typeof staged.code !== 'string' ||
        !candidate || candidate.clinicId !== activeEnvelope.clinicId ||
        (candidate.revision !== activeEnvelope.revision + 1 && candidate.revision !== activeEnvelope.revision)) {
      throw new Error('نسخه کد بازیابی جدید با دیتابیس فعلی مطابقت ندارد؛ کد قبلی حفظ شده است.');
    }
    const recoveredKey = unwrapDatabaseKey(staged.code, candidate);
    if (!databaseKeysMatch(recoveredKey, databaseKey)) {
      throw new Error('کد جدید با کلید دیتابیس فعلی مطابقت ندارد؛ کد قبلی همچنان فعال است.');
    }
    return { code: staged.code, envelope: candidate, rotation: true };
  }

  const pendingPath = CLINIC_RECOVERY_PENDING_CODE_FILE();
  if (!fs.existsSync(pendingPath)) throw new Error('کد بازیابی موقت پیدا نشد؛ اطلاعات مطب تغییر نکرد.');
  const code = await decryptWithSafeStorage(fs.readFileSync(pendingPath));
  const envelope = readRecoveryEnvelope(CLINIC_RECOVERY_ENVELOPE_FILE());
  const recoveredKey = unwrapDatabaseKey(code, envelope);
  if (!databaseKeysMatch(recoveredKey, databaseKey)) throw new Error('کد بازیابی با کلید دیتابیس فعلی مطابقت ندارد.');
  return { code, envelope, rotation: false };
}

async function readConsumedSupportRecoveryChallenges() {
  const file = CLINIC_RECOVERY_SUPPORT_CONSUMED_FILE();
  if (!fs.existsSync(file)) return [];
  let parsed;
  try { parsed = JSON.parse(await decryptWithSafeStorage(fs.readFileSync(file))); }
  catch { throw new Error('تاریخچه مجوزهای پشتیبانی قابل تأیید نیست؛ برای جلوگیری از استفاده مجدد، بازیابی متوقف شد.'); }
  if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.challengeIds) ||
      parsed.challengeIds.length > 5000 ||
      parsed.challengeIds.some(id => typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id))) {
    throw new Error('ساختار تاریخچه مجوزهای پشتیبانی معتبر نیست؛ بازیابی متوقف شد.');
  }
  return parsed.challengeIds;
}
async function consumeSupportRecoveryChallenge(challengeId) {
  const consumed = await readConsumedSupportRecoveryChallenges();
  if (consumed.includes(challengeId)) throw new Error('این مجوز یک‌بارمصرف قبلاً استفاده شده است.');
  consumed.push(challengeId);
  await writeKeyFile(CLINIC_RECOVERY_SUPPORT_CONSUMED_FILE(),
    await encryptWithSafeStorage(JSON.stringify({ version: 1, challengeIds: consumed.slice(-5000) })));
}
async function verifyClinicRecoveryExportReceipt(expectedEnvelope) {
  const receiptPath = CLINIC_RECOVERY_EXPORT_RECEIPT_FILE();
  if (!fs.existsSync(receiptPath)) return false;
  try {
    const receipt = JSON.parse(await decryptWithSafeStorage(fs.readFileSync(receiptPath)));
    if (!receipt || receipt.version !== 1 || typeof receipt.path !== 'string' ||
        typeof receipt.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(receipt.sha256) ||
        !fs.existsSync(receipt.path)) return false;
    const exportedBytes = fs.readFileSync(receipt.path);
    const digest = crypto.createHash('sha256').update(exportedBytes).digest('hex');
    if (digest !== receipt.sha256) return false;
    const exportedEnvelope = readRecoveryEnvelope(receipt.path);
    return exportedEnvelope.clinicId === expectedEnvelope.clinicId &&
      exportedEnvelope.revision === expectedEnvelope.revision;
  } catch {
    return false;
  }
}

async function readLegacyEncryptedStores() {
  const primary = LEGACY_STORAGE_FILE();
  const candidates = [primary, primary + '.bak'];
  const existing = candidates.filter(file => fs.existsSync(file));
  const decodedStores = [];
  for (const file of existing) {
    try {
      const decoded = await decryptWithSafeStorage(fs.readFileSync(file));
      const parsed = JSON.parse(decoded);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid legacy store');
      for (const key of Object.keys(parsed)) {
        if (!STORAGE_KEYS.has(key)) {
          const error = new Error('کلید ذخیره‌سازی ناشناخته «' + key + '» در فایل رمز‌شده وجود دارد؛ ممکن است فایل متعلق به نسخه جدیدتری باشد و بازیابی از بکاپ قدیمی‌تر ایمن نیست.');
          error.code = 'ERR_LEGACY_STORAGE_SCHEMA';
          throw error;
        }
      }
      decodedStores.push({ file, store: parsed });
    } catch (error) {
      if (error?.code === 'ERR_LEGACY_STORAGE_SCHEMA') throw error;
      console.error('A legacy encrypted clinic store could not be imported:', path.basename(file), error.message);
    }
  }
  if (existing.length && !decodedStores.length) {
    throw new Error('نسخه ذخیره‌سازی قدیمی قابل رمزگشایی یا اعتبارسنجی نیست؛ فایل‌ها بدون تغییر حفظ شدند.');
  }
  return decodedStores;
}

async function initializeClinicStorage() {
  await restoreInterruptedStorageRecovery();
  await assertSafeStorageAvailable();
  const migrationAlreadyCompleted = readCompletedMigrationMarker(SQLITE_MIGRATION_MARKER());
  assertPersistedDatabasePresent({
    hasPersistedData: hasPersistedDataMarker(SQLITE_DATA_MARKER()),
    databasePath: DATABASE_FILE(),
    keyPath: DATABASE_KEY_FILE(),
  });
  const dataWasPreviouslyPersisted = hasPersistedDataMarker(SQLITE_DATA_MARKER());
  const key = await loadDatabaseEncryptionKey();
  clinicStore = new ClinicSqliteStore({ Database, databasePath: DATABASE_FILE(), encryptionKey: key });
  if (dataWasPreviouslyPersisted && !clinicStore.hasStoredData()) {
    throw new Error('نشانگر وجود اطلاعات ثبت‌شده است اما دیتابیس خالی است؛ برای جلوگیری از ساخت اطلاعات ناسازگار، بازیابی نسخه پشتیبان لازم است.');
  }

  // Once the decision is recorded, a missing SQLite file must never trigger a legacy snapshot import.
  if (!migrationAlreadyCompleted) {
    if (!clinicStore.hasStoredData()) {
      const legacyStores = await readLegacyEncryptedStores();
      if (legacyStores.length) {
        let imported = false;
        let importError = null;
        for (const candidate of legacyStores) {
          try {
            const normalizedLegacyStore = normalizeLegacyStorageSnapshot(candidate.store);
            clinicStore.setMany(normalizedLegacyStore);
            imported = true;
            break;
          }
          catch (error) {
            if (error?.code === 'ERR_RIAL_CURRENCY_MIGRATION') {
              // The primary snapshot was readable, but its ledger could not be
              // normalized safely. Never replace it with a potentially stale .bak.
              throw error;
            }
            importError = error;
            console.error('Legacy clinic snapshot failed relational validation:', path.basename(candidate.file), error.message);
          }
        }
        if (!imported) throw new Error('مهاجرت نسخه قدیمی به SQLite به‌دلیل ناسازگاری داده‌ها متوقف شد؛ فایل اصلی و نسخه پشتیبان حفظ شدند. ' + (importError?.message || ''));
      }
    }
    if (clinicStore.hasStoredData()) writePersistedDataMarker(SQLITE_DATA_MARKER());
    writeCompletedMigrationMarker(SQLITE_MIGRATION_MARKER());
  } else if (clinicStore.hasStoredData()) {
    writePersistedDataMarker(SQLITE_DATA_MARKER());
  }
  // Additive and idempotent permission-schema migration after legacy import.
  migratePermissionSchema(clinicStore);
  await initializeClinicRecoverySystem(key);
}

function isTrustedStorageSender(event) {
  const win = getSenderWindow(event);
  if (!win) return false;
  try {
    return isTrustedRendererUrl(event.senderFrame.url, TRUSTED_RENDERER_PATH);
  } catch {
    return false;
  }
}

// Isolated identity-only bridge for the disposable PostgreSQL Host POC.
// It stays disabled in ordinary clinic launches and exposes no SQLite fallback or business CRUD.
const hostPocIdentityBridge = registerHostPocIdentityBridge({
  ipcMain,
  isTrustedSender: isTrustedStorageSender,
  env: process.env,
  getUserDataPath: () => app.getPath('userData'),
  loadClient: async (options) => {
    const { createHostIdentityClientFromFiles } = await import('../host/src/client/identity-client.mjs');
    return createHostIdentityClientFromFiles(options);
  },
});

function requireStorage(event, options = {}) {
  if (!isTrustedStorageSender(event)) throw new Error('درخواست ذخیره‌سازی از مبدأ نامعتبر رد شد.');
  if (clinicTransferInProgress) throw new Error('انتقال دیتابیس در حال اجراست؛ نوشتن اطلاعات مطب موقتاً متوقف است.');
  if (clinicRecoveryRotationInProgress || clinicRecoveryEnrollmentRequired) {
    throw new Error('تا پایان ثبت یا تعویض کد بازیابی، نوشتن اطلاعات مطب موقتاً متوقف است.');
  }
  if (deviceSecurity?.isLocked()) throw new Error('نرم‌افزار قفل امنیتی است؛ با پشتیبان نرم‌افزار تماس بگیرید.');
  if (storageStartupError || !clinicStore || !clinicAuth) throw new Error(storageStartupError || 'ذخیره‌سازی دیتابیس آماده نیست.');
  const session = clinicAuth.requireSession(event.sender.id);
  if (options.manager) clinicAuth.requireManager(event.sender.id);
  return { store: clinicStore, session };
}

function safeWorkDay(store, session) {
  const raw = store.getItem('workday');
  if (!raw) return null;
  let value;
  try { value = JSON.parse(raw); } catch { throw new Error('اطلاعات روز کاری معتبر نیست.'); }
  if (!session.permissions.includes('view_accounting') && session.role !== 'manager' && value && typeof value === 'object') {
    const safe = { ...value }; delete safe.snapshot; return JSON.stringify(safe);
  }
  return JSON.stringify(value);
}

function preserveWorkDaySnapshot(store, incoming, session) {
  const existingRaw = store.getItem('workday');
  const existing = existingRaw ? JSON.parse(existingRaw) : null;
  const today = getCurrentJalaliDateTehran();
  const wasClosedToday = existing?.isOpen === false &&
    String(existing.dateJalali || '').replace(/[۰-۹]/g, digit => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))) === today;
  const authorized = JSON.parse(authorizeWorkDayUpdate(existingRaw, incoming, session, today));
  if (authorized.isOpen === false && !wasClosedToday) {
    authorized.snapshot = createWorkDaySnapshotFromRecords({
      appointments: store.getItem('appointments'),
      treatments: store.getItem('treatments'),
      payments: store.getItem('payments'),
      insurance_receipts: store.getItem('insurance_receipts'),
      expenses: store.getItem('expenses'),
      inventory_tx: store.getItem('inventory_tx'),
    }, today);
  }
  return JSON.stringify(authorized);
}

function safeUserList(store, session) {
  let users = [];
  try { users = JSON.parse(store.getItem('users') || '[]'); } catch { throw new Error('فهرست حساب‌های کاربری معتبر نیست.'); }
  if (!Array.isArray(users)) throw new Error('فهرست حساب‌های کاربری معتبر نیست.');
  const canViewPermissions = session?.role === 'manager' ||
    (Array.isArray(session?.permissions) && session.permissions.includes('view_permissions'));
  return users.map(user => {
    const safe = { ...user };
    delete safe.passwordHash;
    // view_users reveals the directory only; permission inspection is a separate,
    // manager-only capability and must not cross the Main-process IPC boundary.
    if (!canViewPermissions) safe.permissions = [];
    return safe;
  });
}

ipcMain.handle('clinic-license:status', (event) => {
  if (!isTrustedStorageSender(event)) throw new Error('درخواست وضعیت مجوز از مبدأ نامعتبر رد شد.');
  if (!offlineLicenseService) throw new Error('سرویس مجوز هنوز آماده نیست.');
  const status = offlineLicenseService.getStatus();
  return { ...status, securityLocked: Boolean(deviceSecurity?.isLocked()) };
});
ipcMain.handle('clinic-license:activate', async (event, token) => {
  if (!isTrustedStorageSender(event) || !offlineLicenseService) throw new Error('درخواست فعال‌سازی از مبدأ نامعتبر رد شد.');
  if (deviceSecurity?.isLocked()) throw new Error('ابتدا باید قفل امنیتی دستگاه توسط پشتیبانی باز شود.');
  const result = offlineLicenseService.activate(token);
  storageStartupError = null;
  if (!clinicStore) {
    try {
      await initializeClinicStorage();
      clinicAuth = new ClinicAuthService({ store: clinicStore, security: deviceSecurity });
      clinicAuth.prepareLicensedFirstRun();
    } catch (error) {
      storageStartupError = error.message;
      throw new Error('مجوز ثبت شد، اما آماده‌سازی اطلاعات مطب با خطا روبه‌رو شد: ' + error.message);
    }
  }
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reload();
  return result;
});

ipcMain.handle('clinic-auth:status', (event) => {
  if (!isTrustedStorageSender(event)) throw new Error('وضعیت احراز هویت از مبدأ نامعتبر رد شد.');
  if (deviceSecurity?.isLocked()) return {
    hasUsers: true, hasClinicData: true, requiresFirstRun: false,
    securityStatus: deviceSecurity.getStatus(),
    recoveryEnrollmentRequired: true,
  };
  if (storageStartupError || !clinicStore || !clinicAuth) {
    throw new Error(storageStartupError || 'سرویس احراز هویت یا پایگاه داده آماده نیست.');
  }
  return {
    ...clinicAuth.getStatus(),
    securityStatus: deviceSecurity?.getStatus() || null,
    recoveryEnrollmentRequired: clinicRecoveryEnrollmentRequired,
  };
});
ipcMain.on('clinic-security:status', (event) => {
  if (!isTrustedStorageSender(event)) { event.returnValue = { locked: true, message: 'درخواست وضعیت امنیتی رد شد.' }; return; }
  event.returnValue = deviceSecurity?.getStatus() || { locked: false, attemptsRemaining: 4, supportRequest: null };
});
ipcMain.handle('clinic-security:unlock', async (event, token) => {
  if (!isTrustedStorageSender(event) || !deviceSecurity) throw new Error('درخواست بازگشایی از مبدأ نامعتبر رد شد.');
  deviceSecurity.unlock(token);
  if (!offlineLicenseService?.getStatus().licensed) {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reload();
    return { ok: true, licenseRequired: true };
  }
  if (!clinicStore && !storageStartupError) {
    await initializeClinicStorage();
    clinicAuth = new ClinicAuthService({ store: clinicStore, security: deviceSecurity });
    clinicAuth.prepareLicensedFirstRun();
  }
  if (storageStartupError) throw new Error('مجوز ثبت شد اما ذخیره‌سازی هنوز آماده نیست: ' + storageStartupError);
  return { ok: true };
});
ipcMain.on('clinic-auth:session', (event) => {
  if (clinicTransferInProgress) { event.returnValue = null; return; }
  if (!isTrustedStorageSender(event) || deviceSecurity?.isLocked() || storageStartupError || !clinicAuth) { event.returnValue = null; return; }
  try { event.returnValue = clinicAuth.getSessionUser(event.sender.id); }
  catch { event.returnValue = null; }
});
ipcMain.handle('clinic-auth:login', async (event, input) => {
  if (clinicTransferInProgress) throw new Error('انتقال دیتابیس در حال اجراست؛ پس از پایان انتقال دوباره وارد شوید.');
  if (!isTrustedStorageSender(event)) throw new Error('درخواست ورود از مبدأ نامعتبر رد شد.');
  if (deviceSecurity?.isLocked()) return null;
  if (storageStartupError || !clinicAuth) throw new Error('ورود به‌دلیل آماده نبودن ذخیره‌سازی ممکن نیست.');
  const user = await clinicAuth.login(input, event.sender.id);
  // A fourth failed support-password attempt locks the device. Immediately
  // discard every live session and reload the renderer so no cached clinic
  // screen remains visible until the periodic integrity timer runs.
  if (deviceSecurity?.isLocked()) {
    clinicAuth.clearAllSessions();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reload();
    return null;
  }
  return user;
});
ipcMain.handle('clinic-auth:setup', async (event, input) => {
  if (clinicTransferInProgress) throw new Error('انتقال دیتابیس در حال اجراست.');
  if (!isTrustedStorageSender(event) || storageStartupError || !clinicAuth) throw new Error('راه‌اندازی به‌دلیل آماده نبودن ذخیره‌سازی ممکن نیست.');
  return await clinicAuth.setupFirstManager(input, event.sender.id);
});
ipcMain.handle('clinic-transfer:export', async (event) => {
  if (!isTrustedStorageSender(event) || deviceSecurity?.isLocked() ||
      !offlineLicenseService?.getStatus().licensed || !clinicAuth || !clinicStore || storageStartupError) {
    throw new Error('انتقال دیتابیس فقط با مجوز فعال و ذخیره‌سازی سالم در دسترس است.');
  }
  clinicAuth.requireManager(event.sender.id);
  if (clinicTransferInProgress || supportRecoveryInProgress || clinicRecoveryRotationInProgress ||
      clinicRecoveryEnrollmentRequired) {
    throw new Error('پیش از انتقال، ثبت یا تعویض کد بازیابی و سایر عملیات جاری را کامل کنید.');
  }
  clinicTransferInProgress = true;
  let bundleDirectory = null;
  try {
    if (!clinicStore.hasStoredData() || !clinicStore.integrityCheck()) {
      throw new Error('دیتابیس خالی یا ناسالم است؛ بسته انتقال ساخته نشد.');
    }
    const envelope = readRecoveryEnvelope(CLINIC_RECOVERY_ENVELOPE_FILE());
    const checkpoint = clinicStore.db.pragma('wal_checkpoint(TRUNCATE)')[0];
    if (checkpoint && checkpoint.busy) throw new Error('دیتابیس در حال نوشتن است؛ ابتدا عملیات جاری را کامل کنید.');

    const targetWindow = getSenderWindow(event);
    if (!targetWindow) throw new Error('پنجره اصلی برنامه در دسترس نیست.');
    const destination = await dialog.showOpenDialog(targetWindow, {
      title: 'انتخاب پوشه حافظه USB یا محل نگهداری بسته انتقال مطب',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (destination.canceled || !destination.filePaths?.[0]) return { ok: false, canceled: true };

    const bundleName = 'DR-Clinic-Transfer-' +
      new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(3).toString('hex');
    bundleDirectory = path.join(destination.filePaths[0], bundleName);
    await fs.promises.mkdir(bundleDirectory, { recursive: false, mode: 0o700 });
    await fs.promises.copyFile(
      DATABASE_FILE(),
      path.join(bundleDirectory, TRANSFER_DATABASE_FILE_NAME),
      fs.constants.COPYFILE_EXCL,
    );
    await fs.promises.writeFile(
      path.join(bundleDirectory, TRANSFER_RECOVERY_FILE_NAME),
      JSON.stringify(envelope, null, 2) + '\n',
      { flag: 'wx', mode: 0o600 },
    );
    const manifest = await writeTransferManifest(bundleDirectory, envelope);
    const verified = await verifyTransferPackage(bundleDirectory);
    if (verified.manifest.clinicId !== envelope.clinicId ||
        verified.manifest.recoveryRevision !== envelope.revision ||
        !clinicStore.integrityCheck()) {
      throw new Error('اعتبارسنجی نهایی بسته انتقال موفق نبود.');
    }
    return {
      ok: true,
      directory: bundleDirectory,
      clinicId: manifest.clinicId,
      recoveryRevision: manifest.recoveryRevision,
      databaseBytes: manifest.files.database.size,
    };
  } catch (error) {
    if (bundleDirectory) {
      try { await fs.promises.rm(bundleDirectory, { recursive: true, force: true }); } catch {}
    }
    throw error;
  } finally {
    clinicTransferInProgress = false;
  }
});

ipcMain.handle('clinic-transfer:import', async (event, input) => {
  if (!isTrustedStorageSender(event) || deviceSecurity?.isLocked() ||
      !offlineLicenseService?.getStatus().licensed) {
    throw new Error('ابتدا مجوز نرم‌افزار را روی این ویندوز فعال کنید و قفل امنیتی را باز کنید.');
  }
  if (clinicTransferInProgress || supportRecoveryInProgress || clinicRecoveryRotationInProgress) {
    throw new Error('عملیات بازیابی دیگری در حال اجراست.');
  }
  if (typeof input?.recoveryCode !== 'string' || !input.recoveryCode.trim()) {
    throw new Error('کد بازیابی اختصاصی مطب را وارد کنید.');
  }
  await assertSafeStorageAvailable();
  clinicTransferInProgress = true;

  const previousStartupError = storageStartupError;
  const previousRecoveryRequired = clinicRecoveryEnrollmentRequired;
  const previousStoreWasHealthy = Boolean(clinicStore && !storageStartupError);
  let stageDatabasePath = null;
  let stagedStore = null;
  let markerCreated = false;
  let completed = false;
  let databaseKey = null;

  try {
    const targetWindow = getSenderWindow(event);
    if (!targetWindow) throw new Error('پنجره اصلی برنامه در دسترس نیست.');
    const selection = await dialog.showOpenDialog(targetWindow, {
      title: 'انتخاب پوشه بسته انتقال دیتابیس مطب',
      properties: ['openDirectory'],
    });
    if (selection.canceled || !selection.filePaths?.[0]) return { ok: false, canceled: true };

    const transferPackage = await verifyTransferPackage(selection.filePaths[0]);
    const importedEnvelope = readRecoveryEnvelope(transferPackage.recoveryPath);
    if (importedEnvelope.clinicId !== transferPackage.manifest.clinicId ||
        importedEnvelope.revision !== transferPackage.manifest.recoveryRevision) {
      throw new Error('پاکت کلید و مانیفست به یک مطب و نسخه کلید تعلق ندارند.');
    }
    databaseKey = unwrapDatabaseKey(input.recoveryCode, importedEnvelope);

    const hasLocalDatabase = fs.existsSync(DATABASE_FILE());
    const hasPersistedMarker = fs.existsSync(SQLITE_DATA_MARKER());
    const hasLocalRecoveryEnvelope = fs.existsSync(CLINIC_RECOVERY_ENVELOPE_FILE());
    const localHasData = Boolean(clinicStore && !storageStartupError && clinicStore.hasStoredData());

    if (localHasData) {
      if (!clinicAuth) throw new Error('برای جایگزینی اطلاعات موجود، نشست مدیر اصلی لازم است.');
      clinicAuth.requireManager(event.sender.id);
      if (!hasLocalRecoveryEnvelope) {
        throw new Error('کلید بازیابی دیتابیس فعلی پیدا نشد؛ اطلاعات محلی بدون بررسی قابل جایگزینی نیست.');
      }
      const currentEnvelope = readRecoveryEnvelope(CLINIC_RECOVERY_ENVELOPE_FILE());
      if (currentEnvelope.clinicId !== importedEnvelope.clinicId) {
        throw new Error('بسته انتقال متعلق به مطب دیگری است؛ دیتابیس فعلی حفظ شد.');
      }
      if (importedEnvelope.revision < currentEnvelope.revision) {
        throw new Error('بسته انتقال قدیمی‌تر از کد بازیابی فعال این مطب است؛ برای جلوگیری از بازگردانی ناخواسته، نسخه جدیدتر را انتخاب کنید.');
      }
    } else if (storageStartupError && (hasLocalDatabase || hasPersistedMarker)) {
      if (!hasLocalRecoveryEnvelope) {
        throw new Error('دیتابیس محلی قبلی هنوز وجود دارد اما هویت آن قابل تأیید نیست؛ هیچ فایلی جایگزین نشد.');
      }
      const currentEnvelope = readRecoveryEnvelope(CLINIC_RECOVERY_ENVELOPE_FILE());
      if (currentEnvelope.clinicId !== importedEnvelope.clinicId) {
        throw new Error('بسته انتقال متعلق به مطب دیگری است؛ دیتابیس موجود حفظ شد.');
      }
      if (importedEnvelope.revision < currentEnvelope.revision) {
        throw new Error('بسته انتقال قدیمی‌تر از کلید بازیابی ثبت‌شده روی این ویندوز است؛ اطلاعات محلی حفظ شد.');
      }
    } else if (!storageStartupError && !clinicStore && hasLocalDatabase) {
      throw new Error('وضعیت دیتابیس محلی مشخص نیست؛ انتقال برای جلوگیری از حذف اطلاعات متوقف شد.');
    }

    const hasLocalArtifacts = [
      DATABASE_FILE(), DATABASE_KEY_FILE(), LEGACY_STORAGE_FILE(),
      SQLITE_MIGRATION_MARKER(), SQLITE_DATA_MARKER(), CLINIC_RECOVERY_ENVELOPE_FILE(),
    ].some(file => fs.existsSync(file));
    if (clinicStore && !storageStartupError) {
      const localCheckpoint = clinicStore.db.pragma('wal_checkpoint(TRUNCATE)')[0];
      if (localCheckpoint && localCheckpoint.busy) {
        throw new Error('دیتابیس محلی در حال نوشتن است؛ تهیه نسخه پشتیبان امن تا آزاد شدن دیتابیس به تعویق افتاد.');
      }
    }
    if (hasLocalArtifacts) {
      const backup = createDeviceLockBackup({
        userDataDirectory: app.getPath('userData'),
        backupDirectory: path.join(app.getPath('userData'), 'clinic-transfer-backups'),
        reason: 'before-clinic-transfer-import',
      });
      if (!backup.created || !Number.isSafeInteger(backup.fileCount) || backup.fileCount < 1) {
        throw new Error('تهیه نسخه پشتیبان از فایل‌های محلی ناموفق بود؛ انتقال انجام نشد.');
      }
    }

    // Open and validate the incoming SQLCipher DB in a staging file before touching current files.
    stageDatabasePath = path.join(
      app.getPath('userData'),
      '.clinic-transfer-staging-' + crypto.randomUUID() + '.sqlite',
    );
    await fs.promises.copyFile(transferPackage.databasePath, stageDatabasePath, fs.constants.COPYFILE_EXCL);
    stagedStore = new ClinicSqliteStore({
      Database,
      databasePath: stageDatabasePath,
      encryptionKey: databaseKey,
    });
    if (!stagedStore.integrityCheck() || !stagedStore.hasStoredData()) {
      throw new Error('دیتابیس بسته با کد بازیابی باز نشد یا اطلاعات معتبر ندارد.');
    }
    let incomingUsers;
    try { incomingUsers = JSON.parse(stagedStore.getItem('users') || '[]'); }
    catch { throw new Error('فهرست کاربران دیتابیس انتقالی قابل خواندن نیست.'); }
    if (!Array.isArray(incomingUsers) ||
        !incomingUsers.some(user => user && user.role === 'manager' && user.isActive !== false)) {
      throw new Error('دیتابیس انتقالی حساب مدیر فعال ندارد؛ نصب روی این ویندوز انجام نشد.');
    }
    stagedStore.close();
    stagedStore = null;

    const suffix = '.recovery-' + Date.now() + '-' + crypto.randomUUID() + '.bak';
    const paths = [
      DATABASE_FILE(),
      DATABASE_FILE() + '-wal',
      DATABASE_FILE() + '-shm',
      DATABASE_KEY_FILE(),
      LEGACY_STORAGE_FILE(),
      SQLITE_MIGRATION_MARKER(),
      SQLITE_DATA_MARKER(),
      CLINIC_RECOVERY_ENVELOPE_FILE(),
      CLINIC_RECOVERY_PENDING_CODE_FILE(),
      CLINIC_RECOVERY_ENROLLED_FILE(),
      CLINIC_RECOVERY_EXPORT_RECEIPT_FILE(),
      CLINIC_RECOVERY_SUPPORT_REQUEST_FILE(),
      CLINIC_RECOVERY_ROTATION_PENDING_FILE(),
    ];
    const files = paths.map(original => ({
      original,
      backup: fs.existsSync(original) ? original + suffix : null,
    }));
    writeRecoveryMarker({ version: 1, complete: false, files });
    markerCreated = true;

    try { clinicStore?.close(); } catch {}
    clinicStore = null;
    clinicAuth = null;
    for (const file of files) {
      if (file.backup) await fs.promises.rename(file.original, file.backup);
    }

    await fs.promises.rename(stageDatabasePath, DATABASE_FILE());
    stageDatabasePath = null;
    await writeKeyFile(
      DATABASE_KEY_FILE(),
      await encryptWithSafeStorage(JSON.stringify({ version: 1, key: databaseKey.toString('base64') })),
    );
    writeRecoveryEnvelope(CLINIC_RECOVERY_ENVELOPE_FILE(), importedEnvelope);
    const enrolledMarker = {
      version: 1,
      clinicId: importedEnvelope.clinicId,
      revision: importedEnvelope.revision,
      confirmedAt: new Date().toISOString(),
      importedAt: new Date().toISOString(),
    };
    await writeKeyFile(CLINIC_RECOVERY_ENROLLED_FILE(), Buffer.from(JSON.stringify(enrolledMarker), 'utf8'));
    writePersistedDataMarker(SQLITE_DATA_MARKER());
    writeCompletedMigrationMarker(SQLITE_MIGRATION_MARKER(), { replaceInvalid: true });

    clinicStore = new ClinicSqliteStore({
      Database,
      databasePath: DATABASE_FILE(),
      encryptionKey: databaseKey,
    });
    migratePermissionSchema(clinicStore);
    if (!clinicStore.integrityCheck() || !clinicStore.hasStoredData()) {
      throw new Error('بررسی سلامت دیتابیس پس از انتقال موفق نبود؛ نسخه قبلی بازگردانده می‌شود.');
    }
    const finalUsers = JSON.parse(clinicStore.getItem('users') || '[]');
    if (!Array.isArray(finalUsers) ||
        !finalUsers.some(user => user && user.role === 'manager' && user.isActive !== false)) {
      throw new Error('حساب مدیر پس از انتقال قابل تأیید نبود؛ نسخه قبلی بازگردانده می‌شود.');
    }

    clinicRecoveryEnrollmentRequired = false;
    storageStartupError = null;
    clinicAuth = new ClinicAuthService({ store: clinicStore, security: deviceSecurity });
    clinicAuth.clearAllSessions();
    writeRecoveryMarker({ version: 1, complete: true, files });
    completed = true;
    try { await fs.promises.unlink(RECOVERY_MARKER_FILE()); } catch (cleanupError) {
      console.warn('Completed transfer marker will be cleaned on next startup:', cleanupError.message);
    }
    markerCreated = false;
    return { ok: true, clinicId: importedEnvelope.clinicId };
  } catch (error) {
    try { stagedStore?.close(); } catch {}
    if (markerCreated && !completed) {
      try { clinicStore?.close(); } catch {}
      try {
        await restoreInterruptedStorageRecovery();
      } catch (rollbackError) {
        storageStartupError = 'بازگردانی خودکار فایل‌های قبلی کامل نشد؛ نسخه‌های .bak حفظ شده‌اند. ' + rollbackError.message;
        throw new Error(storageStartupError);
      }

      clinicStore = null;
      clinicAuth = null;
      clinicRecoveryEnrollmentRequired = previousRecoveryRequired;
      storageStartupError = previousStartupError;
      if (previousStoreWasHealthy) {
        let previousKey = null;
        try {
          previousKey = await loadDatabaseEncryptionKey();
          clinicStore = new ClinicSqliteStore({
            Database,
            databasePath: DATABASE_FILE(),
            encryptionKey: previousKey,
          });
          if (!clinicStore.integrityCheck()) throw new Error('بررسی دیتابیس قبلی ناموفق بود.');
          migratePermissionSchema(clinicStore);
          clinicAuth = new ClinicAuthService({ store: clinicStore, security: deviceSecurity });
          storageStartupError = null;
        } catch (rollbackOpenError) {
          try { clinicStore?.close(); } catch {}
          clinicStore = null;
          clinicAuth = null;
          storageStartupError = rollbackOpenError.message;
        } finally {
          previousKey?.fill(0);
        }
      }
    }
    throw new Error('بسته انتقال نصب نشد؛ فایل‌های قبلی حفظ یا بازیابی شدند. ' +
      (error instanceof Error ? error.message : 'خطای نامشخص در انتقال.'));
  } finally {
    try { stagedStore?.close(); } catch {}
    if (stageDatabasePath) {
      try { await fs.promises.unlink(stageDatabasePath); } catch {}
      try { await fs.promises.unlink(stageDatabasePath + '-wal'); } catch {}
      try { await fs.promises.unlink(stageDatabasePath + '-shm'); } catch {}
    }
    databaseKey?.fill(0);
    clinicTransferInProgress = false;
  }
});

ipcMain.handle('clinic-auth:start-recovery-code-rotation', async (event, input) => {
  if (clinicTransferInProgress) throw new Error('انتقال دیتابیس در حال اجراست.');
  if (supportRecoveryInProgress) throw new Error('عملیات بازیابی رمز مدیر در حال اجراست؛ تعویض کد متوقف شد.');
  if (!isTrustedStorageSender(event) || deviceSecurity?.isLocked() ||
      !clinicAuth || !clinicStore || storageStartupError || !offlineLicenseService?.getStatus().licensed) {
    throw new Error('تعویض کد بازیابی فقط در ذخیره‌سازی سالم و با مجوز فعال ممکن است.');
  }
  if (clinicRecoveryRotationInProgress) throw new Error('عملیات تعویض کد دیگری در حال اجراست.');
  const manager = clinicAuth.requireManager(event.sender.id);
  if (clinicRecoveryEnrollmentRequired) throw new Error('ابتدا راه‌اندازی یا تعویض فعلی کد بازیابی را کامل کنید.');
  const rotationPath = CLINIC_RECOVERY_ROTATION_PENDING_FILE();
  if (fs.existsSync(rotationPath)) throw new Error('یک تعویض کد بازیابی در انتظار تأیید است؛ ابتدا آن را تکمیل کنید.');
  if (typeof input?.currentCode !== 'string' || !input.currentCode.trim()) {
    throw new Error('کد بازیابی فعلی را وارد کنید.');
  }

  clinicRecoveryRotationInProgress = true;
  let databaseKey = null;
  let currentKey = null;
  try {
    if (!clinicStore.integrityCheck()) throw new Error('سلامت دیتابیس تأیید نشد؛ تعویض کد متوقف شد.');
    const checkpoint = clinicStore.db.pragma('wal_checkpoint(TRUNCATE)')[0];
    if (checkpoint && checkpoint.busy) throw new Error('دیتابیس در حال استفاده است؛ ابتدا عملیات جاری را کامل کنید.');

    databaseKey = await loadDatabaseEncryptionKey();
    const currentEnvelope = readRecoveryEnvelope(CLINIC_RECOVERY_ENVELOPE_FILE());
    currentKey = unwrapDatabaseKey(input.currentCode, currentEnvelope);
    if (!databaseKeysMatch(currentKey, databaseKey)) throw new Error('کد بازیابی فعلی معتبر نیست؛ هیچ تغییری اعمال نشد.');

    const backup = createDeviceLockBackup({
      userDataDirectory: app.getPath('userData'),
      backupDirectory: path.join(app.getPath('userData'), 'clinic-recovery-backups'),
      reason: 'before-clinic-recovery-code-rotation',
    });
    if (!backup.created || !Number.isSafeInteger(backup.fileCount) || backup.fileCount < 3) {
      throw new Error('تهیه و اعتبارسنجی نسخه پشتیبان قبل از تعویض کد ناموفق بود؛ کد قبلی فعال ماند.');
    }

    const generated = rotateRecoveryEnvelope(databaseKey, currentEnvelope);
    const staged = {
      version: 1,
      code: generated.code,
      envelope: generated.envelope,
      previousRevision: currentEnvelope.revision,
      createdAt: new Date().toISOString(),
      requestedBy: manager.userId,
    };
    await writeKeyFile(rotationPath, await encryptWithSafeStorage(JSON.stringify(staged)));
    const receiptPath = CLINIC_RECOVERY_EXPORT_RECEIPT_FILE();
    if (fs.existsSync(receiptPath)) await fs.promises.unlink(receiptPath);

    clinicRecoveryEnrollmentRequired = true;
    return { ok: true, revision: generated.envelope.revision, backupDirectory: backup.directory };
  } finally {
    currentKey?.fill(0);
    databaseKey?.fill(0);
    clinicRecoveryRotationInProgress = false;
  }
});
ipcMain.handle('clinic-auth:get-pending-recovery-code', async (event) => {
  if (clinicTransferInProgress) throw new Error('انتقال دیتابیس در حال اجراست.');
  if (!isTrustedStorageSender(event) || deviceSecurity?.isLocked() || !clinicAuth || storageStartupError) throw new Error('دریافت کد بازیابی در دسترس نیست.');
  clinicAuth.requireManager(event.sender.id);
  const pending = await getVerifiedPendingRecoveryCode();
  const exported = await verifyClinicRecoveryExportReceipt(pending.envelope);
  return { ok: true, code: pending.code, clinicId: pending.envelope.clinicId, revision: pending.envelope.revision, exported };
});
ipcMain.handle('clinic-auth:export-recovery-file', async (event) => {
  if (clinicTransferInProgress) throw new Error('انتقال دیتابیس در حال اجراست.');
  if (!isTrustedStorageSender(event) || deviceSecurity?.isLocked() || !clinicAuth || storageStartupError) throw new Error('خروجی فایل بازیابی در دسترس نیست.');
  clinicAuth.requireManager(event.sender.id);
  const pending = await getVerifiedPendingRecoveryCode();
  const targetWindow = getSenderWindow(event);
  if (!targetWindow) throw new Error('پنجره اصلی برنامه در دسترس نیست.');
  const saveResult = await dialog.showSaveDialog(targetWindow, {
    title: 'ذخیره فایل بازیابی رمزگذاری‌شده مطب',
    defaultPath: path.join(app.getPath('documents'), 'Clinic-Recovery-' + pending.envelope.clinicId + '.json'),
    buttonLabel: 'ذخیره فایل بازیابی',
    filters: [{ name: 'Encrypted Clinic Recovery File', extensions: ['json'] }],
  });
  if (saveResult.canceled || !saveResult.filePath) return { ok: false, canceled: true };

  const targetPath = saveResult.filePath;
  const temporaryPath = targetPath + '.tmp-' + process.pid + '-' + crypto.randomUUID();
  try {
    const payload = JSON.stringify(pending.envelope, null, 2);
    await fs.promises.writeFile(temporaryPath, payload, { flag: 'wx', mode: 0o600 });
    const checked = readRecoveryEnvelope(temporaryPath);
    if (checked.clinicId !== pending.envelope.clinicId || checked.revision !== pending.envelope.revision) {
      throw new Error('اعتبارسنجی فایل بازیابی ذخیره‌شده ناموفق بود.');
    }
    await fs.promises.rename(temporaryPath, targetPath);
    const exportedBytes = fs.readFileSync(targetPath);
    const receipt = {
      version: 1,
      path: targetPath,
      sha256: crypto.createHash('sha256').update(exportedBytes).digest('hex'),
      exportedAt: new Date().toISOString(),
    };
    await writeKeyFile(CLINIC_RECOVERY_EXPORT_RECEIPT_FILE(),
      await encryptWithSafeStorage(JSON.stringify(receipt)));
    return { ok: true, path: targetPath };
  } catch (error) {
    try { await fs.promises.unlink(temporaryPath); } catch {}
    throw error;
  }
});
ipcMain.handle('clinic-auth:confirm-recovery-code', async (event, input) => {
  if (clinicTransferInProgress) throw new Error('انتقال دیتابیس در حال اجراست.');
  if (!isTrustedStorageSender(event) || deviceSecurity?.isLocked() || !clinicAuth || storageStartupError || !clinicStore) throw new Error('تأیید کد بازیابی در دسترس نیست.');
  clinicAuth.requireManager(event.sender.id);
  if (!clinicRecoveryEnrollmentRequired) return { ok: true };
  const pending = await getVerifiedPendingRecoveryCode();
  if (!await verifyClinicRecoveryExportReceipt(pending.envelope)) {
    throw new Error('ابتدا فایل بازیابی رمزگذاری‌شده را در یک حافظه یا محل امن خارج از این رایانه ذخیره و اعتبارسنجی کنید.');
  }
  const databaseKey = await loadDatabaseEncryptionKey();
  const recoveredKey = unwrapDatabaseKey(input?.code, pending.envelope);
  if (!databaseKeysMatch(recoveredKey, databaseKey)) throw new Error('کد واردشده برای این مطب معتبر نیست؛ وضعیت اطلاعات تغییر نکرد.');

  const manager = clinicAuth.requireManager(event.sender.id);
  const eventRecord = createClinicRecoveryAuditEvent(
    pending.rotation ? 'تعویض کد بازیابی مطب' : 'تأیید کد بازیابی مطب',
    pending.rotation
      ? 'کد بازیابی جدید پس از ذخیره و تأیید فایل آفلاین فعال شد؛ نسخه قبلی باطل شد. نسخه جدید: ' + pending.envelope.revision
      : 'مالک مطب کد بازیابی اختصاصی را دریافت و تأیید کرد.',
    manager.userId,
    'مدیر مطب',
  );
  eventRecord.id = 'log_recovery_' + pending.envelope.clinicId + '_v' + pending.envelope.revision;

  // Commit the new envelope only after the owner has exported and confirmed the new code.
  // The staged file remains available for retry after an interrupted file update.
  if (pending.rotation) writeRecoveryEnvelope(CLINIC_RECOVERY_ENVELOPE_FILE(), pending.envelope);
  clinicStore.setMany({ audit_changes: { upsert: [eventRecord] } });
  const marker = {
    version: 1,
    clinicId: pending.envelope.clinicId,
    revision: pending.envelope.revision,
    confirmedAt: new Date().toISOString(),
  };
  await writeKeyFile(CLINIC_RECOVERY_ENROLLED_FILE(), Buffer.from(JSON.stringify(marker), 'utf8'));

  // Remove the export receipt first. If cleanup is interrupted, the protected staged code
  // remains and can be exported/confirmed again; it is never discarded before the receipt.
  const receiptPath = CLINIC_RECOVERY_EXPORT_RECEIPT_FILE();
  if (fs.existsSync(receiptPath)) await fs.promises.unlink(receiptPath);
  const rotationPath = CLINIC_RECOVERY_ROTATION_PENDING_FILE();
  if (pending.rotation && fs.existsSync(rotationPath)) await fs.promises.unlink(rotationPath);
  const pendingPath = CLINIC_RECOVERY_PENDING_CODE_FILE();
  if (!pending.rotation && fs.existsSync(pendingPath)) await fs.promises.unlink(pendingPath);
  clinicRecoveryEnrollmentRequired = false;
  return { ok: true };
});
ipcMain.handle('clinic-auth:export-manager-recovery-support-request', async (event) => {
  if (clinicTransferInProgress || supportRecoveryInProgress || clinicRecoveryRotationInProgress) {
    throw new Error('در زمان انتقال، بازیابی یا تعویض کد، درخواست پشتیبانی جدید ساخته نمی‌شود.');
  }
  if (!isTrustedStorageSender(event) || deviceSecurity?.isLocked() || !clinicAuth ||
      !clinicStore || storageStartupError || !offlineLicenseService?.getStatus().licensed) {
    throw new Error('ساخت درخواست پشتیبانی فقط زمانی ممکن است که ویندوز بتواند دیتابیس فعلی را باز کند.');
  }
  const envelope = readRecoveryEnvelope(CLINIC_RECOVERY_ENVELOPE_FILE());
  if (!clinicStore.integrityCheck()) throw new Error('سلامت دیتابیس تأیید نشد؛ درخواست پشتیبانی ساخته نشد.');
  const request = createSupportRecoveryRequest({
    clinicId: envelope.clinicId,
    envelopeRevision: envelope.revision,
    deviceFingerprint: getApplicationDeviceFingerprint(),
  });
  const targetWindow = getSenderWindow(event);
  if (!targetWindow) throw new Error('پنجره اصلی برنامه در دسترس نیست.');
  const saveResult = await dialog.showSaveDialog(targetWindow, {
    title: 'ذخیره درخواست بازیابی رمز مدیر برای پشتیبانی',
    defaultPath: path.join(app.getPath('documents'), 'Clinic-Manager-Recovery-Request-' + request.challengeId.slice(0, 8) + '.json'),
    buttonLabel: 'ذخیره درخواست',
    filters: [{ name: 'Clinic Recovery Support Request', extensions: ['json'] }],
  });
  if (saveResult.canceled || !saveResult.filePath) return { ok: false, canceled: true };
  const temporaryPath = saveResult.filePath + '.tmp-' + process.pid + '-' + crypto.randomUUID();
  try {
    await fs.promises.writeFile(temporaryPath, JSON.stringify({ supportRequest: request }, null, 2), { flag: 'wx', mode: 0o600 });
    const saved = JSON.parse(fs.readFileSync(temporaryPath, 'utf8'));
    validateSupportRecoveryRequest(saved.supportRequest);
    await fs.promises.rename(temporaryPath, saveResult.filePath);
    await writeKeyFile(CLINIC_RECOVERY_SUPPORT_REQUEST_FILE(),
      await encryptWithSafeStorage(JSON.stringify(request)));
    return { ok: true, path: saveResult.filePath, expiresAt: request.expiresAt };
  } catch (error) {
    try { await fs.promises.unlink(temporaryPath); } catch {}
    throw error;
  }
});
ipcMain.handle('clinic-auth:recover-manager-password-with-support', async (event, input) => {
  if (clinicTransferInProgress) throw new Error('انتقال دیتابیس در حال اجراست.');
  if (clinicRecoveryRotationInProgress) throw new Error('تعویض کد بازیابی در حال اجراست؛ بازنشانی رمز متوقف شد.');
  if (!isTrustedStorageSender(event) || deviceSecurity?.isLocked() || !clinicAuth ||
      !clinicStore || storageStartupError || !offlineLicenseService?.getStatus().licensed) {
    throw new Error('بازیابی پشتیبانی فقط زمانی ممکن است که کلید ویندوز و دیتابیس فعلی قابل دسترسی باشند.');
  }
  if (supportRecoveryInProgress) throw new Error('عملیات بازیابی دیگری در حال اجراست.');
  supportRecoveryInProgress = true;
  try {
    const senderId = event.sender.id;
    const now = Date.now();
    const attempt = managerRecoveryAttempts.get(senderId) || { failures: 0, blockedUntil: 0 };
    if (attempt.blockedUntil > now) throw new Error('تعداد تلاش‌ها بیش از حد مجاز است؛ کمی بعد دوباره تلاش کنید.');
    const challengePath = CLINIC_RECOVERY_SUPPORT_REQUEST_FILE();
    if (!fs.existsSync(challengePath)) throw new Error('درخواست پشتیبانی فعالی وجود ندارد؛ درخواست جدید صادر کنید.');
    let request, token;
    try {
      request = JSON.parse(await decryptWithSafeStorage(fs.readFileSync(challengePath)));
      validateSupportRecoveryRequest(request, now);
      if ((await readConsumedSupportRecoveryChallenges()).includes(request.challengeId)) {
        throw new Error('این درخواست بازیابی قبلاً استفاده شده است؛ درخواست تازه بسازید.');
      }
      const currentEnvelope = readRecoveryEnvelope(CLINIC_RECOVERY_ENVELOPE_FILE());
      if (request.clinicId !== currentEnvelope.clinicId ||
          request.envelopeRevision !== currentEnvelope.revision ||
          request.deviceFingerprint !== getApplicationDeviceFingerprint()) {
        throw new Error('درخواست بازیابی دیگر با مطب یا دستگاه فعلی مطابقت ندارد.');
      }
      const targetWindow = getSenderWindow(event);
      if (!targetWindow) throw new Error('پنجره اصلی برنامه در دسترس نیست.');
      const openResult = await dialog.showOpenDialog(targetWindow, {
        title: 'انتخاب مجوز یک‌بارمصرف صادرشده توسط پشتیبانی',
        properties: ['openFile'],
        filters: [{ name: 'Clinic Recovery Authorization', extensions: ['json'] }],
      });
      if (openResult.canceled || !openResult.filePaths?.[0]) return { ok: false, canceled: true };
      const tokenPath = openResult.filePaths[0], tokenStat = fs.statSync(tokenPath);
      if (!tokenStat.isFile() || tokenStat.size <= 0 || tokenStat.size > 16 * 1024) {
        throw new Error('حجم فایل مجوز پشتیبانی معتبر نیست.');
      }
      token = JSON.parse(fs.readFileSync(tokenPath, 'utf8'));
      verifySupportRecoveryToken({ token, request, publicKey: CLINIC_RECOVERY_SUPPORT_PUBLIC_KEY, now });
    } catch (error) {
      attempt.failures += 1;
      if (attempt.failures >= 5) {
        attempt.failures = 0;
        attempt.blockedUntil = now + 60_000;
      }
      managerRecoveryAttempts.set(senderId, attempt);
      throw error;
    }
    if (!clinicStore.integrityCheck()) throw new Error('بررسی یکپارچگی دیتابیس موفق نبود؛ بازنشانی رمز متوقف شد.');
    const checkpoint = clinicStore.db.pragma('wal_checkpoint(TRUNCATE)')[0];
    if (checkpoint && checkpoint.busy) throw new Error('دیتابیس در حال استفاده است؛ ابتدا عملیات جاری را کامل کنید.');
    const backup = createDeviceLockBackup({
      userDataDirectory: app.getPath('userData'),
      backupDirectory: path.join(app.getPath('userData'), 'clinic-recovery-backups'),
      reason: 'manager-password-support-recovery',
    });
    if (!backup.created || !Number.isSafeInteger(backup.fileCount) || backup.fileCount < 2) {
      throw new Error('تهیه و اعتبارسنجی نسخه پشتیبان پیش از بازنشانی رمز ناموفق بود؛ هیچ تغییری اعمال نشد.');
    }
    await consumeSupportRecoveryChallenge(request.challengeId);
    await fs.promises.unlink(challengePath);
    const auditEvent = createClinicRecoveryAuditEvent(
      'بازنشانی رمز مدیر با مجوز یک‌بارمصرف پشتیبانی',
      'رمز مدیر پس از تأیید مجوز امضاشده و محدود به این مطب و دستگاه تغییر کرد. شناسه درخواست: ' + request.challengeId,
    );
    await clinicAuth.recoverManagerPassword(input?.username, input?.newPassword, auditEvent);
    managerRecoveryAttempts.delete(senderId);
    return { ok: true, backupCreated: true };
  } finally {
    supportRecoveryInProgress = false;
  }
});
ipcMain.handle('clinic-auth:recover-manager-password', async (event, input) => {
  if (clinicTransferInProgress) throw new Error('انتقال دیتابیس در حال اجراست.');
  if (supportRecoveryInProgress || clinicRecoveryRotationInProgress) {
    throw new Error('عملیات بازیابی یا تعویض کد دیگری در حال اجراست.');
  }
  if (!isTrustedStorageSender(event) || !clinicAuth || !clinicStore || storageStartupError) {
    throw new Error('بازیابی رمز مدیر به‌دلیل آماده نبودن ذخیره‌سازی ممکن نیست.');
  }
  if (deviceSecurity?.isLocked()) throw new Error('دستگاه قفل امنیتی است؛ ابتدا باید مجوز پشتیبانی ثبت شود.');
  if (!offlineLicenseService?.getStatus().licensed) throw new Error('برای بازیابی رمز مدیر، مجوز معتبر نرم‌افزار لازم است.');
  if (clinicRecoveryEnrollmentRequired || !fs.existsSync(CLINIC_RECOVERY_ENROLLED_FILE())) {
    throw new Error('کد بازیابی هنوز توسط مدیر مطب تأیید نشده است؛ ابتدا راه‌اندازی امن بازیابی را کامل کنید.');
  }
  supportRecoveryInProgress = true;
  try {
  const senderId = event.sender.id;
  const now = Date.now();
  const attempt = managerRecoveryAttempts.get(senderId) || { failures: 0, blockedUntil: 0 };
  if (attempt.blockedUntil > now) throw new Error('تعداد تلاش‌ها بیش از حد مجاز است؛ کمی بعد دوباره تلاش کنید.');

  let envelope, databaseKey, recoveredKey;
  try {
    envelope = readRecoveryEnvelope(CLINIC_RECOVERY_ENVELOPE_FILE());
    databaseKey = await loadDatabaseEncryptionKey();
    recoveredKey = unwrapDatabaseKey(input?.recoveryCode, envelope);
    if (!databaseKeysMatch(recoveredKey, databaseKey)) throw new Error('کد بازیابی برای این دیتابیس معتبر نیست.');
  } catch {
    attempt.failures += 1;
    if (attempt.failures >= 5) {
      attempt.failures = 0;
      attempt.blockedUntil = now + 60_000;
    }
    managerRecoveryAttempts.set(senderId, attempt);
    throw new Error('کد بازیابی معتبر نیست یا با اطلاعات فعلی مطابقت ندارد؛ دیتابیس و حساب‌ها تغییر نکردند.');
  }

  if (!clinicStore.integrityCheck()) throw new Error('بررسی یکپارچگی دیتابیس موفق نبود؛ بازنشانی رمز متوقف شد.');
  const checkpoint = clinicStore.db.pragma('wal_checkpoint(TRUNCATE)')[0];
  if (checkpoint && checkpoint.busy) throw new Error('دیتابیس در حال استفاده است؛ ابتدا عملیات جاری را کامل کنید.');

  // Revoke any pending signed-support authorization before taking the recovery snapshot.
  // The challenge is ephemeral authentication state and is never copied into clinic backups.
  const pendingSupportRequestPath = CLINIC_RECOVERY_SUPPORT_REQUEST_FILE();
  if (fs.existsSync(pendingSupportRequestPath)) {
    try {
      const pendingRequest = JSON.parse(await decryptWithSafeStorage(fs.readFileSync(pendingSupportRequestPath)));
      await revokePendingSupportRecoveryRequest(pendingRequest, {
        readConsumedChallenges: readConsumedSupportRecoveryChallenges,
        consumeChallenge: consumeSupportRecoveryChallenge,
        removePendingRequest: () => fs.promises.unlink(pendingSupportRequestPath),
      });
    } catch {
      throw new Error('درخواست بازیابی پشتیبانی قبلی با اطمینان قابل ابطال نیست؛ برای جلوگیری از استفاده مجدد، بازنشانی رمز متوقف شد.');
    }
  }

  const backup = createDeviceLockBackup({
    userDataDirectory: app.getPath('userData'),
    backupDirectory: path.join(app.getPath('userData'), 'clinic-recovery-backups'),
    reason: 'manager-password-recovery',
  });
  if (!backup.created || !Number.isSafeInteger(backup.fileCount) || backup.fileCount < 2) {
    throw new Error('تهیه و اعتبارسنجی نسخه پشتیبان پیش از بازنشانی رمز ناموفق بود؛ هیچ تغییری اعمال نشد.');
  }

  const managerAudit = createClinicRecoveryAuditEvent(
    'بازنشانی رمز مدیر با کد بازیابی',
    'رمز مدیر با کد بازیابی اختصاصی تغییر کرد؛ دیتابیس و کلید رمزنگاری جایگزین نشدند. نسخه پشتیبان: ' + path.basename(backup.directory),
  );
  await clinicAuth.recoverManagerPassword(input?.username, input?.newPassword, managerAudit);
  managerRecoveryAttempts.delete(senderId);
  return { ok: true, backupCreated: true };
  } finally {
    supportRecoveryInProgress = false;
  }
});
ipcMain.handle('clinic-auth:create-user', async (event, input) => {
  if (clinicTransferInProgress) throw new Error('انتقال دیتابیس در حال اجراست.');
  if (!isTrustedStorageSender(event) || storageStartupError || !clinicAuth) throw new Error('مدیریت حساب‌ها در دسترس نیست.');
  return await clinicAuth.createUser(event.sender.id, input);
});
ipcMain.handle('clinic-auth:reset-user-password', async (event, input) => {
  if (clinicTransferInProgress) throw new Error('انتقال دیتابیس در حال اجراست.');
  if (!isTrustedStorageSender(event) || storageStartupError || !clinicAuth) throw new Error('بازنشانی رمز در دسترس نیست.');
  return await clinicAuth.resetUserPassword(event.sender.id, input.userId, input.newPassword);
});
ipcMain.handle('clinic-auth:change-password', async (event, input) => {
  if (clinicTransferInProgress) throw new Error('انتقال دیتابیس در حال اجراست.');
  if (!isTrustedStorageSender(event) || storageStartupError || !clinicAuth) throw new Error('تغییر رمز در دسترس نیست.');
  return await clinicAuth.changeOwnPassword(event.sender.id, input);
});
ipcMain.on('clinic-auth:logout', (event) => { if (isTrustedStorageSender(event)) { clinicAuth?.logout(event.sender.id); restrictedInstallmentSelectionBySender.delete(event.sender.id); event.returnValue = true; } else event.returnValue = false; });

ipcMain.on('clinic-branding:get-identity', (event) => {
  if (!isTrustedStorageSender(event) || deviceSecurity?.isLocked() || storageStartupError || !clinicStore) {
    event.returnValue = null;
    return;
  }
  try {
    const rawIdentity = clinicStore.getItem('identity');
    const identity = rawIdentity ? JSON.parse(rawIdentity) : null;
    if (!identity || typeof identity !== 'object' || Array.isArray(identity)) {
      event.returnValue = null;
      return;
    }
    const logoDataUrl = typeof identity.logoDataUrl === 'string' &&
      identity.logoDataUrl.length <= 3 * 1024 * 1024 &&
      /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(identity.logoDataUrl)
      ? identity.logoDataUrl
      : undefined;
    event.returnValue = {
      name: typeof identity.name === 'string' ? identity.name.slice(0, 200) : undefined,
      subtitle: typeof identity.subtitle === 'string' ? identity.subtitle.slice(0, 300) : undefined,
      ...(typeof identity.setupCompleted === 'boolean' ? { setupCompleted: identity.setupCompleted } : {}),
      ...(logoDataUrl ? { logoDataUrl } : {}),
    };
  } catch {
    event.returnValue = null;
  }
});

ipcMain.handle('clinic-installments:clear-selection', (event) => {
  requireStorage(event);
  restrictedInstallmentSelectionBySender.delete(event.sender.id);
  return { ok: true };
});

ipcMain.handle('clinic-installments:get-for-patient', (event, fileNumber) => {
  const { store, session } = requireStorage(event);
  if (!Number.isSafeInteger(fileNumber) || fileNumber <= 0) throw new Error('شماره پرونده برای دریافت اقساط معتبر نیست.');
  const { canViewAll, canViewRestricted } = getPatientInstallmentAccess(session);
  if (!canViewAll && !canViewRestricted) return { ok: true, value: '[]' };
  const patients = JSON.parse(store.getItem('patients') || '[]');
  const selectedPatient = patients.find(patient => patient.fileNumber === fileNumber && patient.isActive !== false);
  if (!selectedPatient) {
    restrictedInstallmentSelectionBySender.delete(event.sender.id);
    return { ok: true, value: '[]' };
  }
  const rawPlans = store.getItem('installment_plans') || '[]';
  if (canViewAll) return { ok: true, value: JSON.stringify(JSON.parse(rawPlans).filter(plan => plan.fileNumber === fileNumber)) };
  restrictedInstallmentSelectionBySender.set(event.sender.id, fileNumber);
  const patientName = [selectedPatient.firstName, selectedPatient.lastName].filter(Boolean).join(' ');
  return { ok: true, value: sanitizeRestrictedInstallmentPlans(rawPlans, fileNumber, patientName, session.permissions.includes('view_patient_installments') || session.permissions.includes('delete_payments')) };
});

ipcMain.handle('clinic-activity:get-latest-treatments', (event) => {
  const { store, session } = requireStorage(event);
  const today = getCurrentJalaliDateTehran();
  if (!hasKeyPermission(session, 'treatments', 'read')) return { ok: true, value: '[]' };
  const permissions = new Set(session.permissions || []);
  const manager = session.role === 'manager';
  const canViewStandard = manager || permissions.has('view_treatments');
  const canViewAll = manager || (canViewStandard && permissions.has('view_all_treatments'));
  const canViewHidden = manager || (canViewStandard && permissions.has('view_hidden_treatments'));
  const canViewInsuranceOnly = manager || (canViewStandard && permissions.has('view_insurance_only_treatments'));
  const rows = store.getRecentTreatments({
    limit: 10,
    dateJalali: canViewAll ? undefined : today,
    excludeHidden: !canViewHidden,
    excludeInsuranceOnly: !canViewInsuranceOnly,
    excludeInsuranceClaim: true,
  });
  return { ok: true, value: sanitizeTreatmentList(JSON.stringify(rows), session, today) };
});

ipcMain.handle('clinic-activity:get-latest-payments', (event) => {
  const { store, session } = requireStorage(event);
  const today = getCurrentJalaliDateTehran();
  if (!hasKeyPermission(session, 'payments', 'read')) return { ok: true, value: '[]' };
  const permissions = new Set(session.permissions || []);
  const manager = session.role === 'manager';
  const canViewAll = manager || permissions.has('view_all_payments') || permissions.has('view_accounting');
  const hasPatientRecordContext = manager ||
    (permissions.has('access_patients_page') && permissions.has('view_patients') && permissions.has('open_patient_record'));
  const canViewToday = manager ||
    (permissions.has('view_payments') && (permissions.has('access_payments_page') || hasPatientRecordContext));
  const canOperateToday = permissions.has('access_payments_page') &&
    (permissions.has('edit_payments') || permissions.has('delete_payments'));
  if (!canViewAll && !canViewToday && !canOperateToday) return { ok: true, value: '[]' };
  const rows = store.getRecentPayments({
    limit: 10,
    dateJalali: canViewAll ? undefined : today,
  });
  return { ok: true, value: sanitizePaymentList(JSON.stringify(rows), session, today) };
});


ipcMain.handle('clinic-patients:get-organization-options', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const manager = session.role === 'manager';
    const canViewPatientList = manager ||
      (permissions.has('view_patients') && permissions.has('view_patient_list'));
    if (!canViewPatientList || !hasKeyPermission(session, 'patients', 'read')) {
      return { ok: true, value: '[]', hasMore: false };
    }
    const result = store.getPatientOrganizationOptions(request.limit);
    return { ok: true, value: JSON.stringify(result.values), hasMore: result.hasMore };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});


ipcMain.handle('clinic-patients:query', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const manager = session.role === 'manager';
    const query = typeof request.query === 'string' ? request.query.trim() : '';
    const canViewPatientContext = manager || permissions.has('view_patients') || permissions.has('edit_patients');
    const canViewPatientList = manager ||
      (permissions.has('view_patients') && permissions.has('view_patient_list'));
    const canSelectPatientForAppointment =
      permissions.has('access_appointments_page') &&
      ['create_appointments', 'edit_appointments'].some(permission => permissions.has(permission));
    const canSelectPatientForPayment = permissions.has('access_payments_page') &&
      ['create_payments', 'edit_payments', 'delete_payments', 'pay_installments', 'create_installment_plans']
        .some(permission => permissions.has(permission));
    const canSearchPatientRecords = manager || canViewPatientList ||
      (permissions.has('access_patients_page') && (
        (permissions.has('view_patients') && permissions.has('view_patient_search')) ||
        permissions.has('open_patient_record') || permissions.has('edit_patients') || permissions.has('delete_patients')
      )) ||
      (permissions.has('access_treatments_page') &&
        ['create_treatments', 'edit_treatments', 'delete_treatments'].some(permission => permissions.has(permission))) ||
      canSelectPatientForAppointment || canSelectPatientForPayment;
    const canReadPatientCollection = hasKeyPermission(session, 'patients', 'read') ||
      canSelectPatientForAppointment || canSelectPatientForPayment;

    if (query ? (!canSearchPatientRecords || !canReadPatientCollection)
      : (!canViewPatientList || !canReadPatientCollection)) {
      return { ok: true, value: '[]', total: 0, hasMore: false };
    }

    const canSelectPatientForPaymentAction = !canViewPatientContext &&
      permissions.has('access_payments_page') &&
      (permissions.has('edit_payments') || permissions.has('delete_payments'));
    const canSelectPatientForTreatment = !canViewPatientContext &&
      permissions.has('access_treatments_page') &&
      ['create_treatments', 'edit_treatments', 'delete_treatments'].some(permission => permissions.has(permission));
    const canCreateTreatment = permissions.has('create_treatments');
    const canSelectPatientForDeletion = !canViewPatientContext &&
      permissions.has('access_patients_page') && permissions.has('delete_patients');
    const today = getCurrentJalaliDateTehran();
    const page = store.getPatientsByFilter({
      query,
      limit: request.limit,
      offset: request.offset,
      includeInactive: !(canSelectPatientForTreatment || canSelectPatientForDeletion),
      allowNationalIdSearch: manager || permissions.has('view_national_id'),
      ...(canSelectPatientForPaymentAction ? { hasPaymentDate: today } : {}),
      ...(canSelectPatientForTreatment && !canCreateTreatment ? { hasTreatmentDate: today } : {}),
    });

    let value;
    if (canSelectPatientForPayment && !canViewPatientContext) {
      value = JSON.stringify(page.rows.map(patient => ({
        id: patient.id, fileNumber: patient.fileNumber,
        firstName: patient.firstName, lastName: patient.lastName,
        isActive: patient.isActive !== false,
        ...(permissions.has('view_financial_balance') ? { balance: patient.balance } : {}),
      })));
    } else if (canSelectPatientForTreatment) {
      value = JSON.stringify(page.rows.map(patient => {
        const referral = Array.isArray(patient.referralLetters) ? patient.referralLetters[patient.referralLetters.length - 1] : null;
        return {
          id: patient.id, fileNumber: patient.fileNumber,
          firstName: patient.firstName, lastName: patient.lastName,
          primaryDoctorId: patient.primaryDoctorId, primaryDoctorName: patient.primaryDoctorName,
          isActive: patient.isActive !== false,
          ...(manager || permissions.has('view_financial_balance') ? { balance: patient.balance } : {}),
          ...(permissions.has('create_treatments') || permissions.has('edit_treatments') ? {
            referralLetters: referral ? [{
              id: referral.id, insurerId: referral.insurerId, insurerName: referral.insurerName,
              number: referral.number, dateJalali: referral.dateJalali,
              franchisePercent: referral.franchisePercent, insuranceCapAmount: referral.insuranceCapAmount,
            }] : [],
          } : {}),
        };
      }));
    } else if (canSelectPatientForDeletion) {
      value = JSON.stringify(page.rows.map(patient => ({
        id: patient.id, fileNumber: patient.fileNumber,
        firstName: patient.firstName, lastName: patient.lastName, isActive: true,
      })));
    } else if (canSelectPatientForAppointment) {
      value = JSON.stringify(page.rows.map(patient => ({
        id: patient.id,
        fileNumber: patient.fileNumber,
        firstName: patient.firstName,
        lastName: patient.lastName,
        phone: patient.phone || '',
        mobile: patient.mobile || '',
        isActive: patient.isActive !== false,
      })));
    } else {
      value = sanitizePatientList(JSON.stringify(page.rows), session, null, today);
    }

    return { ok: true, value, total: page.total, hasMore: page.hasMore };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('clinic-patient:get-treatments', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const manager = session.role === 'manager';
    const canOpenPatientRecord = manager ||
      (permissions.has('access_patients_page') && permissions.has('view_patients') && permissions.has('open_patient_record'));
    const canAccessTreatmentPage = manager || (permissions.has('access_treatments_page') &&
      ['view_treatments', 'create_treatments', 'edit_treatments', 'delete_treatments'].some(permission => permissions.has(permission)));
    if (!hasKeyPermission(session, 'treatments', 'read') || (!canOpenPatientRecord && !canAccessTreatmentPage) ||
        !canReadTreatmentHistory(session)) {
      // A creation-only user may create a treatment, but must not learn the
      // number of historical treatment rows they are not allowed to view.
      return { ok: true, value: '[]', total: 0, hasMore: false };
    }
    const fileNumber = request.fileNumber;
    const canViewAll = manager || (permissions.has('view_treatments') && permissions.has('view_all_treatments'));
    const today = getCurrentJalaliDateTehran();
    const page = store.getTreatmentsForPatient(fileNumber, {
      limit: request.limit,
      offset: request.offset,
      dateJalali: canViewAll ? undefined : today,
      excludeHidden: !(manager || (permissions.has('view_treatments') && permissions.has('view_hidden_treatments'))),
      excludeInsuranceOnly: !(manager || permissions.has('view_insurance_only_treatments')),
      excludeInsuranceClaim: true,
    });
    return {
      ok: true,
      value: sanitizeTreatmentList(JSON.stringify(page.rows), session, today),
      total: page.total,
      hasMore: page.hasMore,
    };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.on('clinic-patient:get-by-id', (event, id) => {
  try {
    const { store, session } = requireStorage(event);
    if (!hasKeyPermission(session, 'patients', 'read')) throw new Error('مجوز دریافت اطلاعات پرونده بیمار وجود ندارد.');
    const patient = store.getPatientById(id);
    event.returnValue = patient
      ? sanitizePatientList(JSON.stringify([patient]), session, null, getCurrentJalaliDateTehran())
      : null;
  } catch (error) {
    event.returnValue = { error: error.message };
  }
});

ipcMain.on('clinic-patient:get-creation-metadata', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    const allowed = session.role === 'manager' ||
      session.permissions.includes('create_patients') || session.permissions.includes('edit_patients');
    if (!allowed) throw new Error('مجوز بررسی کد ملی و شماره پرونده وجود ندارد.');
    event.returnValue = store.getPatientCreationMetadata(request.nationalId, request.excludeRecordId ?? null);
  } catch (error) {
    event.returnValue = { error: error.message };
  }
});

ipcMain.on('clinic-appointments:get-by-id-sync', (event, id) => {
  try {
    const { store, session } = requireStorage(event);
    if (!hasKeyPermission(session, 'appointments', 'read')) throw new Error('مجوز دریافت نوبت وجود ندارد.');
    const record = store.getActivityRecord('appointments', id);
    if (!record) {
      event.returnValue = null;
      return;
    }
    const rows = JSON.parse(sanitizeAppointmentList(JSON.stringify([record]), session));
    event.returnValue = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
  } catch (error) {
    event.returnValue = { error: error.message };
  }
});

ipcMain.on('clinic-appointments:get-doctor-day-sync', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    if (!hasKeyPermission(session, 'appointments', 'read')) throw new Error('مجوز دریافت نوبت‌های پزشک وجود ندارد.');
    const rows = store.getAppointmentsForDoctorDate(request.dateJalali, request.doctorId);
    event.returnValue = sanitizeAppointmentList(JSON.stringify(rows), session);
  } catch (error) {
    event.returnValue = { error: error.message };
  }
});


ipcMain.on('clinic-patient:get-by-file-number', (event, fileNumber) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const canSelectPatientForAppointment = permissions.has('access_appointments_page') &&
      ['create_appointments', 'edit_appointments'].some(permission => permissions.has(permission));
    const canSelectPatientForPayment = permissions.has('access_payments_page') &&
      ['create_payments', 'edit_payments', 'delete_payments', 'pay_installments', 'create_installment_plans']
        .some(permission => permissions.has(permission));
    if (!hasKeyPermission(session, 'patients', 'read') &&
        !canSelectPatientForAppointment && !canSelectPatientForPayment) {
      throw new Error('مجوز دریافت پرونده بیمار وجود ندارد.');
    }
    const patient = store.getPatientByFileNumber(fileNumber);
    if (!patient) {
      event.returnValue = null;
      return;
    }
    if (!hasKeyPermission(session, 'patients', 'read') &&
        (canSelectPatientForAppointment || canSelectPatientForPayment)) {
      event.returnValue = JSON.stringify([{
        id: patient.id, fileNumber: patient.fileNumber,
        firstName: patient.firstName, lastName: patient.lastName,
        ...(canSelectPatientForAppointment ? { mobile: patient.mobile || '', phone: patient.phone || '' } : {}),
        ...(permissions.has('view_financial_balance') ? { balance: patient.balance } : {}),
        isActive: patient.isActive !== false,
      }]);
      return;
    }
    event.returnValue = sanitizePatientList(JSON.stringify([patient]), session, null, getCurrentJalaliDateTehran());
  } catch (error) {
    event.returnValue = { error: error.message };
  }
});

ipcMain.handle('clinic-patient:get-treatment-overview', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const manager = session.role === 'manager';
    const canOpenPatientRecord = manager ||
      (permissions.has('access_patients_page') && permissions.has('view_patients') && permissions.has('open_patient_record'));
    const canAccessTreatmentPage = manager || (permissions.has('access_treatments_page') &&
      ['view_treatments', 'create_treatments', 'edit_treatments', 'delete_treatments'].some(permission => permissions.has(permission)));
    if (!hasKeyPermission(session, 'treatments', 'read') || (!canOpenPatientRecord && !canAccessTreatmentPage)) {
      return { ok: true, value: { toothNumbers: [], referralInsuranceUsage: null } };
    }

    const canViewAllTreatments = manager || (permissions.has('view_treatments') && permissions.has('view_all_treatments'));
    const canViewHidden = manager || (permissions.has('view_treatments') && permissions.has('view_hidden_treatments'));
    const canViewInsuranceOnly = manager || permissions.has('view_insurance_only_treatments');
    const canReadReferralClaims = hasKeyPermission(session, 'claims', 'read');
    let referralLetter = null;
    let insurerId = null;
    let referralUsageUnavailable = Boolean(request.referralLetter) && !canReadReferralClaims;
    if (request.referralLetter && canReadReferralClaims && typeof request.referralLetter.id === 'string') {
      // Never trust a renderer-supplied insurer or referral number for insurance-cap calculations.
      const patient = store.getPatientByFileNumber(request.fileNumber);
      referralLetter = Array.isArray(patient?.referralLetters)
        ? patient.referralLetters.find(letter => letter.id === request.referralLetter.id) || null
        : null;
      if (referralLetter) insurerId = referralLetter.insurerId;
      else referralUsageUnavailable = true;
    } else if (request.referralLetter) {
      referralUsageUnavailable = true;
    }

    const value = store.getPatientTreatmentOverview(
      request.fileNumber,
      insurerId,
      referralLetter,
      {
        excludeHidden: !canViewHidden,
        excludeInsuranceOnly: !canViewInsuranceOnly,
        dateJalali: canViewAllTreatments ? null : getCurrentJalaliDateTehran(),
      },
    );
    if (referralUsageUnavailable) value.referralInsuranceUsage = null;
    return { ok: true, value };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('clinic-patient:get-payments', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const manager = session.role === 'manager';
    const canOpenPatientRecord = manager ||
      (permissions.has('access_patients_page') && permissions.has('view_patients') && permissions.has('open_patient_record'));
    const canAccessPaymentsPage = manager || permissions.has('access_payments_page');
    if (!hasKeyPermission(session, 'payments', 'read') || (!canOpenPatientRecord && !canAccessPaymentsPage)) {
      return { ok: true, value: '[]', total: 0, hasMore: false };
    }
    const canViewAll = manager || permissions.has('view_all_payments') || permissions.has('view_accounting');
    const today = getCurrentJalaliDateTehran();
    const page = store.getPaymentsForPatient(request.fileNumber, {
      limit: request.limit,
      offset: request.offset,
      dateJalali: canViewAll ? undefined : today,
    });
    return {
      ok: true,
      value: sanitizePaymentList(JSON.stringify(page.rows), session, today),
      total: page.total,
      hasMore: page.hasMore,
    };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});



ipcMain.handle('clinic-accounting:get-payment-summary', (event) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const canRead = session.role === 'manager' || permissions.has('view_accounting');
    if (!canRead || !hasKeyPermission(session, 'payments', 'read')) return { ok: true, value: { recordCount: 0, netRevenue: 0 } };
    return { ok: true, value: store.getPaymentSummary() };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('clinic-dashboard:get-financial-summary', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const isManager = session.role === 'manager';
    const canViewAccounting = isManager || permissions.has('view_accounting');
    const canViewPatientBalances = isManager || permissions.has('view_financial_balance');
    const canReadAllFinancialSources = canViewAccounting &&
      hasKeyPermission(session, 'payments', 'read') &&
      hasKeyPermission(session, 'insurance_receipts', 'read') &&
      hasKeyPermission(session, 'expenses', 'read');
    return {
      ok: true,
      value: store.getDashboardFinancialSummary(
        request.todayJalali, request.monthStart, request.monthEnd,
        {
          includeFinancials: canReadAllFinancialSources,
          includeDebt: canViewPatientBalances && hasKeyPermission(session, 'patients', 'read'),
        },
      ),
    };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('clinic-insurance:query-patient-referrals', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const canReadReferralWorklist = session.role === 'manager' ||
      permissions.has('view_insurance') || permissions.has('submit_insurance_claims');
    if (!canReadReferralWorklist || !hasKeyPermission(session, 'patients', 'read')) {
      return { ok: true, value: '[]', total: 0, hasMore: false };
    }
    const page = store.getPatientReferralsByInsurer(request.insurerId, {
      limit: request.limit,
      offset: request.offset,
    });
    const rows = page.rows.map(({ patient, letter }) => ({
      patient: {
        id: patient.id,
        fileNumber: patient.fileNumber,
        firstName: patient.firstName,
        lastName: patient.lastName,
      },
      letter,
    }));
    return {
      ok: true,
      value: JSON.stringify(rows),
      total: page.total,
      hasMore: page.hasMore,
    };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});


ipcMain.handle('clinic-insurance:get-claim-treatments', (event, claimIds) => {
  try {
    const { store, session } = requireStorage(event);
    const canReadClaimTreatmentDetails = session.role === 'manager' ||
      ['view_insurance', 'submit_insurance_claims', 'approve_insurance',
        'receive_insurance_payments'].some(permission => permissions.has(permission));
    if (!canReadClaimTreatmentDetails || !hasKeyPermission(session, 'claims', 'read')) {
      return { ok: true, value: '[]' };
    }
    const rows = store.getTreatmentsForClaims(claimIds);
    const projection = rows.map(treatment => ({
      id: treatment.id,
      fileNumber: treatment.fileNumber,
      dateJalali: treatment.dateJalali,
      doctorName: treatment.doctorName,
      grossAmount: treatment.grossAmount,
      insuranceShare: treatment.insuranceShare,
      franchisePercent: treatment.franchisePercent,
      serviceName: treatment.serviceName,
      serviceRole: treatment.serviceRole,
      parentTreatmentId: treatment.parentTreatmentId,
      insuranceClaimServiceName: treatment.insuranceClaimServiceName,
    }));
    return { ok: true, value: JSON.stringify(projection) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('clinic-activity:query-treatments', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const manager = session.role === 'manager';
    const canRead = manager || permissions.has('view_treatments') ||
      permissions.has('edit_treatments') || permissions.has('delete_treatments');
    if (!hasKeyPermission(session, 'treatments', 'read') || !canRead) {
      return { ok: true, value: '[]', total: 0, hasMore: false };
    }
    const canViewAll = manager || (permissions.has('view_treatments') && permissions.has('view_all_treatments'));
    const today = getCurrentJalaliDateTehran();
    const options = { ...request };
    if (!canViewAll) {
      options.dateStart = today;
      options.dateEnd = today;
    }
    const page = store.getTreatmentsByFilter({
      ...options,
      excludeHidden: !(manager || (permissions.has('view_treatments') && permissions.has('view_hidden_treatments'))),
      excludeInsuranceOnly: !(manager || permissions.has('view_insurance_only_treatments')),
      excludeInsuranceClaim: true,
    });
    return {
      ok: true,
      value: sanitizeTreatmentList(JSON.stringify(page.rows), session, today),
      total: page.total,
      hasMore: page.hasMore,
    };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('clinic-activity:query-payments', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const manager = session.role === 'manager';
    const canViewAll = manager || permissions.has('view_all_payments') || permissions.has('view_accounting');
    const canViewPayroll = [
      'view_payroll', 'manage_payroll_adjustments', 'create_payroll_payments',
      'edit_payroll', 'approve_payroll', 'settle_doctors',
    ].some(permission => permissions.has(permission));
    const canRead = canViewAll || permissions.has('view_payments') ||
      permissions.has('access_payments_page') || canViewPayroll;
    if (!hasKeyPermission(session, 'payments', 'read') || !canRead) {
      return { ok: true, value: '[]', total: 0, hasMore: false };
    }
    const today = getCurrentJalaliDateTehran();
    const options = { ...request };
    if (!canViewAll && !canViewPayroll) {
      options.dateStart = today;
      options.dateEnd = today;
    }
    const page = store.getPaymentsByFilter(options);
    return {
      ok: true,
      value: sanitizePaymentList(JSON.stringify(page.rows), session, today),
      total: page.total,
      hasMore: page.hasMore,
    };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});



ipcMain.handle('clinic-payroll:get-doctor-monthly-totals', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const canViewPayroll = session.role === 'manager' ||
      ['view_payroll', 'settle_doctors', 'manage_payroll_adjustments',
        'create_payroll_payments', 'edit_payroll', 'approve_payroll'].some(permission => permissions.has(permission));
    if (!canViewPayroll || !hasKeyPermission(session, 'payments', 'read')) {
      return { ok: true, value: [] };
    }
    const value = store.getDoctorPayrollMonthlyTotals(
      request.doctorId,
      request.dateStart,
      request.dateEnd,
      {
        excludeHidden: session.role !== 'manager' &&
          !(permissions.has('view_treatments') && permissions.has('view_hidden_treatments')),
        excludeInsuranceOnly: session.role !== 'manager' && !permissions.has('view_insurance_only_treatments'),
        includeInsuranceReceipts: session.role === 'manager' || permissions.has('settle_doctors') || hasKeyPermission(session, 'insurance_receipts', 'read'),
        includeClaims: session.role === 'manager' || permissions.has('settle_doctors') || hasKeyPermission(session, 'claims', 'read'),
      },
    );
    return { ok: true, value };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('clinic-appointments:query', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const manager = session.role === 'manager';
    const canReadAppointments = manager ||
      ['view_appointments', 'create_appointments', 'edit_appointments',
        'cancel_appointments', 'delete_appointments', 'approve_appointments']
        .some(permission => permissions.has(permission));
    if (!canReadAppointments || !hasKeyPermission(session, 'appointments', 'read')) {
      return { ok: true, value: '[]', total: 0, hasMore: false };
    }
    const page = store.getAppointmentsByFilter(request);
    return {
      ok: true,
      value: sanitizeAppointmentList(JSON.stringify(page.rows), session),
      total: page.total,
      hasMore: page.hasMore,
    };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('clinic-appointments:get-calendar-counts', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const manager = session.role === 'manager';
    const canReadAppointments = manager ||
      ['view_appointments', 'create_appointments', 'edit_appointments',
        'cancel_appointments', 'delete_appointments', 'approve_appointments']
        .some(permission => permissions.has(permission));
    if (!canReadAppointments || !hasKeyPermission(session, 'appointments', 'read')) {
      return { ok: true, value: [] };
    }
    return { ok: true, value: store.getAppointmentCountsByDate(request.dateStart, request.dateEnd) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});


ipcMain.handle('clinic-reports:query-appointments', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const manager = session.role === 'manager';
    if ((!manager && !permissions.has('view_reports')) ||
        !(manager || permissions.has('view_appointments')) ||
        !hasKeyPermission(session, 'appointments', 'read')) {
      return { ok: true, value: '[]', total: 0, hasMore: false };
    }
    const page = store.getAppointmentsByFilter(request);
    return {
      ok: true,
      value: sanitizeAppointmentList(JSON.stringify(page.rows), session),
      total: page.total,
      hasMore: page.hasMore,
    };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('clinic-accounting:get-existing-expense-ids', (event, ids = []) => {
  try {
    const { store, session } = requireStorage(event);
    if (!hasKeyPermission(session, 'expenses', 'write')) {
      return { ok: false, error: 'مجوز بررسی و مهاجرت هزینه‌های قدیمی وجود ندارد.' };
    }
    return { ok: true, value: store.getExistingExpenseIds(ids) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});


ipcMain.handle('clinic-accounting:query-expenses', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const manager = session.role === 'manager';
    const canReadExpenses = manager || [
      'view_accounting', 'view_expenses', 'manage_expenses',
      'edit_expenses', 'delete_expenses', 'approve_expenses',
    ].some(permission => permissions.has(permission));
    if (!canReadExpenses || !hasKeyPermission(session, 'expenses', 'read')) {
      return { ok: true, value: '[]', total: 0, hasMore: false };
    }
    const page = store.getExpensesByFilter(request);
    return { ok: true, value: JSON.stringify(page.rows), total: page.total, hasMore: page.hasMore };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('clinic-accounting:get-expense-summary', (event) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const manager = session.role === 'manager';
    const canReadExpenses = manager || [
      'view_accounting', 'view_expenses', 'manage_expenses',
      'edit_expenses', 'delete_expenses', 'approve_expenses',
    ].some(permission => permissions.has(permission));
    if (!canReadExpenses || !hasKeyPermission(session, 'expenses', 'read')) {
      return { ok: true, value: { recordCount: 0, totalAmount: 0 } };
    }
    return { ok: true, value: store.getExpenseAccountingSummary() };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});


ipcMain.handle('clinic-reports:query-expenses', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const manager = session.role === 'manager';
    const canReadExpenses = manager ||
      permissions.has('view_accounting') || permissions.has('view_expenses') || permissions.has('manage_expenses');
    if ((!manager && !permissions.has('view_reports')) ||
        !canReadExpenses || !hasKeyPermission(session, 'expenses', 'read')) {
      return { ok: true, value: '[]', total: 0, hasMore: false };
    }
    const page = store.getExpensesByFilter(request);
    return { ok: true, value: JSON.stringify(page.rows), total: page.total, hasMore: page.hasMore };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('clinic-insurance:query-receipts', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const manager = session.role === 'manager';
    const canReadReceipts = manager || permissions.has('view_accounting') ||
      permissions.has('view_insurance') || permissions.has('receive_insurance_payments') ||
      permissions.has('approve_insurance');
    if (!canReadReceipts || !hasKeyPermission(session, 'insurance_receipts', 'read')) {
      return { ok: true, value: '[]', total: 0, hasMore: false };
    }
    const page = store.getInsuranceReceiptsByFilter(request);
    return {
      ok: true,
      value: sanitizeInsuranceReceiptList(JSON.stringify(page.rows), session),
      total: page.total,
      hasMore: page.hasMore,
    };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('clinic-insurance:get-claim-accounting-summary', (event) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const manager = session.role === 'manager';
    const canReadInsuranceAccounting = manager || permissions.has('view_accounting') ||
      permissions.has('view_insurance') || permissions.has('receive_insurance_payments') ||
      permissions.has('approve_insurance');
    if (!canReadInsuranceAccounting || !hasKeyPermission(session, 'insurance_receipts', 'read')) {
      return { ok: true, value: {
        totalReceived: 0, totalOutstanding: 0, activeOutstanding: 0, closedOutstanding: 0,
        receiptTotalsByClaim: [],
      } };
    }
    return { ok: true, value: store.getInsuranceClaimAccountingSummary() };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.on('clinic-insurance:get-claim-receipt-total', (event, claimId) => {
  try {
    const { store, session } = requireStorage(event);
    const manager = session.role === 'manager';
    const canReadInsuranceAccounting = manager ||
      ['view_accounting', 'view_insurance', 'receive_insurance_payments', 'approve_insurance']
        .some(permission => (session.permissions || []).includes(permission));
    if (!canReadInsuranceAccounting || !hasKeyPermission(session, 'insurance_receipts', 'read')) {
      event.returnValue = { ok: true, value: 0 };
      return;
    }
    event.returnValue = { ok: true, value: store.getInsuranceReceiptTotalByClaim(claimId) };
  } catch (error) {
    event.returnValue = { ok: false, error: error.message };
  }
});


ipcMain.handle('clinic-reports:query-insurance-receipts', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const manager = session.role === 'manager';
    const canReadReceipts = manager || permissions.has('view_accounting') ||
      permissions.has('view_insurance') || permissions.has('receive_insurance_payments') ||
      permissions.has('approve_insurance');
    if ((!manager && !permissions.has('view_reports')) ||
        !canReadReceipts || !hasKeyPermission(session, 'insurance_receipts', 'read')) {
      return { ok: true, value: '[]', total: 0, hasMore: false };
    }
    const page = store.getInsuranceReceiptsByFilter(request);
    return {
      ok: true,
      value: sanitizeInsuranceReceiptList(JSON.stringify(page.rows), session),
      total: page.total,
      hasMore: page.hasMore,
    };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});


ipcMain.handle('clinic-reports:query-debtors', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const manager = session.role === 'manager';
    const canOpenPatientRecord = manager ||
      (permissions.has('access_patients_page') &&
        (permissions.has('open_patient_record') || permissions.has('edit_patients')));
    if ((!manager && !permissions.has('view_financial_balance')) ||
        !canOpenPatientRecord || !hasKeyPermission(session, 'patients', 'read')) {
      return { ok: true, value: '[]', total: 0, balanceTotal: 0, hasMore: false };
    }
    const page = store.getDebtorPatients({
      limit: request.limit,
      offset: request.offset,
    });
    return {
      ok: true,
      value: sanitizePatientList(JSON.stringify(page.rows), session, null, getCurrentJalaliDateTehran()),
      total: page.total,
      balanceTotal: page.balanceTotal,
      hasMore: page.hasMore,
    };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});


ipcMain.handle('clinic-reports:get-doctor-summary', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const manager = session.role === 'manager';
    const canReadReports = manager || permissions.has('view_reports');
    const canReadTreatments = manager ||
      ['view_treatments', 'edit_treatments', 'delete_treatments'].some(permission => permissions.has(permission));
    if (!canReadReports || !canReadTreatments || !hasKeyPermission(session, 'treatments', 'read')) {
      return { ok: true, value: {
        recordCount: 0, grossTotal: 0, discountTotal: 0, insuranceShareTotal: 0,
        patientShareTotal: 0, commissionBase: 0, doctorPaymentDiscount: 0,
      } };
    }
    const canViewAll = manager || (permissions.has('view_treatments') && permissions.has('view_all_treatments'));
    const today = getCurrentJalaliDateTehran();
    const value = store.getDoctorReportSummary(
      request.doctorId,
      canViewAll ? request.dateStart : today,
      canViewAll ? request.dateEnd : today,
      {
        excludeHidden: !(manager || (permissions.has('view_treatments') && permissions.has('view_hidden_treatments'))),
        excludeInsuranceOnly: !(manager || permissions.has('view_insurance_only_treatments')),
        includePayments: hasKeyPermission(session, 'payments', 'read'),
      },
    );
    return { ok: true, value };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});


ipcMain.handle('clinic-reports:get-range-summary', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const manager = session.role === 'manager';
    if (!manager && !permissions.has('view_reports')) {
      throw new Error('مجوز مشاهده گزارش‌ها وجود ندارد.');
    }

    const today = getCurrentJalaliDateTehran();
    const canReadTreatments = manager ||
      ['view_treatments', 'edit_treatments', 'delete_treatments'].some(permission => permissions.has(permission));
    const canViewAllTreatments = manager || (permissions.has('view_treatments') && permissions.has('view_all_treatments'));
    const canReadPayments = manager ||
      ['view_all_payments', 'view_accounting', 'view_payments', 'access_payments_page',
        'view_payroll', 'manage_payroll_adjustments', 'create_payroll_payments',
        'edit_payroll', 'approve_payroll', 'settle_doctors'].some(permission => permissions.has(permission));
    const canViewAllPayments = manager || permissions.has('view_all_payments') || permissions.has('view_accounting');
    const canViewPayrollPayments = [
      'view_payroll', 'manage_payroll_adjustments', 'create_payroll_payments',
      'edit_payroll', 'approve_payroll', 'settle_doctors',
    ].some(permission => permissions.has(permission));
    const canReadInsuranceReceipts = manager || permissions.has('view_accounting') ||
      permissions.has('view_insurance') || permissions.has('receive_insurance_payments') ||
      permissions.has('approve_insurance');
    const canReadExpenses = manager || permissions.has('view_accounting') ||
      permissions.has('view_expenses') || permissions.has('manage_expenses');
    const canReadAppointments = manager || permissions.has('view_appointments');

    return {
      ok: true,
      value: store.getReportRangeSummary(request.rangeStart, request.rangeEnd, {
        includeAppointments: canReadAppointments && hasKeyPermission(session, 'appointments', 'read'),
        includeTreatments: canReadTreatments && hasKeyPermission(session, 'treatments', 'read'),
        includePayments: canReadPayments && hasKeyPermission(session, 'payments', 'read'),
        includeInsuranceReceipts: canReadInsuranceReceipts && hasKeyPermission(session, 'insurance_receipts', 'read'),
        includeExpenses: canReadExpenses && hasKeyPermission(session, 'expenses', 'read'),
        treatmentStart: canViewAllTreatments ? request.rangeStart : today,
        treatmentEnd: canViewAllTreatments ? request.rangeEnd : today,
        paymentStart: (canViewAllPayments || canViewPayrollPayments) ? request.rangeStart : today,
        paymentEnd: (canViewAllPayments || canViewPayrollPayments) ? request.rangeEnd : today,
        excludeHiddenTreatments: !(manager || (permissions.has('view_treatments') && permissions.has('view_hidden_treatments'))),
        excludeInsuranceOnlyTreatments: !(manager || permissions.has('view_insurance_only_treatments')),
      }),
    };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});


ipcMain.handle('clinic-payroll:get-employee-discount-totals', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const canViewPayroll = session.role === 'manager' ||
      ['view_payroll', 'manage_payroll_adjustments', 'create_payroll_payments',
        'edit_payroll', 'approve_payroll', 'settle_doctors'].some(permission => permissions.has(permission));
    if (!canViewPayroll || !hasKeyPermission(session, 'payments', 'read')) {
      return { ok: true, value: [] };
    }
    return { ok: true, value: store.getEmployeeDiscountTotals(request.monthStart, request.monthEnd) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});


ipcMain.on('clinic-workday:get-daily-activity-summary', (event, dateJalali) => {
  try {
    const { store, session } = requireStorage(event);
    const allowed = session.role === 'manager' ||
      (session.permissions.includes('close_workday') && session.permissions.includes('view_accounting'));
    if (!allowed) throw new Error('مجوز دریافت خلاصه مالی روز کاری وجود ندارد.');
    event.returnValue = { ok: true, value: store.getDailyActivitySummary(dateJalali) };
  } catch (error) {
    event.returnValue = { ok: false, error: error.message };
  }
});

ipcMain.on('clinic-payroll:get-doctor-patient-commission-totals', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    if (session.role !== 'manager' && !session.permissions.includes('settle_doctors')) {
      throw new Error('مجوز محاسبه کارانه پزشک وجود ندارد.');
    }
    event.returnValue = { ok: true, value: store.getDoctorPatientCommissionTotals(request.doctorId, request.month) };
  } catch (error) {
    event.returnValue = { ok: false, error: error.message };
  }
});

ipcMain.on('clinic-tariffs:has-treatment-history', (event, tariff) => {
  try {
    const { store, session } = requireStorage(event);
    if (session.role !== 'manager' &&
        !['edit_tariffs', 'manage_tariffs', 'delete_tariffs', 'edit_insurance_services'].some(permission => session.permissions.includes(permission))) {
      throw new Error('مجوز بررسی سوابق نسخه تعرفه وجود ندارد.');
    }
    event.returnValue = { ok: true, value: store.hasTreatmentUsingTariff(tariff) };
  } catch (error) {
    event.returnValue = { ok: false, error: error.message };
  }
});

ipcMain.on('clinic-insurance:get-claim-treatment', (event, claimId) => {
  try {
    const { store, session } = requireStorage(event);
    const canReadClaimTreatmentDetails = session.role === 'manager' ||
      ['view_insurance', 'submit_insurance_claims', 'approve_insurance',
        'receive_insurance_payments'].some(permission => session.permissions.includes(permission));
    if (!canReadClaimTreatmentDetails || !hasKeyPermission(session, 'claims', 'read')) {
      event.returnValue = { ok: true, value: null };
      return;
    }
    const rows = store.getTreatmentsForClaims([claimId]);
    event.returnValue = { ok: true, value: rows.find(row => row.serviceRole !== 'insurance_claim') || rows[0] || null };
  } catch (error) {
    event.returnValue = { ok: false, error: error.message };
  }
});

ipcMain.on('clinic-activity:get-record', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    if (!['treatments', 'payments'].includes(request.key) ||
        !hasKeyPermission(session, request.key, 'read')) {
      event.returnValue = { ok: true, value: null };
      return;
    }
    const row = store.getActivityRecord(request.key, request.id);
    if (!row) {
      event.returnValue = { ok: true, value: null };
      return;
    }
    const today = getCurrentJalaliDateTehran();
    const value = request.key === 'treatments'
      ? sanitizeTreatmentList(JSON.stringify([row]), session, today)
      : sanitizePaymentList(JSON.stringify([row]), session, today);
    const rows = JSON.parse(value || '[]');
    event.returnValue = { ok: true, value: rows[0] || null };
  } catch (error) {
    event.returnValue = { ok: false, error: error.message };
  }
});

ipcMain.on('clinic-accounting:get-maximum-receipt-number', (event) => {
  try {
    const { store, session } = requireStorage(event);
    const allowed = session.role === 'manager' ||
      ['create_payments', 'access_payments_page', 'pay_installments', 'create_installment_plans', 'manage_installments'].some(permission => session.permissions.includes(permission));
    event.returnValue = { ok: true, value: allowed ? store.getMaximumReceiptNumber() : 5000 };
  } catch (error) {
    event.returnValue = { ok: false, error: error.message };
  }
});

ipcMain.on('clinic-storage:get', (event, key) => {
  if (!isTrustedStorageSender(event) || typeof key !== 'string' || !STORAGE_KEYS.has(key)) { event.returnValue = { ok: false, error: 'درخواست دسترسی به اطلاعات رد شد.' }; return; }
  if (deviceSecurity?.isLocked()) { event.returnValue = { ok: true, value: key === 'users' ? '[]' : null }; return; }
  if (storageStartupError || !clinicStore || !clinicAuth) { event.returnValue = { ok: false, error: storageStartupError || 'ذخیره‌سازی دیتابیس آماده نیست.' }; return; }
  try {
    if (!clinicAuth.sessions.has(event.sender.id)) {
      event.returnValue = { ok: true, value: null };
      return;
    }
    const sessionUser = clinicAuth.getSessionUser(event.sender.id);
    if (sessionUser?.mustChangePassword) {
      event.returnValue = { ok: true, value: null };
      return;
    }
    const activeSession = clinicAuth.requireSession(event.sender.id);
    const limitedTreatmentTariffRead = key === 'tariffs' && canReadTreatmentTariffCatalog(activeSession);
    const limitedStaffSelectionRead = key === 'staff' && hasScopedStaffSelectionPermission(activeSession);
    if (!hasKeyPermission(activeSession, key, 'read') && !limitedTreatmentTariffRead && !limitedStaffSelectionRead) { event.returnValue = { ok: true, value: null }; return; }
    event.returnValue = { ok: true, value: key === 'users' ? JSON.stringify(safeUserList(clinicStore, activeSession)) : key === 'workday' ? safeWorkDay(clinicStore, activeSession) : key === 'patients' ? sanitizePatientList(
      clinicStore.getItem(key),
      activeSession,
      JSON.stringify(clinicStore.getActivityPatientFileNumbers('payments', getCurrentJalaliDateTehran())
        .map(fileNumber => ({ fileNumber, dateJalali: getCurrentJalaliDateTehran() }))),
      getCurrentJalaliDateTehran(),
      JSON.stringify(clinicStore.getActivityPatientFileNumbers('treatments', getCurrentJalaliDateTehran(), {
        excludeHidden: true, excludeInsuranceOnly: true, excludeInsuranceClaim: true,
      }).map(fileNumber => ({ fileNumber, dateJalali: getCurrentJalaliDateTehran() })))
    ) : key === 'appointments' ? sanitizeAppointmentList(JSON.stringify(clinicStore.getRecentAppointments(200)), activeSession) : key === 'treatments' ? sanitizeTreatmentList(JSON.stringify(clinicStore.getRecentTreatments({
      limit: 10,
      dateJalali: (activeSession.role === 'manager' || (activeSession.permissions.includes('view_treatments') && activeSession.permissions.includes('view_all_treatments'))) ? undefined : getCurrentJalaliDateTehran(),
      excludeHidden: !(activeSession.role === 'manager' || (activeSession.permissions.includes('view_treatments') && activeSession.permissions.includes('view_hidden_treatments'))),
      excludeInsuranceOnly: !(activeSession.role === 'manager' || activeSession.permissions.includes('view_insurance_only_treatments')),
      excludeInsuranceClaim: true,
    })), activeSession, getCurrentJalaliDateTehran()) : key === 'payments' ? sanitizePaymentList(JSON.stringify(clinicStore.getRecentPayments({
      limit: 10,
      dateJalali: (activeSession.role === 'manager' || activeSession.permissions.includes('view_all_payments') || activeSession.permissions.includes('view_accounting')) ? undefined : getCurrentJalaliDateTehran(),
    })), activeSession, getCurrentJalaliDateTehran()) : key === 'expenses' ? JSON.stringify(clinicStore.getRecentExpenses(200)) : key === 'insurance_receipts' ? sanitizeInsuranceReceiptList(JSON.stringify(clinicStore.getInsuranceReceiptsByFilter({ limit: 200, sort: 'desc' }).rows), activeSession) : key === 'installment_plans' ? sanitizeInstallmentPlanList(clinicStore.getItem(key), activeSession) : key === 'staff' ? sanitizeStaffList(clinicStore.getItem(key), activeSession) : key === 'shifts' ? sanitizeShiftList(clinicStore.getItem(key), activeSession) : key === 'claims' ? sanitizeClaimList(
      clinicStore.getItem(key),
      activeSession,
      (activeSession.role !== 'manager' &&
        activeSession.permissions.includes('create_treatments') &&
        !['view_insurance', 'submit_insurance_claims', 'approve_insurance', 'receive_insurance_payments'].some(permission => activeSession.permissions.includes(permission)))
        ? JSON.stringify(clinicStore.getClaimExpectedInsuranceAmounts())
        : '[]'
    ) : key === 'inventory_tx' ? JSON.stringify(clinicStore.getRecentInventoryTransactions(200)) : key === 'audit' ? JSON.stringify(clinicStore.getRecentAuditLogs(200)) : key === 'insurers' ? sanitizeInsurerList(clinicStore.getItem(key), activeSession) : key === 'tariffs' ? sanitizeTariffList(clinicStore.getItem(key), activeSession) : clinicStore.getItem(key) };
  } catch (error) { event.returnValue = { ok: false, error: error.message }; }
});

ipcMain.handle('clinic-inventory:query-transactions', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const canReadInventoryHistory = session.role === 'manager' ||
      ['view_inventory_transactions', 'manage_inventory', 'adjust_inventory', 'view_accounting'].some(permission => permissions.has(permission));
    if (!canReadInventoryHistory || !hasKeyPermission(session, 'inventory_tx', 'read')) {
      return { ok: true, value: '[]', total: 0, nextCursor: null, hasMore: false };
    }
    const page = store.queryInventoryTransactions(request);
    return { ok: true, value: JSON.stringify(page.rows), total: page.total,
      nextCursor: page.nextCursor, hasMore: page.hasMore };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('clinic-audit:query', (event, request = {}) => {
  try {
    const { store, session } = requireStorage(event);
    const permissions = new Set(session.permissions || []);
    const canReadAudit = session.role === 'manager' || permissions.has('view_audit') || permissions.has('export_audit');
    if (!canReadAudit || !hasKeyPermission(session, 'audit', 'read')) {
      return { ok: true, value: '[]', total: 0, nextCursor: null, hasMore: false };
    }
    const page = store.queryAuditLogs({ limit: request.limit, cursor: request.cursor });
    return { ok: true, value: JSON.stringify(page.rows), total: page.total,
      nextCursor: page.nextCursor, hasMore: page.hasMore };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.on('clinic-user:set-tooth-number-display', (event, display) => {
  try {
    const { store, session } = requireStorage(event);
    if (session.role !== 'manager' &&
        (!Array.isArray(session.permissions) || !session.permissions.includes('change_tooth_number_display'))) {
      throw new Error('برای تغییر شیوه نمایش شماره دندان، مجوز مستقل لازم است.');
    }
    const updatedUsers = updateOwnToothNumberDisplay(
      store.getItem('users'),
      session.userId,
      display,
      session,
    );
    store.setItem('users', updatedUsers);
    if (store.hasStoredData()) writePersistedDataMarker(SQLITE_DATA_MARKER());
    writeCompletedMigrationMarker(SQLITE_MIGRATION_MARKER());
    event.returnValue = { ok: true };
  } catch (error) {
    event.returnValue = { ok: false, error: error.message };
  }
});

ipcMain.handle('clinic-storage:set-many', createClinicStorageSetManyIpcHandler({
  requireStorage,
  restrictedInstallmentSelectionBySender,
  preserveWorkDaySnapshot,
  afterSuccessfulWrite(store) {
    if (store.hasStoredData()) writePersistedDataMarker(SQLITE_DATA_MARKER());
    writeCompletedMigrationMarker(SQLITE_MIGRATION_MARKER());
  },
}));

async function recoverClinicStorageFromSnapshot(values) {
  if (!values || typeof values !== 'object' || Array.isArray(values) ||
      Object.keys(values).length !== STORAGE_KEYS.size ||
      Object.keys(values).some(key => !STORAGE_KEYS.has(key))) {
    throw new Error('نسخه پشتیبان برای بازیابی کامل دیتابیس نیست.');
  }
  await assertSafeStorageAvailable();

  if (clinicStore && !storageStartupError) {
    try {
      clinicStore.replaceAll(values);
      if (clinicStore.hasStoredData()) writePersistedDataMarker(SQLITE_DATA_MARKER());
      writeCompletedMigrationMarker(SQLITE_MIGRATION_MARKER(), { replaceInvalid: true });
      return;
    } catch (error) {
      storageStartupError = error.message;
      try { clinicStore.close(); } catch {}
      clinicStore = null;
    }
  } else if (clinicStore) {
    try { clinicStore.close(); } catch {}
    clinicStore = null;
  }

  const suffix = '.recovery-' + Date.now() + '.bak';
  const paths = [
    DATABASE_FILE(),
    DATABASE_FILE() + '-wal',
    DATABASE_FILE() + '-shm',
    DATABASE_KEY_FILE(),
    LEGACY_STORAGE_FILE(),
    SQLITE_MIGRATION_MARKER(),
    SQLITE_DATA_MARKER(),
    CLINIC_RECOVERY_ENVELOPE_FILE(),
    CLINIC_RECOVERY_PENDING_CODE_FILE(),
    CLINIC_RECOVERY_ENROLLED_FILE(),
    CLINIC_RECOVERY_EXPORT_RECEIPT_FILE(),
    CLINIC_RECOVERY_SUPPORT_REQUEST_FILE(),
    CLINIC_RECOVERY_ROTATION_PENDING_FILE(),
  ];
  const files = paths.map(original => ({
    original,
    backup: fs.existsSync(original) ? original + suffix : null,
  }));
  const previousRecoveryEnrollmentRequired = clinicRecoveryEnrollmentRequired;
  writeRecoveryMarker({ version: 1, complete: false, files });
  let replacementStore = null;
  try {
    for (const entry of files) {
      if (entry.backup) await fs.promises.rename(entry.original, entry.backup);
    }

    const key = crypto.randomBytes(32);
    const envelope = JSON.stringify({ version: 1, key: key.toString('base64') });
    await writeKeyFile(DATABASE_KEY_FILE(), await encryptWithSafeStorage(envelope));
    replacementStore = new ClinicSqliteStore({
      Database,
      databasePath: DATABASE_FILE(),
      encryptionKey: key,
    });
    replacementStore.setMany(values);

    // A full database restore generated a new SQLCipher key. The old recovery code
    // must be revoked and replaced before the restored database becomes available.
    const nextRecovery = createRecoveryEnvelope(key);
    const encryptedPendingCode = await encryptWithSafeStorage(nextRecovery.code);
    await writeKeyFile(CLINIC_RECOVERY_PENDING_CODE_FILE(), encryptedPendingCode);
    writeRecoveryEnvelope(CLINIC_RECOVERY_ENVELOPE_FILE(), nextRecovery.envelope);
    clinicRecoveryEnrollmentRequired = true;

    // Mark the replacement durable before removing the crash-recovery marker.
    writeRecoveryMarker({ version: 1, complete: true, files });
    clinicStore = replacementStore;
    storageStartupError = null;
    if (replacementStore.hasStoredData()) writePersistedDataMarker(SQLITE_DATA_MARKER());
    writeCompletedMigrationMarker(SQLITE_MIGRATION_MARKER(), { replaceInvalid: true });
    await fs.promises.unlink(RECOVERY_MARKER_FILE());
  } catch (error) {
    try { replacementStore?.close(); } catch {}
    try { await restoreInterruptedStorageRecovery(); } catch (restoreError) {
      console.error('Could not roll back interrupted database recovery:', restoreError);
    }
    clinicStore = null;
    clinicRecoveryEnrollmentRequired = previousRecoveryEnrollmentRequired;
    throw error;
  }
}

ipcMain.handle('clinic-storage:create-backup', async (event, request) => {
  if (clinicTransferInProgress) throw new Error('انتقال دیتابیس در حال اجراست.');
  if (!isTrustedStorageSender(event)) throw new Error('درخواست تهیه پشتیبان از مبدأ نامعتبر رد شد.');
  if (deviceSecurity?.isLocked()) throw new Error('نرم‌افزار قفل امنیتی است و امکان تهیه پشتیبان ندارد.');
  if (!offlineLicenseService?.getStatus().licensed) throw new Error('برای تهیه پشتیبان، ابتدا مجوز معتبر نرم‌افزار را فعال کنید.');
  if (!clinicAuth || !clinicStore || storageStartupError) throw new Error('ذخیره‌سازی امن آماده تهیه پشتیبان نیست.');
  clinicAuth.requireManager(event.sender.id);
  let rendererBackup;
  try {
    rendererBackup = JSON.parse(request?.backupJson);
  } catch {
    throw new Error('ساختار داده اولیه پشتیبان برای تکمیل مجموعه‌های خالی معتبر نیست.');
  }
  if (!rendererBackup || typeof rendererBackup !== 'object' ||
      !rendererBackup.data || typeof rendererBackup.data !== 'object' || Array.isArray(rendererBackup.data)) {
    throw new Error('ساختار داده اولیه پشتیبان معتبر نیست.');
  }

  const snapshotFields = {
    identity: 'clinicIdentity',
    users: 'users',
    patients: 'patients',
    appointments: 'appointments',
    treatments: 'treatments',
    payments: 'payments',
    installment_plans: 'installmentPlans',
    insurers: 'insurers',
    tariffs: 'tariffs',
    claims: 'claims',
    insurance_receipts: 'insuranceReceipts',
    expenses: 'expenses',
    staff: 'staffList',
    shifts: 'shifts',
    doctor_commission_payments: 'doctorCommissionPayments',
    doctor_payroll_payments: 'doctorPayrollPayments',
    inventory: 'inventory',
    inventory_tx: 'inventoryTransactions',
    options: 'configurableOptions',
    features: 'featureFlags',
    audit: 'auditLogs',
    workday: 'workDay',
  };
  const fullData = { ...rendererBackup.data, currencyUnit: 'IRR' };
  for (const [storageKey, backupField] of Object.entries(snapshotFields)) {
    const raw = clinicStore.getItem(storageKey);
    if (raw !== null) {
      try {
        fullData[backupField] = JSON.parse(raw);
      } catch {
        throw new Error('داده ذخیره‌شده «' + storageKey + '» برای پشتیبان‌گیری قابل خواندن نیست؛ از گرفتن بکاپ ناقص جلوگیری شد.');
      }
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(rendererBackup.data, backupField)) {
      throw new Error('مجموعه «' + storageKey + '» نه در دیتابیس مقداردهی شده و نه در داده اولیه پشتیبان وجود دارد.');
    }
  }
  const completeBackup = JSON.stringify({
    ...rendererBackup,
    exportedAt: new Date().toISOString(),
    data: fullData,
  });
  let trustedUsers;
  try { trustedUsers = JSON.parse(clinicStore.getItem('users') || '[]'); }
  catch { throw new Error('فهرست امن حساب‌های کاربری قابل خواندن نیست.'); }
  return { ok: true, backupJson: createEncryptedBackup(completeBackup, request?.password, trustedUsers) };
});

ipcMain.handle('clinic-storage:restore-backup', async (event, request) => {
  if (clinicTransferInProgress) throw new Error('انتقال دیتابیس در حال اجراست.');
  if (!isTrustedStorageSender(event)) throw new Error('درخواست بازیابی از مبدأ نامعتبر رد شد.');
  if (deviceSecurity?.isLocked()) throw new Error('نرم‌افزار قفل امنیتی است؛ ابتدا مجوز بازگشایی پشتیبان را دریافت کنید.');
  if (!offlineLicenseService?.getStatus().licensed) throw new Error('برای بازیابی اطلاعات، ابتدا مجوز معتبر نرم‌افزار را فعال کنید.');
  const healthySession = Boolean(clinicAuth && clinicStore && !storageStartupError);
  if (healthySession) clinicAuth.requireManager(event.sender.id);
  const credentials = healthySession ? null : request?.manager;
  const snapshot = await createStorageSnapshot(request?.backupJson, request?.password, credentials, verifyPassword, !healthySession);
  await recoverClinicStorageFromSnapshot(snapshot);
  migratePermissionSchema(clinicStore);
  clinicAuth = new ClinicAuthService({ store: clinicStore, security: deviceSecurity });
  clinicAuth.clearAllSessions();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reload();
  return { ok: true };
});

ipcMain.handle('clinic-storage:replace-all', async (event, values) => {
  if (clinicTransferInProgress) throw new Error('انتقال دیتابیس در حال اجراست.');
  if (!isTrustedStorageSender(event)) throw new Error('درخواست بازیابی از مبدأ نامعتبر رد شد.');
  if (!clinicAuth) throw new Error('سرویس احراز هویت آماده نیست.');
  clinicAuth.requireManager(event.sender.id);
  if (storageStartupError || !clinicStore) {
    await recoverClinicStorageFromSnapshot(values);
    migratePermissionSchema(clinicStore);
    return { ok: true };
  }
  clinicStore.replaceAll(values);
  migratePermissionSchema(clinicStore);
  if (clinicStore.hasStoredData()) writePersistedDataMarker(SQLITE_DATA_MARKER());
  writeCompletedMigrationMarker(SQLITE_MIGRATION_MARKER());
  return { ok: true };
});

ipcMain.on('clinic-storage:set', (event, key, value) => {
  if (!isTrustedStorageSender(event) || typeof key !== 'string' || !STORAGE_KEYS.has(key) ||
      typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > 90 * 1024 * 1024) {
    event.returnValue = { ok: false, error: 'درخواست ذخیره اطلاعات معتبر نیست.' };
    return;
  }
  try {
    const { store, session } = requireStorage(event);
    assertActivityCollectionUsesPatch(key, store);
    if (!hasKeyPermission(session, key, 'write')) throw new Error('مجوز لازم برای تغییر این بخش وجود ندارد.');
    if (key === 'patients') value = mergePatientUpdates(store.getItem('patients'), value, session, undefined, undefined, store.getItem('staff'), store.getItem('insurers'));
    if (key === 'appointments') value = mergeAppointments(store.getItem('appointments'), value, session);
    if (key === 'treatments') {
      const prepared = prepareTreatmentUpdateWithAudit(
        store.getItem('treatments'), value, session, store.getItem('users'),
        null,
      );
      validateReferralInsuranceCapTreatmentUpdates(
        store.getItem('treatments'),
        prepared.treatments,
        store.getItem('patients'),
        store.getItem('claims'),
      );
      const ledgerDeltas = calculatePatientBalanceDeltas(
        store.getItem('treatments'), prepared.treatments,
        store.getItem('payments'), store.getItem('payments'),
        store.getItem('claims'), store.getItem('claims'),
        store.getItem('installment_plans'), store.getItem('installment_plans'),
      );
      if (ledgerDeltas.size) throw new Error('تغییر مانده درمان باید همراه با پرونده بیمار در یک ذخیره‌سازی اتمیک انجام شود.');
      store.setMany(prepared);
      if (store.hasStoredData()) writePersistedDataMarker(SQLITE_DATA_MARKER());
      writeCompletedMigrationMarker(SQLITE_MIGRATION_MARKER());
      event.returnValue = { ok: true };
      return;
    }
    if (key === 'payments') value = mergePayments(store.getItem('payments'), value, session, getCurrentJalaliDateTehran(), store.getItem('users'));
    if (key === 'staff') value = mergeStaffUpdates(store.getItem('staff'), value, session, store.getItem('users'));
    if (key === 'insurers') value = mergeInsurers(store.getItem('insurers'), value, session);
    if (key === 'tariffs') {
      const insurersForTariffValidation = store.getItem('insurers');
      value = mergeTariffs(
        store.getItem('tariffs'),
        value,
        session,
        insurersForTariffValidation,
        '[]',
        (tariff, insurers) => store.hasTreatmentUsingTariff({
          ...tariff,
          insuranceName: insurers.find(insurer => insurer.id === tariff.insuranceId)?.name,
        }),
      );
    }
    if (key === 'expenses') value = mergeExpenses(store.getItem('expenses'), value, session,
      store.getItem('users'), store.getItem('options'), store.getItem('workday'));
    if (key === 'claims') {
      if (session.role !== 'manager' && session.permissions.includes('create_treatments') &&
          !session.permissions.includes('submit_insurance_claims')) {
        throw new Error('ثبت سند بیمه با مجوز ثبت درمان فقط در ذخیره‌سازی اتمیک درمان و سند مرتبط مجاز است.');
      }
      value = mergeClaims(store.getItem('claims'), value, session, store.getItem('treatments'), store.getItem('users'));
      validateInsuranceClaimReceipts(value, store.getItem('insurance_receipts'), store.getItem('treatments'), {
        receiptsRaw: store.getItem('insurance_receipts'),
        claimsRaw: store.getItem('claims'),
        treatmentsRaw: store.getItem('treatments'),
      });
    }
    if (key === 'insurance_receipts') {
      value = mergeInsuranceReceipts(store.getItem('insurance_receipts'), value, session,
        store.getItem('claims'), store.getItem('treatments'), store.getItem('users'),
        store.getItem('claims'), store.getItem('treatments'));
    }
    if (key === 'doctor_commission_payments') value = mergeDoctorCommissionPayments(
      store.getItem('doctor_commission_payments'), value, session, store.getItem('users'));
    if (key === 'users') value = mergeSafeUserUpdates(store.getItem('users'), JSON.parse(value), session, ACTIVE_PERMISSION_IDS);
    if (key === 'audit') value = mergeSafeAuditUpdates(store.getItem('audit'), JSON.parse(value), session, store.getItem('users'));
    if (key === 'workday') value = preserveWorkDaySnapshot(store, JSON.parse(value), session);
    if (key === 'installment_plans') assertSingleInstallmentWriteAllowed(session);
    if (['payments', 'claims', 'installment_plans'].includes(key)) {
      const nextPayments = key === 'payments' ? value : store.getItem('payments');
      const nextClaims = key === 'claims' ? value : store.getItem('claims');
      const nextPlans = key === 'installment_plans' ? value : store.getItem('installment_plans');
      const ledgerDeltas = calculatePatientBalanceDeltas(
        store.getItem('treatments'), store.getItem('treatments'),
        store.getItem('payments'), nextPayments,
        store.getItem('claims'), nextClaims,
        store.getItem('installment_plans'), nextPlans,
      );
      if (ledgerDeltas.size) throw new Error('تغییر مانده مالی باید همراه با پرونده بیمار در یک ذخیره‌سازی اتمیک انجام شود.');
      if (key === 'payments') {
        const oldIds = new Set(JSON.parse(store.getItem('payments') || '[]').map(item => item.id));
        const next = JSON.parse(value || '[]');
        if (next.some(item => !oldIds.has(item.id) && typeof item.notes === 'string' && item.notes.includes('پرداخت قسط'))) {
          throw new Error('رسید پرداخت قسط باید همراه با به‌روزرسانی طرح و مانده اقساط در یک تراکنش ثبت شود.');
        }
      }
    }
    const financialAuditKeys = new Set(['payments', 'claims', 'insurance_receipts', 'installment_plans',
      'expenses', 'doctor_commission_payments', 'doctor_payroll_payments', 'staff']);
    const writeValues = { [key]: value };
    if (financialAuditKeys.has(key)) {
      const events = createFinancialAuditEvents(
        { [key]: store.getItem(key) }, { [key]: value }, session, store.getItem('users'),
      );
      if (events.length) writeValues.audit_changes = { upsert: events };
    }
    store.setMany(writeValues);
    if (store.hasStoredData()) writePersistedDataMarker(SQLITE_DATA_MARKER());
    writeCompletedMigrationMarker(SQLITE_MIGRATION_MARKER());
    event.returnValue = { ok: true };
  } catch (error) {
    event.returnValue = { ok: false, error: error.message };
  }
});

app.on('before-quit', () => {
  hostPocIdentityBridge.dispose();
  if (automaticBackupTimer) clearTimeout(automaticBackupTimer);
  if (deviceSecurityTimer) clearTimeout(deviceSecurityTimer);
  automaticBackupTimer = null;
  deviceSecurityTimer = null;
  try { clinicStore?.close(); }
  catch (error) { console.error('SQLite shutdown checkpoint failed:', error); }
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    frame: false,
    title: 'مدیریت مطب دکتر سعادت',
    backgroundColor: '#171821',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      devTools: !app.isPackaged
    }
  });

  mainWindow = win;
  // Capture the renderer ID while the window is alive; webContents is destroyed
  // before the BrowserWindow 'closed' event is emitted.
  const windowWebContentsId = win.webContents.id;
  win.on('closed', () => {
    clinicAuth?.logout(windowWebContentsId);
    restrictedInstallmentSelectionBySender.delete(windowWebContentsId);
    if (mainWindow === win) mainWindow = null;
  });


  writeRendererDiagnostic('window-created', {
    appVersion: app.getVersion(),
    packaged: app.isPackaged,
    rendererPath: TRUSTED_RENDERER_PATH,
    rendererFileExists: fs.existsSync(TRUSTED_RENDERER_PATH),
  });
  win.webContents.on('preload-error', (_event, preloadPath, error) => {
    writeRendererDiagnostic('preload-error', {
      preloadPath,
      message: error?.message || String(error),
      stack: error?.stack || '',
    });
  });
  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    writeRendererDiagnostic('did-fail-load', { errorCode, errorDescription, validatedURL, isMainFrame });
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    writeRendererDiagnostic('render-process-gone', details);
  });
  win.webContents.on('unresponsive', () => {
    writeRendererDiagnostic('renderer-unresponsive', { url: win.webContents.getURL() });
  });
  win.webContents.on('dom-ready', () => {
    writeRendererDiagnostic('dom-ready', { url: win.webContents.getURL() });
  });
  win.webContents.on('did-finish-load', () => {
    writeRendererDiagnostic('did-finish-load', { url: win.webContents.getURL() });
  });
  win.webContents.on('console-message', (...args) => {
    const values = args.slice(1);
    const first = values[0];
    const details = first && typeof first === 'object'
      ? first
      : { level: first, message: values[1], line: values[2], sourceId: values[3] };
    const rawLevel = details.level;
    const numericLevel = Number(rawLevel);
    const severity = typeof rawLevel === 'string' ? rawLevel.toLowerCase() : '';
    const message = String(details.message || details.text || '');
    if (severity === 'error' || numericLevel >= 2 ||
        /Uncaught|TypeError|ReferenceError|SyntaxError|Failed to load|Loading chunk/i.test(message)) {
      writeRendererDiagnostic('renderer-console-error', {
        level: severity || (Number.isFinite(numericLevel) ? numericLevel : null),
        message,
        line: details.lineNumber ?? details.line ?? null,
        source: details.sourceId ?? null,
      });
    }
  });

  win.loadFile(TRUSTED_RENDERER_PATH).catch((error) => {
    writeRendererDiagnostic('load-file-error', {
      message: error?.message || String(error),
      stack: error?.stack || '',
    });
  });

  const openTrustedExternalUrl = (targetUrl) => {
    try {
      const parsed = new URL(targetUrl);
      if (parsed.protocol === 'https:') {
        void shell.openExternal(parsed.toString()).catch((error) => {
          console.error('Could not open external link', error);
        });
      }
    } catch (error) {
      console.warn('Blocked an invalid external URL', error);
    }
  };

  win.webContents.setWindowOpenHandler(({ url }) => {
    openTrustedExternalUrl(url);
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, targetUrl) => {
    const currentUrl = win.webContents.getURL().split('#')[0];
    const requestedUrl = targetUrl.split('#')[0];
    if (requestedUrl === currentUrl) return;

    event.preventDefault();
    openTrustedExternalUrl(targetUrl);
  });

  // A redirect must never replace the trusted local application with remote content.
  win.webContents.on('will-redirect', (event, targetUrl) => {
    if (isTrustedRendererUrl(targetUrl, TRUSTED_RENDERER_PATH)) return;
    event.preventDefault();
    openTrustedExternalUrl(targetUrl);
  });
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    // The clinic application needs no browser permissions (camera, microphone,
    // geolocation, notifications, etc.); deny requests at the session boundary.
    session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    try {
      await assertSafeStorageAvailable();
      const securityStatus = initializeDeviceSecurity();
      const licenseStatus = initializeOfflineLicense();
      if (!securityStatus.locked && licenseStatus.licensed) {
        await initializeClinicStorage();
        clinicAuth = new ClinicAuthService({ store: clinicStore, security: deviceSecurity });
        clinicAuth.prepareLicensedFirstRun();
      }
    }
    catch (error) {
      storageStartupError = error.message;
      writeRendererDiagnostic('startup-security-storage-failure', { message: error?.message || String(error), stack: error?.stack || '' });
      console.error('Clinic startup security/storage initialization failed:', error);
    }
    createWindow();
    const backupRetryRequired = runDailyAutomaticBackup();
    scheduleNextAutomaticBackup(backupRetryRequired ? 0 : null);
    scheduleNextDeviceSecurityCheck();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
