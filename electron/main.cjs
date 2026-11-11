const { app, BrowserWindow, shell, ipcMain, safeStorage } = require('electron');
const path = require('node:path');
const { fileURLToPath } = require('node:url');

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

const STORAGE_KEYS = new Set([
  'users', 'identity', 'patients', 'appointments', 'treatments', 'payments',
  'installment_plans', 'insurers', 'tariffs', 'claims', 'insurance_receipts', 'expenses', 'staff',
  'shifts', 'doctor_commission_payments', 'inventory', 'inventory_tx', 'options', 'features', 'audit', 'workday'
]);
const MAX_STORAGE_VALUE_BYTES = 100 * 1024 * 1024;
const STORAGE_FILE = () => path.join(app.getPath('userData'), 'clinic-data.enc');

function isTrustedStorageSender(event) {
  const win = getSenderWindow(event);
  if (!win) return false;

  // A file:// prefix is not an origin check: it also trusts every other local HTML file.
  // Bind storage IPC to the exact renderer document shipped in the packaged application.
  try {
    const senderPath = path.resolve(fileURLToPath(new URL(event.senderFrame.url)));
    return senderPath === TRUSTED_RENDERER_PATH;
  } catch {
    return false;
  }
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
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('ساختار فایل داده معتبر نیست.');
    return parsed;
  };
  if (fs.existsSync(file)) {
    try { return decryptStoreFile(file); }
    catch (error) { console.error('Primary encrypted clinic store could not be read:', error); }
  } else if (!fs.existsSync(backupFile)) return {};
  if (fs.existsSync(backupFile)) {
    try {
      const recovered = decryptStoreFile(backupFile);
      fs.copyFileSync(backupFile, file);
      return recovered;
    } catch (error) { console.error('Encrypted clinic backup recovery failed:', error); }
  }
  throw new Error('فایل اطلاعات مطب قابل خواندن نیست. برای جلوگیری از بازنویسی، ذخیره‌سازی متوقف شد.');
}

let storageCache = null;
let storageStartupError = null;
let storageWriteQueue = Promise.resolve();
let quittingAfterFlush = false;

function validateStorageValues(values, label) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error(label);
  const entries = [];
  let totalBytes = 0;
  for (const [key, value] of Object.entries(values)) {
    if (!STORAGE_KEYS.has(key)) throw new Error('کلید ذخیره‌سازی معتبر نیست.');
    let serialized;
    try {
      serialized = typeof value === 'string' ? value : JSON.stringify(value);
    } catch {
      throw new Error('ساختار یکی از مجموعه‌های اطلاعات قابل ذخیره‌سازی نیست.');
    }
    if (typeof serialized !== 'string') throw new Error('مقدار یکی از مجموعه‌های اطلاعات معتبر نیست.');
    const bytes = Buffer.byteLength(serialized, 'utf8');
    totalBytes += bytes;
    if (bytes > MAX_STORAGE_VALUE_BYTES || totalBytes > 250 * 1024 * 1024) throw new Error('حجم اطلاعات بیش از حد مجاز است.');
    try { JSON.parse(serialized); } catch { throw new Error('ساختار یکی از مجموعه‌های اطلاعات معتبر نیست.'); }
    entries.push([key, serialized]);
  }
  return entries;
}

function writeDurablySync(filePath, data) {
  const descriptor = fs.openSync(filePath, 'w', 0o600);
  try {
    fs.writeFileSync(descriptor, data);
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
}

async function writeDurably(filePath, data) {
  const handle = await fs.promises.open(filePath, 'w', 0o600);
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function writeEncryptedStore(store) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('رمزنگاری امن ویندوز در دسترس نیست؛ اطلاعات ذخیره نشد.');
  const file = STORAGE_FILE();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) fs.copyFileSync(file, file + '.bak');
  const temporary = file + '.tmp';
  writeDurablySync(temporary, safeStorage.encryptString(JSON.stringify(store)));
  fs.renameSync(temporary, file);
}

async function writeEncryptedStoreAsync(store, options = {}) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('رمزنگاری امن ویندوز در دسترس نیست؛ اطلاعات ذخیره نشد.');
  const file = STORAGE_FILE();
  const backupFile = file + '.bak';
  const temporary = file + '.tmp';
  const directory = path.dirname(file);
  await fs.promises.mkdir(directory, { recursive: true });
  const encrypted = safeStorage.encryptString(JSON.stringify(store));
  if (options.rotateBackup !== false) {
    try { await fs.promises.copyFile(file, backupFile); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  await writeDurably(temporary, encrypted);
  await fs.promises.rename(temporary, file);
}

function enqueueStorageWrite(operation) {
  const next = storageWriteQueue.then(operation);
  storageWriteQueue = next.catch((error) => console.error('Encrypted clinic storage queue failed:', error));
  return next;
}

ipcMain.on('clinic-storage:get', (event, key) => {
  if (!isTrustedStorageSender(event) || typeof key !== 'string' || !STORAGE_KEYS.has(key)) {
    event.returnValue = { ok: false, error: 'درخواست دسترسی به اطلاعات رد شد.' }; return;
  }
  if (storageStartupError) { event.returnValue = { ok: false, error: storageStartupError }; return; }
  const store = storageCache || {};
  event.returnValue = { ok: true, value: Object.prototype.hasOwnProperty.call(store, key) ? String(store[key]) : null };
});

ipcMain.handle('clinic-storage:set-many', async (event, values) => {
  if (!isTrustedStorageSender(event)) throw new Error('درخواست ذخیره‌سازی از مبدأ نامعتبر رد شد.');
  const entries = validateStorageValues(values, 'درخواست ذخیره گروهی معتبر نیست.');
  return enqueueStorageWrite(async () => {
    if (storageStartupError) throw new Error(storageStartupError);
    const nextStore = { ...(storageCache || {}) };
    for (const [key, value] of entries) nextStore[key] = value;
    await writeEncryptedStoreAsync(nextStore);
    storageCache = nextStore;
    return { ok: true };
  });
});

ipcMain.handle('clinic-storage:replace-all', async (event, values) => {
  if (!isTrustedStorageSender(event)) throw new Error('درخواست بازیابی از مبدأ نامعتبر رد شد.');
  const entries = validateStorageValues(values, 'درخواست جایگزینی کامل اطلاعات معتبر نیست.');
  const restoredStore = Object.fromEntries(entries);
  return enqueueStorageWrite(async () => {
    const currentFile = STORAGE_FILE();
    if (fs.existsSync(currentFile)) {
      const safetyCopy = currentFile + '.pre-restore-' + Date.now() + '.bak';
      await fs.promises.copyFile(currentFile, safetyCopy);
    }
    await writeEncryptedStoreAsync(restoredStore, { rotateBackup: false });
    storageCache = restoredStore;
    storageStartupError = null;
    return { ok: true };
  });
});

ipcMain.on('clinic-storage:set', (event, key, value) => {
  if (!isTrustedStorageSender(event) || typeof key !== 'string' || !STORAGE_KEYS.has(key) ||
      typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > MAX_STORAGE_VALUE_BYTES) {
    event.returnValue = { ok: false, error: 'درخواست ذخیره اطلاعات معتبر نیست.' }; return;
  }
  try {
    if (storageStartupError) throw new Error(storageStartupError);
    const nextStore = { ...(storageCache || {}), [key]: value };
    writeEncryptedStore(nextStore);
    storageCache = nextStore;
    event.returnValue = { ok: true };
  } catch (error) {
    console.error('Secure clinic storage write failed:', error);
    event.returnValue = { ok: false, error: error.message };
  }
});

app.on('before-quit', (event) => {
  if (quittingAfterFlush) return;
  event.preventDefault();
  quittingAfterFlush = true;
  storageWriteQueue.finally(() => app.exit(0));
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
  win.on('closed', () => {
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
}

app.whenReady().then(() => {
  try { storageCache = readEncryptedStore(); }
  catch (error) { storageStartupError = error.message; console.error('Clinic storage initialization failed:', error); }
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
