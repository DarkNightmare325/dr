import test from 'node:test';
import assert from 'node:assert/strict';
import { createDeviceKeyPair } from '../src/security/identity-crypto.mjs';
import {
  authenticateUserSession,
  bootstrapFirstManager,
  completeDeviceEnrollment,
  IdentityError,
  issueDeviceAuthenticationChallenge,
  issueDeviceEnrollmentChallenge,
  loginWithPassword,
  revokeDevice,
  revokeUserSession,
} from '../src/security/identity-store.mjs';

const noDatabase = {
  async connect() {
    throw new Error('Database must not be reached for invalid input.');
  },
};

test('first Manager bootstrap validates its password and device key before touching PostgreSQL', async () => {
  const keyPair = createDeviceKeyPair();
  const common = {
    username: 'owner',
    displayName: 'Clinic Owner',
    deviceName: 'Host PC',
    deviceId: '00000000-0000-4000-8000-000000000010',
    publicKeyPem: keyPair.publicKeyPem,
    privateKeyPem: keyPair.privateKeyPem,
  };
  await assert.rejects(
    () => bootstrapFirstManager(noDatabase, { ...common, password: 'short' }),
    (error) => error instanceof IdentityError && error.code === 'INVALID_INPUT',
  );
  await assert.rejects(
    () => bootstrapFirstManager(noDatabase, { ...common, password: 'valid-password-123', privateKeyPem: 'wrong-key' }),
    (error) => error instanceof IdentityError && error.code === 'INVALID_DEVICE_KEY',
  );
});

test('enrollment rejects an invalid Manager identity before touching PostgreSQL', async () => {
  await assert.rejects(
    () => issueDeviceEnrollmentChallenge(noDatabase, {
      managerUserId: 'not-a-uuid',
      deviceName: 'Laptop',
      publicKeyPem: 'invalid',
    }),
    (error) => error instanceof IdentityError && error.code === 'INVALID_INPUT',
  );
});

test('enrollment rejects malformed device keys before creating a challenge', async () => {
  await assert.rejects(
    () => issueDeviceEnrollmentChallenge(noDatabase, {
      managerUserId: '00000000-0000-4000-8000-000000000001',
      deviceName: 'Laptop',
      publicKeyPem: 'not a public key',
    }),
    (error) => error instanceof IdentityError && error.code === 'INVALID_DEVICE_KEY',
  );
});

test('completion rejects malformed challenges and signatures before touching PostgreSQL', async () => {
  await assert.rejects(
    () => completeDeviceEnrollment(noDatabase, { challenge: 'short', signature: 'bad' }),
    (error) => error instanceof IdentityError && error.code === 'INVALID_CHALLENGE',
  );
  await assert.rejects(
    () => completeDeviceEnrollment(noDatabase, {
      challenge: 'A'.repeat(43),
      signature: 'bad',
    }),
    (error) => error instanceof IdentityError && error.code === 'INVALID_PROOF',
  );
});

test('device authentication challenge rejects malformed identifiers before PostgreSQL', async () => {
  await assert.rejects(
    () => issueDeviceAuthenticationChallenge(noDatabase, { deviceId: 'not-a-uuid' }),
    (error) => error instanceof IdentityError && error.code === 'INVALID_INPUT',
  );
});

test('password login validates device, username, password, challenge and TTL before PostgreSQL', async () => {
  const goodShape = {
    deviceId: '00000000-0000-4000-8000-000000000002',
    username: 'clinic-user',
    password: 'test-password',
    challenge: 'A'.repeat(43),
    signature: 'A'.repeat(86),
  };
  await assert.rejects(
    () => loginWithPassword(noDatabase, { ...goodShape, deviceId: 'bad' }),
    (error) => error instanceof IdentityError && error.code === 'INVALID_INPUT',
  );
  await assert.rejects(
    () => loginWithPassword(noDatabase, { ...goodShape, username: 'x' }),
    (error) => error instanceof IdentityError && error.code === 'INVALID_INPUT',
  );
  await assert.rejects(
    () => loginWithPassword(noDatabase, { ...goodShape, ttlSeconds: 30 }),
    (error) => error instanceof IdentityError && error.code === 'INVALID_INPUT',
  );
});

test('session authentication fails closed for malformed tokens and device identifiers', async () => {
  assert.equal(await authenticateUserSession(noDatabase, { accessToken: 'short', deviceId: 'not-a-uuid' }), null);
  assert.equal(await authenticateUserSession(noDatabase, {
    accessToken: 'A'.repeat(43),
    deviceId: 'not-a-uuid',
  }), null);
});

test('logout rejects malformed credentials before touching PostgreSQL', async () => {
  await assert.rejects(
    () => revokeUserSession(noDatabase, {
      accessToken: 'short',
      deviceId: 'not-a-uuid',
    }),
    (error) => error instanceof IdentityError && error.code === 'INVALID_INPUT',
  );
  await assert.rejects(
    () => revokeUserSession(noDatabase, {
      accessToken: 'A'.repeat(43),
      deviceId: 'not-a-uuid',
    }),
    (error) => error instanceof IdentityError && error.code === 'INVALID_INPUT',
  );
});

test('device revocation requires structured Manager/device identifiers', async () => {
  await assert.rejects(
    () => revokeDevice(noDatabase, { managerUserId: 'bad', deviceId: 'also-bad' }),
    (error) => error instanceof IdentityError && error.code === 'INVALID_INPUT',
  );
});
