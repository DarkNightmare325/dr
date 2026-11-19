const { app, BrowserWindow, shell, ipcMain, safeStorage, session } = require('electron');
const path = require('node:path');
const { isTrustedRendererUrl } = require('./trust.cjs');
const { DeviceSecurityService, getWindowsDeviceFingerprint, createDeviceLockBackup, assertDeviceStatePresentForExistingInstall } = require('./device-security.cjs');
const { OfflineLicenseService } = require('./license-service.cjs');
const { mergeSafeUserUpdates, updateOwnToothNumberDisplay } = require('./user-management.cjs');
const { hasKeyPermission } = require('./storage-permissions.cjs');
const { sanitizePatientList, sanitizeTreatmentList, sanitizePaymentList, sanitizeInstallmentPlanList, sanitizeRestrictedInstallmentPlans, mergeRestrictedInstallmentPlanUpdates, getRestrictedInstallmentBalanceDeltas, getRestrictedInstallmentPaymentDeltas, validateRestrictedInstallmentReceipts, assertSingleInstallmentWriteAllowed, getCurrentJalaliDateTehran, createTreatmentFinancialAuditEvents, createFinancialAuditEvents, prepareTreatmentUpdateWithAudit, mergeSafeAuditUpdates, sanitizeStaffList, sanitizeClaimList, sanitizeInsurerList, mergePatientUpdates, calculatePatientBalanceDeltas, validateInsuranceClaimReceipts, mergeAppointments, mergeTreatments, mergePayments, mergeStaffUpdates, mergeClaims, mergeInsuranceReceipts, mergeExpenses, mergeInsurers, mergeTariffs, mergeDoctorCommissionPayments } = require('./storage-authorization.cjs');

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
const Database = require('better-sqlite3-multiple-ciphers');
const { ClinicSqliteStore, STORAGE_KEYS } = require('./sqlite-store.cjs');
const { createAutomaticBackup } = require('./automatic-backups.cjs');
const { ClinicAuthService, verifyPassword, MANAGER_PERMISSIONS, ALL_PERMISSION_IDS } = require('./auth-service.cjs');
const { migratePermissionSchema } = require('./permission-migration.cjs');
const { createEncryptedBackup, createStorageSnapshot } = require('./portable-backup.cjs');
const { readCompletedMigrationMarker, writeCompletedMigrationMarker, hasPersistedDataMarker, writePersistedDataMarker, assertPersistedDatabasePresent } = require('./legacy-migration.cjs');

const DATABASE_FILE = () => path.join(app.getPath('userData'), 'clinic.sqlite');
const DATABASE_KEY_FILE = () => path.join(app.getPath('userData'), 'clinic-db-key.enc');
const LEGACY_STORAGE_FILE = () => path.join(app.getPath('userData'), 'clinic-data.enc');
const SQLITE_MIGRATION_MARKER = () => path.join(app.getPath('userData'), 'clinic-sqlite-migration.json');
const SQLITE_DATA_MARKER = () => path.join(app.getPath('userData'), 'clinic-sqlite-data-present');
const AUTOMATIC_BACKUP_DIRECTORY = () => path.join(app.getPath('userData'), 'automatic-backups');
let automaticBackupTimer = null;
let deviceSecurityTimer = null;

function runDailyAutomaticBackup() {
  if (storageStartupError || !clinicStore || !clinicStore.hasStoredData()) return;
  try {
    const result = createAutomaticBackup({
      store: clinicStore,
      databasePath: DATABASE_FILE(),
      keyPath: DATABASE_KEY_FILE(),
      backupDirectory: AUTOMATIC_BACKUP_DIRECTORY(),
      retention: 7,
    });
    if (result.created) console.info('Encrypted local clinic backup created for', result.date);
  } catch (error) {
    console.error('Daily encrypted clinic backup was deferred:', error.message);
  }
}
let clinicStore = null;
let storageStartupError = null;
const restrictedInstallmentSelectionBySender = new Map();
let clinicAuth = null;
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

function initializeOfflineLicense() {
  offlineLicenseService = new OfflineLicenseService({
    licensePath: path.join(app.getPath('userData'), 'owner-license.json'),
    getDeviceFingerprint: () => app.isPackaged
      ? getWindowsDeviceFingerprint()
      : crypto.createHash('sha256').update('saadat-clinic-development:' + process.platform + ':' + app.getPath('home')).digest('hex'),
  });
  return offlineLicenseService.getStatus();
}

function initializeDeviceSecurity() {
  deviceSecurity = new DeviceSecurityService({
    getDeviceFingerprint: () => app.isPackaged
      ? getWindowsDeviceFingerprint()
      : crypto.createHash('sha256').update('saadat-clinic-development:' + process.platform + ':' + app.getPath('home')).digest('hex'),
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
        if (!STORAGE_KEYS.has(key)) throw new Error('Unknown legacy storage key');
      }
      decodedStores.push({ file, store: parsed });
    } catch (error) {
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
          try { clinicStore.setMany(candidate.store); imported = true; break; }
          catch (error) {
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

function requireStorage(event, options = {}) {
  if (!isTrustedStorageSender(event)) throw new Error('درخواست ذخیره‌سازی از مبدأ نامعتبر رد شد.');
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
  if (session.role === 'manager' || session.permissions.includes('view_accounting')) return JSON.stringify(incoming);
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) throw new Error('اطلاعات روز کاری معتبر نیست.');
  let existing = null;
  try { existing = JSON.parse(store.getItem('workday') || 'null'); } catch { throw new Error('اطلاعات روز کاری ذخیره‌شده معتبر نیست.'); }
  return JSON.stringify({ ...incoming, ...(existing && Object.prototype.hasOwnProperty.call(existing, 'snapshot') ? { snapshot: existing.snapshot } : {}) });
}

function safeUserList(store) {
  let users = [];
  try { users = JSON.parse(store.getItem('users') || '[]'); } catch { throw new Error('فهرست حساب‌های کاربری معتبر نیست.'); }
  if (!Array.isArray(users)) throw new Error('فهرست حساب‌های کاربری معتبر نیست.');
  return users.map(user => { const safe = { ...user }; delete safe.passwordHash; return safe; });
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
  if (deviceSecurity?.isLocked()) return { hasUsers: true, securityStatus: deviceSecurity.getStatus() };
  if (storageStartupError || !clinicStore || !clinicAuth) throw new Error('وضعیت احراز هویت در دسترس نیست.');
  return { ...clinicAuth.getStatus(), securityStatus: deviceSecurity?.getStatus() || null };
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
  if (!isTrustedStorageSender(event) || deviceSecurity?.isLocked() || storageStartupError || !clinicAuth) { event.returnValue = null; return; }
  try { event.returnValue = clinicAuth.getSessionUser(event.sender.id); }
  catch { event.returnValue = null; }
});
ipcMain.handle('clinic-auth:login', async (event, input) => {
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
  if (!isTrustedStorageSender(event) || storageStartupError || !clinicAuth) throw new Error('راه‌اندازی به‌دلیل آماده نبودن ذخیره‌سازی ممکن نیست.');
  return await clinicAuth.setupFirstManager(input, event.sender.id);
});
ipcMain.handle('clinic-auth:create-user', async (event, input) => {
  if (!isTrustedStorageSender(event) || storageStartupError || !clinicAuth) throw new Error('مدیریت حساب‌ها در دسترس نیست.');
  return await clinicAuth.createUser(event.sender.id, input);
});
ipcMain.handle('clinic-auth:reset-user-password', async (event, input) => {
  if (!isTrustedStorageSender(event) || storageStartupError || !clinicAuth) throw new Error('بازنشانی رمز در دسترس نیست.');
  return await clinicAuth.resetUserPassword(event.sender.id, input.userId, input.newPassword);
});
ipcMain.handle('clinic-auth:change-password', async (event, input) => {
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
  const permissions = new Set(session.permissions || []);
  const canViewAll = session.role === 'manager' || permissions.has('view_all_installments') || permissions.has('manage_installments');
  const canViewPatient = permissions.has('view_patients') || permissions.has('view_payments') || permissions.has('view_appointments');
  const canViewRestricted = (permissions.has('manage_installments_restricted') || permissions.has('pay_installments') || permissions.has('view_patient_installments')) && canViewPatient;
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
  return { ok: true, value: sanitizeRestrictedInstallmentPlans(rawPlans, fileNumber, patientName) };
});

ipcMain.on('clinic-storage:get', (event, key) => {
  if (!isTrustedStorageSender(event) || typeof key !== 'string' || !STORAGE_KEYS.has(key)) { event.returnValue = { ok: false, error: 'درخواست دسترسی به اطلاعات رد شد.' }; return; }
  if (deviceSecurity?.isLocked()) { event.returnValue = { ok: true, value: key === 'users' ? '[]' : null }; return; }
  if (storageStartupError || !clinicStore || !clinicAuth) { event.returnValue = { ok: false, error: storageStartupError || 'ذخیره‌سازی دیتابیس آماده نیست.' }; return; }
  try {
    if (!clinicAuth.sessions.has(event.sender.id)) {
      event.returnValue = key === 'users' ? { ok: true, value: JSON.stringify(safeUserList(clinicStore)) } : { ok: true, value: null };
      return;
    }
    const sessionUser = clinicAuth.getSessionUser(event.sender.id);
    if (sessionUser?.mustChangePassword) {
      event.returnValue = key === 'users' ? { ok: true, value: JSON.stringify(safeUserList(clinicStore)) } : { ok: true, value: null };
      return;
    }
    const activeSession = clinicAuth.requireSession(event.sender.id);
    if (!hasKeyPermission(activeSession, key, 'read')) { event.returnValue = { ok: true, value: null }; return; }
    event.returnValue = { ok: true, value: key === 'users' ? JSON.stringify(safeUserList(clinicStore)) : key === 'workday' ? safeWorkDay(clinicStore, activeSession) : key === 'patients' ? sanitizePatientList(clinicStore.getItem(key), activeSession) : key === 'treatments' ? sanitizeTreatmentList(clinicStore.getItem(key), activeSession, getCurrentJalaliDateTehran()) : key === 'payments' ? sanitizePaymentList(clinicStore.getItem(key), activeSession, getCurrentJalaliDateTehran()) : key === 'installment_plans' ? sanitizeInstallmentPlanList(clinicStore.getItem(key), activeSession) : key === 'staff' ? sanitizeStaffList(clinicStore.getItem(key), activeSession) : key === 'claims' ? sanitizeClaimList(clinicStore.getItem(key), activeSession) : key === 'insurers' ? sanitizeInsurerList(clinicStore.getItem(key), activeSession) : clinicStore.getItem(key) };
  } catch (error) { event.returnValue = { ok: false, error: error.message }; }
});

ipcMain.on('clinic-user:set-tooth-number-display', (event, display) => {
  try {
    const { store, session } = requireStorage(event);
    const updatedUsers = updateOwnToothNumberDisplay(
      store.getItem('users'),
      session.userId,
      display,
    );
    store.setItem('users', updatedUsers);
    if (store.hasStoredData()) writePersistedDataMarker(SQLITE_DATA_MARKER());
    writeCompletedMigrationMarker(SQLITE_MIGRATION_MARKER());
    event.returnValue = { ok: true };
  } catch (error) {
    event.returnValue = { ok: false, error: error.message };
  }
});

ipcMain.handle('clinic-storage:set-many', (event, values) => {
  const { store, session } = requireStorage(event);
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('ساختار درخواست ذخیره‌سازی معتبر نیست.');
  for (const key of Object.keys(values)) if (!hasKeyPermission(session, key, 'write')) throw new Error('مجوز لازم برای تغییر بخش «' + key + '» وجود ندارد.');
  let installmentBalanceDeltas = new Map();
  let restrictedInstallmentPaymentDeltas = new Map();
  if (Object.prototype.hasOwnProperty.call(values, 'installment_plans') &&
      session.role !== 'manager' && !session.permissions.includes('manage_installments')) {
    const selectedFileNumber = restrictedInstallmentSelectionBySender.get(event.sender.id);
    const incoming = typeof values.installment_plans === 'string' ? values.installment_plans : JSON.stringify(values.installment_plans);
    const existingPlans = store.getItem('installment_plans');
    values = { ...values, installment_plans: mergeRestrictedInstallmentPlanUpdates(
      existingPlans, incoming, session, selectedFileNumber,
    ) };
    installmentBalanceDeltas = getRestrictedInstallmentBalanceDeltas(
      existingPlans, incoming, session, selectedFileNumber,
    );
    restrictedInstallmentPaymentDeltas = getRestrictedInstallmentPaymentDeltas(
      existingPlans, incoming, session, selectedFileNumber,
    );
    if (installmentBalanceDeltas.size && !Object.prototype.hasOwnProperty.call(values, 'patients')) {
      throw new Error('به‌روزرسانی مانده اقساط باید همراه با پرونده بیمار ذخیره شود.');
    }
  }
  const restrictedInstallmentSession = session.role !== 'manager' && !session.permissions.includes('manage_installments');
  if (restrictedInstallmentSession && (installmentBalanceDeltas.size || Object.prototype.hasOwnProperty.call(values, 'payments'))) {
    validateRestrictedInstallmentReceipts(
      store.getItem('payments'), values.payments,
      restrictedInstallmentPaymentDeltas,
    );
  }

  if (Object.prototype.hasOwnProperty.call(values || {}, 'workday')) {
    const incoming = typeof values.workday === 'string' ? JSON.parse(values.workday) : values.workday;
    values = { ...values, workday: preserveWorkDaySnapshot(store, incoming, session) };
  }

  // Normalize financial records in Main before trusting any matching patient-ledger update.
  const premergedFinancialKeys = new Set();
  for (const [key, merger] of [['treatments', mergeTreatments], ['payments', mergePayments], ['claims', mergeClaims]]) {
    if (!Object.prototype.hasOwnProperty.call(values, key)) continue;
    const incoming = typeof values[key] === 'string' ? values[key] : JSON.stringify(values[key]);
    const merged = key === 'treatments'
      ? merger(store.getItem(key), incoming, session, store.getItem('users'))
      : key === 'claims'
        ? merger(store.getItem(key), incoming, session, values.treatments ?? store.getItem('treatments'), store.getItem('users'))
        : key === 'payments'
          ? merger(store.getItem(key), incoming, session, getCurrentJalaliDateTehran(), store.getItem('users'))
          : merger(store.getItem(key), incoming, session);
    values = { ...values, [key]: merged };
    premergedFinancialKeys.add(key);
  }

  const patientBalanceDeltas = calculatePatientBalanceDeltas(
    store.getItem('treatments'), values.treatments ?? store.getItem('treatments'),
    store.getItem('payments'), values.payments ?? store.getItem('payments'),
    store.getItem('claims'), values.claims ?? store.getItem('claims'),
    store.getItem('installment_plans'), values.installment_plans ?? store.getItem('installment_plans'),
  );
  if (patientBalanceDeltas.size && !Object.prototype.hasOwnProperty.call(values, 'patients')) {
    throw new Error('تغییر مانده بدهی باید همراه با سند مالی و پرونده بیمار در یک تراکنش ذخیره شود.');
  }

  if (Object.prototype.hasOwnProperty.call(values, 'patients')) {
    const incoming = typeof values.patients === 'string' ? values.patients : JSON.stringify(values.patients);
    values = { ...values, patients: mergePatientUpdates(
      store.getItem('patients'), incoming, session, installmentBalanceDeltas, patientBalanceDeltas,
    ) };
  }
  for (const [key, merger] of [
    ['appointments', mergeAppointments],
    ['insurers', mergeInsurers],
    ['tariffs', mergeTariffs],
    ['expenses', mergeExpenses],
    ['treatments', mergeTreatments],
    ['payments', mergePayments],
    ['staff', mergeStaffUpdates],
    ['claims', mergeClaims],
    ['insurance_receipts', mergeInsuranceReceipts],
    ['doctor_commission_payments', mergeDoctorCommissionPayments],
  ]) {
    if (premergedFinancialKeys.has(key)) continue;
    if (Object.prototype.hasOwnProperty.call(values, key)) {
      const incoming = typeof values[key] === 'string' ? values[key] : JSON.stringify(values[key]);
      let mergedValue;
      if (key === 'treatments' || key === 'staff') {
        mergedValue = merger(store.getItem(key), incoming, session, store.getItem('users'));
      } else if (key === 'insurers') {
        mergedValue = merger(store.getItem(key), incoming, session);
      } else if (key === 'tariffs') {
        mergedValue = merger(store.getItem(key), incoming, session,
          values.insurers ?? store.getItem('insurers'),
          values.treatments ?? store.getItem('treatments'));
      } else if (key === 'expenses') {
        mergedValue = merger(store.getItem(key), incoming, session,
          store.getItem('users'),
          values.options ?? store.getItem('options'),
          values.workday ?? store.getItem('workday'));
      } else if (key === 'insurance_receipts') {
        mergedValue = merger(store.getItem(key), incoming, session,
          values.claims ?? store.getItem('claims'),
          values.treatments ?? store.getItem('treatments'),
          store.getItem('users'));
      } else {
        mergedValue = merger(store.getItem(key), incoming, session);
      }
      values = { ...values, [key]: mergedValue };
    }
  }
  if (Object.prototype.hasOwnProperty.call(values, 'users')) {
    const incoming = typeof values.users === 'string' ? JSON.parse(values.users) : values.users;
    values = { ...values, users: mergeSafeUserUpdates(store.getItem('users'), incoming, session, MANAGER_PERMISSIONS) };
  }
  let auditRecords = null;
  if (Object.prototype.hasOwnProperty.call(values || {}, 'audit')) {
    const incoming = typeof values.audit === 'string' ? JSON.parse(values.audit) : values.audit;
    auditRecords = JSON.parse(mergeSafeAuditUpdates(store.getItem('audit'), incoming, session, store.getItem('users')));
    values = { ...values, audit: JSON.stringify(auditRecords) };
  }
  if (Object.prototype.hasOwnProperty.call(values, 'claims') || Object.prototype.hasOwnProperty.call(values, 'insurance_receipts')) {
    validateInsuranceClaimReceipts(
      values.claims ?? store.getItem('claims'),
      values.insurance_receipts ?? store.getItem('insurance_receipts'),
      values.treatments ?? store.getItem('treatments'),
    );
  }
  const previousFinancialState = {};
  const nextFinancialState = {};
  for (const key of ['payments', 'claims', 'insurance_receipts', 'installment_plans',
    'expenses', 'doctor_commission_payments', 'doctor_payroll_payments', 'staff']) {
    previousFinancialState[key] = store.getItem(key);
    nextFinancialState[key] = Object.prototype.hasOwnProperty.call(values, key) ? values[key] : store.getItem(key);
  }
  const generatedFinancialEvents = createFinancialAuditEvents(
    previousFinancialState, nextFinancialState, session, store.getItem('users'),
  );
  const generatedTreatmentEvents = Object.prototype.hasOwnProperty.call(values, 'treatments')
    ? createTreatmentFinancialAuditEvents(
        store.getItem('treatments'), values.treatments, session, store.getItem('users'),
      )
    : [];
  if (generatedFinancialEvents.length || generatedTreatmentEvents.length) {
    const currentAudit = auditRecords || JSON.parse(store.getItem('audit') || '[]');
    values = { ...values, audit: JSON.stringify([...generatedFinancialEvents, ...generatedTreatmentEvents, ...currentAudit]) };
  }
  store.setMany(values);
  if (store.hasStoredData()) writePersistedDataMarker(SQLITE_DATA_MARKER());
  writeCompletedMigrationMarker(SQLITE_MIGRATION_MARKER());
  return { ok: true };
});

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
  ];
  const files = paths.map(original => ({
    original,
    backup: fs.existsSync(original) ? original + suffix : null,
  }));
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
    throw error;
  }
}

ipcMain.handle('clinic-storage:create-backup', async (event, request) => {
  if (!isTrustedStorageSender(event)) throw new Error('درخواست تهیه پشتیبان از مبدأ نامعتبر رد شد.');
  if (deviceSecurity?.isLocked()) throw new Error('نرم‌افزار قفل امنیتی است و امکان تهیه پشتیبان ندارد.');
  if (!offlineLicenseService?.getStatus().licensed) throw new Error('برای تهیه پشتیبان، ابتدا مجوز معتبر نرم‌افزار را فعال کنید.');
  if (!clinicAuth || !clinicStore || storageStartupError) throw new Error('ذخیره‌سازی امن آماده تهیه پشتیبان نیست.');
  clinicAuth.requireManager(event.sender.id);
  let trustedUsers;
  try { trustedUsers = JSON.parse(clinicStore.getItem('users') || '[]'); }
  catch { throw new Error('فهرست امن حساب‌های کاربری قابل خواندن نیست.'); }
  return { ok: true, backupJson: createEncryptedBackup(request?.backupJson, request?.password, trustedUsers) };
});

ipcMain.handle('clinic-storage:restore-backup', async (event, request) => {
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
    if (!hasKeyPermission(session, key, 'write')) throw new Error('مجوز لازم برای تغییر این بخش وجود ندارد.');
    if (key === 'patients') value = mergePatientUpdates(store.getItem('patients'), value, session);
    if (key === 'appointments') value = mergeAppointments(store.getItem('appointments'), value, session);
    if (key === 'treatments') {
      const prepared = prepareTreatmentUpdateWithAudit(
        store.getItem('treatments'), value, session, store.getItem('users'),
        store.getItem('audit'),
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
    if (key === 'tariffs') value = mergeTariffs(store.getItem('tariffs'), value, session,
      store.getItem('insurers'), store.getItem('treatments'));
    if (key === 'expenses') value = mergeExpenses(store.getItem('expenses'), value, session,
      store.getItem('users'), store.getItem('options'), store.getItem('workday'));
    if (key === 'claims') {
      value = mergeClaims(store.getItem('claims'), value, session, store.getItem('treatments'), store.getItem('users'));
      validateInsuranceClaimReceipts(value, store.getItem('insurance_receipts'), store.getItem('treatments'));
    }
    if (key === 'insurance_receipts') {
      value = mergeInsuranceReceipts(store.getItem('insurance_receipts'), value, session,
        store.getItem('claims'), store.getItem('treatments'), store.getItem('users'));
    }
    if (key === 'doctor_commission_payments') value = mergeDoctorCommissionPayments(store.getItem('doctor_commission_payments'), value, session);
    if (key === 'users') value = mergeSafeUserUpdates(store.getItem('users'), JSON.parse(value), session, MANAGER_PERMISSIONS);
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
      if (events.length) {
        const existingAudit = JSON.parse(store.getItem('audit') || '[]');
        writeValues.audit = JSON.stringify([...events, ...existingAudit]);
      }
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
  if (automaticBackupTimer) clearInterval(automaticBackupTimer);
  automaticBackupTimer = null;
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

  win.loadFile(TRUSTED_RENDERER_PATH);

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
    catch (error) { storageStartupError = error.message; console.error('Clinic startup security/storage initialization failed:', error); }
    createWindow();
    runDailyAutomaticBackup();
    automaticBackupTimer = setInterval(runDailyAutomaticBackup, 15 * 60 * 1000);
    deviceSecurityTimer = setInterval(() => {
      if (!deviceSecurity) return;
      const wasLocked = deviceSecurity.isLocked();
      const status = deviceSecurity.checkDaily();
      if (!wasLocked && status.locked) {
        clinicAuth?.clearAllSessions();
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reload();
      }
    }, 15 * 60 * 1000);
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
