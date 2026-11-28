import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:https';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { saveDeviceKeyPair } from '../src/security/device-key-store.mjs';
import {
  createDeviceKeyPair,
  signDeviceChallenge,
  verifyDeviceChallenge,
  verifyDeviceRequest,
} from '../src/security/identity-crypto.mjs';
import { createHostTrustBundle } from '../src/security/host-trust.mjs';
import {
  completeDeviceEnrollment,
  createHostIdentityClientFromFiles,
  HostApiError,
  HostIdentityClient,
} from '../src/client/identity-client.mjs';

const certificatePem = await readFile(new URL('./fixtures/host-test-cert.pem', import.meta.url), 'utf8');
const privateKeyPem = await readFile(new URL('./fixtures/host-test-key.pem', import.meta.url), 'utf8');
const deviceId = '98a8d8c4-a62a-4f4e-9b63-4cc2e4c1fb35';

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return 'https://127.0.0.1:' + server.address().port;
}

async function close(server) {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

function verifyRequest(request, body, publicKeyPem, expectedDeviceId = deviceId) {
  const headers = request.headers;
  assert.equal(headers['x-dr-device-id'], expectedDeviceId);
  assert.equal(verifyDeviceRequest(publicKeyPem, {
    deviceId: headers['x-dr-device-id'],
    method: request.method,
    path: request.url,
    timestamp: headers['x-dr-device-timestamp'],
    nonce: headers['x-dr-device-nonce'],
    body,
  }, headers['x-dr-device-signature']), true);
}

test('main-process Host Client pins HTTPS and completes signed login, session and logout', async () => {
  const keyPair = createDeviceKeyPair();
  const calls = [];
  const serverErrors = [];
  const sessionToken = Buffer.alloc(32, 91).toString('base64url');
  const server = createServer({ key: privateKeyPem, cert: certificatePem }, async (request, response) => {
    try {
      const bodyBytes = await readBody(request);
      verifyRequest(request, bodyBytes, keyPair.publicKeyPem);
      const body = bodyBytes.length ? JSON.parse(bodyBytes.toString('utf8')) : {};
      calls.push({ path: request.url, method: request.method, body, authorization: request.headers.authorization });
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      if (request.url === '/api/v1/auth/device-challenge') {
        assert.deepEqual(body, {});
        assert.equal(request.headers.authorization, undefined);
        response.end(JSON.stringify({ challenge: 'test-device-challenge-2026' }));
      } else if (request.url === '/api/v1/auth/login') {
        assert.equal(body.username, 'manager');
        assert.equal(body.password, 'test-password-only');
        assert.equal(verifyDeviceChallenge(keyPair.publicKeyPem, body.challenge, body.signature), true);
        response.end(JSON.stringify({ accessToken: sessionToken }));
      } else if (request.url === '/api/v1/auth/session') {
        assert.equal(request.headers.authorization, 'Bearer ' + sessionToken);
        response.end(JSON.stringify({
          sessionId: 'session-1',
          userId: 'manager-1',
          deviceId,
          username: 'manager',
          displayName: 'Manager',
          isManager: true,
          effectivePermissions: {
            mode: 'manager',
            permissionIds: [],
            grantSetVersion: null,
            resourceScopeSetVersion: null,
          },
        }));
      } else if (request.url === '/api/v1/commands/patient.profile.create') {
        assert.equal(request.headers.authorization, 'Bearer ' + sessionToken);
        assert.equal(body.version, 1);
        assert.equal(body.idempotencyKey, '10000000-0000-4000-8000-000000000099');
        assert.deepEqual(body.payload, { firstName: 'Test', lastName: 'Patient', nationalId: '1234567890' });
        response.end(JSON.stringify({
          version: 1,
          commandId: 'patient.profile.create',
          result: { entityId: '10000000-0000-4000-8000-000000000011', fileNumber: '1' },
        }));
      } else if (request.url === '/api/v1/auth/logout') {
        assert.equal(request.headers.authorization, 'Bearer ' + sessionToken);
        assert.deepEqual(body, {});
        response.end(JSON.stringify({ loggedOut: true }));
      } else {
        response.writeHead(404, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: 'NOT_FOUND' }));
      }
    } catch (error) {
      serverErrors.push(error);
      if (!response.headersSent) response.writeHead(500, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: 'TEST_FAILURE' }));
    }
  });
  const baseUrl = await listen(server);
  const trustBundle = createHostTrustBundle({ certificatePem, serverName: '127.0.0.1' });
  const client = new HostIdentityClient({
    baseUrl,
    trustBundle,
    deviceIdentity: { deviceId, privateKeyPem: keyPair.privateKeyPem },
  });
  try {
    const session = await client.login({ username: 'manager', password: 'test-password-only' });
    const commandResult = await client.command('patient.profile.create', {
      idempotencyKey: '10000000-0000-4000-8000-000000000099',
      payload: { firstName: 'Test', lastName: 'Patient', nationalId: '1234567890' },
    });
    assert.deepEqual(commandResult, {
      version: 1,
      commandId: 'patient.profile.create',
      result: { entityId: '10000000-0000-4000-8000-000000000011', fileNumber: '1' },
    });
    assert.deepEqual(session, {
      sessionId: 'session-1',
      userId: 'manager-1',
      deviceId,
      username: 'manager',
      displayName: 'Manager',
      isManager: true,
      effectivePermissions: {
        mode: 'manager',
        permissionIds: [],
        grantSetVersion: null,
        resourceScopeSetVersion: null,
      },
    });
    assert.equal(await client.logout(), true);
    await assert.rejects(() => client.getSession(), (error) => error instanceof HostApiError && error.code === 'AUTHENTICATION_REQUIRED');
    assert.deepEqual(calls.map((call) => call.path), [
      '/api/v1/auth/device-challenge',
      '/api/v1/auth/login',
      '/api/v1/auth/session',
      '/api/v1/commands/patient.profile.create',
      '/api/v1/auth/logout',
    ]);
    assert.deepEqual(serverErrors, []);
  } finally {
    client.close();
    await close(server);
  }
});

test('Host Client rejects plain HTTP and a URL name that differs from the trust bundle', () => {
  const keyPair = createDeviceKeyPair();
  const trustBundle = createHostTrustBundle({ certificatePem, serverName: '127.0.0.1' });
  const deviceIdentity = { deviceId, privateKeyPem: keyPair.privateKeyPem };
  assert.throws(() => new HostIdentityClient({
    baseUrl: 'http://127.0.0.1:48321',
    trustBundle,
    deviceIdentity,
  }), /HTTPS origin/);
  assert.throws(() => new HostIdentityClient({
    baseUrl: 'https://localhost:48321',
    trustBundle,
    deviceIdentity,
  }), /does not match/);
});

test('file-backed Host Client rejects a Host URL that differs from its provisioned trust bundle before reading the device key', async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), 'dr-invalid-host-trust-'));
  const trustBundlePath = path.join(temporaryDirectory, 'host-trust.json');
  const missingDevicePath = path.join(temporaryDirectory, 'does-not-exist-device-identity.json');
  try {
    const trustBundle = createHostTrustBundle({ certificatePem, serverName: '127.0.0.1' });
    await writeFile(trustBundlePath, JSON.stringify(trustBundle), { encoding: 'utf8', flag: 'wx' });
    await assert.rejects(
      () => createHostIdentityClientFromFiles({
        baseUrl: 'https://localhost:48321',
        trustBundleFilePath: trustBundlePath,
        deviceIdentityFilePath: missingDevicePath,
      }),
      /does not match/,
    );
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test('file-backed Host Client rejects malformed and oversized trust bundles before key unprotection', async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), 'dr-invalid-trust-file-'));
  const trustBundlePath = path.join(temporaryDirectory, 'host-trust.json');
  const missingDevicePath = path.join(temporaryDirectory, 'does-not-exist-device-identity.json');
  try {
    await writeFile(trustBundlePath, '{not-json', { encoding: 'utf8', flag: 'wx' });
    await assert.rejects(
      () => createHostIdentityClientFromFiles({
        baseUrl: 'https://127.0.0.1:48321',
        trustBundleFilePath: trustBundlePath,
        deviceIdentityFilePath: missingDevicePath,
      }),
      /not valid JSON/,
    );

    await rm(trustBundlePath, { force: true });
    await writeFile(trustBundlePath, Buffer.alloc(96 * 1024 + 1, 0x41), { flag: 'wx' });
    await assert.rejects(
      () => createHostIdentityClientFromFiles({
        baseUrl: 'https://127.0.0.1:48321',
        trustBundleFilePath: trustBundlePath,
        deviceIdentityFilePath: missingDevicePath,
      }),
      /invalid size/,
    );
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test('new device completes only the Manager-approved Ed25519 challenge over pinned HTTPS', async () => {
  const candidate = createDeviceKeyPair();
  const challenge = 'manager-approved-enrollment-challenge';
  let seenProofHeaders = false;
  const server = createServer({ key: privateKeyPem, cert: certificatePem }, async (request, response) => {
    const bodyBytes = await readBody(request);
    const body = JSON.parse(bodyBytes.toString('utf8'));
    seenProofHeaders = Boolean(request.headers['x-dr-device-signature'] || request.headers['x-dr-device-nonce']);
    assert.equal(request.method, 'POST');
    assert.equal(request.url, '/api/v1/devices/enroll');
    assert.equal(body.challenge, challenge);
    assert.equal(verifyDeviceChallenge(candidate.publicKeyPem, body.challenge, body.signature), true);
    response.writeHead(201, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ deviceId }));
  });
  const baseUrl = await listen(server);
  const trustBundle = createHostTrustBundle({ certificatePem, serverName: '127.0.0.1' });
  try {
    const result = await completeDeviceEnrollment({
      baseUrl,
      trustBundle,
      challenge,
      candidatePrivateKeyPem: candidate.privateKeyPem,
    });
    assert.deepEqual(result, { deviceId });
    assert.equal(seenProofHeaders, false);
  } finally {
    await close(server);
  }
});



test('file-backed Host Client unlocks a DPAPI-protected device identity and authenticates over pinned HTTPS', {
  skip: process.platform !== 'win32',
}, async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), 'dr-stored-host-client-'));
  const trustBundlePath = path.join(temporaryDirectory, 'host-trust.json');
  const deviceIdentityPath = path.join(temporaryDirectory, 'device-identity.json');
  const sessionToken = Buffer.alloc(32, 37).toString('base64url');
  let client;
  let server;
  let serverErrors = [];
  try {
    const provisionedDevice = await saveDeviceKeyPair({ filePath: deviceIdentityPath });
    const trustBundle = createHostTrustBundle({ certificatePem, serverName: '127.0.0.1' });
    await writeFile(trustBundlePath, JSON.stringify(trustBundle), { encoding: 'utf8', flag: 'wx' });
    const storedRecord = JSON.parse(await readFile(deviceIdentityPath, 'utf8'));
    assert.equal(storedRecord.deviceId, provisionedDevice.deviceId);
    assert.equal(typeof storedRecord.encryptedPrivateKey, 'string');
    assert.equal(Object.hasOwn(storedRecord, 'privateKeyPem'), false);
    assert.equal(JSON.stringify(storedRecord).includes('PRIVATE KEY-----'), false);

    server = createServer({ key: privateKeyPem, cert: certificatePem }, async (request, response) => {
      try {
        const bodyBytes = await readBody(request);
        verifyRequest(request, bodyBytes, provisionedDevice.publicKeyPem, provisionedDevice.deviceId);
        const body = bodyBytes.length ? JSON.parse(bodyBytes.toString('utf8')) : {};
        response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        if (request.url === '/api/v1/auth/device-challenge') {
          response.end(JSON.stringify({ challenge: 'persisted-device-challenge-2026' }));
        } else if (request.url === '/api/v1/auth/login') {
          assert.equal(body.username, 'manager');
          assert.equal(body.password, 'test-password-only');
          assert.equal(verifyDeviceChallenge(provisionedDevice.publicKeyPem, body.challenge, body.signature), true);
          response.end(JSON.stringify({ accessToken: sessionToken }));
        } else if (request.url === '/api/v1/auth/session') {
          assert.equal(request.headers.authorization, 'Bearer ' + sessionToken);
          response.end(JSON.stringify({
            sessionId: 'persisted-session',
            userId: 'manager-1',
            deviceId: provisionedDevice.deviceId,
            username: 'manager',
            displayName: 'Manager',
            isManager: true,
          }));
        } else if (request.url === '/api/v1/auth/logout') {
          assert.equal(request.headers.authorization, 'Bearer ' + sessionToken);
          response.end(JSON.stringify({ loggedOut: true }));
        } else {
          response.writeHead(404, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ error: 'NOT_FOUND' }));
        }
      } catch (error) {
        serverErrors.push(error);
        if (!response.headersSent) response.writeHead(500, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: 'TEST_FAILURE' }));
      }
    });
    const baseUrl = await listen(server);
    client = await createHostIdentityClientFromFiles({
      baseUrl,
      trustBundleFilePath: trustBundlePath,
      deviceIdentityFilePath: deviceIdentityPath,
    });
    const session = await client.login({ username: 'manager', password: 'test-password-only' });
    assert.equal(session.sessionId, 'persisted-session');
    assert.equal(session.deviceId, provisionedDevice.deviceId);
    assert.equal(await client.logout(), true);
    assert.deepEqual(serverErrors, []);
  } finally {
    client?.close();
    if (server?.listening) await close(server);
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});
