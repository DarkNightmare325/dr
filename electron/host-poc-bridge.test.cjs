'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { registerHostPocIdentityBridge, HostPocBridgeError } = require('./host-poc-bridge.cjs');

function createIpcHarness() {
  const handlers = new Map();
  return {
    handlers,
    handle(channel, handler) {
      if (handlers.has(channel)) throw new Error('Duplicate IPC handler: ' + channel);
      handlers.set(channel, handler);
    },
    invoke(channel, event, ...args) {
      const handler = handlers.get(channel);
      if (!handler) throw new Error('No handler registered for ' + channel);
      return handler(event, ...args);
    },
  };
}

const trustedEvent = Object.freeze({ sender: 'main-renderer' });
const untrustedEvent = Object.freeze({ sender: 'other-renderer' });
const safeSession = Object.freeze({
  sessionId: 'session-id',
  userId: 'user-id',
  deviceId: 'device-id',
  username: 'manager',
  displayName: 'Clinic Manager',
  isManager: true,
  effectivePermissions: Object.freeze({
    mode: 'manager',
    permissionIds: Object.freeze([]),
    grantSetVersion: null,
    resourceScopeSetVersion: null,
  }),
});

function makeBridge({ enabled = true, env = {}, isTrustedSender = () => true, loadClient, expectedHostUrl, onError } = {}) {
  const ipcMain = createIpcHarness();
  const bridge = registerHostPocIdentityBridge({
    ipcMain,
    isTrustedSender,
    env: {
      DR_HOST_POC_ENABLED: enabled ? '1' : '0',
      ...env,
    },
    getUserDataPath: () => path.resolve('test-user-data'),
    loadClient,
    expectedHostUrl,
    onError,
  });
  return { ipcMain, bridge };
}

test('Host POC bridge is disabled by default and fails closed', async () => {
  let loaded = 0;
  const { ipcMain, bridge } = makeBridge({
    enabled: false,
    loadClient: async () => { loaded += 1; throw new Error('must not load'); },
  });
  try {
    assert.deepEqual(await ipcMain.invoke('clinic-host-poc:status', trustedEvent), {
      enabled: false,
      configured: false,
      authenticated: false,
    });
    await assert.rejects(
      () => ipcMain.invoke('clinic-host-poc:login', trustedEvent, { username: 'manager', password: 'secret' }),
      (error) => error instanceof HostPocBridgeError && error.code === 'HOST_POC_DISABLED',
    );
    assert.equal(loaded, 0);
  } finally {
    bridge.dispose();
  }
});

test('Host POC IPC rejects an untrusted renderer before any Client work', async () => {
  let loaded = 0;
  const { ipcMain, bridge } = makeBridge({
    isTrustedSender: () => false,
    loadClient: async () => { loaded += 1; return {}; },
  });
  try {
    await assert.rejects(
      () => ipcMain.invoke('clinic-host-poc:login', untrustedEvent, { username: 'manager', password: 'secret' }),
      (error) => error instanceof HostPocBridgeError && error.code === 'UNTRUSTED_RENDERER',
    );
    assert.equal(loaded, 0);
  } finally {
    bridge.dispose();
  }
});

test('Host POC configuration cannot target LAN, plain HTTP or another port', async () => {
  for (const baseUrl of [
    'http://127.0.0.1:48321',
    'https://192.168.1.10:48321',
    'https://example.com:48321',
    'https://127.0.0.1:5432',
    'https://127.0.0.1:48321/api',
  ]) {
    const { ipcMain, bridge } = makeBridge({
      expectedHostUrl: 'https://127.0.0.1:48321',
      env: {
        DR_HOST_POC_URL: baseUrl,
        DR_HOST_POC_ALLOW_REMOTE: '0',
      },
    });
    try {
      assert.deepEqual(await ipcMain.invoke('clinic-host-poc:status', trustedEvent), {
        enabled: true,
        configured: false,
        authenticated: false,
      });
      await assert.rejects(
        () => ipcMain.invoke('clinic-host-poc:login', trustedEvent, { username: 'manager', password: 'secret' }),
        (error) => error instanceof HostPocBridgeError && error.code === 'HOST_POC_CONFIGURATION_INVALID',
      );
    } finally {
      bridge.dispose();
    }
  }
});

test('Host POC test origin override accepts only its exact trusted loopback HTTPS origin', async () => {
  const expectedHostUrl = 'https://127.0.0.1:49213';
  const accepted = makeBridge({
    expectedHostUrl,
    env: { DR_HOST_POC_URL: expectedHostUrl },
  });
  try {
    assert.deepEqual(await accepted.ipcMain.invoke('clinic-host-poc:status', trustedEvent), {
      enabled: true,
      configured: true,
      authenticated: false,
    });
  } finally {
    accepted.bridge.dispose();
  }

  const mismatched = makeBridge({
    expectedHostUrl,
    env: { DR_HOST_POC_URL: 'https://127.0.0.1:49214' },
  });
  try {
    assert.deepEqual(await mismatched.ipcMain.invoke('clinic-host-poc:status', trustedEvent), {
      enabled: true,
      configured: false,
      authenticated: false,
    });
  } finally {
    mismatched.bridge.dispose();
  }

  for (const invalidExpectedHostUrl of [
    'http://127.0.0.1:49213',
    'https://192.168.1.10:49213',
    'https://example.com:49213',
  ]) {
    const invalid = makeBridge({
      expectedHostUrl: invalidExpectedHostUrl,
      env: { DR_HOST_POC_URL: invalidExpectedHostUrl },
    });
    try {
      assert.deepEqual(await invalid.ipcMain.invoke('clinic-host-poc:status', trustedEvent), {
        enabled: true,
        configured: false,
        authenticated: false,
      });
    } finally {
      invalid.bridge.dispose();
    }
  }
});

test('Host POC permits a LAN Host only with explicit opt-in and pinned trust material configuration', async () => {
  const valid = makeBridge({
    env: {
      DR_HOST_POC_URL: 'https://clinic-host.lan:48321',
      DR_HOST_POC_ALLOW_REMOTE: '1',
      DR_HOST_POC_TRUST_BUNDLE_FILE: path.resolve('trusted-host/host-trust.json'),
      DR_HOST_POC_DEVICE_IDENTITY_FILE: path.resolve('trusted-device/device-identity.json'),
    },
  });
  try {
    assert.deepEqual(await valid.ipcMain.invoke('clinic-host-poc:status', trustedEvent), {
      enabled: true,
      configured: true,
      authenticated: false,
    });
  } finally {
    valid.bridge.dispose();
  }

  for (const env of [
    {
      DR_HOST_POC_URL: 'https://clinic-host.lan:48321',
      DR_HOST_POC_TRUST_BUNDLE_FILE: path.resolve('trusted-host/host-trust.json'),
    },
    {
      DR_HOST_POC_URL: 'http://clinic-host.lan:48321',
      DR_HOST_POC_ALLOW_REMOTE: '1',
    },
    {
      DR_HOST_POC_URL: 'https://clinic-host.lan:48321/path',
      DR_HOST_POC_ALLOW_REMOTE: '1',
    },
    {
      DR_HOST_POC_URL: 'https://clinic-host.lan:48321',
      DR_HOST_POC_ALLOW_REMOTE: 'true',
    },
  ]) {
    const invalid = makeBridge({ env });
    try {
      assert.deepEqual(await invalid.ipcMain.invoke('clinic-host-poc:status', trustedEvent), {
        enabled: true,
        configured: false,
        authenticated: false,
      });
    } finally {
      invalid.bridge.dispose();
    }
  }
});

test('Host POC keeps a remote origin exact when Main supplies an expected Host URL', async () => {
  const valid = makeBridge({
    expectedHostUrl: 'https://clinic-host.lan:48321',
    env: {
      DR_HOST_POC_URL: 'https://clinic-host.lan:48321',
      DR_HOST_POC_ALLOW_REMOTE: '1',
    },
  });
  try {
    assert.deepEqual(await valid.ipcMain.invoke('clinic-host-poc:status', trustedEvent), {
      enabled: true,
      configured: true,
      authenticated: false,
    });
  } finally {
    valid.bridge.dispose();
  }

  const mismatch = makeBridge({
    expectedHostUrl: 'https://clinic-host.lan:48321',
    env: {
      DR_HOST_POC_URL: 'https://other-host.lan:48321',
      DR_HOST_POC_ALLOW_REMOTE: '1',
    },
  });
  try {
    assert.deepEqual(await mismatch.ipcMain.invoke('clinic-host-poc:status', trustedEvent), {
      enabled: true,
      configured: false,
      authenticated: false,
    });
  } finally {
    mismatch.bridge.dispose();
  }
});

test('Host POC passes an explicitly configured LAN origin to the pinned Client factory', async () => {
  let factoryOptions;
  const fakeClient = {
    async login() { return safeSession; },
    async getSession() { return safeSession; },
    async query() { return { version: 1, queryId: 'patient.directory.search', requestId: 'd9428888-1223-4b93-8b85-3e9e6a71caa8', items: [], page: { limit: 50, nextCursor: null } }; },
    async command(commandId) { return { version: 1, commandId, result: {} }; },
    async logout() { return true; },
    close() {},
  };
  const { ipcMain, bridge } = makeBridge({
    env: {
      DR_HOST_POC_URL: 'https://clinic-host.lan:48321',
      DR_HOST_POC_ALLOW_REMOTE: '1',
      DR_HOST_POC_TRUST_BUNDLE_FILE: path.resolve('trusted-host/host-trust.json'),
    },
    loadClient: async (options) => { factoryOptions = options; return fakeClient; },
  });
  try {
    const session = await ipcMain.invoke('clinic-host-poc:login', trustedEvent, {
      username: 'manager',
      password: 'secret',
    });
    assert.deepEqual(session, safeSession);
    assert.equal(factoryOptions.baseUrl, 'https://clinic-host.lan:48321');
    assert.equal(factoryOptions.trustBundleFilePath, path.resolve('trusted-host/host-trust.json'));
  } finally {
    bridge.dispose();
  }
});

test('Host POC passes only trusted local configuration into a DPAPI-backed Client factory', async () => {
  let factoryOptions;
  let closed = 0;
  let logoutCalls = 0;
  const fakeClient = {
    async login(credentials) {
      assert.deepEqual(credentials, { username: 'manager', password: 'secret' });
      return { ...safeSession, accessToken: 'must-never-cross-ipc' };
    },
    async getSession() { return safeSession; },
    async query() { return { version: 1, queryId: 'patient.directory.list', items: [], page: { limit: 50, nextCursor: null } }; },
    async command(commandId) { return { version: 1, commandId, result: {} }; },
    async logout() { logoutCalls += 1; return true; },
    close() { closed += 1; },
  };
  const { ipcMain, bridge } = makeBridge({
    loadClient: async (options) => { factoryOptions = options; return fakeClient; },
    env: {
      DR_HOST_POC_URL: 'https://127.0.0.1:48321',
      DR_HOST_POC_TRUST_BUNDLE_FILE: path.resolve('trusted-host/host-trust.json'),
      DR_HOST_POC_DEVICE_IDENTITY_FILE: path.resolve('trusted-device/device-identity.json'),
    },
  });
  try {
    assert.deepEqual(await ipcMain.invoke('clinic-host-poc:status', trustedEvent), {
      enabled: true,
      configured: true,
      authenticated: false,
    });
    assert.equal(await ipcMain.invoke('clinic-host-poc:session', trustedEvent), null);
    const session = await ipcMain.invoke('clinic-host-poc:login', trustedEvent, {
      username: 'manager',
      password: 'secret',
    });
    assert.deepEqual(session, safeSession);
    assert.equal(Object.hasOwn(session, 'accessToken'), false);
    assert.equal(JSON.stringify(session).includes('must-never-cross-ipc'), false);
    assert.equal(factoryOptions.baseUrl, 'https://127.0.0.1:48321');
    assert.equal(factoryOptions.trustBundleFilePath, path.resolve('trusted-host/host-trust.json'));
    assert.equal(factoryOptions.deviceIdentityFilePath, path.resolve('trusted-device/device-identity.json'));
    assert.deepEqual(await ipcMain.invoke('clinic-host-poc:session', trustedEvent), safeSession);
    assert.equal(await ipcMain.invoke('clinic-host-poc:logout', trustedEvent), true);
    assert.equal(logoutCalls, 1);
    assert.equal(closed, 1);
    assert.deepEqual(await ipcMain.invoke('clinic-host-poc:status', trustedEvent), {
      enabled: true,
      configured: true,
      authenticated: false,
    });
  } finally {
    bridge.dispose();
  }
});


test('Host POC bridge exposes only authenticated, permission-bound Host queries and commands', async () => {
  const queryResponse = {
    version: 1,
    queryId: 'patient.directory.list',
    requestId: 'a0d4c22a-4f3d-4c86-a4a6-31f25d4890a1',
    items: [{ fileNumber: 1, firstName: 'Test' }],
    page: { limit: 10, nextCursor: null },
  };
  const commandResponse = {
    version: 1,
    commandId: 'patient.profile.create',
    result: { entityId: 'c1f6c2d4-0b0c-4b35-9b6a-50849cf8af16' },
  };
  const calls = [];
  let closeCount = 0;
  let loginCalls = 0;
  const fakeClient = {
    async login() { loginCalls += 1; return { ...safeSession, accessToken: 'main-process-only-token' }; },
    async getSession() { return safeSession; },
    async query(queryId, options) {
      calls.push({ kind: 'query', queryId, options });
      return queryResponse;
    },
    async command(commandId, options) {
      calls.push({ kind: 'command', commandId, options });
      return commandResponse;
    },
    async logout() { return true; },
    close() { closeCount += 1; },
  };
  const { ipcMain, bridge } = makeBridge({ loadClient: async () => fakeClient });
  try {
    await assert.rejects(
      () => ipcMain.invoke('clinic-host-poc:query', trustedEvent, 'patient.directory.list', {}),
      (error) => error instanceof HostPocBridgeError && error.code === 'AUTHENTICATION_REQUIRED',
    );
    await ipcMain.invoke('clinic-host-poc:login', trustedEvent, { username: 'manager', password: 'secret' });
    await assert.rejects(
      () => ipcMain.invoke('clinic-host-poc:login', trustedEvent, { username: 'another-manager', password: 'secret' }),
      (error) => error instanceof HostPocBridgeError && error.code === 'SESSION_ALREADY_AUTHENTICATED',
    );
    assert.equal(loginCalls, 1);

    const queryResult = await ipcMain.invoke(
      'clinic-host-poc:query',
      trustedEvent,
      'patient.directory.list',
      { criteria: { search: 'Test', testValues: ['one', 'two'] }, page: { limit: 10 } },
    );
    assert.deepEqual(queryResult, queryResponse);
    assert.deepEqual(calls[0], {
      kind: 'query',
      queryId: 'patient.directory.list',
      options: { criteria: { search: 'Test', testValues: ['one', 'two'] }, page: { limit: 10 } },
    });

    const idempotencyKey = '1ca64bcb-8b14-44b3-b59f-f33b9fc10de2';
    const commandResult = await ipcMain.invoke(
      'clinic-host-poc:command',
      trustedEvent,
      'patient.profile.create',
      { idempotencyKey, payload: { firstName: 'Test', lastName: 'Patient' } },
    );
    assert.deepEqual(commandResult, commandResponse);
    assert.deepEqual(calls[1], {
      kind: 'command',
      commandId: 'patient.profile.create',
      options: {
        idempotencyKey,
        payload: { firstName: 'Test', lastName: 'Patient' },
      },
    });
    assert.equal(JSON.stringify(queryResult).includes('main-process-only-token'), false);
    assert.equal(JSON.stringify(commandResult).includes('main-process-only-token'), false);
  } finally {
    bridge.dispose();
  }
  assert.equal(closeCount, 1);
});

test('Host POC login maps rejected credentials distinctly and permits a clean retry', async () => {
  for (const failure of [
    { status: 401, code: 'AUTHENTICATION_FAILED' },
    { status: 401, code: 'DEVICE_UNAVAILABLE' },
  ]) {
    let calls = 0;
    let closeCount = 0;
    const fakeClient = {
      async login() {
        calls += 1;
        if (calls === 1) throw Object.assign(new Error('private upstream details'), failure);
        return safeSession;
      },
      async getSession() { return safeSession; },
      async query() { throw new Error('not expected'); },
      async command() { throw new Error('not expected'); },
      async logout() { return true; },
      close() { closeCount += 1; },
    };
    const { ipcMain, bridge } = makeBridge({
      loadClient: async () => fakeClient,
      onError: () => { throw new Error('diagnostic callback must not replace the authentication result'); },
    });
    try {
      await assert.rejects(
        () => ipcMain.invoke('clinic-host-poc:login', trustedEvent, { username: 'manager', password: 'wrong-password' }),
        (error) => error instanceof HostPocBridgeError
          && error.code === 'AUTHENTICATION_FAILED'
          && error.status === 401
          && !error.message.includes('private upstream details'),
      );
      assert.deepEqual(await ipcMain.invoke('clinic-host-poc:status', trustedEvent), {
        enabled: true, configured: true, authenticated: false,
      });
      assert.deepEqual(await ipcMain.invoke('clinic-host-poc:login', trustedEvent, {
        username: 'manager', password: 'correct-password',
      }), safeSession);
      assert.equal(calls, 2);
    } finally {
      bridge.dispose();
    }
    assert.equal(closeCount, 1);
  }
});

test('Host POC login keeps infrastructure failures separate from invalid credentials', async () => {
  let closeCount = 0;
  const fakeClient = {
    async login() { throw new Error('upstream unavailable'); },
    async getSession() { return safeSession; },
    async query() { throw new Error('not expected'); },
    async command() { throw new Error('not expected'); },
    async logout() { return true; },
    close() { closeCount += 1; },
  };
  const { ipcMain, bridge } = makeBridge({ loadClient: async () => fakeClient });
  try {
    await assert.rejects(
      () => ipcMain.invoke('clinic-host-poc:login', trustedEvent, { username: 'manager', password: 'secret' }),
      (error) => error instanceof HostPocBridgeError
        && error.code === 'HOST_UNAVAILABLE'
        && error.status === 503,
    );
    assert.deepEqual(await ipcMain.invoke('clinic-host-poc:status', trustedEvent), {
      enabled: true, configured: true, authenticated: false,
    });
  } finally {
    bridge.dispose();
  }
  assert.equal(closeCount, 1);
});

test('Host POC bridge validates complete Query and Command response envelopes and clears a malformed session', async () => {
  for (const malformedKind of ['query', 'command']) {
    let closeCount = 0;
    const fakeClient = {
      async login() { return safeSession; },
      async getSession() { return safeSession; },
      async query(queryId, options) {
        return {
          version: 1,
          queryId,
          requestId: malformedKind === 'query' ? 'not-a-uuid' : 'a0d4c22a-4f3d-4c86-a4a6-31f25d4890a1',
          items: [],
          page: { limit: options.page.limit ?? 50, nextCursor: null },
        };
      },
      async command(commandId) {
        return {
          version: 1,
          commandId,
          result: malformedKind === 'command' ? [] : { entityId: 'c1f6c2d4-0b0c-4b35-9b6a-50849cf8af16' },
        };
      },
      async logout() { return true; },
      close() { closeCount += 1; },
    };
    const { ipcMain, bridge } = makeBridge({ loadClient: async () => fakeClient });
    try {
      await ipcMain.invoke('clinic-host-poc:login', trustedEvent, { username: 'manager', password: 'secret' });
      if (malformedKind === 'query') {
        await assert.rejects(
          () => ipcMain.invoke('clinic-host-poc:query', trustedEvent, 'patient.directory.list', { page: { limit: 10 } }),
          (error) => error instanceof HostPocBridgeError && error.code === 'INVALID_HOST_QUERY_RESPONSE' && error.status === 502,
        );
      } else {
        await assert.rejects(
          () => ipcMain.invoke('clinic-host-poc:command', trustedEvent, 'patient.profile.create', {
            idempotencyKey: '1ca64bcb-8b14-44b3-b59f-f33b9fc10de2',
            payload: {},
          }),
          (error) => error instanceof HostPocBridgeError && error.code === 'INVALID_HOST_COMMAND_RESPONSE' && error.status === 502,
        );
      }
      assert.equal(closeCount, 1);
      assert.deepEqual(await ipcMain.invoke('clinic-host-poc:status', trustedEvent), {
        enabled: true, configured: true, authenticated: false,
      });
      await assert.rejects(
        () => ipcMain.invoke('clinic-host-poc:query', trustedEvent, 'patient.directory.list', {}),
        (error) => error instanceof HostPocBridgeError && error.code === 'AUTHENTICATION_REQUIRED',
      );
    } finally {
      bridge.dispose();
    }
    assert.equal(closeCount, 1);
  }
});

test('Host POC bridge serializes login, blocks account switching and closes an in-flight login on disposal', async () => {
  let resolveLogin;
  let loginCalls = 0;
  let closeCount = 0;
  const fakeClient = {
    login() {
      loginCalls += 1;
      return new Promise((resolve) => { resolveLogin = resolve; });
    },
    async getSession() { return safeSession; },
    async query() { throw new Error('not expected'); },
    async command() { throw new Error('not expected'); },
    async logout() { return true; },
    close() { closeCount += 1; },
  };
  const { ipcMain, bridge } = makeBridge({ loadClient: async () => fakeClient });
  const pendingLogin = ipcMain.invoke('clinic-host-poc:login', trustedEvent, { username: 'manager', password: 'secret' });
  try {
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(loginCalls, 1);
    await assert.rejects(
      () => ipcMain.invoke('clinic-host-poc:login', trustedEvent, { username: 'another-manager', password: 'secret' }),
      (error) => error instanceof HostPocBridgeError && error.code === 'LOGIN_IN_PROGRESS',
    );
    await assert.rejects(
      () => ipcMain.invoke('clinic-host-poc:logout', trustedEvent),
      (error) => error instanceof HostPocBridgeError && error.code === 'LOGIN_IN_PROGRESS',
    );
    bridge.dispose();
    assert.equal(closeCount, 1);
    resolveLogin(safeSession);
    await assert.rejects(
      () => pendingLogin,
      (error) => error instanceof HostPocBridgeError && error.code === 'BRIDGE_CLOSED',
    );
    assert.equal(closeCount, 1);
  } finally {
    bridge.dispose();
    if (resolveLogin) resolveLogin(safeSession);
  }
});

test('Host POC bridge preserves a valid explicit permission snapshot for ordinary users', async () => {
  const employeeSession = {
    ...safeSession,
    username: 'reception',
    displayName: 'Reception',
    isManager: false,
    effectivePermissions: {
      mode: 'explicit',
      permissionIds: ['appointment.schedule.view', 'patient.directory.search'],
      grantSetVersion: '12',
      resourceScopeSetVersion: '8',
    },
  };
  const fakeClient = {
    async login() { return employeeSession; },
    async getSession() { return employeeSession; },
    async query() { return { version: 1, queryId: 'patient.directory.search', requestId: 'd9428888-1223-4b93-8b85-3e9e6a71caa8', items: [], page: { limit: 50, nextCursor: null } }; },
    async command(commandId) { return { version: 1, commandId, result: {} }; },
    async logout() { return true; },
    close() {},
  };
  const { ipcMain, bridge } = makeBridge({ loadClient: async () => fakeClient });
  try {
    const session = await ipcMain.invoke('clinic-host-poc:login', trustedEvent, {
      username: 'reception',
      password: 'secret',
    });
    assert.deepEqual(session, employeeSession);
    assert.equal(Object.isFrozen(session.effectivePermissions), true);
    assert.equal(Object.isFrozen(session.effectivePermissions.permissionIds), true);
  } finally {
    bridge.dispose();
  }
});

test('Host POC bridge rejects inconsistent or malformed effective-permission snapshots', async () => {
  const malformedSession = {
    ...safeSession,
    effectivePermissions: {
      mode: 'explicit',
      permissionIds: ['patient.directory.search', 'patient.directory.search'],
      grantSetVersion: '1',
      resourceScopeSetVersion: '2',
    },
  };
  let closeCount = 0;
  const fakeClient = {
    async login() { return malformedSession; },
    async getSession() { return malformedSession; },
    async query() { throw new Error('Must not query without a validated session'); },
    async command() { throw new Error('Must not command without a validated session'); },
    async logout() { return true; },
    close() { closeCount += 1; },
  };
  const { ipcMain, bridge } = makeBridge({ loadClient: async () => fakeClient });
  try {
    await assert.rejects(
      () => ipcMain.invoke('clinic-host-poc:login', trustedEvent, { username: 'manager', password: 'secret' }),
      (error) => error instanceof HostPocBridgeError && error.code === 'INVALID_HOST_SESSION',
    );
    assert.deepEqual(await ipcMain.invoke('clinic-host-poc:status', trustedEvent), {
      enabled: true,
      configured: true,
      authenticated: false,
    });
  } finally {
    bridge.dispose();
  }
  assert.equal(closeCount, 1);
});

test('Host POC query and command IPC reject forged fields, malformed envelopes and untrusted senders', async () => {
  let queryCalls = 0;
  let commandCalls = 0;
  let loaded = 0;
  const fakeClient = {
    async login() { return safeSession; },
    async getSession() { return safeSession; },
    async query() { queryCalls += 1; return { version: 1, queryId: 'patient.directory.list', items: [], page: { limit: 50, nextCursor: null } }; },
    async command(commandId) { commandCalls += 1; return { version: 1, commandId, result: {} }; },
    async logout() { return true; },
    close() {},
  };
  const { ipcMain, bridge } = makeBridge({
    isTrustedSender: (event) => event?.sender === trustedEvent.sender,
    loadClient: async () => { loaded += 1; return fakeClient; },
  });
  try {
    await assert.rejects(
      () => ipcMain.invoke('clinic-host-poc:query', untrustedEvent, 'patient.directory.list', {}),
      (error) => error instanceof HostPocBridgeError && error.code === 'UNTRUSTED_RENDERER',
    );
    await assert.rejects(
      () => ipcMain.invoke('clinic-host-poc:command', untrustedEvent, 'patient.profile.create', {
        idempotencyKey: '1ca64bcb-8b14-44b3-b59f-f33b9fc10de2',
        payload: {},
      }),
      (error) => error instanceof HostPocBridgeError && error.code === 'UNTRUSTED_RENDERER',
    );
    assert.equal(loaded, 0);
    await ipcMain.invoke('clinic-host-poc:login', trustedEvent, { username: 'manager', password: 'secret' });

    let arrayGetterCalls = 0;
    const accessorArray = [];
    Object.defineProperty(accessorArray, '0', {
      enumerable: true,
      get() { arrayGetterCalls += 1; return 'must-not-run'; },
    });
    accessorArray.length = 1;
    const sparseArray = new Array(1);
    const extendedArray = ['value'];
    extendedArray.extra = 'not-json-array-data';
    const symbolArray = ['value'];
    symbolArray[Symbol('hidden')] = 'not-json-array-data';
    const accessorOptions = {};
    Object.defineProperty(accessorOptions, 'criteria', {
      enumerable: true,
      get() { arrayGetterCalls += 1; return {}; },
    });
    const invalidQueries = [
      ['Patient.directory.list', {}],
      ['patient.directory.list', { deviceId: 'forged' }],
      ['patient.directory.list', { criteria: [], page: {} }],
      ['patient.directory.list', { criteria: {}, page: { limit: 101 } }],
      ['patient.directory.list', { criteria: {}, page: { offset: 1 } }],
      ['patient.directory.list', { criteria: { nested: accessorArray } }],
      ['patient.directory.list', { criteria: { nested: sparseArray } }],
      ['patient.directory.list', { criteria: { nested: extendedArray } }],
      ['patient.directory.list', { criteria: { nested: symbolArray } }],
      ['patient.directory.list', accessorOptions],
      ['patient.directory.list', { criteria: {}, page: { cursor: 'not a canonical cursor' } }],
    ];
    for (const [queryId, options] of invalidQueries) {
      await assert.rejects(
        () => ipcMain.invoke('clinic-host-poc:query', trustedEvent, queryId, options),
        (error) => error instanceof HostPocBridgeError,
      );
    }

    const invalidCommands = [
      ['Patient.profile.create', { idempotencyKey: '1ca64bcb-8b14-44b3-b59f-f33b9fc10de2', payload: {} }],
      ['patient.profile.create', { idempotencyKey: 'not-a-uuid', payload: {} }],
      ['patient.profile.create', { idempotencyKey: '1ca64bcb-8b14-44b3-b59f-f33b9fc10de2', payload: [], permissionId: 'forged' }],
      ['patient.profile.create', { idempotencyKey: '1ca64bcb-8b14-44b3-b59f-f33b9fc10de2', payload: { nested: undefined } }],
      ['patient.profile.create', { idempotencyKey: '1ca64bcb-8b14-44b3-b59f-f33b9fc10de2', payload: { nested: accessorArray } }],
      ['patient.profile.create', { idempotencyKey: '1ca64bcb-8b14-44b3-b59f-f33b9fc10de2', payload: { nested: sparseArray } }],
    ];
    for (const [commandId, options] of invalidCommands) {
      await assert.rejects(
        () => ipcMain.invoke('clinic-host-poc:command', trustedEvent, commandId, options),
        (error) => error instanceof HostPocBridgeError,
      );
    }
    assert.equal(queryCalls, 0);
    assert.equal(commandCalls, 0);
    assert.equal(arrayGetterCalls, 0);
    assert.equal(loaded, 1);
  } finally {
    bridge.dispose();
  }
});

test('Host POC clears the Client and session after an authorization-expiry response to a query', async () => {
  let queryCalls = 0;
  let closeCount = 0;
  const fakeClient = {
    async login() { return safeSession; },
    async getSession() { return safeSession; },
    async query() {
      queryCalls += 1;
      throw Object.assign(new Error('expired'), { status: 401, code: 'AUTHENTICATION_REQUIRED' });
    },
    async command(commandId) { return { version: 1, commandId, result: {} }; },
    async logout() { return true; },
    close() { closeCount += 1; },
  };
  const { ipcMain, bridge } = makeBridge({ loadClient: async () => fakeClient });
  try {
    await ipcMain.invoke('clinic-host-poc:login', trustedEvent, { username: 'manager', password: 'secret' });
    await assert.rejects(
      () => ipcMain.invoke('clinic-host-poc:query', trustedEvent, 'patient.directory.list', {}),
      (error) => error instanceof HostPocBridgeError && error.code === 'AUTHENTICATION_REQUIRED',
    );
    assert.equal(queryCalls, 1);
    assert.equal(closeCount, 1);
    assert.deepEqual(await ipcMain.invoke('clinic-host-poc:status', trustedEvent), {
      enabled: true,
      configured: true,
      authenticated: false,
    });
    await assert.rejects(
      () => ipcMain.invoke('clinic-host-poc:command', trustedEvent, 'patient.profile.create', {
        idempotencyKey: '1ca64bcb-8b14-44b3-b59f-f33b9fc10de2',
        payload: {},
      }),
      (error) => error instanceof HostPocBridgeError && error.code === 'AUTHENTICATION_REQUIRED',
    );
    assert.equal(queryCalls, 1);
  } finally {
    bridge.dispose();
  }
});

test('Host POC rejects renderer-supplied identity, permission and URL fields', async () => {
  let loaded = 0;
  const { ipcMain, bridge } = makeBridge({
    loadClient: async () => { loaded += 1; return {}; },
  });
  try {
    for (const input of [
      { username: 'manager', password: 'secret', deviceId: 'forged' },
      { username: 'manager', password: 'secret', permissions: ['patient.profile.view'] },
      { username: 'manager', password: 'secret', baseUrl: 'https://attacker.invalid' },
      { username: 'x', password: 'secret' },
      { username: 'manager', password: '' },
    ]) {
      await assert.rejects(
        () => ipcMain.invoke('clinic-host-poc:login', trustedEvent, input),
        (error) => error instanceof HostPocBridgeError && error.code === 'INVALID_CREDENTIALS',
      );
    }
    assert.equal(loaded, 0);
  } finally {
    bridge.dispose();
  }
});

test('Host POC clears the in-memory Client session when the Host rejects the session', async () => {
  let closeCount = 0;
  const fakeClient = {
    async login() { return safeSession; },
    async getSession() { throw Object.assign(new Error('expired'), { status: 401 }); },
    async query() { throw Object.assign(new Error('expired'), { status: 401, code: 'AUTHENTICATION_REQUIRED' }); },
    async command(commandId) { return { version: 1, commandId, result: {} }; },
    async logout() { return true; },
    close() { closeCount += 1; },
  };
  const { ipcMain, bridge } = makeBridge({ loadClient: async () => fakeClient });
  try {
    assert.deepEqual(await ipcMain.invoke('clinic-host-poc:login', trustedEvent, {
      username: 'manager',
      password: 'secret',
    }), safeSession);
    assert.equal(await ipcMain.invoke('clinic-host-poc:session', trustedEvent), null);
    assert.equal(closeCount, 1);
    assert.deepEqual(await ipcMain.invoke('clinic-host-poc:status', trustedEvent), {
      enabled: true,
      configured: true,
      authenticated: false,
    });
  } finally {
    bridge.dispose();
  }
});

test('Host POC bridge closes an invalid Client factory result before retrying and isolates diagnostic failures', async () => {
  let factoryCalls = 0;
  let invalidClientCloseCount = 0;
  let validClientCloseCount = 0;
  const validClient = {
    async login() { return safeSession; },
    async getSession() { return safeSession; },
    async query() { return { version: 1, queryId: 'patient.directory.list', requestId: 'a0d4c22a-4f3d-4c86-a4a6-31f25d4890a1', items: [], page: { limit: 50, nextCursor: null } }; },
    async command(commandId) { return { version: 1, commandId, result: {} }; },
    async logout() { return true; },
    close() { validClientCloseCount += 1; },
  };
  const { ipcMain, bridge } = makeBridge({
    loadClient: async () => {
      factoryCalls += 1;
      if (factoryCalls === 1) {
        return {
          async login() { throw new Error('must not use an invalid Client'); },
          close() { invalidClientCloseCount += 1; },
        };
      }
      return validClient;
    },
    onError: () => { throw new Error('diagnostic callback failure'); },
  });
  try {
    await assert.rejects(
      () => ipcMain.invoke('clinic-host-poc:login', trustedEvent, { username: 'manager', password: 'secret' }),
      (error) => error instanceof HostPocBridgeError && error.code === 'INVALID_HOST_CLIENT',
    );
    assert.equal(invalidClientCloseCount, 1);
    assert.deepEqual(await ipcMain.invoke('clinic-host-poc:status', trustedEvent), {
      enabled: true, configured: true, authenticated: false,
    });
    assert.deepEqual(await ipcMain.invoke('clinic-host-poc:login', trustedEvent, {
      username: 'manager', password: 'secret',
    }), safeSession);
    assert.equal(factoryCalls, 2);
  } finally {
    bridge.dispose();
  }
  assert.equal(invalidClientCloseCount, 1);
  assert.equal(validClientCloseCount, 1);
});

test('Host POC bridge closes a Client that finishes loading after disposal', async () => {
  let resolveClient;
  let closeCount = 0;
  const { ipcMain, bridge } = makeBridge({
    loadClient: () => new Promise((resolve) => { resolveClient = resolve; }),
  });
  const pendingLogin = ipcMain.invoke('clinic-host-poc:login', trustedEvent, {
    username: 'manager',
    password: 'secret',
  });
  await Promise.resolve();
  assert.equal(typeof resolveClient, 'function');
  bridge.dispose();
  resolveClient({
    async login() { throw new Error('must not be called after disposal'); },
    async getSession() { return safeSession; },
    async query() { return { version: 1, queryId: 'patient.directory.list', items: [], page: { limit: 50, nextCursor: null } }; },
    async command(commandId) { return { version: 1, commandId, result: {} }; },
    async logout() { return true; },
    close() { closeCount += 1; },
  });
  await assert.rejects(
    () => pendingLogin,
    (error) => error instanceof HostPocBridgeError && error.code === 'BRIDGE_CLOSED',
  );
  assert.equal(closeCount, 1);
});

test('Host POC bridge disposal closes the in-memory Client and rejects later calls', async () => {
  let closeCount = 0;
  const fakeClient = {
    async login() { return safeSession; },
    async getSession() { return safeSession; },
    async query() { return { version: 1, queryId: 'patient.directory.list', items: [], page: { limit: 50, nextCursor: null } }; },
    async command(commandId) { return { version: 1, commandId, result: {} }; },
    async logout() { return true; },
    close() { closeCount += 1; },
  };
  const { ipcMain, bridge } = makeBridge({ loadClient: async () => fakeClient });
  await ipcMain.invoke('clinic-host-poc:login', trustedEvent, { username: 'manager', password: 'secret' });
  bridge.dispose();
  bridge.dispose();
  assert.equal(closeCount, 1);
  await assert.rejects(
    () => ipcMain.invoke('clinic-host-poc:status', trustedEvent),
    (error) => error instanceof HostPocBridgeError && error.code === 'BRIDGE_CLOSED',
  );
});
