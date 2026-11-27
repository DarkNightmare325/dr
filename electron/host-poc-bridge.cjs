'use strict';

const path = require('node:path');

const DEFAULT_HOST_URL = 'https://127.0.0.1:48321';
const SESSION_FIELDS = [
  'sessionId',
  'userId',
  'deviceId',
  'username',
  'displayName',
  'isManager',
];

class HostPocBridgeError extends Error {
  constructor(code) {
    super('Host POC request failed: ' + code);
    this.name = 'HostPocBridgeError';
    this.code = code;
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
