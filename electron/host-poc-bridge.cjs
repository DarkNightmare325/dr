'use strict';

const path = require('node:path');

const DEFAULT_HOST_URL = 'https://127.0.0.1:48321';
const OPERATION_ID_PATTERN = /^[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_OPERATION_BODY_BYTES = 24 * 1024;
const MAX_OPERATION_RESPONSE_BYTES = 64 * 1024;
const DEFAULT_QUERY_PAGE_SIZE = 50;
const CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,1024}$/;
const SESSION_FIELDS = [
  'sessionId',
  'userId',
  'deviceId',
  'username',
  'displayName',
  'isManager',
  'effectivePermissions',
];

class HostPocBridgeError extends Error {
  constructor(code, status = null) {
    super('Host POC request failed: ' + code);
    this.name = 'HostPocBridgeError';
    this.code = code;
    if (Number.isSafeInteger(status)) this.status = status;
  }
}

function resolveConfiguration({ env = process.env, getUserDataPath, expectedHostUrl } = {}) {
  if (env.DR_HOST_POC_ENABLED !== '1') {
    return { enabled: false, error: null, baseUrl: null, trustBundleFilePath: null, deviceIdentityFilePath: null };
  }

  try {
    const allowRemote = env.DR_HOST_POC_ALLOW_REMOTE === '1';
    const configuredUrl = env.DR_HOST_POC_URL || expectedHostUrl || DEFAULT_HOST_URL;
    const baseUrl = new URL(configuredUrl);
    const loopbackHosts = new Set(['127.0.0.1', '::1', 'localhost']);
    const isLoopback = loopbackHosts.has(baseUrl.hostname.toLowerCase());
    const validOrigin = (url) => url.protocol === 'https:'
      && Boolean(url.hostname)
      && Boolean(url.port)
      && (url.pathname === '' || url.pathname === '/')
      && !url.username
      && !url.password
      && !url.search
      && !url.hash;

    if (!validOrigin(baseUrl) || (!isLoopback && !allowRemote)) {
      throw new Error('Remote Host connections require explicit opt-in and HTTPS.');
    }

    // When Main supplies an expected origin, it must match exactly. Otherwise
    // the out-of-band pinned trust bundle is the authority for the configured
    // server name and certificate; the Client validates both before DPAPI key use.
    if (expectedHostUrl !== undefined) {
      const expectedUrl = new URL(expectedHostUrl);
      if (!validOrigin(expectedUrl)
        || (!loopbackHosts.has(expectedUrl.hostname.toLowerCase()) && !allowRemote)
        || baseUrl.origin !== expectedUrl.origin) {
        throw new Error('Host URL does not match the explicitly trusted Host origin.');
      }
    }

    if (typeof getUserDataPath !== 'function') throw new Error('User data path resolver is required.');
    const userDataPath = getUserDataPath();
    if (typeof userDataPath !== 'string' || !path.isAbsolute(userDataPath)) {
      throw new Error('User data path is invalid.');
    }

    const trustBundleFilePath = env.DR_HOST_POC_TRUST_BUNDLE_FILE
      ? env.DR_HOST_POC_TRUST_BUNDLE_FILE
      : path.join(userDataPath, 'host-trust.json');
    if (typeof trustBundleFilePath !== 'string' || !path.isAbsolute(trustBundleFilePath)) {
      throw new Error('Host trust bundle path must be absolute.');
    }

    const deviceIdentityFilePath = env.DR_HOST_POC_DEVICE_IDENTITY_FILE || undefined;
    if (deviceIdentityFilePath !== undefined
      && (typeof deviceIdentityFilePath !== 'string' || !path.isAbsolute(deviceIdentityFilePath))) {
      throw new Error('Device identity path must be absolute.');
    }

    return {
      enabled: true,
      error: null,
      baseUrl: baseUrl.origin,
      trustBundleFilePath,
      deviceIdentityFilePath,
    };
  } catch {
    return {
      enabled: true,
      error: 'HOST_POC_CONFIGURATION_INVALID',
      baseUrl: null,
      trustBundleFilePath: null,
      deviceIdentityFilePath: null,
    };
  }
}
function serializeSession(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || typeof value.sessionId !== 'string'
    || typeof value.userId !== 'string'
    || typeof value.deviceId !== 'string'
    || typeof value.username !== 'string'
    || typeof value.displayName !== 'string'
    || typeof value.isManager !== 'boolean') {
    throw new HostPocBridgeError('INVALID_HOST_SESSION');
  }

  const source = value.effectivePermissions;
  if (!source || typeof source !== 'object' || Array.isArray(source)
    || (Object.getPrototypeOf(source) !== Object.prototype && Object.getPrototypeOf(source) !== null)
    || Object.keys(source).sort().join(',') !== 'grantSetVersion,mode,permissionIds,resourceScopeSetVersion'
    || !Array.isArray(source.permissionIds) || source.permissionIds.length > 256) {
    throw new HostPocBridgeError('INVALID_HOST_SESSION');
  }

  const permissionIds = [];
  let previousPermissionId = '';
  for (const permissionId of source.permissionIds) {
    if (typeof permissionId !== 'string'
      || !/^[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*$/.test(permissionId)
      || permissionId <= previousPermissionId) {
      throw new HostPocBridgeError('INVALID_HOST_SESSION');
    }
    permissionIds.push(permissionId);
    previousPermissionId = permissionId;
  }

  const validVersion = (version) => typeof version === 'string'
    && /^(0|[1-9][0-9]{0,18})$/.test(version)
    && BigInt(version) <= 9223372036854775807n;
  if (value.isManager) {
    if (source.mode !== 'manager' || permissionIds.length !== 0
      || source.grantSetVersion !== null || source.resourceScopeSetVersion !== null) {
      throw new HostPocBridgeError('INVALID_HOST_SESSION');
    }
  } else if (source.mode !== 'explicit'
    || !validVersion(source.grantSetVersion)
    || !validVersion(source.resourceScopeSetVersion)) {
    throw new HostPocBridgeError('INVALID_HOST_SESSION');
  }

  const effectivePermissions = Object.freeze({
    mode: source.mode,
    permissionIds: Object.freeze(permissionIds),
    grantSetVersion: source.grantSetVersion,
    resourceScopeSetVersion: source.resourceScopeSetVersion,
  });
  const session = {};
  for (const field of SESSION_FIELDS) {
    session[field] = field === 'effectivePermissions' ? effectivePermissions : value[field];
  }
  return Object.freeze(session);
}

function readOwnDataProperties(value, errorCode, allowedKeys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new HostPocBridgeError(errorCode);
  }
  const allowed = new Set(allowedKeys);
  const fields = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !allowed.has(key)) throw new HostPocBridgeError(errorCode);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new HostPocBridgeError(errorCode);
    }
    fields[key] = descriptor.value;
  }
  return fields;
}

function validateCredentials(input) {
  const credentials = readOwnDataProperties(input, 'INVALID_CREDENTIALS', ['username', 'password']);
  if (Object.keys(credentials).sort().join(',') !== 'password,username'
    || typeof credentials.username !== 'string'
    || credentials.username.trim().length < 2
    || credentials.username.length > 120
    || typeof credentials.password !== 'string'
    || credentials.password.length < 1
    || credentials.password.length > 1024) {
    throw new HostPocBridgeError('INVALID_CREDENTIALS');
  }
  return { username: credentials.username, password: credentials.password };
}


function validateOperationId(value, field) {
  if (typeof value !== 'string' || value.length < 3 || value.length > 160
    || !OPERATION_ID_PATTERN.test(value)) {
    throw new HostPocBridgeError('INVALID_' + field.toUpperCase());
  }
  return value;
}

function cloneJsonObject(value, errorCode, maxBytes = MAX_OPERATION_BODY_BYTES, sizeErrorCode = 'HOST_REQUEST_TOO_LARGE') {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new HostPocBridgeError(errorCode);
  }
  const seen = new Set();
  let nodes = 0;
  function clone(item, depth) {
    nodes += 1;
    if (nodes > 4096 || depth > 16) throw new HostPocBridgeError(errorCode);
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return item;
    if (typeof item === 'number') {
      if (!Number.isFinite(item)) throw new HostPocBridgeError(errorCode);
      return item;
    }
    if (typeof item !== 'object' || seen.has(item)) throw new HostPocBridgeError(errorCode);
    seen.add(item);
    let output;
    if (Array.isArray(item)) {
      const length = item.length;
      if (Object.getPrototypeOf(item) !== Array.prototype
        || !Number.isSafeInteger(length)
        || length > 4095
        || nodes + length > 4096) throw new HostPocBridgeError(errorCode);
      const keys = Reflect.ownKeys(item);
      const lengthDescriptor = Object.getOwnPropertyDescriptor(item, 'length');
      if (keys.length !== length + 1
        || !lengthDescriptor
        || lengthDescriptor.enumerable
        || !Object.hasOwn(lengthDescriptor, 'value')
        || lengthDescriptor.value !== length) throw new HostPocBridgeError(errorCode);
      output = new Array(length);
      for (const key of keys) {
        if (key === 'length') continue;
        if (typeof key !== 'string' || !/^(?:0|[1-9][0-9]*)$/.test(key)) throw new HostPocBridgeError(errorCode);
        const index = Number(key);
        if (!Number.isSafeInteger(index) || index >= length) throw new HostPocBridgeError(errorCode);
        const descriptor = Object.getOwnPropertyDescriptor(item, key);
        if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
          throw new HostPocBridgeError(errorCode);
        }
        output[index] = clone(descriptor.value, depth + 1);
      }
    } else {
      const prototype = Object.getPrototypeOf(item);
      if (prototype !== Object.prototype && prototype !== null) throw new HostPocBridgeError(errorCode);
      output = Object.create(null);
      for (const key of Reflect.ownKeys(item)) {
        if (typeof key !== 'string') throw new HostPocBridgeError(errorCode);
        const descriptor = Object.getOwnPropertyDescriptor(item, key);
        if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
          throw new HostPocBridgeError(errorCode);
        }
        Object.defineProperty(output, key, {
          value: clone(descriptor.value, depth + 1),
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
    }
    seen.delete(item);
    return output;
  }
  try {
    const safeValue = clone(value, 0);
    const encoded = JSON.stringify(safeValue);
    if (typeof encoded !== 'string' || Buffer.byteLength(encoded, 'utf8') > maxBytes) {
      throw new HostPocBridgeError(sizeErrorCode, sizeErrorCode === 'HOST_REQUEST_TOO_LARGE' ? 413 : 502);
    }
    return JSON.parse(encoded);
  } catch (error) {
    if (error instanceof HostPocBridgeError) throw error;
    throw new HostPocBridgeError(errorCode);
  }
}
function validateQueryRequest(queryId, options = {}) {
  const id = validateOperationId(queryId, 'query_id');
  const fields = readOwnDataProperties(options, 'INVALID_QUERY_REQUEST', ['criteria', 'page']);
  const criteria = cloneJsonObject(fields.criteria === undefined ? {} : fields.criteria, 'INVALID_QUERY_CRITERIA');
  const page = cloneJsonObject(fields.page === undefined ? {} : fields.page, 'INVALID_QUERY_PAGE');
  if (Object.keys(page).some((key) => !['limit', 'cursor'].includes(key))
    || (page.limit !== undefined && (!Number.isSafeInteger(page.limit) || page.limit < 1 || page.limit > 100))
    || (page.cursor !== undefined && (typeof page.cursor !== 'string' || !CURSOR_PATTERN.test(page.cursor)))) {
    throw new HostPocBridgeError('INVALID_QUERY_PAGE');
  }
  if (Buffer.byteLength(JSON.stringify({ version: 1, criteria, page }), 'utf8') > MAX_OPERATION_BODY_BYTES) {
    throw new HostPocBridgeError('HOST_REQUEST_TOO_LARGE');
  }
  return Object.freeze({ queryId: id, criteria, page });
}

function validateCommandRequest(commandId, options) {
  const id = validateOperationId(commandId, 'command_id');
  const fields = readOwnDataProperties(options, 'INVALID_COMMAND_REQUEST', ['idempotencyKey', 'payload']);
  if (typeof fields.idempotencyKey !== 'string' || !UUID_PATTERN.test(fields.idempotencyKey)) {
    throw new HostPocBridgeError('INVALID_COMMAND_REQUEST');
  }
  const payload = cloneJsonObject(fields.payload === undefined ? {} : fields.payload, 'INVALID_COMMAND_PAYLOAD');
  if (Buffer.byteLength(JSON.stringify({ version: 1, idempotencyKey: fields.idempotencyKey, payload }), 'utf8')
    > MAX_OPERATION_BODY_BYTES) throw new HostPocBridgeError('HOST_REQUEST_TOO_LARGE');
  return Object.freeze({ commandId: id, idempotencyKey: fields.idempotencyKey, payload });
}

function validateHostQueryResponse(value, request) {
  const response = cloneJsonObject(value, 'INVALID_HOST_QUERY_RESPONSE',
    MAX_OPERATION_RESPONSE_BYTES, 'INVALID_HOST_QUERY_RESPONSE');
  const expectedLimit = request.page.limit === undefined ? DEFAULT_QUERY_PAGE_SIZE : request.page.limit;
  const allowedFields = new Set(['version', 'queryId', 'requestId', 'items', 'page', 'meta']);
  if (Object.keys(response).some((key) => !allowedFields.has(key))
    || response.version !== 1
    || response.queryId !== request.queryId
    || typeof response.requestId !== 'string'
    || !UUID_PATTERN.test(response.requestId)
    || !Array.isArray(response.items)
    || response.items.length > expectedLimit
    || response.items.some((item) => !item || typeof item !== 'object' || Array.isArray(item))
    || !response.page || typeof response.page !== 'object' || Array.isArray(response.page)
    || Object.keys(response.page).sort().join(',') !== 'limit,nextCursor'
    || response.page.limit !== expectedLimit
    || !(response.page.nextCursor === null
      || (typeof response.page.nextCursor === 'string' && CURSOR_PATTERN.test(response.page.nextCursor)))
    || (response.meta !== undefined && (!response.meta || typeof response.meta !== 'object'
      || Array.isArray(response.meta)))) throw new HostPocBridgeError('INVALID_HOST_QUERY_RESPONSE', 502);
  return response;
}

function validateHostCommandResponse(value, commandId) {
  const response = cloneJsonObject(value, 'INVALID_HOST_COMMAND_RESPONSE',
    MAX_OPERATION_RESPONSE_BYTES, 'INVALID_HOST_COMMAND_RESPONSE');
  if (Object.keys(response).sort().join(',') !== 'commandId,result,version'
    || response.version !== 1
    || response.commandId !== commandId
    || !response.result || typeof response.result !== 'object' || Array.isArray(response.result)) {
    throw new HostPocBridgeError('INVALID_HOST_COMMAND_RESPONSE', 502);
  }
  return response;
}

function registerHostPocIdentityBridge({
  ipcMain,
  isTrustedSender,
  env = process.env,
  getUserDataPath,
  loadClient,
  expectedHostUrl,
  onError = () => {},
} = {}) {
  if (!ipcMain || typeof ipcMain.handle !== 'function') throw new TypeError('Electron ipcMain.handle is required.');
  if (typeof isTrustedSender !== 'function') throw new TypeError('A trusted-renderer predicate is required.');
  if (loadClient !== undefined && typeof loadClient !== 'function') throw new TypeError('loadClient must be a function.');

  const config = resolveConfiguration({ env, getUserDataPath, expectedHostUrl });
  let client = null;
  let clientPromise = null;
  let currentSession = null;
  let loginInProgress = false;
  let disposed = false;

  function requireTrusted(event) {
    let trusted = false;
    try { trusted = isTrustedSender(event) === true; } catch { trusted = false; }
    if (!trusted) throw new HostPocBridgeError('UNTRUSTED_RENDERER');
    if (disposed) throw new HostPocBridgeError('BRIDGE_CLOSED');
  }

  function requireEnabled() {
    if (!config.enabled) throw new HostPocBridgeError('HOST_POC_DISABLED');
    if (config.error) throw new HostPocBridgeError(config.error);
  }

  function reportError(error) {
    try { onError(error); } catch { /* Diagnostics must never replace the operation result. */ }
  }

  function closeClientQuietly(value) {
    try {
      if (typeof value?.close === 'function') value.close();
    } catch { /* Client teardown is best-effort during failure and shutdown. */ }
  }

  async function getClient() {
    requireEnabled();
    if (client) return client;
    if (!clientPromise) {
      const factory = loadClient || (async (options) => {
        const moduleUrl = require('node:url').pathToFileURL(
          path.resolve(__dirname, '..', 'host', 'src', 'client', 'identity-client.mjs'),
        ).href;
        const module = await import(moduleUrl);
        return module.createHostIdentityClientFromFiles(options);
      });
      const options = {
        baseUrl: config.baseUrl,
        trustBundleFilePath: config.trustBundleFilePath,
      };
      if (config.deviceIdentityFilePath) options.deviceIdentityFilePath = config.deviceIdentityFilePath;
      clientPromise = Promise.resolve().then(() => factory(options));
    }
    try {
      const createdClient = await clientPromise;
      if (disposed) {
        closeClientQuietly(createdClient);
        throw new HostPocBridgeError('BRIDGE_CLOSED');
      }
      let validClient = Boolean(createdClient);
      try {
        validClient = validClient
          && typeof createdClient.login === 'function'
          && typeof createdClient.getSession === 'function'
          && typeof createdClient.logout === 'function'
          && typeof createdClient.query === 'function'
          && typeof createdClient.command === 'function'
          && typeof createdClient.close === 'function';
      } catch {
        validClient = false;
      }
      if (!validClient) {
        closeClientQuietly(createdClient);
        throw new HostPocBridgeError('INVALID_HOST_CLIENT');
      }
      client = createdClient;
      return client;
    } catch (error) {
      clientPromise = null;
      client = null;
      reportError(error);
      if (error instanceof HostPocBridgeError) throw error;
      throw new HostPocBridgeError('HOST_UNAVAILABLE');
    }
  }

  async function login(input) {
    requireEnabled();
    const credentials = validateCredentials(input);
    if (currentSession) throw new HostPocBridgeError('SESSION_ALREADY_AUTHENTICATED', 409);
    if (loginInProgress) throw new HostPocBridgeError('LOGIN_IN_PROGRESS', 409);
    loginInProgress = true;
    try {
      const hostClient = await getClient();
      let hostLoginCompleted = false;
      try {
        const hostSession = await hostClient.login(credentials);
        hostLoginCompleted = true;
        if (disposed || client !== hostClient) throw new HostPocBridgeError('BRIDGE_CLOSED');
        const session = serializeSession(hostSession);
        currentSession = session;
        return session;
      } catch (error) {
        currentSession = null;
        if (hostLoginCompleted && client === hostClient) clearExpiredClient();
        if (disposed) throw new HostPocBridgeError('BRIDGE_CLOSED');
        reportError(error);
        if (error instanceof HostPocBridgeError) throw error;
        // The Host deliberately uses one generic 401 for unknown users, wrong
        // passwords, invalid device proof and unavailable/revoked devices.
        if (error?.status === 401) {
          throw new HostPocBridgeError('AUTHENTICATION_FAILED', 401);
        }
        if (error?.status === 400 && error?.code === 'INVALID_INPUT') {
          throw new HostPocBridgeError('INVALID_CREDENTIALS', 400);
        }
        if (error instanceof TypeError || error instanceof RangeError) {
          throw new HostPocBridgeError('INVALID_CREDENTIALS', 400);
        }
        throw new HostPocBridgeError('HOST_UNAVAILABLE', 503);
      }
    } finally {
      loginInProgress = false;
    }
  }

  async function getSession() {
    requireEnabled();
    if (!client || !currentSession) return null;
    try {
      currentSession = serializeSession(await client.getSession());
      return currentSession;
    } catch (error) {
      reportError(error);
      if (error?.status === 401 || error?.code === 'AUTHENTICATION_REQUIRED') {
        currentSession = null;
        try { client.close(); } catch {}
        client = null;
        clientPromise = null;
        return null;
      }
      throw new HostPocBridgeError('HOST_UNAVAILABLE');
    }
  }

  async function logout() {
    requireEnabled();
    if (loginInProgress) throw new HostPocBridgeError('LOGIN_IN_PROGRESS', 409);
    if (!client) {
      currentSession = null;
      return false;
    }
    const activeClient = client;
    currentSession = null;
    client = null;
    clientPromise = null;
    try {
      return await activeClient.logout();
    } catch (error) {
      reportError(error);
      throw new HostPocBridgeError('HOST_UNAVAILABLE');
    } finally {
      try { activeClient.close(); } catch {}
    }
  }


  function requireAuthenticatedClient() {
    requireEnabled();
    if (!client || !currentSession) throw new HostPocBridgeError('AUTHENTICATION_REQUIRED', 401);
    return client;
  }

  function clearExpiredClient() {
    const activeClient = client;
    currentSession = null;
    client = null;
    clientPromise = null;
    try { activeClient?.close(); } catch {}
  }

  function mapOperationError(error) {
    try { onError(error); } catch { /* Diagnostics must not change the renderer-facing result. */ }
    if (error?.status === 401 || error?.code === 'AUTHENTICATION_REQUIRED') {
      clearExpiredClient();
      return new HostPocBridgeError(
        error?.code === 'AUTHENTICATION_REQUIRED' ? 'AUTHENTICATION_REQUIRED' : 'AUTHENTICATION_FAILED',
        401,
      );
    }
    if (Number.isSafeInteger(error?.status) && error.status >= 400 && error.status <= 599
      && typeof error.code === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(error.code)) {
      return new HostPocBridgeError(error.code, error.status);
    }
    if (error instanceof TypeError || error instanceof RangeError) {
      return new HostPocBridgeError('INVALID_HOST_REQUEST', 400);
    }
    return new HostPocBridgeError('HOST_UNAVAILABLE', 503);
  }

  async function query(queryId, options) {
    const request = validateQueryRequest(queryId, options);
    const activeClient = requireAuthenticatedClient();
    try {
      const result = await activeClient.query(request.queryId, {
        criteria: request.criteria,
        page: request.page,
      });
      try {
        return validateHostQueryResponse(result, request);
      } catch {
        clearExpiredClient();
        throw new HostPocBridgeError('INVALID_HOST_QUERY_RESPONSE', 502);
      }
    } catch (error) {
      if (error instanceof HostPocBridgeError) throw error;
      throw mapOperationError(error);
    }
  }

  async function command(commandId, options) {
    const request = validateCommandRequest(commandId, options);
    const activeClient = requireAuthenticatedClient();
    try {
      const result = await activeClient.command(request.commandId, {
        idempotencyKey: request.idempotencyKey,
        payload: request.payload,
      });
      try {
        return validateHostCommandResponse(result, request.commandId);
      } catch {
        clearExpiredClient();
        throw new HostPocBridgeError('INVALID_HOST_COMMAND_RESPONSE', 502);
      }
    } catch (error) {
      if (error instanceof HostPocBridgeError) throw error;
      throw mapOperationError(error);
    }
  }

  function status() {
    return Object.freeze({
      enabled: config.enabled,
      configured: config.enabled && config.error === null,
      authenticated: Boolean(currentSession),
    });
  }

  ipcMain.handle('clinic-host-poc:status', async (event) => {
    requireTrusted(event);
    return status();
  });
  ipcMain.handle('clinic-host-poc:login', async (event, input) => {
    requireTrusted(event);
    return login(input);
  });
  ipcMain.handle('clinic-host-poc:session', async (event) => {
    requireTrusted(event);
    return getSession();
  });
  ipcMain.handle('clinic-host-poc:logout', async (event) => {
    requireTrusted(event);
    return logout();
  });
  ipcMain.handle('clinic-host-poc:query', async (event, queryId, options) => {
    requireTrusted(event);
    return query(queryId, options);
  });
  ipcMain.handle('clinic-host-poc:command', async (event, commandId, options) => {
    requireTrusted(event);
    return command(commandId, options);
  });

  return Object.freeze({
    dispose() {
      if (disposed) return;
      disposed = true;
      currentSession = null;
      closeClientQuietly(client);
      client = null;
      clientPromise = null;
    },
  });
}

module.exports = { HostPocBridgeError, registerHostPocIdentityBridge };
