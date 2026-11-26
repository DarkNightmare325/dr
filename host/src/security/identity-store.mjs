import { createHash, createPublicKey, randomUUID } from 'node:crypto';
import {
  createOpaqueToken,
  hashOpaqueToken,
  verifyDeviceChallenge,
} from './identity-crypto.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SESSION_TTL_MIN_SECONDS = 300;
const SESSION_TTL_MAX_SECONDS = 86_400;
const ENROLLMENT_TTL_SECONDS = 300;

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
  const name = value.trim().replace(/\\s+/g, ' ');
  if (name.length < 1 || name.length > 100) {
    throw new IdentityError('INVALID_INPUT', 'Device name must contain 1 to 100 characters.');
  }
  return name;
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
  if (typeof challenge !== 'string' || challenge.length < 40 || challenge.length > 128) {
    throw new IdentityError('INVALID_CHALLENGE', 'Enrollment challenge is invalid.');
  }
  if (typeof signature !== 'string' || signature.length < 80 || signature.length > 256) {
    throw new IdentityError('INVALID_PROOF', 'Device proof is invalid.');
  }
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

export async function createUserSession(pool, input) {
  const userId = requireUuid(input?.userId, 'userId');
  const deviceId = requireUuid(input?.deviceId, 'deviceId');
  const ttlSeconds = input?.ttlSeconds ?? 28_800;
  if (!Number.isSafeInteger(ttlSeconds)
    || ttlSeconds < SESSION_TTL_MIN_SECONDS
    || ttlSeconds > SESSION_TTL_MAX_SECONDS) {
    throw new IdentityError('INVALID_INPUT', 'Session TTL must be between five minutes and 24 hours.');
  }

  const token = createOpaqueToken();
  const tokenHash = hashOpaqueToken(token);
  const sessionId = randomUUID();

  const row = await inTransaction(pool, async (client) => {
    const userResult = await client.query(
      'SELECT user_id, auth_version FROM dr.users WHERE user_id = $1 AND is_active = TRUE FOR UPDATE',
      [userId],
    );
    if (userResult.rowCount !== 1) {
      throw new IdentityError('ACCOUNT_UNAVAILABLE', 'User account is unavailable.');
    }
    const deviceResult = await client.query(
      "SELECT device_id FROM dr.devices WHERE device_id = $1 AND status = 'active' FOR UPDATE",
      [deviceId],
    );
    if (deviceResult.rowCount !== 1) {
      throw new IdentityError('DEVICE_UNAVAILABLE', 'Device is unavailable or revoked.');
    }
    const inserted = await client.query(
      "INSERT INTO dr.user_sessions " +
      "(session_id, access_token_hash, user_id, device_id, auth_version_snapshot, expires_at) " +
      "VALUES ($1, $2, $3, $4, $5, clock_timestamp() + ($6 * INTERVAL '1 second')) " +
      'RETURNING issued_at, expires_at',
      [sessionId, tokenHash, userId, deviceId, userResult.rows[0].auth_version, ttlSeconds],
    );
    return inserted.rows[0];
  });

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
    // user -> device -> session. This avoids lock-order inversions.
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
    });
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
