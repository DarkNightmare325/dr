import { createHash, createPublicKey, randomBytes, randomUUID } from 'node:crypto';
import { isValidPasswordLength, MIN_PASSWORD_LENGTH } from './password-policy.mjs';
import { acquireUserPermissionSetSharedTransactionLock } from './permission-set-lock.mjs';
import {
  createOpaqueToken,
  hashOpaqueToken,
  hashPassword,
  signDeviceChallenge,
  verifyDeviceChallenge,
  verifyPassword,
} from './identity-crypto.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SESSION_TTL_MIN_SECONDS = 300;
const SESSION_TTL_MAX_SECONDS = 86_400;
const ENROLLMENT_TTL_SECONDS = 300;
const DEVICE_AUTH_TTL_SECONDS = 90;
const DEVICE_LOGIN_LIMIT = 12;
const USER_LOGIN_LIMIT = 8;
const LOGIN_LOCK_SECONDS = 900;
const DUMMY_LOGIN_PASSWORD = randomBytes(32).toString('base64url');
const DUMMY_LOGIN_HASH_PROMISE = hashPassword(DUMMY_LOGIN_PASSWORD);

export class IdentityError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'IdentityError';
    this.code = code;
  }
}

function requireUuid(value, name) {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw new IdentityError('INVALID_INPUT', name + ' must be a UUID.');
  }
  return value;
}

function normalizeDeviceName(value) {
  if (typeof value !== 'string') throw new IdentityError('INVALID_INPUT', 'Device name is required.');
  const name = value.trim().replace(/\s+/g, ' ');
  if (name.length < 1 || name.length > 100) {
    throw new IdentityError('INVALID_INPUT', 'Device name must contain 1 to 100 characters.');
  }
  return name;
}

function normalizeUsername(value) {
  if (typeof value !== 'string') throw new IdentityError('INVALID_INPUT', 'Username is required.');
  const username = value.trim().toLowerCase();
  if (username.length < 2 || username.length > 80) {
    throw new IdentityError('INVALID_INPUT', 'Username must contain 2 to 80 characters.');
  }
  return username;
}

function inspectEd25519PublicKey(publicKeyPem) {
  if (typeof publicKeyPem !== 'string' || publicKeyPem.length < 80 || publicKeyPem.length > 16_384) {
    throw new IdentityError('INVALID_DEVICE_KEY', 'Device public key is invalid.');
  }
  try {
    const key = createPublicKey(publicKeyPem);
    if (key.asymmetricKeyType !== 'ed25519') {
      throw new IdentityError('INVALID_DEVICE_KEY', 'Only Ed25519 device public keys are accepted.');
    }
    const der = key.export({ type: 'spki', format: 'der' });
    return createHash('sha256').update(der).digest('hex');
  } catch (error) {
    if (error instanceof IdentityError) throw error;
    throw new IdentityError('INVALID_DEVICE_KEY', 'Device public key could not be parsed.');
  }
}

async function inTransaction(pool, operation) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await operation(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* Preserve the original error. */ }
    throw error;
  } finally {
    client.release();
  }
}

async function requireActiveManager(client, userId) {
  const result = await client.query(
    'SELECT user_id FROM dr.users WHERE user_id = $1 AND is_manager = TRUE AND is_active = TRUE FOR UPDATE',
    [userId],
  );
  if (result.rowCount !== 1) {
    throw new IdentityError('MANAGER_REQUIRED', 'An active Manager account is required for this operation.');
  }
}

function validateChallengeAndSignature(challenge, signature) {
  if (typeof challenge !== 'string' || challenge.length < 40 || challenge.length > 128) {
    throw new IdentityError('INVALID_CHALLENGE', 'Device challenge is invalid.');
  }
  if (typeof signature !== 'string' || signature.length < 80 || signature.length > 256) {
    throw new IdentityError('INVALID_PROOF', 'Device proof is invalid.');
  }
}



function normalizeDisplayName(value) {
  if (typeof value !== 'string') throw new IdentityError('INVALID_INPUT', 'Display name is required.');
  const name = value.trim().replace(/\s+/g, ' ');
  if (name.length < 1 || name.length > 160) {
    throw new IdentityError('INVALID_INPUT', 'Display name must contain 1 to 160 characters.');
  }
  return name;
}

function validateBootstrapPassword(value) {
  if (!isValidPasswordLength(value)) {
    throw new IdentityError('INVALID_INPUT', 'Manager password must contain at least ' + MIN_PASSWORD_LENGTH + ' characters.');
  }
  return value;
}

/**
 * First-run-only bootstrap. This operation is deliberately restricted to the
 * disposable POC migration identity and an entirely empty clinic schema.
 * It creates the clinic identity, the first Manager and the first enrolled
 * device in one transaction. The private device key never enters PostgreSQL.
 */
export async function bootstrapFirstManager(pool, input) {
  const usernameDisplay = typeof input?.username === 'string' ? input.username.trim() : input?.username;
  const username = normalizeUsername(input?.username);
  const displayName = normalizeDisplayName(input?.displayName);
  const password = validateBootstrapPassword(input?.password);
  const deviceId = requireUuid(input?.deviceId, 'deviceId');
  const deviceName = normalizeDeviceName(input?.deviceName);
  const publicKeyPem = input?.publicKeyPem;
  const privateKeyPem = input?.privateKeyPem;
  const fingerprint = inspectEd25519PublicKey(publicKeyPem);
  const timeZone = input?.timeZone ?? 'Asia/Tehran';
  let clinicTimeZone = timeZone;
  if (typeof timeZone !== 'string' || timeZone.length < 1 || timeZone.length > 80) {
    throw new IdentityError('INVALID_INPUT', 'Clinic time zone is invalid.');
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date(0));
  } catch {
    throw new IdentityError('INVALID_INPUT', 'Clinic time zone is not supported.');
  }

  const enrollmentToken = createOpaqueToken();
  let enrollmentProof;
  try {
    enrollmentProof = signDeviceChallenge(privateKeyPem, enrollmentToken);
  } catch {
    throw new IdentityError('INVALID_DEVICE_KEY', 'The supplied device private key is invalid.');
  }
  if (!verifyDeviceChallenge(publicKeyPem, enrollmentToken, enrollmentProof)) {
    throw new IdentityError('INVALID_DEVICE_KEY', 'The supplied device public and private keys do not match.');
  }
  const passwordHash = await hashPassword(password);
  const userId = randomUUID();
  let clinicInstanceId = randomUUID();
  const challengeId = randomUUID();
  const requestId = randomUUID();
  const fingerprintValue = fingerprint;

  return inTransaction(pool, async (client) => {
    const dbIdentity = await client.query(
      'SELECT current_database() AS database_name, current_user AS role_name',
    );
    if (!/(?:_poc|_test)$/.test(dbIdentity.rows[0].database_name)
      || dbIdentity.rows[0].role_name !== 'dr_host_migrator') {
      throw new IdentityError('BOOTSTRAP_ENVIRONMENT_REJECTED', 'First-run bootstrap requires the disposable POC database and migration role.');
    }

    const guard = await client.query(
      'SELECT active_manager_count, manager_state_version FROM dr.security_guard WHERE singleton = TRUE FOR UPDATE',
    );
    if (guard.rowCount !== 1) {
      throw new IdentityError('BOOTSTRAP_STATE_INVALID', 'The Manager security guard is missing.');
    }
    const existing = await client.query(
      'SELECT ' +
      '(SELECT count(*) FROM dr.clinic_instance) AS clinic_count, ' +
      '(SELECT count(*) FROM dr.users) AS user_count, ' +
      '(SELECT count(*) FROM dr.permission_catalogue) AS permission_count, ' +
      '(SELECT count(*) FROM dr.user_permission_grants) AS grant_count, ' +
      '(SELECT count(*) FROM dr.business_number_counters) AS counter_count, ' +
      '(SELECT count(*) FROM dr.audit_events) AS audit_count, ' +
      '(SELECT count(*) FROM dr.idempotency_records) AS idempotency_count, ' +
      '(SELECT count(*) FROM dr.devices) AS device_count, ' +
      '(SELECT count(*) FROM dr.device_enrollment_challenges) AS enrollment_count, ' +
      '(SELECT count(*) FROM dr.device_auth_challenges) AS device_challenge_count, ' +
      '(SELECT count(*) FROM dr.device_login_rate_limits) AS device_limit_count, ' +
      '(SELECT count(*) FROM dr.user_login_rate_limits) AS user_limit_count, ' +
      '(SELECT count(*) FROM dr.user_sessions) AS session_count',
    );
    const state = existing.rows[0];
    // Migrations 0006+ seed the immutable permission catalogue before first-run
    // bootstrap. Those canonical reference rows are expected baseline data,
    // not evidence that a clinic or user has already been initialized.
    const permissionCount = Number(state.permission_count);
    const clinicCount = String(state.clinic_count);
    const clinicState = Object.entries(state)
      .filter(([key]) => key !== 'permission_count' && key !== 'clinic_count');
    if (
      !Number.isSafeInteger(permissionCount) || permissionCount < 1
      || !['0', '1'].includes(clinicCount)
      || clinicState.some(([, count]) => count !== '0')
      || guard.rows[0].active_manager_count !== '0'
      || guard.rows[0].manager_state_version !== '0'
    ) {
      throw new IdentityError('BOOTSTRAP_ALREADY_COMPLETED', 'First-run bootstrap is available only before any account, device or operational data exists.');
    }

    if (clinicCount === '0') {
      await client.query(
        'INSERT INTO dr.clinic_instance (singleton, clinic_instance_id, time_zone) VALUES (TRUE, $1, $2)',
        [clinicInstanceId, clinicTimeZone],
      );
    } else {
      // Preserve a previously-created singleton clinic identity if an earlier
      // setup attempt stopped before creating the first Manager.
      const existingClinic = await client.query(
        'SELECT clinic_instance_id, time_zone FROM dr.clinic_instance WHERE singleton = TRUE FOR UPDATE',
      );
      if (existingClinic.rowCount !== 1) {
        throw new IdentityError('BOOTSTRAP_STATE_INVALID', 'The existing clinic identity could not be read safely.');
      }
      clinicInstanceId = existingClinic.rows[0].clinic_instance_id;
      clinicTimeZone = existingClinic.rows[0].time_zone;
    }
    await client.query(
      'INSERT INTO dr.users (user_id, username, username_normalized, display_name, password_hash, is_manager, is_active) ' +
      'VALUES ($1, $2, $3, $4, $5, TRUE, TRUE)',
      [userId, usernameDisplay, username, displayName, passwordHash],
    );

    await client.query(
      "INSERT INTO dr.device_enrollment_challenges " +
      "(challenge_id, challenge_token_hash, device_name, device_public_key_pem, " +
      "device_public_key_fingerprint, approved_by_user_id, expires_at) " +
      "VALUES ($1, $2, $3, $4, $5, $6, clock_timestamp() + ($7 * INTERVAL '1 second'))",
      [challengeId, hashOpaqueToken(enrollmentToken), deviceName, publicKeyPem, fingerprintValue, userId, ENROLLMENT_TTL_SECONDS],
    );
    await client.query(
      "INSERT INTO dr.devices " +
      "(device_id, device_name, device_public_key_pem, device_public_key_fingerprint, " +
      "status, enrollment_challenge_id, enrolled_by_user_id) " +
      "VALUES ($1, $2, $3, $4, 'active', $5, $6)",
      [deviceId, deviceName, publicKeyPem, fingerprintValue, challengeId, userId],
    );
    await client.query(
      'UPDATE dr.device_enrollment_challenges SET consumed_at = clock_timestamp() WHERE challenge_id = $1',
      [challengeId],
    );

    await client.query(
      "INSERT INTO dr.audit_events " +
      "(event_id, actor_user_id, command_id, entity_type, entity_id, request_id, details) " +
      "VALUES ($1, $2, 'host.bootstrap.first_manager', 'user', $3, $4, $5::jsonb)",
      [randomUUID(), userId, userId, requestId, JSON.stringify({ username, isManager: true })],
    );
    await client.query(
      "INSERT INTO dr.audit_events " +
      "(event_id, actor_user_id, command_id, entity_type, entity_id, request_id, details) " +
      "VALUES ($1, $2, 'host.bootstrap.first_device', 'device', $3, $4, $5::jsonb)",
      [randomUUID(), userId, deviceId, randomUUID(), JSON.stringify({ deviceName, publicKeyFingerprint: fingerprintValue })],
    );

    return Object.freeze({
      clinicInstanceId,
      managerUserId: userId,
      username,
      deviceId,
      deviceName,
      devicePublicKeyFingerprint: fingerprintValue,
    });
  });
}


/**
 * Locally re-enroll this Windows profile when the Host database already has
 * an active Manager but this profile has no DPAPI device key. The installer
 * must prove the existing Manager password through the dedicated Migrator
 * connection; the private key is generated and retained by the local CLI.
 * This is a recovery/bootstrap operation, not a Runtime API or permission
 * bypass available to an ordinary application account.
 */
export async function registerManagerRecoveryDevice(pool, input) {
  const username = normalizeUsername(input?.username);
  const password = validateBootstrapPassword(input?.password);
  const deviceId = requireUuid(input?.deviceId, 'deviceId');
  const deviceName = normalizeDeviceName(input?.deviceName);
  const publicKeyPem = input?.publicKeyPem;
  const privateKeyPem = input?.privateKeyPem;
  const fingerprint = inspectEd25519PublicKey(publicKeyPem);
  const recoveryToken = createOpaqueToken();
  let proof;
  try {
    proof = signDeviceChallenge(privateKeyPem, recoveryToken);
  } catch {
    throw new IdentityError('INVALID_DEVICE_KEY', 'The supplied device private key is invalid.');
  }
  if (!verifyDeviceChallenge(publicKeyPem, recoveryToken, proof)) {
    throw new IdentityError('INVALID_DEVICE_KEY', 'The supplied device public and private keys do not match.');
  }

  return inTransaction(pool, async (client) => {
    const dbIdentity = await client.query(
      'SELECT current_database() AS database_name, current_user AS role_name',
    );
    if (!/(?:_poc|_test)$/.test(dbIdentity.rows[0].database_name)
      || dbIdentity.rows[0].database_name === 'dr_host_integration_poc'
      || dbIdentity.rows[0].role_name !== 'dr_host_migrator') {
      throw new IdentityError('BOOTSTRAP_ENVIRONMENT_REJECTED', 'Manager device recovery requires the persistent disposable POC database and migration role.');
    }

    const selected = await client.query(
      'SELECT user_id, password_hash, is_manager, is_active FROM dr.users ' +
      'WHERE username_normalized = $1 FOR UPDATE',
      [username],
    );
    const manager = selected.rows[0];
    const supportedHash = typeof manager?.password_hash === 'string'
      && /^scrypt\$1\$32768\$8\$1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{86}$/.test(manager.password_hash);
    const passwordMatches = await verifyPassword(
      password,
      supportedHash ? manager.password_hash : await DUMMY_LOGIN_HASH_PROMISE,
    );
    if (!manager || !manager.is_manager || !manager.is_active || !supportedHash || !passwordMatches) {
      throw new IdentityError('MANAGER_CREDENTIALS_INVALID', 'The existing active Manager credentials could not be verified.');
    }

    const guard = await client.query(
      'SELECT active_manager_count FROM dr.security_guard WHERE singleton = TRUE FOR UPDATE',
    );
    if (guard.rowCount !== 1 || Number(guard.rows[0].active_manager_count) < 1) {
      throw new IdentityError('BOOTSTRAP_STATE_INVALID', 'No active Manager is available for device recovery.');
    }

    // Some earlier POC initialization attempts created Manager accounts before
    // persisting the singleton clinic identity. Repair only that one missing
    // row, and only after the existing Manager password has been verified.
    // The clinic record, its audit event and this device recovery share one
    // transaction; no existing account or clinic data is overwritten.
    const clinic = await client.query(
      'SELECT clinic_instance_id, time_zone FROM dr.clinic_instance WHERE singleton = TRUE FOR UPDATE',
    );
    if (clinic.rowCount > 1) {
      throw new IdentityError('BOOTSTRAP_STATE_INVALID', 'Multiple clinic identity rows were found; recovery is unsafe.');
    }
    let clinicInstanceId;
    let clinicIdentityCreated = false;
    const requestId = randomUUID();
    if (clinic.rowCount === 0) {
      clinicInstanceId = randomUUID();
      await client.query(
        'INSERT INTO dr.clinic_instance (singleton, clinic_instance_id, time_zone) VALUES (TRUE, $1, $2)',
        [clinicInstanceId, 'Asia/Tehran'],
      );
      await client.query(
        'INSERT INTO dr.audit_events ' +
        '(event_id, actor_user_id, command_id, entity_type, entity_id, request_id, details) ' +
        "VALUES ($1, $2, 'host.bootstrap.clinic_identity_recovery', 'clinic_instance', $3, $4, $5::jsonb)",
        [randomUUID(), manager.user_id, clinicInstanceId, requestId, JSON.stringify({
          timeZone: 'Asia/Tehran',
          recovery: true,
          reason: 'Missing clinic singleton restored after active Manager authentication',
        })],
      );
      clinicIdentityCreated = true;
    } else {
      clinicInstanceId = clinic.rows[0].clinic_instance_id;
      if (typeof clinicInstanceId !== 'string' || !clinicInstanceId) {
        throw new IdentityError('BOOTSTRAP_STATE_INVALID', 'The existing clinic identity is malformed.');
      }
    }

    // A previous attempt may have saved the DPAPI key locally and then been
    // interrupted. Reuse its exact active device record instead of creating
    // a duplicate; reject key/ID collisions and revoked identities.
    const existingDevice = await client.query(
      'SELECT device_id, status, device_public_key_fingerprint FROM dr.devices ' +
      'WHERE device_id = $1 OR device_public_key_fingerprint = $2 FOR UPDATE',
      [deviceId, fingerprint],
    );
    let deviceAlreadyRegistered = false;
    if (existingDevice.rowCount > 0) {
      const row = existingDevice.rows[0];
      if (
        existingDevice.rowCount !== 1
        || row.device_id !== deviceId
        || row.device_public_key_fingerprint !== fingerprint
        || row.status !== 'active'
      ) {
        throw new IdentityError('DEVICE_KEY_ALREADY_REGISTERED', 'This device identity conflicts with an existing or revoked device.');
      }
      deviceAlreadyRegistered = true;
    } else {
      const challengeId = randomUUID();
      const fingerprintValue = fingerprint;
      await client.query(
        'INSERT INTO dr.device_enrollment_challenges ' +
        '(challenge_id, challenge_token_hash, device_name, device_public_key_pem, ' +
        'device_public_key_fingerprint, approved_by_user_id, expires_at) ' +
        "VALUES ($1, $2, $3, $4, $5, $6, clock_timestamp() + ($7 * INTERVAL '1 second'))",
        [challengeId, hashOpaqueToken(recoveryToken), deviceName, publicKeyPem, fingerprintValue, manager.user_id, ENROLLMENT_TTL_SECONDS],
      );
      await client.query(
        'INSERT INTO dr.devices ' +
        '(device_id, device_name, device_public_key_pem, device_public_key_fingerprint, ' +
        "status, enrollment_challenge_id, enrolled_by_user_id) " +
        "VALUES ($1, $2, $3, $4, 'active', $5, $6)",
        [deviceId, deviceName, publicKeyPem, fingerprintValue, challengeId, manager.user_id],
      );
      await client.query(
        'UPDATE dr.device_enrollment_challenges SET consumed_at = clock_timestamp() WHERE challenge_id = $1',
        [challengeId],
      );
      await client.query(
        'INSERT INTO dr.audit_events ' +
        '(event_id, actor_user_id, command_id, entity_type, entity_id, request_id, details) ' +
        "VALUES ($1, $2, 'host.bootstrap.manager_device_recovery', 'device', $3, $4, $5::jsonb)",
        [randomUUID(), manager.user_id, deviceId, requestId, JSON.stringify({
          deviceName, publicKeyFingerprint: fingerprint, recovery: true,
        })],
      );
    }

    return Object.freeze({
      clinicInstanceId,
      clinicIdentityCreated,
      deviceId,
      deviceName,
      deviceAlreadyRegistered,
      managerUserId: manager.user_id,
      devicePublicKeyFingerprint: fingerprint,
    });
  });
}

export async function issueDeviceEnrollmentChallenge(pool, input) {
  const managerUserId = requireUuid(input?.managerUserId, 'managerUserId');
  const deviceName = normalizeDeviceName(input?.deviceName);
  const publicKeyPem = input?.publicKeyPem;
  const fingerprint = inspectEd25519PublicKey(publicKeyPem);
  const challenge = createOpaqueToken();
  const challengeHash = hashOpaqueToken(challenge);
  const challengeId = randomUUID();

  const row = await inTransaction(pool, async (client) => {
    await requireActiveManager(client, managerUserId);
    const existing = await client.query(
      'SELECT device_id FROM dr.devices WHERE device_public_key_fingerprint = $1 FOR UPDATE',
      [fingerprint],
    );
    if (existing.rowCount > 0) {
      throw new IdentityError('DEVICE_KEY_ALREADY_REGISTERED', 'This device key has already been registered.');
    }
    const inserted = await client.query(
      "INSERT INTO dr.device_enrollment_challenges " +
      "(challenge_id, challenge_token_hash, device_name, device_public_key_pem, " +
      "device_public_key_fingerprint, approved_by_user_id, expires_at) " +
      "VALUES ($1, $2, $3, $4, $5, $6, clock_timestamp() + ($7 * INTERVAL '1 second')) " +
      'RETURNING created_at, expires_at',
      [challengeId, challengeHash, deviceName, publicKeyPem, fingerprint, managerUserId, ENROLLMENT_TTL_SECONDS],
    );
    return inserted.rows[0];
  });

  return Object.freeze({
    challengeId,
    challenge,
    deviceName,
    devicePublicKeyFingerprint: fingerprint,
    expiresAt: new Date(row.expires_at).toISOString(),
  });
}

/**
 * Complete enrollment only after the candidate device signs the one-time
 * challenge with the private key corresponding to the previously approved
 * public key. The challenge row is locked and consumed in one transaction.
 */
export async function completeDeviceEnrollment(pool, input) {
  const challenge = input?.challenge;
  const signature = input?.signature;
  validateChallengeAndSignature(challenge, signature);
  const challengeHash = hashOpaqueToken(challenge);

  return inTransaction(pool, async (client) => {
    const selected = await client.query(
      "SELECT challenge_id, device_name, device_public_key_pem, " +
      "device_public_key_fingerprint, approved_by_user_id, consumed_at, cancelled_at, expires_at, " +
      "expires_at <= clock_timestamp() AS is_expired " +
      "FROM dr.device_enrollment_challenges WHERE challenge_token_hash = $1 FOR UPDATE",
      [challengeHash],
    );
    if (selected.rowCount !== 1) {
      throw new IdentityError('INVALID_CHALLENGE', 'Enrollment challenge is invalid.');
    }
    const row = selected.rows[0];
    if (row.consumed_at || row.cancelled_at || row.is_expired) {
      throw new IdentityError('CHALLENGE_UNAVAILABLE', 'Enrollment challenge is expired or already used.');
    }
    await requireActiveManager(client, row.approved_by_user_id);
    if (!verifyDeviceChallenge(row.device_public_key_pem, challenge, signature)) {
      throw new IdentityError('INVALID_PROOF', 'Device proof did not match the approved public key.');
    }

    const deviceId = randomUUID();
    await client.query(
      "INSERT INTO dr.devices " +
      "(device_id, device_name, device_public_key_pem, device_public_key_fingerprint, " +
      "status, enrollment_challenge_id, enrolled_by_user_id) " +
      "VALUES ($1, $2, $3, $4, 'active', $5, $6)",
      [deviceId, row.device_name, row.device_public_key_pem, row.device_public_key_fingerprint, row.challenge_id, row.approved_by_user_id],
    );
    await client.query(
      'UPDATE dr.device_enrollment_challenges SET consumed_at = clock_timestamp() ' +
      'WHERE challenge_id = $1 AND consumed_at IS NULL AND cancelled_at IS NULL',
      [row.challenge_id],
    );
    return Object.freeze({
      deviceId,
      deviceName: row.device_name,
      devicePublicKeyFingerprint: row.device_public_key_fingerprint.trim(),
      enrolledAt: new Date().toISOString(),
    });
  });
}

export async function issueDeviceAuthenticationChallenge(pool, input) {
  const deviceId = requireUuid(input?.deviceId, 'deviceId');
  const challenge = createOpaqueToken();
  const challengeId = randomUUID();
  const row = await inTransaction(pool, async (client) => {
    const device = await client.query(
      "SELECT device_id FROM dr.devices WHERE device_id = $1 AND status = 'active' FOR UPDATE",
      [deviceId],
    );
    if (device.rowCount !== 1) return null;
    // Keep only one outstanding proof challenge per device and prune expired history.
    await client.query(
      'UPDATE dr.device_auth_challenges SET consumed_at = clock_timestamp() ' +
      'WHERE device_id = $1 AND consumed_at IS NULL',
      [deviceId],
    );
    await client.query(
      "DELETE FROM dr.device_auth_challenges WHERE created_at < clock_timestamp() - INTERVAL '1 day'",
    );
    const inserted = await client.query(
      "INSERT INTO dr.device_auth_challenges " +
      "(challenge_id, device_id, challenge_token_hash, expires_at) " +
      "VALUES ($1, $2, $3, clock_timestamp() + ($4 * INTERVAL '1 second')) " +
      'RETURNING expires_at',
      [challengeId, deviceId, hashOpaqueToken(challenge), DEVICE_AUTH_TTL_SECONDS],
    );
    return inserted.rows[0];
  });
  if (!row) return null;
  return Object.freeze({
    challengeId,
    challenge,
    expiresAt: new Date(row.expires_at).toISOString(),
  });
}

async function prepareLoginAttempt(pool, input, userCandidate) {
  const challengeHash = hashOpaqueToken(input.challenge);
  return inTransaction(pool, async (client) => {
    const device = await client.query(
      "SELECT device_id, device_public_key_pem FROM dr.devices " +
      "WHERE device_id = $1 AND status = 'active' FOR UPDATE",
      [input.deviceId],
    );
    if (device.rowCount !== 1) return { allowed: false };

    const challenge = await client.query(
      "SELECT challenge_id, expires_at, consumed_at, " +
      "expires_at <= clock_timestamp() AS is_expired " +
      "FROM dr.device_auth_challenges " +
      "WHERE challenge_token_hash = $1 AND device_id = $2 FOR UPDATE",
      [challengeHash, input.deviceId],
    );
    if (
      challenge.rowCount !== 1
      || challenge.rows[0].consumed_at
      || challenge.rows[0].is_expired
    ) return { allowed: false };

    if (!verifyDeviceChallenge(device.rows[0].device_public_key_pem, input.challenge, input.signature)) {
      await client.query(
        'UPDATE dr.device_auth_challenges SET consumed_at = clock_timestamp() WHERE challenge_id = $1',
        [challenge.rows[0].challenge_id],
      );
      return { allowed: false };
    }

    await client.query(
      'UPDATE dr.device_auth_challenges SET consumed_at = clock_timestamp() WHERE challenge_id = $1',
      [challenge.rows[0].challenge_id],
    );

    await client.query(
      'INSERT INTO dr.device_login_rate_limits (device_id) VALUES ($1) ON CONFLICT (device_id) DO NOTHING',
      [input.deviceId],
    );
    if (userCandidate) {
      await client.query(
        'INSERT INTO dr.user_login_rate_limits (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING',
        [userCandidate.user_id],
      );
    }

    const deviceLimit = await client.query(
      "SELECT window_started_at, attempt_count, locked_until, " +
      "(window_started_at <= clock_timestamp() - INTERVAL '15 minutes') AS window_expired, " +
      "(locked_until IS NOT NULL AND locked_until > clock_timestamp()) AS is_locked " +
      "FROM dr.device_login_rate_limits WHERE device_id = $1 FOR UPDATE",
      [input.deviceId],
    );
    let userLimit = null;
    if (userCandidate) {
      userLimit = await client.query(
        "SELECT window_started_at, attempt_count, locked_until, " +
        "(window_started_at <= clock_timestamp() - INTERVAL '15 minutes') AS window_expired, " +
        "(locked_until IS NOT NULL AND locked_until > clock_timestamp()) AS is_locked " +
        "FROM dr.user_login_rate_limits WHERE user_id = $1 FOR UPDATE",
        [userCandidate.user_id],
      );
    }
    const deviceExpired = deviceLimit.rows[0].window_expired;
    const userExpired = userLimit ? userLimit.rows[0].window_expired : false;
    // An active lock must take precedence over the rolling counter window.
    if (deviceLimit.rows[0].is_locked || (userLimit && userLimit.rows[0].is_locked)) {
      return { allowed: false };
    }

    const nextDeviceCount = deviceExpired ? 1 : deviceLimit.rows[0].attempt_count + 1;
    await client.query(
      'UPDATE dr.device_login_rate_limits SET window_started_at = CASE WHEN $2 THEN clock_timestamp() ELSE window_started_at END, ' +
      'attempt_count = $3::integer, locked_until = CASE WHEN $3::integer >= $4::integer THEN clock_timestamp() + ($5::integer * INTERVAL \'1 second\') ELSE locked_until END, ' +
      'updated_at = clock_timestamp() WHERE device_id = $1',
      [input.deviceId, deviceExpired, nextDeviceCount, DEVICE_LOGIN_LIMIT, LOGIN_LOCK_SECONDS],
    );
    let nextUserCount = null;
    if (userCandidate) {
      nextUserCount = userExpired ? 1 : userLimit.rows[0].attempt_count + 1;
      await client.query(
        'UPDATE dr.user_login_rate_limits SET window_started_at = CASE WHEN $2 THEN clock_timestamp() ELSE window_started_at END, ' +
        'attempt_count = $3::integer, locked_until = CASE WHEN $3::integer >= $4::integer THEN clock_timestamp() + ($5::integer * INTERVAL \'1 second\') ELSE locked_until END, ' +
        'updated_at = clock_timestamp() WHERE user_id = $1',
        [userCandidate.user_id, userExpired, nextUserCount, USER_LOGIN_LIMIT, LOGIN_LOCK_SECONDS],
      );
    }

    return {
      allowed: true,
      userAttemptCount: nextUserCount,
      deviceAttemptCount: nextDeviceCount,
      challengeId: challenge.rows[0].challenge_id,
    };
  });
}

/**
 * The only POC path that creates a user session is password login combined
 * with a fresh Ed25519 proof from the enrolled device. The raw access token
 * is returned once; only its digest is stored.
 *
 * Login failure is deliberately generic (null) for unknown account, bad
 * password, invalid device proof, expired/replayed challenge and revoked
 * device. Rate limits are stored centrally in PostgreSQL for all Clients.
 */
export async function loginWithPassword(pool, input) {
  const deviceId = requireUuid(input?.deviceId, 'deviceId');
  const username = normalizeUsername(input?.username);
  if (typeof input?.password !== 'string' || input.password.length === 0 || input.password.length > 1024) {
    throw new IdentityError('INVALID_INPUT', 'Password is required and must be at most 1024 characters.');
  }
  validateChallengeAndSignature(input?.challenge, input?.signature);
  const ttlSeconds = input?.ttlSeconds ?? 28_800;
  if (!Number.isSafeInteger(ttlSeconds)
    || ttlSeconds < SESSION_TTL_MIN_SECONDS
    || ttlSeconds > SESSION_TTL_MAX_SECONDS) {
    throw new IdentityError('INVALID_INPUT', 'Session TTL must be between five minutes and 24 hours.');
  }

  const userLookup = await pool.query(
    'SELECT user_id, password_hash, is_active, auth_version FROM dr.users WHERE username_normalized = $1',
    [username],
  );
  const candidate = userLookup.rowCount === 1 ? userLookup.rows[0] : null;
  const attempt = await prepareLoginAttempt(pool, {
    deviceId,
    challenge: input.challenge,
    signature: input.signature,
  }, candidate);
  if (!attempt.allowed) {
    // Do a dummy KDF for validly shaped requests to avoid revealing whether
    // the device/account was rejected before password verification.
    await verifyPassword(input.password, await DUMMY_LOGIN_HASH_PROMISE);
    return null;
  }

  const supportedHash = typeof candidate?.password_hash === 'string'
    && /^scrypt\$1\$32768\$8\$1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{86}$/.test(candidate.password_hash);
  const passwordHash = candidate?.is_active && supportedHash
    ? candidate.password_hash
    : await DUMMY_LOGIN_HASH_PROMISE;
  const passwordMatches = await verifyPassword(input.password, passwordHash);
  if (!candidate || !candidate.is_active || !supportedHash || !passwordMatches) return null;

  const token = createOpaqueToken();
  const tokenHash = hashOpaqueToken(token);
  const sessionId = randomUUID();
  const row = await inTransaction(pool, async (client) => {
    // Lock order is user -> device -> rate limit, matching session validation
    // and revocation paths and rechecking mutable credentials after scrypt.
    const user = await client.query(
      'SELECT user_id, username, display_name, is_manager, is_active, auth_version, password_hash ' +
      'FROM dr.users WHERE user_id = $1 FOR UPDATE',
      [candidate.user_id],
    );
    if (
      user.rowCount !== 1
      || !user.rows[0].is_active
      || user.rows[0].auth_version !== candidate.auth_version
      || user.rows[0].password_hash !== candidate.password_hash
    ) return null;

    const device = await client.query(
      "SELECT device_id FROM dr.devices WHERE device_id = $1 AND status = 'active' FOR UPDATE",
      [deviceId],
    );
    if (device.rowCount !== 1) return null;

    const challengeCheck = await client.query(
      'SELECT challenge_id, consumed_at FROM dr.device_auth_challenges WHERE challenge_id = $1 AND device_id = $2',
      [attempt.challengeId, deviceId],
    );
    if (challengeCheck.rowCount !== 1 || !challengeCheck.rows[0].consumed_at) return null;

    const inserted = await client.query(
      'INSERT INTO dr.user_sessions ' +
      '(session_id, access_token_hash, user_id, device_id, auth_version_snapshot, expires_at) ' +
      "VALUES ($1, $2, $3, $4, $5, clock_timestamp() + ($6 * INTERVAL '1 second')) " +
      'RETURNING issued_at, expires_at',
      [sessionId, tokenHash, candidate.user_id, deviceId, user.rows[0].auth_version, ttlSeconds],
    );
    await client.query(
      'UPDATE dr.device_login_rate_limits SET attempt_count = 0, window_started_at = clock_timestamp(), locked_until = NULL, updated_at = clock_timestamp() WHERE device_id = $1',
      [deviceId],
    );
    await client.query(
      'UPDATE dr.user_login_rate_limits SET attempt_count = 0, window_started_at = clock_timestamp(), locked_until = NULL, updated_at = clock_timestamp() WHERE user_id = $1',
      [candidate.user_id],
    );
    return inserted.rows[0];
  });
  if (!row) return null;

  return Object.freeze({
    sessionId,
    accessToken: token,
    issuedAt: new Date(row.issued_at).toISOString(),
    expiresAt: new Date(row.expires_at).toISOString(),
  });
}

/**
 * Returns null for every invalid/expired/revoked condition to avoid revealing
 * whether a token, account or device exists. The supplied device ID is part
 * of the session binding and must match.
 */
export async function authenticateUserSession(pool, input) {
  const accessToken = input?.accessToken;
  if (typeof accessToken !== 'string' || accessToken.length < 40 || accessToken.length > 128) return null;
  let deviceId;
  try {
    deviceId = requireUuid(input?.deviceId, 'deviceId');
  } catch {
    return null;
  }
  const tokenHash = hashOpaqueToken(accessToken);

  return inTransaction(pool, async (client) => {
    // Lock in the same order used by session creation and device revocation:
    // user -> device -> session.
    const candidate = await client.query(
      'SELECT session_id, user_id FROM dr.user_sessions WHERE access_token_hash = $1 AND device_id = $2',
      [tokenHash, deviceId],
    );
    if (candidate.rowCount !== 1) return null;

    const user = await client.query(
      'SELECT user_id, username, display_name, is_manager, auth_version ' +
      'FROM dr.users WHERE user_id = $1 AND is_active = TRUE FOR UPDATE',
      [candidate.rows[0].user_id],
    );
    if (user.rowCount !== 1) return null;

    const device = await client.query(
      "SELECT device_id FROM dr.devices WHERE device_id = $1 AND status = 'active' FOR UPDATE",
      [deviceId],
    );
    if (device.rowCount !== 1) return null;

    const session = await client.query(
      'SELECT session_id, user_id, device_id, auth_version_snapshot ' +
      'FROM dr.user_sessions ' +
      'WHERE session_id = $1 AND access_token_hash = $2 ' +
      'AND revoked_at IS NULL AND expires_at > clock_timestamp() ' +
      'FOR UPDATE',
      [candidate.rows[0].session_id, tokenHash],
    );
    if (
      session.rowCount !== 1
      || session.rows[0].user_id !== user.rows[0].user_id
      || session.rows[0].device_id !== deviceId
      || session.rows[0].auth_version_snapshot !== user.rows[0].auth_version
    ) return null;

    // The Renderer needs an authoritative permission snapshot to decide which
    // controls to show. Hold the same shared transaction lock used by Host
    // queries and commands while reading grants and scope version metadata.
    // Actual patient/doctor/insurer/staff scope checks remain server-side.
    let effectivePermissions;
    if (user.rows[0].is_manager === true) {
      effectivePermissions = Object.freeze({
        mode: 'manager',
        permissionIds: Object.freeze([]),
        grantSetVersion: null,
        resourceScopeSetVersion: null,
      });
    } else {
      await acquireUserPermissionSetSharedTransactionLock(client, user.rows[0].user_id);
      const grantVersion = await client.query(
        'SELECT grant_set_version::text AS grant_version ' +
        'FROM dr.user_permission_set_versions WHERE user_id = $1',
        [user.rows[0].user_id],
      );
      const scopeVersion = await client.query(
        'SELECT scope_set_version::text AS scope_version ' +
        'FROM dr.user_resource_scope_set_versions WHERE user_id = $1',
        [user.rows[0].user_id],
      );
      if (grantVersion.rowCount !== 1 || scopeVersion.rowCount !== 1) {
        throw new Error('SESSION_AUTHORIZATION_STATE_INVALID');
      }
      const grantSetVersion = grantVersion.rows[0].grant_version;
      const resourceScopeSetVersion = scopeVersion.rows[0].scope_version;
      const validVersion = (value) => typeof value === 'string'
        && /^(0|[1-9][0-9]{0,18})$/.test(value)
        && BigInt(value) <= 9_223_372_036_854_775_807n;
      if (!validVersion(grantSetVersion) || !validVersion(resourceScopeSetVersion)) {
        throw new Error('SESSION_AUTHORIZATION_STATE_INVALID');
      }
      const grants = await client.query(
        'SELECT g.permission_id FROM dr.user_permission_grants g ' +
        'JOIN dr.permission_catalogue p ON p.permission_id = g.permission_id AND p.assignable = TRUE ' +
        'WHERE g.user_id = $1 ORDER BY g.permission_id LIMIT 257',
        [user.rows[0].user_id],
      );
      if (grants.rows.length > 256) throw new Error('SESSION_PERMISSION_SET_TOO_LARGE');
      const permissionIds = grants.rows.map((row) => row.permission_id);
      if (permissionIds.some((permissionId) => typeof permissionId !== 'string'
        || !/^[a-z][a-z0-9_]*(?:[.][a-z0-9_]+)*$/.test(permissionId))) {
        throw new Error('SESSION_PERMISSION_SET_INVALID');
      }
      effectivePermissions = Object.freeze({
        mode: 'explicit',
        permissionIds: Object.freeze(permissionIds),
        grantSetVersion,
        resourceScopeSetVersion,
      });
    }

    await client.query(
      'UPDATE dr.user_sessions SET last_seen_at = clock_timestamp() WHERE session_id = $1',
      [session.rows[0].session_id],
    );
    await client.query(
      'UPDATE dr.devices SET last_seen_at = clock_timestamp() WHERE device_id = $1',
      [deviceId],
    );
    return Object.freeze({
      sessionId: session.rows[0].session_id,
      userId: user.rows[0].user_id,
      deviceId,
      username: user.rows[0].username,
      displayName: user.rows[0].display_name,
      isManager: user.rows[0].is_manager,
      effectivePermissions,
    });
  });
}


export async function revokeUserSession(pool, input) {
  const accessToken = input?.accessToken;
  if (typeof accessToken !== 'string' || accessToken.length < 40 || accessToken.length > 128) {
    throw new IdentityError('INVALID_INPUT', 'A valid access token is required.');
  }
  const deviceId = requireUuid(input?.deviceId, 'deviceId');
  const tokenHash = hashOpaqueToken(accessToken);
  return inTransaction(pool, async (client) => {
    const result = await client.query(
      "UPDATE dr.user_sessions SET revoked_at = clock_timestamp(), revoke_reason = 'User logout' " +
      'WHERE access_token_hash = $1 AND device_id = $2 AND revoked_at IS NULL RETURNING session_id',
      [tokenHash, deviceId],
    );
    return result.rowCount === 1;
  });
}

export async function revokeDevice(pool, input) {
  const managerUserId = requireUuid(input?.managerUserId, 'managerUserId');
  const deviceId = requireUuid(input?.deviceId, 'deviceId');
  const reason = typeof input?.reason === 'string' ? input.reason.trim() : 'Manager revoked device';
  if (reason.length < 1 || reason.length > 80) {
    throw new IdentityError('INVALID_INPUT', 'Revocation reason must contain 1 to 80 characters.');
  }

  return inTransaction(pool, async (client) => {
    await requireActiveManager(client, managerUserId);
    const device = await client.query(
      'SELECT device_id, status FROM dr.devices WHERE device_id = $1 FOR UPDATE',
      [deviceId],
    );
    if (device.rowCount !== 1) return false;
    if (device.rows[0].status === 'revoked') return true;
    await client.query(
      "UPDATE dr.devices SET status = 'revoked', revoked_at = clock_timestamp() " +
      "WHERE device_id = $1 AND status = 'active'",
      [deviceId],
    );
    await client.query(
      'UPDATE dr.user_sessions SET revoked_at = clock_timestamp(), revoke_reason = $2 ' +
      'WHERE device_id = $1 AND revoked_at IS NULL',
      [deviceId, reason],
    );
    return true;
  });
}
