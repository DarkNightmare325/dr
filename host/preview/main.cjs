const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { normalizeSearch, validateCreateRequest } = require('./host-preview-contract.cjs');

const HOST_URL = 'https://127.0.0.1:48321';
let mainWindow = null;
let hostClient = null;
let activeSession = null;
let identityModule = null;

app.setName('DR Clinic Host Preview');
app.setAppUserModelId('ir.saadat.drclinic.hostpreview');

function failureCode(error) {
  const code = typeof error?.code === 'string' ? error.code : '';
  if (/^[A-Z0-9_]{2,80}$/.test(code)) return code;
  return error instanceof TypeError ? 'INVALID_REQUEST' : 'HOST_UNAVAILABLE';
}

function reply(operation) {
  return async (event, ...args) => {
    try {
      if (!mainWindow || mainWindow.isDestroyed()
        || event.sender !== mainWindow.webContents
        || event.senderFrame !== mainWindow.webContents.mainFrame) {
        const error = new Error('UNTRUSTED_RENDERER');
        error.code = 'UNTRUSTED_RENDERER';
        throw error;
      }
      return { ok: true, value: await operation(...args) };
    } catch (error) {
      return { ok: false, error: failureCode(error) };
    }
  };
}

async function getIdentityModule() {
  if (identityModule) return identityModule;
  const modulePath = app.isPackaged
    ? path.join(process.resourcesPath, 'host-client-src', 'client', 'identity-client.mjs')
    : path.join(__dirname, '..', 'src', 'client', 'identity-client.mjs');
  identityModule = await import(pathToFileURL(modulePath).href);
  return identityModule;
}

async function getClient() {
  if (hostClient) return hostClient;
  const identity = await getIdentityModule();
  const deviceKeyPath = identity.defaultDeviceKeyFilePath();
  const trustPath = path.join(path.dirname(deviceKeyPath), 'host-trust.json');
  if (!fs.existsSync(deviceKeyPath)) {
    const error = new Error('HOST_DEVICE_NOT_CONFIGURED');
    error.code = 'HOST_DEVICE_NOT_CONFIGURED';
    throw error;
  }
  if (!fs.existsSync(trustPath)) {
    const error = new Error('HOST_TRUST_NOT_CONFIGURED');
    error.code = 'HOST_TRUST_NOT_CONFIGURED';
    throw error;
  }
  hostClient = await identity.createHostIdentityClientFromFiles({
    baseUrl: HOST_URL,
    trustBundleFilePath: trustPath,
    deviceIdentityFilePath: deviceKeyPath,
    timeoutMs: 7000,
  });
  return hostClient;
}

async function requireSession() {
  if (!activeSession || !hostClient) {
    const error = new Error('AUTHENTICATION_REQUIRED');
    error.code = 'AUTHENTICATION_REQUIRED';
    throw error;
  }
  try {
    activeSession = await hostClient.getSession();
    return hostClient;
  } catch (error) {
    if (error?.status === 401 || error?.code === 'AUTHENTICATION_REQUIRED') {
      activeSession = null;
      try { hostClient.close(); } catch {}
      hostClient = null;
      const expired = new Error('AUTHENTICATION_REQUIRED');
      expired.code = 'AUTHENTICATION_REQUIRED';
      throw expired;
    }
    throw error;
  }
}

ipcMain.handle('dr-host-preview:status', reply(async () => {
  const identity = await getIdentityModule();
  const deviceKeyPath = identity.defaultDeviceKeyFilePath();
  const trustPath = path.join(path.dirname(deviceKeyPath), 'host-trust.json');
  return {
    hostUrl: HOST_URL,
    deviceConfigured: fs.existsSync(deviceKeyPath),
    trustConfigured: fs.existsSync(trustPath),
    authenticated: Boolean(activeSession),
  };
}));

ipcMain.handle('dr-host-preview:login', reply(async (credentials) => {
  if (!credentials || typeof credentials !== 'object' || Array.isArray(credentials)
    || Object.keys(credentials).sort().join(',') !== 'password,username'
    || typeof credentials.username !== 'string'
    || credentials.username.trim().length < 2 || credentials.username.length > 120
    || typeof credentials.password !== 'string'
    || credentials.password.length < 12 || credentials.password.length > 1024) {
    const error = new Error('INVALID_CREDENTIALS');
    error.code = 'INVALID_CREDENTIALS';
    throw error;
  }
  const client = await getClient();
  activeSession = await client.login({
    username: credentials.username.trim(),
    password: credentials.password,
  });
  return activeSession;
}));

ipcMain.handle('dr-host-preview:session', reply(async () => {
  if (!activeSession) return null;
  const client = await requireSession();
  activeSession = await client.getSession();
  return activeSession;
}));

ipcMain.handle('dr-host-preview:search-patients', reply(async (search) => {
  const client = await requireSession();
  const term = normalizeSearch(search);
  const result = await client.query('patient.directory.search', {
    criteria: term ? { search: term } : {},
    page: { limit: 50 },
  });
  if (!Array.isArray(result.items) || !result.page || typeof result.page !== 'object') {
    const error = new Error('INVALID_HOST_RESPONSE');
    error.code = 'INVALID_HOST_RESPONSE';
    throw error;
  }
  return { items: result.items, nextCursor: result.page.nextCursor ?? null };
}));

ipcMain.handle('dr-host-preview:create-patient', reply(async (idempotencyKey, payload) => {
  const request = validateCreateRequest(idempotencyKey, payload);
  const client = await requireSession();
  if (activeSession?.isManager !== true) {
    const error = new Error('MANAGER_REQUIRED');
    error.code = 'MANAGER_REQUIRED';
    throw error;
  }
  return client.command('patient.profile.create', request);
}));

ipcMain.handle('dr-host-preview:refresh-calendar', reply(async (year) => {
  if (!Number.isInteger(year) || year < 1 || year > 3177) {
    const error = new Error('INVALID_CALENDAR_YEAR');
    error.code = 'INVALID_CALENDAR_YEAR';
    throw error;
  }
  const client = await requireSession();
  if (activeSession?.isManager !== true) {
    const error = new Error('MANAGER_REQUIRED');
    error.code = 'MANAGER_REQUIRED';
    throw error;
  }
  return client.command('calendar.dataset.refresh', {
    idempotencyKey: require('node:crypto').randomUUID(),
    payload: { year },
  });
}));

ipcMain.handle('dr-host-preview:get-calendar-events', reply(async (year) => {
  if (!Number.isInteger(year) || year < 1 || year > 3177) {
    const error = new Error('INVALID_CALENDAR_YEAR');
    error.code = 'INVALID_CALENDAR_YEAR';
    throw error;
  }
  const client = await requireSession();
  const items = [];
  let cursor = null;
  do {
    const result = await client.query('calendar.events.view', {
      criteria: { year },
      page: { limit: 100, cursor },
    });
    if (!Array.isArray(result.items) || !result.page) {
      const error = new Error('INVALID_HOST_RESPONSE');
      error.code = 'INVALID_HOST_RESPONSE';
      throw error;
    }
    items.push(...result.items);
    cursor = result.page.nextCursor ?? null;
    if (items.length > 1000) {
      const error = new Error('CALENDAR_RESULT_TOO_LARGE');
      error.code = 'CALENDAR_RESULT_TOO_LARGE';
      throw error;
    }
  } while (cursor);
  return { items };
}));

ipcMain.handle('dr-host-preview:logout', reply(async () => {
  const client = hostClient;
  activeSession = null;
  hostClient = null;
  if (!client) return false;
  try {
    return await client.logout();
  } finally {
    try { client.close(); } catch {}
  }
}));

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 960,
    minHeight: 680,
    show: false,
    title: 'DR Clinic Host Preview',
    backgroundColor: '#f4f5f7',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const localPage = pathToFileURL(path.join(__dirname, 'index.html')).href;
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, destination) => {
    if (destination !== localPage) event.preventDefault();
  });
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('closed', () => { mainWindow = null; });
  void mainWindow.loadFile(path.join(__dirname, 'index.html'));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  app.whenReady().then(createWindow);
}

app.on('before-quit', () => {
  activeSession = null;
  try { hostClient?.close(); } catch {}
  hostClient = null;
});
