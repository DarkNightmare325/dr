const { app, BrowserWindow, ipcMain, dialog, clipboard } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { normalizeSearch, validateCreateRequest, validatePatientIdentifier, validatePatientEditRequest, validateEnrollmentRequest, validateEnrollmentChallenge, validateAppointmentRequest, validateAppointmentSchedulePolicyRequest, validateWorkdayRequest, validatePatientFormOptionAddRequest, validatePatientFormOptionsEditRequest } = require('./host-preview-contract.cjs');
const { inspectEnrollmentMaterial } = require('./enrollment-material.cjs');

const HOST_URL = 'https://127.0.0.1:48321';
let mainWindow = null;
let hostClient = null;
let activeSession = null;
let identityModule = null;
let deviceKeyModule = null;
let trustModule = null;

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

async function getDeviceKeyModule() {
  if (deviceKeyModule) return deviceKeyModule;
  const modulePath = app.isPackaged
    ? path.join(process.resourcesPath, 'host-client-src', 'security', 'device-key-store.mjs')
    : path.join(__dirname, '..', 'src', 'security', 'device-key-store.mjs');
  deviceKeyModule = await import(pathToFileURL(modulePath).href);
  return deviceKeyModule;
}

async function getTrustModule() {
  if (trustModule) return trustModule;
  const modulePath = app.isPackaged
    ? path.join(process.resourcesPath, 'host-client-src', 'security', 'host-trust.mjs')
    : path.join(__dirname, '..', 'src', 'security', 'host-trust.mjs');
  trustModule = await import(pathToFileURL(modulePath).href);
  return trustModule;
}

function enrollmentPaths(deviceKeyPath) {
  const directory = path.dirname(deviceKeyPath);
  return {
    trustPath: path.join(directory, 'host-trust.json'),
    pendingKeyPath: path.join(directory, 'device-identity.pending.json'),
    pendingRequestPath: path.join(directory, 'device-enrollment-request.json'),
  };
}

async function readTrustBundle(trustPath) {
  if (!fs.existsSync(trustPath)) {
    const error = new Error('HOST_TRUST_NOT_CONFIGURED');
    error.code = 'HOST_TRUST_NOT_CONFIGURED';
    throw error;
  }
  const stat = await fs.promises.lstat(trustPath);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > 96 * 1024) {
    const error = new Error('HOST_TRUST_INVALID');
    error.code = 'HOST_TRUST_INVALID';
    throw error;
  }
  let bundle;
  try { bundle = JSON.parse(await fs.promises.readFile(trustPath, 'utf8')); }
  catch {
    const error = new Error('HOST_TRUST_INVALID');
    error.code = 'HOST_TRUST_INVALID';
    throw error;
  }
  const trust = await getTrustModule();
  try {
    trust.validateHostTrustBundle(bundle, { expectedServerName: '127.0.0.1' });
  } catch {
    const error = new Error('HOST_TRUST_INVALID');
    error.code = 'HOST_TRUST_INVALID';
    throw error;
  }
  return bundle;
}

async function writeTrustBundleSafely(filePath, value) {
  const temporary = filePath + '.tmp-' + randomUUID();
  const invalidBackup = filePath + '.invalid-' + randomUUID();
  await fs.promises.writeFile(temporary, JSON.stringify(value) + '\n', {
    encoding: 'utf8', flag: 'wx', mode: 0o600,
  });
  let originalMoved = false;
  try {
    if (fs.existsSync(filePath)) {
      const currentStat = await fs.promises.lstat(filePath);
      if (!currentStat.isFile() || currentStat.isSymbolicLink()) {
        const error = new Error('HOST_TRUST_INVALID');
        error.code = 'HOST_TRUST_INVALID';
        throw error;
      }
      await fs.promises.rename(filePath, invalidBackup);
      originalMoved = true;
    }
    await fs.promises.rename(temporary, filePath);
  } catch (error) {
    await fs.promises.rm(temporary, { force: true }).catch(() => {});
    if (originalMoved && !fs.existsSync(filePath)) {
      await fs.promises.rename(invalidBackup, filePath).catch(() => {});
    }
    throw error;
  }
  return originalMoved ? invalidBackup : null;
}

async function writeNewJsonFile(filePath, value) {
  const temporary = filePath + '.tmp-' + randomUUID();
  await fs.promises.writeFile(temporary, JSON.stringify(value) + '\n', {
    encoding: 'utf8', flag: 'wx', mode: 0o600,
  });
  try {
    await fs.promises.rename(temporary, filePath);
  } catch (error) {
    await fs.promises.rm(temporary, { force: true });
    throw error;
  }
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
  const paths = enrollmentPaths(deviceKeyPath);
  const material = await inspectEnrollmentMaterial({
    paths: {
      deviceKeyPath,
      trustPath: paths.trustPath,
      pendingKeyPath: paths.pendingKeyPath,
      pendingRequestPath: paths.pendingRequestPath,
    },
    existsSync: (filePath) => fs.existsSync(filePath),
    readFile: (filePath) => fs.promises.readFile(filePath, 'utf8'),
    readTrustBundle,
    loadDeviceKeyPair: async (filePath) => {
      const keyStore = await getDeviceKeyModule();
      return keyStore.loadDeviceKeyPair({ filePath });
    },
    validateEnrollmentRequest,
  });
  return {
    hostUrl: HOST_URL,
    ...material,
    authenticated: Boolean(activeSession),
  };
}));

ipcMain.handle('dr-host-preview:import-trust', reply(async () => {
  const identity = await getIdentityModule();
  const deviceKeyPath = identity.defaultDeviceKeyFilePath();
  const { trustPath } = enrollmentPaths(deviceKeyPath);
  if (fs.existsSync(trustPath)) {
    try {
      await readTrustBundle(trustPath);
      const error = new Error('HOST_TRUST_ALREADY_CONFIGURED');
      error.code = 'HOST_TRUST_ALREADY_CONFIGURED';
      throw error;
    } catch (error) {
      if (error?.code !== 'HOST_TRUST_INVALID') throw error;
      // A damaged trust bundle may be repaired by importing a newly verified bundle.
      // The old file is preserved under a unique .invalid-* name during replacement.
    }
  }
  const selected = await dialog.showOpenDialog(mainWindow, {
    title: 'انتخاب فایل اعتماد Host',
    properties: ['openFile'],
    filters: [{ name: 'Host trust bundle', extensions: ['json'] }],
  });
  if (selected.canceled || !selected.filePaths?.[0]) return { cancelled: true };
  const source = selected.filePaths[0];
  const stat = await fs.promises.stat(source);
  if (!stat.isFile() || stat.size < 1 || stat.size > 96 * 1024) {
    const error = new Error('HOST_TRUST_INVALID');
    error.code = 'HOST_TRUST_INVALID';
    throw error;
  }
  let bundle;
  try { bundle = JSON.parse(await fs.promises.readFile(source, 'utf8')); }
  catch {
    const error = new Error('HOST_TRUST_INVALID');
    error.code = 'HOST_TRUST_INVALID';
    throw error;
  }
  const trust = await getTrustModule();
  try {
    trust.validateHostTrustBundle(bundle, { expectedServerName: '127.0.0.1' });
  } catch {
    const error = new Error('HOST_TRUST_INVALID');
    error.code = 'HOST_TRUST_INVALID';
    throw error;
  }
  const preservedInvalidTrustPath = await writeTrustBundleSafely(trustPath, bundle);
  return {
    imported: true,
    serverName: bundle.serverName,
    certificateSha256: bundle.certificateSha256,
    repairedPreviousTrust: Boolean(preservedInvalidTrustPath),
  };
}));

ipcMain.handle('dr-host-preview:prepare-enrollment', reply(async (deviceName) => {
  const identity = await getIdentityModule();
  const deviceKeyPath = identity.defaultDeviceKeyFilePath();
  const paths = enrollmentPaths(deviceKeyPath);
  await readTrustBundle(paths.trustPath);
  if (fs.existsSync(deviceKeyPath)) {
    const error = new Error('DEVICE_ALREADY_CONFIGURED');
    error.code = 'DEVICE_ALREADY_CONFIGURED';
    throw error;
  }
  if (fs.existsSync(paths.pendingKeyPath) || fs.existsSync(paths.pendingRequestPath)) {
    if (fs.existsSync(paths.pendingKeyPath) && fs.existsSync(paths.pendingRequestPath)) {
      const request = validateEnrollmentRequest(JSON.parse(await fs.promises.readFile(paths.pendingRequestPath, 'utf8')));
      const keyStore = await getDeviceKeyModule();
      const pending = await keyStore.loadDeviceKeyPair({ filePath: paths.pendingKeyPath });
      if (pending.fingerprintSha256 !== request.fingerprintSha256) {
        const error = new Error('PENDING_DEVICE_KEY_MISMATCH');
        error.code = 'PENDING_DEVICE_KEY_MISMATCH';
        throw error;
      }
      return request;
    }
    const error = new Error('PENDING_ENROLLMENT_CORRUPT');
    error.code = 'PENDING_ENROLLMENT_CORRUPT';
    throw error;
  }
  if (typeof deviceName !== 'string' || deviceName.trim().length < 2 || deviceName.trim().length > 120
    || /[\u0000-\u001f\u007f]/.test(deviceName)) {
    const error = new Error('INVALID_DEVICE_NAME');
    error.code = 'INVALID_DEVICE_NAME';
    throw error;
  }
  const cryptoModulePath = app.isPackaged
    ? path.join(process.resourcesPath, 'host-client-src', 'security', 'identity-crypto.mjs')
    : path.join(__dirname, '..', 'src', 'security', 'identity-crypto.mjs');
  const cryptoModule = await import(pathToFileURL(cryptoModulePath).href);
  const keyPair = cryptoModule.createDeviceKeyPair();
  const keyStore = await getDeviceKeyModule();
  await keyStore.saveDeviceKeyPair({
    filePath: paths.pendingKeyPath,
    deviceId: randomUUID(),
    keyPair,
  });
  const request = Object.freeze({
    version: 1,
    deviceName: deviceName.trim(),
    publicKeyPem: keyPair.publicKeyPem,
    fingerprintSha256: keyPair.fingerprintSha256,
  });
  await writeNewJsonFile(paths.pendingRequestPath, request);
  return request;
}));

ipcMain.handle('dr-host-preview:create-enrollment-challenge', reply(async (rawRequest) => {
  const request = validateEnrollmentRequest(rawRequest);
  const client = await requireSession();
  if (activeSession?.isManager !== true) {
    const error = new Error('MANAGER_REQUIRED');
    error.code = 'MANAGER_REQUIRED';
    throw error;
  }
  const issued = await client.createEnrollmentChallenge({
    deviceName: request.deviceName,
    publicKeyPem: request.publicKeyPem,
  });
  if (issued.devicePublicKeyFingerprint !== request.fingerprintSha256) {
    const error = new Error('ENROLLMENT_FINGERPRINT_MISMATCH');
    error.code = 'ENROLLMENT_FINGERPRINT_MISMATCH';
    throw error;
  }
  return {
    version: 1,
    challengeId: issued.challengeId,
    challenge: issued.challenge,
    deviceName: issued.deviceName,
    devicePublicKeyFingerprint: issued.devicePublicKeyFingerprint,
    expiresAt: issued.expiresAt,
  };
}));

ipcMain.handle('dr-host-preview:complete-enrollment', reply(async (rawChallenge) => {
  const challenge = validateEnrollmentChallenge(rawChallenge);
  const identity = await getIdentityModule();
  const deviceKeyPath = identity.defaultDeviceKeyFilePath();
  const paths = enrollmentPaths(deviceKeyPath);
  const trustBundle = await readTrustBundle(paths.trustPath);
  if (fs.existsSync(deviceKeyPath) || !fs.existsSync(paths.pendingKeyPath) || !fs.existsSync(paths.pendingRequestPath)) {
    const error = new Error('PENDING_ENROLLMENT_NOT_READY');
    error.code = 'PENDING_ENROLLMENT_NOT_READY';
    throw error;
  }
  const request = validateEnrollmentRequest(JSON.parse(await fs.promises.readFile(paths.pendingRequestPath, 'utf8')));
  if (request.fingerprintSha256 !== challenge.devicePublicKeyFingerprint) {
    const error = new Error('ENROLLMENT_FINGERPRINT_MISMATCH');
    error.code = 'ENROLLMENT_FINGERPRINT_MISMATCH';
    throw error;
  }
  const keyStore = await getDeviceKeyModule();
  const pendingIdentity = await keyStore.loadDeviceKeyPair({ filePath: paths.pendingKeyPath });
  if (pendingIdentity.fingerprintSha256 !== request.fingerprintSha256) {
    const error = new Error('PENDING_DEVICE_KEY_MISMATCH');
    error.code = 'PENDING_DEVICE_KEY_MISMATCH';
    throw error;
  }
  const enrollment = await identity.completeDeviceEnrollment({
    baseUrl: HOST_URL,
    trustBundle,
    challenge: challenge.challenge,
    candidatePrivateKeyPem: pendingIdentity.privateKeyPem,
    timeoutMs: 7000,
  });
  if (!enrollment.deviceId || enrollment.devicePublicKeyFingerprint !== request.fingerprintSha256) {
    const error = new Error('INVALID_ENROLLMENT_RESPONSE');
    error.code = 'INVALID_ENROLLMENT_RESPONSE';
    throw error;
  }
  await keyStore.saveDeviceKeyPair({
    filePath: deviceKeyPath,
    deviceId: enrollment.deviceId,
    keyPair: {
      publicKeyPem: request.publicKeyPem,
      privateKeyPem: pendingIdentity.privateKeyPem,
      fingerprintSha256: request.fingerprintSha256,
    },
  });
  await fs.promises.rm(paths.pendingKeyPath, { force: true });
  await fs.promises.rm(paths.pendingRequestPath, { force: true });
  return {
    deviceId: enrollment.deviceId,
    deviceName: enrollment.deviceName,
    fingerprintSha256: enrollment.devicePublicKeyFingerprint,
    enrolledAt: enrollment.enrolledAt,
  };
}));

ipcMain.handle('dr-host-preview:copy-text', reply(async (value) => {
  if (typeof value !== 'string' || value.length > 24 * 1024) {
    const error = new Error('INVALID_COPY_TEXT');
    error.code = 'INVALID_COPY_TEXT';
    throw error;
  }
  clipboard.writeText(value);
  return { copied: true };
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

ipcMain.handle('dr-host-preview:search-patients', reply(async (search, cursor = null) => {
  const client = await requireSession();
  const term = normalizeSearch(search);
  if (cursor !== null && (typeof cursor !== 'string' || cursor.length > 1024
    || /[\u0000-\u001f\u007f]/.test(cursor))) {
    const error = new Error('INVALID_QUERY_CURSOR');
    error.code = 'INVALID_QUERY_CURSOR';
    throw error;
  }
  const result = await client.query('patient.directory.search', {
    criteria: term ? { search: term } : {},
    page: { limit: 50, cursor },
  });
  if (!Array.isArray(result.items) || !result.page || typeof result.page !== 'object') {
    const error = new Error('INVALID_HOST_RESPONSE');
    error.code = 'INVALID_HOST_RESPONSE';
    throw error;
  }
  return { items: result.items, nextCursor: result.page.nextCursor ?? null };
}));

ipcMain.handle('dr-host-preview:view-patient', reply(async (patientId) => {
  const client = await requireSession();
  const result = await client.query('patient.profile.view', {
    criteria: { patientId: validatePatientIdentifier(patientId) },
    page: { limit: 1, cursor: null },
  });
  if (!Array.isArray(result.items) || result.items.length > 1) {
    const error = new Error('INVALID_HOST_RESPONSE');
    error.code = 'INVALID_HOST_RESPONSE';
    throw error;
  }
  return result.items[0] || null;
}));

ipcMain.handle('dr-host-preview:edit-patient', reply(async (idempotencyKey, patientId, payload) => {
  const request = validatePatientEditRequest(idempotencyKey, patientId, payload);
  const client = await requireSession();
  return client.command('patient.profile.edit', request);
}));


ipcMain.handle('dr-host-preview:patient-form-options-view', reply(async () => {
  const client = await requireSession();
  const result = await client.query('patient.form_options.view', {
    criteria: {}, page: { limit: 10, cursor: null },
  });
  const expected = ['education', 'maritalStatus', 'acquaintance'];
  if (!Array.isArray(result.items) || result.items.length !== 3
    || expected.some((set, index) => result.items[index]?.optionSet !== set
      || !Array.isArray(result.items[index]?.options)
      || result.items[index].options.length > 30
      || result.items[index].options.some((option) =>
        !option || typeof option.value !== 'string' || !Number.isInteger(option.sortOrder)))) {
    const error = new Error('INVALID_HOST_RESPONSE');
    error.code = 'INVALID_HOST_RESPONSE';
    throw error;
  }
  return { items: result.items };
}));

ipcMain.handle('dr-host-preview:patient-form-option-add', reply(async (idempotencyKey, payload) => {
  const request = validatePatientFormOptionAddRequest(idempotencyKey, payload);
  const client = await requireSession();
  if (activeSession?.isManager !== true) {
    const error = new Error('MANAGER_REQUIRED');
    error.code = 'MANAGER_REQUIRED';
    throw error;
  }
  return client.command('clinic.options.add', request);
}));

ipcMain.handle('dr-host-preview:patient-form-options-edit', reply(async (idempotencyKey, payload) => {
  const request = validatePatientFormOptionsEditRequest(idempotencyKey, payload);
  const client = await requireSession();
  if (activeSession?.isManager !== true) {
    const error = new Error('MANAGER_REQUIRED');
    error.code = 'MANAGER_REQUIRED';
    throw error;
  }
  return client.command('clinic.options.edit', request);
}));

async function requireInsuranceManager() {
  const client = await requireSession();
  if (activeSession?.isManager !== true) { const error = new Error('MANAGER_REQUIRED'); error.code = 'MANAGER_REQUIRED'; throw error; }
  return client;
}
ipcMain.handle('dr-host-preview:insurance-directory', reply(async () => {
  const client = await requireInsuranceManager();
  const result = await client.query('insurance.directory.view', { criteria: { includeInactive: true }, page: { limit: 500, cursor: null } });
  if (!Array.isArray(result.items) || result.items.length > 500) { const error = new Error('INVALID_HOST_RESPONSE'); error.code = 'INVALID_HOST_RESPONSE'; throw error; }
  return { items: result.items };
}));
ipcMain.handle('dr-host-preview:insurance-insurer-create', reply(async (key, payload) => {
  const client = await requireInsuranceManager();
  if (typeof key !== 'string' || !/^[0-9a-f-]{36}$/i.test(key) || !payload || Object.getPrototypeOf(payload) !== Object.prototype || Object.keys(payload).some((k) => !['name', 'notes'].includes(k)) || typeof payload.name !== 'string' || !payload.name.trim() || payload.name.length > 160 || (payload.notes != null && (typeof payload.notes !== 'string' || payload.notes.length > 4000))) { const error = new Error('INVALID_INSURANCE_INSURER_PAYLOAD'); error.code = 'INVALID_INSURANCE_INSURER_PAYLOAD'; throw error; }
  return client.command('insurance.insurer.create', { idempotencyKey: key, payload: { name: payload.name.normalize('NFC').trim(), notes: payload.notes?.normalize('NFC').trim() || null } });
}));
ipcMain.handle('dr-host-preview:insurance-contract-create', reply(async (key, payload) => {
  const client = await requireInsuranceManager();
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const dates = /^[0-9۰-۹٠-٩]{4}[/-][0-9۰-۹٠-٩]{1,2}[/-][0-9۰-۹٠-٩]{1,2}$/;
  const allowed = ['insurerId', 'contractNumber', 'effectiveFromJalali', 'expiryDateJalali', 'notes'];
  if (typeof key !== 'string' || !uuid.test(key) || !payload || Object.getPrototypeOf(payload) !== Object.prototype || Object.keys(payload).some((k) => !allowed.includes(k)) || typeof payload.insurerId !== 'string' || !uuid.test(payload.insurerId) || typeof payload.effectiveFromJalali !== 'string' || !dates.test(payload.effectiveFromJalali) || typeof payload.expiryDateJalali !== 'string' || !dates.test(payload.expiryDateJalali) || (payload.contractNumber != null && (typeof payload.contractNumber !== 'string' || payload.contractNumber.length > 120)) || (payload.notes != null && (typeof payload.notes !== 'string' || payload.notes.length > 4000))) { const error = new Error('INVALID_INSURANCE_CONTRACT_PAYLOAD'); error.code = 'INVALID_INSURANCE_CONTRACT_PAYLOAD'; throw error; }
  return client.command('insurance.contract.create', { idempotencyKey: key, payload: { insurerId: payload.insurerId, contractNumber: payload.contractNumber?.trim() || null, effectiveFromJalali: payload.effectiveFromJalali, expiryDateJalali: payload.expiryDateJalali, notes: payload.notes?.trim() || null } });
}));
function insuranceContractReason(value) {
  if (typeof value !== 'string' || value.trim().length < 3 || value.trim().length > 500
    || /[\u0000-\u001f\u007f]/.test(value)) {
    const error = new Error('INVALID_INSURANCE_CONTRACT_REASON');
    error.code = 'INVALID_INSURANCE_CONTRACT_REASON';
    throw error;
  }
  return value.normalize('NFC').trim();
}
function insuranceContractDate(value) {
  return typeof value === 'string'
    && /^[0-9۰-۹٠-٩]{4}[/-][0-9۰-۹٠-٩]{1,2}[/-][0-9۰-۹٠-٩]{1,2}$/.test(value);
}
ipcMain.handle('dr-host-preview:insurance-contract-edit', reply(async (key, payload) => {
  const client = await requireInsuranceManager();
  const allowed = ['contractId', 'expectedUpdatedAt', 'contractNumber', 'effectiveFromJalali',
    'expiryDateJalali', 'notes', 'reason'];
  if (!insuranceTariffUuid(key) || !payload || Object.getPrototypeOf(payload) !== Object.prototype
    || Object.keys(payload).some((field) => !allowed.includes(field))
    || !insuranceTariffUuid(payload.contractId)
    || typeof payload.expectedUpdatedAt !== 'string' || !payload.expectedUpdatedAt.trim()
    || payload.expectedUpdatedAt.length > 80 || /[\u0000-\u001f\u007f]/.test(payload.expectedUpdatedAt)
    || !insuranceContractDate(payload.effectiveFromJalali)
    || !insuranceContractDate(payload.expiryDateJalali)
    || (payload.contractNumber != null && (typeof payload.contractNumber !== 'string' || payload.contractNumber.length > 120))
    || (payload.notes != null && (typeof payload.notes !== 'string' || payload.notes.length > 4000))) {
    const error = new Error('INVALID_INSURANCE_CONTRACT_EDIT_PAYLOAD');
    error.code = 'INVALID_INSURANCE_CONTRACT_EDIT_PAYLOAD';
    throw error;
  }
  return client.command('insurance.contract.edit', {
    idempotencyKey: key,
    payload: {
      contractId: payload.contractId,
      expectedUpdatedAt: payload.expectedUpdatedAt,
      contractNumber: payload.contractNumber?.normalize('NFC').trim() || null,
      effectiveFromJalali: payload.effectiveFromJalali,
      expiryDateJalali: payload.expiryDateJalali,
      notes: payload.notes?.normalize('NFC').trim() || null,
      reason: insuranceContractReason(payload.reason),
    },
  });
}));
async function changePreviewInsuranceContractStatus(key, payload, commandId) {
  const client = await requireInsuranceManager();
  if (!insuranceTariffUuid(key) || !payload || Object.getPrototypeOf(payload) !== Object.prototype
    || Object.keys(payload).some((field) => !['contractId', 'reason'].includes(field))
    || !insuranceTariffUuid(payload.contractId)) {
    const error = new Error('INVALID_INSURANCE_CONTRACT_STATUS_PAYLOAD');
    error.code = 'INVALID_INSURANCE_CONTRACT_STATUS_PAYLOAD';
    throw error;
  }
  return client.command(commandId, {
    idempotencyKey: key,
    payload: { contractId: payload.contractId, reason: insuranceContractReason(payload.reason) },
  });
}
ipcMain.handle('dr-host-preview:insurance-contract-activate', reply((key, payload) =>
  changePreviewInsuranceContractStatus(key, payload, 'insurance.contract.activate')));
ipcMain.handle('dr-host-preview:insurance-contract-deactivate', reply((key, payload) =>
  changePreviewInsuranceContractStatus(key, payload, 'insurance.contract.deactivate')));

function insuranceTariffUuid(value) {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
ipcMain.handle('dr-host-preview:insurance-tariffs', reply(async (criteria) => {
  const client = await requireInsuranceManager();
  if (!criteria || Object.getPrototypeOf(criteria) !== Object.prototype
    || Object.keys(criteria).some((k) => !['insurerId', 'contractId', 'status'].includes(k))
    || !insuranceTariffUuid(criteria.insurerId)
    || (criteria.contractId != null && criteria.contractId !== '' && !insuranceTariffUuid(criteria.contractId))
    || (criteria.status != null && !['draft', 'active', 'inactive'].includes(criteria.status))) {
    const error = new Error('INVALID_INSURANCE_TARIFF_QUERY');
    error.code = 'INVALID_INSURANCE_TARIFF_QUERY';
    throw error;
  }
  const items = [];
  let cursor = null;
  do {
    const result = await client.query('insurance.tariff.view', {
      criteria: { insurerId: criteria.insurerId, contractId: criteria.contractId || null, status: criteria.status || null },
      page: { limit: 100, cursor },
    });
    if (!Array.isArray(result.items) || !result.page) {
      const error = new Error('INVALID_HOST_RESPONSE');
      error.code = 'INVALID_HOST_RESPONSE';
      throw error;
    }
    items.push(...result.items);
    cursor = result.page.nextCursor ?? null;
    if (items.length > 2000) {
      const error = new Error('INSURANCE_TARIFF_RESULT_TOO_LARGE');
      error.code = 'INSURANCE_TARIFF_RESULT_TOO_LARGE';
      throw error;
    }
  } while (cursor);
  return { items };
}));

ipcMain.handle('dr-host-preview:insurance-tariff-version-create', reply(async (key, payload) => {
  const client = await requireInsuranceManager();
  const allowed = ['insurerId', 'contractId', 'versionLabel', 'versionOrder', 'effectiveFromJalali', 'effectiveToJalali'];
  const datePattern = /^[0-9۰-۹٠-٩]{4}[/-][0-9۰-۹٠-٩]{1,2}[/-][0-9۰-۹٠-٩]{1,2}$/;
  if (!insuranceTariffUuid(key) || !payload || Object.getPrototypeOf(payload) !== Object.prototype
    || Object.keys(payload).some((k) => !allowed.includes(k))
    || !insuranceTariffUuid(payload.insurerId)
    || (payload.contractId != null && payload.contractId !== '' && !insuranceTariffUuid(payload.contractId))
    || typeof payload.versionLabel !== 'string' || !payload.versionLabel.trim() || payload.versionLabel.length > 120
    || !/^[0-9]+$/.test(String(payload.versionOrder))
    || !Number.isSafeInteger(Number(payload.versionOrder)) || Number(payload.versionOrder) < 1 || Number(payload.versionOrder) > 2147483647
    || (payload.effectiveFromJalali && (typeof payload.effectiveFromJalali !== 'string' || !datePattern.test(payload.effectiveFromJalali)))
    || (payload.effectiveToJalali && (typeof payload.effectiveToJalali !== 'string' || !datePattern.test(payload.effectiveToJalali)))) {
    const error = new Error('INVALID_INSURANCE_TARIFF_VERSION_PAYLOAD');
    error.code = 'INVALID_INSURANCE_TARIFF_VERSION_PAYLOAD';
    throw error;
  }
  return client.command('insurance.tariff_version.create', {
    idempotencyKey: key,
    payload: {
      insurerId: payload.insurerId,
      contractId: payload.contractId || null,
      versionLabel: payload.versionLabel.normalize('NFC').trim(),
      versionOrder: Number(payload.versionOrder),
      effectiveFromJalali: payload.effectiveFromJalali || null,
      effectiveToJalali: payload.effectiveToJalali || null,
    },
  });
}));


function insuranceTariffRial(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(value)
    || BigInt(value) > 9223372036854775807n) {
    const error = new Error('INVALID_INSURANCE_TARIFF_AMOUNT');
    error.code = 'INVALID_INSURANCE_TARIFF_AMOUNT';
    throw error;
  }
  return value;
}
function insuranceTariffPercent(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string'
    || !/^(100(?:\.00?)?|(?:[0-9]{1,2})(?:\.[0-9]{1,2})?)$/.test(value)
    || Number(value) > 100) {
    const error = new Error('INVALID_INSURANCE_TARIFF_PERCENT');
    error.code = 'INVALID_INSURANCE_TARIFF_PERCENT';
    throw error;
  }
  return value;
}
function insuranceTariffText(value, maxLength) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > maxLength || /[\u0000-\u001f\u007f]/.test(value)) {
    const error = new Error('INVALID_INSURANCE_TARIFF_LINE_PAYLOAD');
    error.code = 'INVALID_INSURANCE_TARIFF_LINE_PAYLOAD';
    throw error;
  }
  return value.normalize('NFC').trim() || null;
}
ipcMain.handle('dr-host-preview:insurance-tariff-line-create', reply(async (key, payload) => {
  const client = await requireInsuranceManager();
  const allowed = ['tariffVersionId', 'tariffType', 'serviceCode', 'serviceName', 'freePriceRial',
    'contractPriceRial', 'insurerShareRial', 'insurerSharePercent', 'patientShareRial',
    'patientSharePercent', 'lineMetadata'];
  if (!insuranceTariffUuid(key) || !payload || Object.getPrototypeOf(payload) !== Object.prototype
    || Object.keys(payload).some((k) => !allowed.includes(k))
    || !insuranceTariffUuid(payload.tariffVersionId)) {
    const error = new Error('INVALID_INSURANCE_TARIFF_LINE_PAYLOAD');
    error.code = 'INVALID_INSURANCE_TARIFF_LINE_PAYLOAD';
    throw error;
  }
  const tariffType = insuranceTariffText(payload.tariffType, 80);
  const serviceCode = insuranceTariffText(payload.serviceCode, 80);
  const serviceName = insuranceTariffText(payload.serviceName, 240);
  if (!tariffType || !serviceCode || !serviceName) {
    const error = new Error('INVALID_INSURANCE_TARIFF_LINE_PAYLOAD');
    error.code = 'INVALID_INSURANCE_TARIFF_LINE_PAYLOAD';
    throw error;
  }
  const freePriceRial = insuranceTariffRial(payload.freePriceRial);
  const contractPriceRial = insuranceTariffRial(payload.contractPriceRial);
  const insurerShareRial = insuranceTariffRial(payload.insurerShareRial);
  const insurerSharePercent = insuranceTariffPercent(payload.insurerSharePercent);
  const patientShareRial = insuranceTariffRial(payload.patientShareRial);
  const patientSharePercent = insuranceTariffPercent(payload.patientSharePercent);
  if ([freePriceRial, contractPriceRial, insurerShareRial, insurerSharePercent,
    patientShareRial, patientSharePercent].every((value) => value === null)) {
    const error = new Error('TARIFF_LINE_AMOUNT_REQUIRED');
    error.code = 'TARIFF_LINE_AMOUNT_REQUIRED';
    throw error;
  }
  return client.command('insurance.tariff_line.create', {
    idempotencyKey: key,
    payload: {
      tariffVersionId: payload.tariffVersionId,
      tariffType, serviceCode, serviceName,
      freePriceRial, contractPriceRial, insurerShareRial,
      insurerSharePercent, patientShareRial, patientSharePercent,
      lineMetadata: insuranceTariffText(payload.lineMetadata, 1000),
    },
  });
}));
ipcMain.handle('dr-host-preview:insurance-tariff-line-edit', reply(async (key, payload) => {
  const client = await requireInsuranceManager();
  const allowed = ['tariffLineId', 'tariffType', 'serviceCode', 'serviceName', 'freePriceRial',
    'contractPriceRial', 'insurerShareRial', 'insurerSharePercent', 'patientShareRial',
    'patientSharePercent', 'lineMetadata', 'reason'];
  if (!insuranceTariffUuid(key) || !payload || Object.getPrototypeOf(payload) !== Object.prototype
    || Object.keys(payload).some((field) => !allowed.includes(field))
    || !insuranceTariffUuid(payload.tariffLineId)) {
    const error = new Error('INVALID_INSURANCE_TARIFF_LINE_EDIT_PAYLOAD');
    error.code = 'INVALID_INSURANCE_TARIFF_LINE_EDIT_PAYLOAD';
    throw error;
  }
  const tariffType = insuranceTariffText(payload.tariffType, 80);
  const serviceCode = insuranceTariffText(payload.serviceCode, 80);
  const serviceName = insuranceTariffText(payload.serviceName, 240);
  const reason = insuranceTariffText(payload.reason, 500);
  if (!tariffType || !serviceCode || !serviceName || !reason || reason.length < 3) {
    const error = new Error('INVALID_INSURANCE_TARIFF_LINE_EDIT_PAYLOAD');
    error.code = 'INVALID_INSURANCE_TARIFF_LINE_EDIT_PAYLOAD';
    throw error;
  }
  const amounts = {
    freePriceRial: insuranceTariffRial(payload.freePriceRial),
    contractPriceRial: insuranceTariffRial(payload.contractPriceRial),
    insurerShareRial: insuranceTariffRial(payload.insurerShareRial),
    insurerSharePercent: insuranceTariffPercent(payload.insurerSharePercent),
    patientShareRial: insuranceTariffRial(payload.patientShareRial),
    patientSharePercent: insuranceTariffPercent(payload.patientSharePercent),
  };
  if (Object.values(amounts).every((value) => value === null)) {
    const error = new Error('TARIFF_LINE_AMOUNT_REQUIRED');
    error.code = 'TARIFF_LINE_AMOUNT_REQUIRED';
    throw error;
  }
  return client.command('insurance.tariff_line.edit', {
    idempotencyKey: key,
    payload: {
      tariffLineId: payload.tariffLineId,
      tariffType, serviceCode, serviceName,
      ...amounts,
      lineMetadata: insuranceTariffText(payload.lineMetadata, 1000),
      reason,
    },
  });
}));
ipcMain.handle('dr-host-preview:insurance-tariff-version-activate', reply(async (key, tariffVersionId) => {
  const client = await requireInsuranceManager();
  if (!insuranceTariffUuid(key) || !insuranceTariffUuid(tariffVersionId)) {
    const error = new Error('INVALID_INSURANCE_TARIFF_VERSION_PAYLOAD');
    error.code = 'INVALID_INSURANCE_TARIFF_VERSION_PAYLOAD';
    throw error;
  }
  return client.command('insurance.tariff_version.activate', {
    idempotencyKey: key,
    payload: { tariffVersionId },
  });
}));

ipcMain.handle('dr-host-preview:appointment-doctors', reply(async () => {
  const client = await requireSession();
  const result = await client.query('staff.directory.view', {
    criteria: { status: 'active' }, page: { limit: 100 },
  });
  if (!Array.isArray(result.items)) {
    const error = new Error('INVALID_HOST_RESPONSE');
    error.code = 'INVALID_HOST_RESPONSE';
    throw error;
  }
  const items = result.items.filter((row) =>
    /(doctor|dentist|دکتر|پزشک)/i.test(String(row.positionCode || ''))
    && typeof row.staffId === 'string' && typeof row.fullName === 'string'
  ).map((row) => ({
    staffId: row.staffId, fullName: row.fullName, positionCode: row.positionCode,
  }));
  return { items };
}));

ipcMain.handle('dr-host-preview:appointment-patient-search', reply(async (search) => {
  const client = await requireSession();
  const term = normalizeSearch(search);
  if (!term) return { items: [] };
  const result = await client.query('patient.directory.search', {
    criteria: { search: term }, page: { limit: 20 },
  });
  if (!Array.isArray(result.items)) {
    const error = new Error('INVALID_HOST_RESPONSE');
    error.code = 'INVALID_HOST_RESPONSE';
    throw error;
  }
  return { items: result.items.map((row) => ({
    patientId: row.patientId, fileNumber: row.fileNumber,
    displayName: [row.firstName, row.lastName].filter(Boolean).join(' '),
    mobile: row.mobile || null,
  })) };
}));

ipcMain.handle('dr-host-preview:appointments-list', reply(async (criteria, cursor = null) => {
  const client = await requireSession();
  const result = await client.query('appointment.schedule.view', {
    criteria, page: { limit: 50, cursor },
  });
  if (!Array.isArray(result.items) || !result.page) {
    const error = new Error('INVALID_HOST_RESPONSE');
    error.code = 'INVALID_HOST_RESPONSE';
    throw error;
  }
  return result;
}));



ipcMain.handle('dr-host-preview:workday-date-view', reply(async (dateJalali = null) => {
  const client = await requireSession();
  if (activeSession?.isManager !== true) { const error = new Error('MANAGER_REQUIRED'); error.code = 'MANAGER_REQUIRED'; throw error; }
  return client.query('workday.date.view', { criteria: dateJalali ? { dateJalali } : {}, page: { limit: 1, cursor: null } });
}));
ipcMain.handle('dr-host-preview:workday-close', reply(async (key, payload) => {
  const request = validateWorkdayRequest('workday.close', key, payload);
  const client = await requireSession();
  if (activeSession?.isManager !== true) { const error = new Error('MANAGER_REQUIRED'); error.code = 'MANAGER_REQUIRED'; throw error; }
  return client.command('workday.close', request);
}));
ipcMain.handle('dr-host-preview:workday-reopen', reply(async (key, payload) => {
  const request = validateWorkdayRequest('workday.reopen', key, payload);
  const client = await requireSession();
  if (activeSession?.isManager !== true) { const error = new Error('MANAGER_REQUIRED'); error.code = 'MANAGER_REQUIRED'; throw error; }
  return client.command('workday.reopen', request);
}));

ipcMain.handle('dr-host-preview:appointment-policy-update', reply(async (key, payload) => {
  const request = validateAppointmentSchedulePolicyRequest(key, payload);
  const client = await requireSession();
  if (activeSession?.isManager !== true) {
    const error = new Error('MANAGER_REQUIRED');
    error.code = 'MANAGER_REQUIRED';
    throw error;
  }
  return client.command('appointment.schedule_policy.update', request);
}));

async function executeAppointmentPreviewCommand(commandId, idempotencyKey, payload) {
  const request = validateAppointmentRequest(commandId, idempotencyKey, payload);
  const client = await requireSession();
  return client.command(commandId, request);
}
ipcMain.handle('dr-host-preview:appointment-create', reply(async (key, payload) =>
  executeAppointmentPreviewCommand('appointment.create', key, payload)));
ipcMain.handle('dr-host-preview:appointment-edit', reply(async (key, payload) =>
  executeAppointmentPreviewCommand('appointment.edit', key, payload)));
ipcMain.handle('dr-host-preview:appointment-cancel', reply(async (key, payload) =>
  executeAppointmentPreviewCommand('appointment.cancel', key, payload)));
ipcMain.handle('dr-host-preview:appointment-link-patient', reply(async (key, payload) =>
  executeAppointmentPreviewCommand('appointment.patient_link', key, payload)));

ipcMain.handle('dr-host-preview:create-patient', reply(async (idempotencyKey, payload) => {
  const request = validateCreateRequest(idempotencyKey, payload);
  const client = await requireSession();
  // The Host's exact assignable patient.profile.create permission is the
  // authority boundary. Do not duplicate it with a UI-side Manager check.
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
