'use strict';

const path = require('node:path');

const DEFAULT_HOST_URL = 'https://127.0.0.1:48321';
const OPERATION_ID_PATTERN = /^[a-z][a-z0-9_]*(?:\\.[a-z0-9_]+)*$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_OPERATION_BODY_BYTES = 24 * 1024;
const SESSION_FIELDS = [
  'sessionId',
  'userId',
  'deviceId',
  'username',
  'displayName',
  'isManager',
];

class HostPocBridgeError extends Error {
  constructor(code, status = null) {
    super('Host POC request failed: ' + code);
    this.name = 'HostPocBridgeError';
    this.code = code;
    if (Number.isSafeInteger(status)) this.status = status;
  }
}

function resolveConfiguration({ env = process.env, getUserDataPath, expectedHostUrl = DEFAULT_HOST_URL }) {
  if (env.DR_HOST_POC_ENABLED !== '1') {
    return { enabled: false, error: null, baseUrl: null, trustBundleFilePath: null, deviceIdentityFilePath: null };
  }

  try {
    // The expected origin is supplied only by trusted Main-process code. Production
    // keeps the fixed port; integration tests may bind a random loopback port.
    const expectedUrl = new URL(expectedHostUrl);
    if (expectedUrl.protocol !== 'https:'
      || expectedUrl.hostname !== '127.0.0.1'
      || !expectedUrl.port
      || (expectedUrl.pathname !== '' && expectedUrl.pathname !== '/')
      || expectedUrl.username
      || expectedUrl.password
      || expectedUrl.search
      || expectedUrl.hash) {
      throw new Error('Expected Host URL is outside the loopback-only POC boundary.');
    }

    const baseUrl = new URL(env.DR_HOST_POC_URL || expectedUrl.origin);
    if (baseUrl.protocol !== 'https:'
      || baseUrl.hostname !== '127.0.0.1'
      || baseUrl.origin !== expectedUrl.origin
      || (baseUrl.pathname !== '' && baseUrl.pathname !== '/')
      || baseUrl.username
      || baseUrl.password
      || baseUrl.search
      || baseUrl.hash) {
      throw new Error('Host URL does not match the trusted loopback Host origin.');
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

  const session = {};
  for (const field of SESSION_FIELDS) session[field] = value[field];
  return Object.freeze(session);
}

function validateCredentials(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).sort().join(',') !== 'password,username'
    || typeof input.username !== 'string'
    || input.username.trim().length < 2
    || input.username.length > 120
    || typeof input.password !== 'string'
    || input.password.length < 1
    || input.password.length > 1024) {
    throw new HostPocBridgeError('INVALID_CREDENTIALS');
  }
  return { username: input.username, password: input.password };
}


function validateOperationId(value, field) {
  if (typeof value !== 'string' || value.length < 3 || value.length > 160
    || !OPERATION_ID_PATTERN.test(value)) {
    throw new HostPocBridgeError('INVALID_' + field.toUpperCase());
  }
  return value;
}

function cloneJsonObject(value, errorCode) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new HostPocBridgeError(errorCode);
  }

  const seen = new Set();
  let nodes = 0;
  function inspect(item, depth) {
    nodes += 1;
    if (nodes > 4096 || depth > 16) throw new HostPocBridgeError(errorCode);
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return;
    if (typeof item === 'number') {
      if (!Number.isFinite(item)) throw new HostPocBridgeError(errorCode);
      return;
    }
    if (typeof item !== 'object' || seen.has(item)) throw new HostPocBridgeError(errorCode);
    seen.add(item);
    if (Array.isArray(item)) {
      for (const child of item) inspect(child, depth + 1);
    } else {
      const prototype = Object.getPrototypeOf(item);
      if (prototype !== Object.prototype && prototype !== null) throw new HostPocBridgeError(errorCode);
      for (const key of Reflect.ownKeys(item)) {
        if (typeof key !== 'string') throw new HostPocBridgeError(errorCode);
        const descriptor = Object.getOwnPropertyDescriptor(item, key);
        if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
          throw new HostPocBridgeError(errorCode);
        }
        inspect(descriptor.value, depth + 1);
      }
    }
    seen.delete(item);
  }

  try {
    inspect(value, 0);
    const encoded = JSON.stringify(value);
    if (typeof encoded !== 'string' || Buffer.byteLength(encoded, 'utf8') > MAX_OPERATION_BODY_BYTES) {
      throw new HostPocBridgeError('HOST_REQUEST_TOO_LARGE');
    }
    return JSON.parse(encoded);
  } catch (error) {
    if (error instanceof HostPocBridgeError) throw error;
    throw new HostPocBridgeError(errorCode);
  }
}

function validateQueryRequest(queryId, options = {}) {
  const id = validateOperationId(queryId, 'query_id');
  if (!options || typeof options !== 'object' || Array.isArray(options)
    || (Object.getPrototypeOf(options) !== Object.prototype && Object.getPrototypeOf(options) !== null)
    || Object.keys(options).some((key) => !['criteria', 'page'].includes(key))) {
    throw new HostPocBridgeError('INVALID_QUERY_REQUEST');
  }
  const criteria = cloneJsonObject(options.criteria === undefined ? {} : options.criteria, 'INVALID_QUERY_CRITERIA');
  const page = cloneJsonObject(options.page === undefined ? {} : options.page, 'INVALID_QUERY_PAGE');
  if (Object.keys(page).some((key) => !['limit', 'cursor'].includes(key))
    || (page.limit !== undefined && (!Number.isSafeInteger(page.limit) || page.limit < 1 || page.limit > 100))
    || (page.cursor !== undefined && (typeof page.cursor !== 'string' || page.cursor.length < 1 || page.cursor.length > 1024))) {
    throw new HostPocBridgeError('INVALID_QUERY_PAGE');
  }
  if (Buffer.byteLength(JSON.stringify({ version: 1, criteria, page }), 'utf8') > MAX_OPERATION_BODY_BYTES) {
    throw new HostPocBridgeError('HOST_REQUEST_TOO_LARGE');
  }
  return Object.freeze({ queryId: id, criteria, page });
}

function validateCommandRequest(commandId, options) {
  const id = validateOperationId(commandId, 'command_id');
  if (!options || typeof options !== 'object' || Array.isArray(options)
    || (Object.getPrototypeOf(options) !== Object.prototype && Object.getPrototypeOf(options) !== null)
    || Object.keys(options).some((key) => !['idempotencyKey', 'payload'].includes(key))
    || typeof options.idempotencyKey !== 'string' || !UUID_PATTERN.test(options.idempotencyKey)) {
    throw new HostPocBridgeError('INVALID_COMMAND_REQUEST');
  }
  const payload = cloneJsonObject(options.payload === undefined ? {} : options.payload, 'INVALID_COMMAND_PAYLOAD');
  if (Buffer.byteLength(JSON.stringify({ version: 1, idempotencyKey: options.idempotencyKey, payload }), 'utf8')
    > MAX_OPERATION_BODY_BYTES) {
    throw new HostPocBridgeError('HOST_REQUEST_TOO_LARGE');
  }
  return Object.freeze({ commandId: id, idempotencyKey: options.idempotencyKey, payload });
}

function registerHostPocIdentityBridge({
  ipcMain,
  isTrustedSender,
  env = process.env,
  getUserDataPath,
  loadClient,
  expectedHostUrl = DEFAULT_HOST_URL,
  onError = () => {},
} = {}) {
  if (!ipcMain || typeof ipcMain.handle !== 'function') throw new TypeError('Electron ipcMain.handle is required.');
  if (typeof isTrustedSender !== 'function') throw new TypeError('A trusted-renderer predicate is required.');
  if (loadClient !== undefined && typeof loadClient !== 'function') throw new TypeError('loadClient must be a function.');

  const config = resolveConfiguration({ env, getUserDataPath, expectedHostUrl });
  let client = null;
  let clientPromise = null;
  let currentSession = null;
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
        try { createdClient?.close(); } catch {}
        throw new HostPocBridgeError('BRIDGE_CLOSED');
      }
      client = createdClient;
      if (!client || typeof client.login !== 'function'
        || typeof client.getSession !== 'function'
        || typeof client.logout !== 'function'
        || typeof client.query !== 'function'
        || typeof client.command !== 'function'
        || typeof client.close !== 'function') {
        throw new HostPocBridgeError('INVALID_HOST_CLIENT');
      }
      return client;
    } catch (error) {
      clientPromise = null;
      client = null;
      onError(error);
      if (error instanceof HostPocBridgeError) throw error;
      throw new HostPocBridgeError('HOST_UNAVAILABLE');
    }
  }

  async function login(input) {
    requireEnabled();
    const credentials = validateCredentials(input);
    const hostClient = await getClient();
    try {
      const session = serializeSession(await hostClient.login(credentials));
      currentSession = session;
      return session;
    } catch (error) {
      currentSession = null;
      onError(error);
      if (error instanceof HostPocBridgeError) throw error;
      throw new HostPocBridgeError(error?.code === 'AUTHENTICATION_REQUIRED' ? 'AUTHENTICATION_REQUIRED' : 'HOST_UNAVAILABLE');
    }
  }

  async function getSession() {
    requireEnabled();
    if (!client || !currentSession) return null;
    try {
      currentSession = serializeSession(await client.getSession());
      return currentSession;
    } catch (error) {
      onError(error);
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
      onError(error);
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
      if (!result || typeof result !== 'object' || Array.isArray(result)
        || result.version !== 1 || result.queryId !== request.queryId
        || !Array.isArray(result.items) || !result.page || typeof result.page !== 'object'
        || Array.isArray(result.page)) {
        throw new HostPocBridgeError('INVALID_HOST_QUERY_RESPONSE', 502);
      }
      return result;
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
      if (!result || typeof result !== 'object' || Array.isArray(result)
        || result.version !== 1 || result.commandId !== request.commandId
        || !Object.hasOwn(result, 'result')) {
        throw new HostPocBridgeError('INVALID_HOST_COMMAND_RESPONSE', 502);
      }
      return result;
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
      try { client?.close(); } catch {}
      client = null;
      clientPromise = null;
    },
  });
}

module.exports = { HostPocBridgeError, registerHostPocIdentityBridge };
