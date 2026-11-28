import test from 'node:test';
import assert from 'node:assert/strict';
import { createDeviceKeyPair, hashPassword } from '../src/security/identity-crypto.mjs';
import {
  authenticateUserSession,
  bootstrapFirstManager,
  registerManagerRecoveryDevice,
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
    () => bootstrapFirstManager(noDatabase, { ...common, password: '1234' }),
    (error) => error instanceof IdentityError && error.code === 'INVALID_INPUT',
  );
  await assert.rejects(
    () => bootstrapFirstManager(noDatabase, { ...common, password: '12345', privateKeyPem: 'wrong-key' }),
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

function createAuthenticatedSessionPool({ isManager = false, permissionIds = [], grantSetVersion = '3', scopeSetVersion = '5' } = {}) {
  const calls = [];
  const userId = '00000000-0000-4000-8000-000000000101';
  const sessionId = '00000000-0000-4000-8000-000000000102';
  const deviceId = '00000000-0000-4000-8000-000000000103';
  const client = {
    async query(sql) {
      const normalized = sql.replace(/\\s+/g, ' ').trim();
      calls.push(normalized);
      if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK') {
        return { rowCount: 0, rows: [] };
      }
      if (normalized.startsWith('SELECT session_id, user_id FROM dr.user_sessions WHERE access_token_hash')) {
        return { rowCount: 1, rows: [{ session_id: sessionId, user_id: userId }] };
      }
      if (normalized.startsWith('SELECT user_id, username, display_name, is_manager, auth_version FROM dr.users')) {
        return {
          rowCount: 1,
          rows: [{
            user_id: userId,
            username: 'clinic-user',
            display_name: 'Clinic User',
            is_manager: isManager,
            auth_version: 1,
          }],
        };
      }
      if (normalized.startsWith('SELECT device_id FROM dr.devices')) {
        return { rowCount: 1, rows: [{ device_id: deviceId }] };
      }
      if (normalized.startsWith('SELECT session_id, user_id, device_id, auth_version_snapshot FROM dr.user_sessions')) {
        return {
          rowCount: 1,
          rows: [{
            session_id: sessionId,
            user_id: userId,
            device_id: deviceId,
            auth_version_snapshot: 1,
          }],
        };
      }
      if (normalized.startsWith('SELECT pg_advisory_xact_lock_shared')) {
        return { rowCount: 1, rows: [{ pg_advisory_xact_lock_shared: null }] };
      }
      if (normalized.startsWith('SELECT grant_set_version::text AS grant_version')) {
        return grantSetVersion === null
          ? { rowCount: 0, rows: [] }
          : { rowCount: 1, rows: [{ grant_version: grantSetVersion }] };
      }
      if (normalized.startsWith('SELECT scope_set_version::text AS scope_version')) {
        return scopeSetVersion === null
          ? { rowCount: 0, rows: [] }
          : { rowCount: 1, rows: [{ scope_version: scopeSetVersion }] };
      }
      if (normalized.startsWith('SELECT g.permission_id FROM dr.user_permission_grants')) {
        return { rowCount: permissionIds.length, rows: permissionIds.map((permission_id) => ({ permission_id })) };
      }
      if (normalized.startsWith('UPDATE dr.user_sessions SET last_seen_at')) return { rowCount: 1, rows: [] };
      if (normalized.startsWith('UPDATE dr.devices SET last_seen_at')) return { rowCount: 1, rows: [] };
      throw new Error('Unexpected identity-store SQL: ' + normalized);
    },
    release() {},
  };
  return {
    calls,
    pool: { async connect() { return client; } },
    userId,
    sessionId,
    deviceId,
  };
}

test('ordinary Host sessions return a locked authoritative permission snapshot without resource identifiers', async () => {
  const fixture = createAuthenticatedSessionPool({
    permissionIds: ['appointment.schedule.view', 'patient.directory.search', 'treatment.create'],
    grantSetVersion: '12',
    scopeSetVersion: '7',
  });
  const session = await authenticateUserSession(fixture.pool, {
    accessToken: 'A'.repeat(43),
    deviceId: fixture.deviceId,
  });

  assert.deepEqual(session, {
    sessionId: fixture.sessionId,
    userId: fixture.userId,
    deviceId: fixture.deviceId,
    username: 'clinic-user',
    displayName: 'Clinic User',
    isManager: false,
    effectivePermissions: {
      mode: 'explicit',
      permissionIds: ['appointment.schedule.view', 'patient.directory.search', 'treatment.create'],
      grantSetVersion: '12',
      resourceScopeSetVersion: '7',
    },
  });
  const lockIndex = fixture.calls.findIndex((sql) => sql.startsWith('SELECT pg_advisory_xact_lock_shared'));
  const grantsIndex = fixture.calls.findIndex((sql) => sql.startsWith('SELECT g.permission_id FROM dr.user_permission_grants'));
  assert.ok(lockIndex >= 0 && grantsIndex > lockIndex, 'permission grants must be read while the shared permission-set lock is held');
  assert.equal(Object.hasOwn(session.effectivePermissions, 'patientIds'), false);
  assert.equal(Object.hasOwn(session.effectivePermissions, 'staffIds'), false);
});

test('Manager Host sessions use implicit authority and do not load explicit grants', async () => {
  const fixture = createAuthenticatedSessionPool({ isManager: true });
  const session = await authenticateUserSession(fixture.pool, {
    accessToken: 'A'.repeat(43),
    deviceId: fixture.deviceId,
  });

  assert.deepEqual(session.effectivePermissions, {
    mode: 'manager',
    permissionIds: [],
    grantSetVersion: null,
    resourceScopeSetVersion: null,
  });
  assert.equal(fixture.calls.some((sql) => sql.startsWith('SELECT g.permission_id FROM dr.user_permission_grants')), false);
});

test('ordinary Host session fails closed when permission version state is missing', async () => {
  const fixture = createAuthenticatedSessionPool({ grantSetVersion: null });
  await assert.rejects(
    authenticateUserSession(fixture.pool, {
      accessToken: 'A'.repeat(43),
      deviceId: fixture.deviceId,
    }),
    /SESSION_AUTHORIZATION_STATE_INVALID/,
  );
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

function createBootstrapMockPool({ stateOverrides = {}, manager = null, registeredDevice = null } = {}) {
  const calls = [];
  const client = {
    async query(sql, values = []) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      calls.push({ sql: normalized, values });
      if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK') {
        return { rowCount: 0, rows: [] };
      }
      if (normalized.startsWith('SELECT current_database()')) {
        return { rowCount: 1, rows: [{ database_name: 'dr_host_poc', role_name: 'dr_host_migrator' }] };
      }
      if (normalized.startsWith('SELECT active_manager_count, manager_state_version')) {
        return { rowCount: 1, rows: [{ active_manager_count: '0', manager_state_version: '0' }] };
      }
      if (normalized.startsWith('SELECT clinic_instance_id, time_zone FROM dr.clinic_instance')) {
        return stateOverrides.clinic_count === '1'
          ? {
            rowCount: 1,
            rows: [{
              clinic_instance_id: '00000000-0000-4000-8000-000000000030',
              time_zone: 'Asia/Tehran',
            }],
          }
          : { rowCount: 0, rows: [] };
      }
      if (normalized.startsWith('SELECT user_id, password_hash, is_manager, is_active')) {
        return manager ? { rowCount: 1, rows: [manager] } : { rowCount: 0, rows: [] };
      }
      if (normalized.startsWith('SELECT active_manager_count FROM dr.security_guard')) {
        return { rowCount: 1, rows: [{ active_manager_count: '1' }] };
      }
      if (normalized.startsWith('SELECT device_id, status, device_public_key_fingerprint FROM dr.devices')) {
        return registeredDevice
          ? { rowCount: 1, rows: [registeredDevice] }
          : { rowCount: 0, rows: [] };
      }
      if (normalized.startsWith('SELECT device_id FROM dr.devices')) {
        return { rowCount: 0, rows: [] };
      }
      if (normalized.startsWith('SELECT (SELECT count(*) FROM dr.clinic_instance)')) {
        return {
          rowCount: 1,
          rows: [{
            clinic_count: '0',
            user_count: '0',
            permission_count: '182',
            grant_count: '0',
            counter_count: '0',
            audit_count: '0',
            idempotency_count: '0',
            device_count: '0',
            enrollment_count: '0',
            device_challenge_count: '0',
            device_limit_count: '0',
            user_limit_count: '0',
            session_count: '0',
            ...stateOverrides,
          }],
        };
      }
      return { rowCount: 1, rows: [] };
    },
    release() {},
  };
  return {
    calls,
    async connect() { return client; },
  };
}

test('first Manager bootstrap accepts migration-seeded permissions but rejects pre-existing clinic state', async () => {
  const keyPair = createDeviceKeyPair();
  const common = {
    username: 'owner',
    displayName: 'Clinic Owner',
    password: '12345',
    deviceName: 'Host PC',
    deviceId: '00000000-0000-4000-8000-000000000010',
    publicKeyPem: keyPair.publicKeyPem,
    privateKeyPem: keyPair.privateKeyPem,
  };
  const cleanPool = createBootstrapMockPool();
  const result = await bootstrapFirstManager(cleanPool, common);
  assert.equal(result.username, 'owner');
  assert.ok(cleanPool.calls.some((call) => call.sql.startsWith('INSERT INTO dr.clinic_instance')));
  assert.ok(cleanPool.calls.some((call) => call.sql.startsWith('INSERT INTO dr.users')));
  assert.ok(cleanPool.calls.some((call) => call.sql === 'COMMIT'));

  const occupiedPool = createBootstrapMockPool({ stateOverrides: { user_count: '1' } });
  await assert.rejects(
    () => bootstrapFirstManager(occupiedPool, common),
    (error) => error instanceof IdentityError && error.code === 'BOOTSTRAP_ALREADY_COMPLETED',
  );
  assert.equal(occupiedPool.calls.some((call) => call.sql.startsWith('INSERT INTO dr.clinic_instance')), false);
  assert.ok(occupiedPool.calls.some((call) => call.sql === 'ROLLBACK'));

  const orphanClinicPool = createBootstrapMockPool({ stateOverrides: { clinic_count: '1' } });
  const orphanResult = await bootstrapFirstManager(orphanClinicPool, common);
  assert.equal(orphanResult.clinicInstanceId, '00000000-0000-4000-8000-000000000030');
  assert.equal(orphanClinicPool.calls.some((call) => call.sql.startsWith('INSERT INTO dr.clinic_instance')), false);
  assert.ok(orphanClinicPool.calls.some((call) => call.sql.startsWith('SELECT clinic_instance_id, time_zone FROM dr.clinic_instance')));
});

test('Manager device recovery enrolls the local device only after active Manager password verification', async () => {
  const password = '12345';
  const passwordHash = await hashPassword(password);
  const pool = createBootstrapMockPool({
    manager: {
      user_id: '00000000-0000-4000-8000-000000000020',
      password_hash: passwordHash,
      is_manager: true,
      is_active: true,
    },
  });
  const keyPair = createDeviceKeyPair();
  const result = await registerManagerRecoveryDevice(pool, {
    username: 'OWNER',
    password,
    deviceId: '00000000-0000-4000-8000-000000000021',
    deviceName: 'Clinic PC',
    publicKeyPem: keyPair.publicKeyPem,
    privateKeyPem: keyPair.privateKeyPem,
  });
  assert.equal(result.deviceName, 'Clinic PC');
  assert.equal(result.clinicIdentityCreated, true);
  assert.equal(result.deviceAlreadyRegistered, false);
  assert.ok(pool.calls.some((call) => call.sql.startsWith('INSERT INTO dr.clinic_instance')));
  assert.ok(pool.calls.some((call) => call.sql.includes('host.bootstrap.clinic_identity_recovery')));
  assert.ok(pool.calls.some((call) => call.sql.startsWith('INSERT INTO dr.device_enrollment_challenges')));
  assert.ok(pool.calls.some((call) => call.sql.startsWith('INSERT INTO dr.devices')));
  assert.ok(pool.calls.some((call) => call.sql.includes('host.bootstrap.manager_device_recovery')));
  assert.ok(pool.calls.some((call) => call.sql === 'COMMIT'));
});

test('Manager device recovery rejects a wrong password without inserting a device', async () => {
  const passwordHash = await hashPassword('the-correct-manager-password');
  const pool = createBootstrapMockPool({
    manager: {
      user_id: '00000000-0000-4000-8000-000000000020',
      password_hash: passwordHash,
      is_manager: true,
      is_active: true,
    },
  });
  const keyPair = createDeviceKeyPair();
  await assert.rejects(
    () => registerManagerRecoveryDevice(pool, {
      username: 'owner',
      password: 'wrong-manager-password',
      deviceId: '00000000-0000-4000-8000-000000000021',
      deviceName: 'Clinic PC',
      publicKeyPem: keyPair.publicKeyPem,
      privateKeyPem: keyPair.privateKeyPem,
    }),
    (error) => error instanceof IdentityError && error.code === 'MANAGER_CREDENTIALS_INVALID',
  );
  assert.equal(pool.calls.some((call) => call.sql.startsWith('INSERT INTO dr.devices')), false);
  assert.equal(pool.calls.some((call) => call.sql.startsWith('INSERT INTO dr.clinic_instance')), false);
  assert.ok(pool.calls.some((call) => call.sql === 'ROLLBACK'));
});

test('Manager recovery preserves an existing clinic identity and safely reuses its exact active DPAPI device', async () => {
  const password = 'existing-manager-password';
  const passwordHash = await hashPassword(password);
  const keyPair = createDeviceKeyPair();
  const pool = createBootstrapMockPool({
    stateOverrides: { clinic_count: '1' },
    manager: {
      user_id: '00000000-0000-4000-8000-000000000020',
      password_hash: passwordHash,
      is_manager: true,
      is_active: true,
    },
    registeredDevice: {
      device_id: '00000000-0000-4000-8000-000000000021',
      status: 'active',
      device_public_key_fingerprint: keyPair.fingerprintSha256,
    },
  });
  const result = await registerManagerRecoveryDevice(pool, {
    username: 'owner',
    password,
    deviceId: '00000000-0000-4000-8000-000000000021',
    deviceName: 'Clinic PC',
    publicKeyPem: keyPair.publicKeyPem,
    privateKeyPem: keyPair.privateKeyPem,
  });
  assert.equal(result.clinicInstanceId, '00000000-0000-4000-8000-000000000030');
  assert.equal(result.clinicIdentityCreated, false);
  assert.equal(result.deviceAlreadyRegistered, true);
  assert.equal(pool.calls.some((call) => call.sql.startsWith('INSERT INTO dr.clinic_instance')), false);
  assert.equal(pool.calls.some((call) => call.sql.startsWith('INSERT INTO dr.devices')), false);
  assert.ok(pool.calls.some((call) => call.sql === 'COMMIT'));
});
