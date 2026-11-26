import test from 'node:test';
import assert from 'node:assert/strict';
import {
  authenticateUserSession,
  completeDeviceEnrollment,
  createUserSession,
  IdentityError,
  issueDeviceEnrollmentChallenge,
  revokeDevice,
} from '../src/security/identity-store.mjs';

const noDatabase = {
  async connect() {
    throw new Error('Database must not be reached for invalid input.');
  },
};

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

test('session creation enforces UUIDs and bounded lifetimes before touching PostgreSQL', async () => {
  await assert.rejects(
    () => createUserSession(noDatabase, {
      userId: 'not-a-uuid',
      deviceId: '00000000-0000-4000-8000-000000000002',
    }),
    (error) => error instanceof IdentityError && error.code === 'INVALID_INPUT',
  );
  await assert.rejects(
    () => createUserSession(noDatabase, {
      userId: '00000000-0000-4000-8000-000000000001',
      deviceId: '00000000-0000-4000-8000-000000000002',
      ttlSeconds: 30,
    }),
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

test('device revocation requires structured Manager/device identifiers', async () => {
  await assert.rejects(
    () => revokeDevice(noDatabase, { managerUserId: 'bad', deviceId: 'also-bad' }),
    (error) => error instanceof IdentityError && error.code === 'INVALID_INPUT',
  );
});
