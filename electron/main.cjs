const { app, BrowserWindow, shell, ipcMain, safeStorage } = require('electron');
const path = require('node:path');

function getSenderWindow(event) {
  // Only accept window controls from the top-level application frame.
  // Embedded or navigated frames must never be able to control the native window.
  if (event.senderFrame !== event.sender.mainFrame) return null;
  return BrowserWindow.fromWebContents(event.sender);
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

const STORAGE_KEYS = new Set([
  'users', 'identity', 'patients', 'appointments', 'treatments', 'payments',
  'installment_plans', 'insurers', 'tariffs', 'claims', 'expenses', 'staff',
  'shifts', 'inventory', 'inventory_tx', 'options', 'features', 'audit', 'workday'
]);
const MAX_STORAGE_VALUE_BYTES = 100 * 1024 * 1024;
const STORAGE_FILE = () => path.join(app.getPath('userData'), 'clinic-data.enc');

function isTrustedStorageSender(event) {
  if (event.senderFrame !== event.sender.mainFrame) return false;
  return event.senderFrame.url.startsWith('file://');
}

function readEncryptedStore() {
  const file = STORAGE_FILE();
  const backupFile = file + '.bak';
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('رمزنگاری امن ویندوز در دسترس نیست؛ اطلاعات برای جلوگیری از ذخیره ناامن نوشته نشد.');
  }

  const decryptStoreFile = (targetFile) => {
    const decoded = safeStorage.decryptString(fs.readFileSync(targetFile));
    const parsed = JSON.parse(decoded);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('ساختار فایل داده معتبر نیست.');
    }
    return parsed;
  };

  if (fs.existsSync(file)) {
    try {
      return decryptStoreFile(file);
    } catch (primaryError) {
      console.error('Primary encrypted clinic store could not be read:', primaryError);
    }
  } else if (!fs.existsSync(backupFile)) {
    return {};
  }

  // Recover even when the primary file was deleted or lost, not only when it is corrupt.
  if (fs.existsSync(backupFile)) {
    try {
      const recovered = decryptStoreFile(backupFile);
      // Restore the known-good encrypted snapshot before any later write can rotate backups.
      fs.copyFileSync(backupFile, file);
      return recovered;
    } catch (backupError) {
      console.error('Encrypted clinic backup recovery failed:', backupError);
    }
  }
  throw new Error('فایل اطلاعات مطب قابل خواندن نیست. برای جلوگیری از بازنویسی، ذخیره‌سازی متوقف شد.');
}

function writeEncryptedStore(store, options = {}) {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('رمزنگاری امن ویندوز در دسترس نیست؛ اطلاعات ذخیره نشد.');
  }
  const file = STORAGE_FILE();
  const directory = path.dirname(file);
  fs.mkdirSync(directory, { recursive: true });
  const encrypted = safeStorage.encryptString(JSON.stringify(store));
  const temporary = file + '.tmp';
  if (options.rotateBackup !== false && fs.existsSync(file)) fs.copyFileSync(file, file + '.bak');
  fs.writeFileSync(temporary, encrypted, { mode: 0o600 });
  fs.renameSync(temporary, file);
}

ipcMain.on('clinic-storage:get', (event, key) => {
  if (!isTrustedStorageSender(event) || typeof key !== 'string' || !STORAGE_KEYS.has(key)) {
    event.returnValue = { ok: false, error: 'درخواست دسترسی به اطلاعات رد شد.' };
    return;
  }
  try {
    const store = readEncryptedStore();
    event.returnValue = { ok: true, value: Object.prototype.hasOwnProperty.call(store, key) ? String(store[key]) : null };
  } catch (error) {
    console.error('Secure clinic storage read failed:', error);
    event.returnValue = { ok: false, error: error.message };
  }
});

ipcMain.on('clinic-storage:replace-all', (event, values) => {
  if (!isTrustedStorageSender(event) || !values || typeof values !== 'object' || Array.isArray(values)) {
    event.returnValue = { ok: false, error: 'درخواست جایگزینی کامل اطلاعات معتبر نیست.' };
    return;
  }
  const entries = Object.entries(values);
  let totalBytes = 0;
  const store = {};
  for (const [key, value] of entries) {
    if (!STORAGE_KEYS.has(key) || typeof value !== 'string') {
      event.returnValue = { ok: false, error: 'کلید یا مقدار اطلاعات بازیابی‌شده معتبر نیست.' };
      return;
    }
    const bytes = Buffer.byteLength(value, 'utf8');
    totalBytes += bytes;
    if (bytes > MAX_STORAGE_VALUE_BYTES || totalBytes > 250 * 1024 * 1024) {
      event.returnValue = { ok: false, error: 'حجم اطلاعات بازیابی‌شده بیش از حد مجاز است.' };
      return;
    }
    try {
      JSON.parse(value);
    } catch {
      event.returnValue = { ok: false, error: 'ساختار یکی از مجموعه‌های بازیابی‌شده معتبر نیست.' };
      return;
    }
    store[key] = value;
  }
  try {
    // A user-confirmed restore must not read the damaged store or rotate over its last good backup.
    writeEncryptedStore(store, { rotateBackup: false });
    event.returnValue = { ok: true };
  } catch (error) {
    console.error('Full encrypted clinic restore failed:', error);
    event.returnValue = { ok: false, error: error.message };
  }
});

ipcMain.on('clinic-storage:set-many', (event, values) => {
  if (!isTrustedStorageSender(event) || !values || typeof values !== 'object' || Array.isArray(values)) {
    event.returnValue = { ok: false, error: 'درخواست ذخیره گروهی معتبر نیست.' };
    return;
  }
  const entries = Object.entries(values);
  let totalBytes = 0;
  for (const [key, value] of entries) {
    if (!STORAGE_KEYS.has(key) || typeof value !== 'string') {
      event.returnValue = { ok: false, error: 'کلید یا مقدار ذخیره‌سازی معتبر نیست.' };
      return;
    }
    const bytes = Buffer.byteLength(value, 'utf8');
    totalBytes += bytes;
    if (bytes > MAX_STORAGE_VALUE_BYTES || totalBytes > 250 * 1024 * 1024) {
      event.returnValue = { ok: false, error: 'حجم داده برای ذخیره گروهی بیش از حد مجاز است.' };
      return;
    }
    try {
      JSON.parse(value);
    } catch {
      event.returnValue = { ok: false, error: 'یکی از مجموعه‌های ارسالی ساختار JSON معتبر ندارد.' };
      return;
    }
  }
  try {
    const store = readEncryptedStore();
    for (const [key, value] of entries) store[key] = value;
    writeEncryptedStore(store);
    event.returnValue = { ok: true };
  } catch (error) {
    console.error('Atomic clinic storage write failed:', error);
    event.returnValue = { ok: false, error: error.message };
  }
});

ipcMain.on('clinic-storage:set', (event, key, value) => {
  if (!isTrustedStorageSender(event) || typeof key !== 'string' || !STORAGE_KEYS.has(key) ||
      typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > MAX_STORAGE_VALUE_BYTES) {
    event.returnValue = { ok: false, error: 'درخواست ذخیره اطلاعات معتبر نیست.' };
    return;
  }
  try {
    const store = readEncryptedStore();
    store[key] = value;
    writeEncryptedStore(store);
    event.returnValue = { ok: true };
  } catch (error) {
    console.error('Secure clinic storage write failed:', error);
    event.returnValue = { ok: false, error: error.message };
  }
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

  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));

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
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
