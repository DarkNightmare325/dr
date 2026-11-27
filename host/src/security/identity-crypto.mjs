import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  scrypt as scryptCallback,
  sign as cryptoSign,
  timingSafeEqual,
  verify as cryptoVerify,
} from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
const PASSWORD_KDF = Object.freeze({
  version: 1,
  cost: 32_768,
  blockSize: 8,
  parallelism: 1,
  keyLength: 64,
  maxMemory: 64 * 1024 * 1024,
});

function requireNonEmptyText(value, name, maxLength = 1024) {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) {
    throw new TypeError(`${name} must be a non-empty string of at most ${maxLength} characters.`);
  }
  return value;
}

/**
 * Creates a high-entropy opaque bearer value.
 * Persist only hashOpaqueToken(token), never this raw value.
 */
export function createOpaqueToken() {
  return randomBytes(32).toString('base64url');
}

export function hashOpaqueToken(token) {
  requireNonEmptyText(token, 'token', 512);
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/**
 * Generate an Ed25519 key pair for a device.
 * The caller must protect privateKeyPem in the OS credential store/DPAPI.
 * It must never be returned to a renderer or sent to the Host.
 */
export function createDeviceKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicKeyDer = publicKey.export({ type: 'spki', format: 'der' });
  return Object.freeze({
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    fingerprintSha256: createHash('sha256').update(publicKeyDer).digest('hex'),
  });
}

export function signDeviceChallenge(privateKeyPem, challenge) {
  requireNonEmptyText(privateKeyPem, 'privateKeyPem', 16_384);
  requireNonEmptyText(challenge, 'challenge', 512);
  return cryptoSign(null, Buffer.from(challenge, 'utf8'), privateKeyPem).toString('base64url');
}

/**
 * Device proofs are Ed25519-only. Unsupported key types and malformed
 * signatures fail closed; callers should not turn a false result into an
 * authenticated device state.
 */
export function verifyDeviceChallenge(publicKeyPem, challenge, signatureBase64Url) {
  try {
    requireNonEmptyText(publicKeyPem, 'publicKeyPem', 16_384);
    requireNonEmptyText(challenge, 'challenge', 512);
    requireNonEmptyText(signatureBase64Url, 'signature', 512);
    const publicKey = createPublicKey(publicKeyPem);
    if (publicKey.asymmetricKeyType !== 'ed25519') return false;
    const signature = Buffer.from(signatureBase64Url, 'base64url');
    if (signature.length !== 64 || signature.toString('base64url') !== signatureBase64Url) return false;
    return cryptoVerify(null, Buffer.from(challenge, 'utf8'), publicKey, signature);
  } catch {
    return false;
  }
}

/**
 * Versioned scrypt credential format. Parameters are fixed in code rather
 * than trusted from the stored hash, preventing a corrupted DB row from
 * requesting unbounded KDF work. Production password policy/rehash migration
 * remains a separate reviewed concern.
 */
export async function hashPassword(password) {
  requireNonEmptyText(password, 'password', 1024);
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, PASSWORD_KDF.keyLength, {
    N: PASSWORD_KDF.cost,
    r: PASSWORD_KDF.blockSize,
    p: PASSWORD_KDF.parallelism,
    maxmem: PASSWORD_KDF.maxMemory,
  });
  return [
    'scrypt',
    PASSWORD_KDF.version,
    PASSWORD_KDF.cost,
    PASSWORD_KDF.blockSize,
    PASSWORD_KDF.parallelism,
    salt.toString('base64url'),
    derived.toString('base64url'),
  ].join('$');
}

export async function verifyPassword(password, encodedHash) {
  if (typeof password !== 'string' || password.length === 0 || password.length > 1024) return false;
  if (typeof encodedHash !== 'string' || encodedHash.length > 512) return false;
  const parts = encodedHash.split('$');
  if (
    parts.length !== 7
    || parts[0] !== 'scrypt'
    || parts[1] !== String(PASSWORD_KDF.version)
    || parts[2] !== String(PASSWORD_KDF.cost)
    || parts[3] !== String(PASSWORD_KDF.blockSize)
    || parts[4] !== String(PASSWORD_KDF.parallelism)
  ) return false;

  try {
    const salt = Buffer.from(parts[5], 'base64url');
    const expected = Buffer.from(parts[6], 'base64url');
    if (salt.length !== 16 || expected.length !== PASSWORD_KDF.keyLength) return false;
    if (salt.toString('base64url') !== parts[5] || expected.toString('base64url') !== parts[6]) return false;
    const actual = await scrypt(password, salt, PASSWORD_KDF.keyLength, {
      N: PASSWORD_KDF.cost,
      r: PASSWORD_KDF.blockSize,
      p: PASSWORD_KDF.parallelism,
      maxmem: PASSWORD_KDF.maxMemory,
    });
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}


const DEVICE_REQUEST_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DEVICE_REQUEST_NONCE = /^[A-Za-z0-9_-]{22}$/;

export function createDeviceRequestNonce() {
  return randomBytes(16).toString('base64url');
}

function deviceRequestMessage({
  deviceId,
  method,
  path,
  timestamp,
  nonce,
  body = Buffer.alloc(0),
}) {
  if (typeof deviceId !== 'string' || !DEVICE_REQUEST_UUID.test(deviceId)) {
    throw new TypeError('Device request ID must be a UUID.');
  }
  if (typeof method !== 'string' || !/^[A-Z]{3,10}$/.test(method)) {
    throw new TypeError('Device request method must be an uppercase HTTP method.');
  }
  if (typeof path !== 'string' || !path.startsWith('/') || path.length > 2048
    || path.includes('\r') || path.includes('\n')) {
    throw new TypeError('Device request path is invalid.');
  }
  if (typeof timestamp !== 'string' || !/^\d{13}$/.test(timestamp)
    || !Number.isSafeInteger(Number(timestamp))) {
    throw new TypeError('Device request timestamp must be Unix milliseconds.');
  }
  if (typeof nonce !== 'string' || !DEVICE_REQUEST_NONCE.test(nonce)) {
    throw new TypeError('Device request nonce must be 128-bit base64url.');
  }
  const nonceBytes = Buffer.from(nonce, 'base64url');
  if (nonceBytes.length !== 16 || nonceBytes.toString('base64url') !== nonce) {
    throw new TypeError('Device request nonce is not canonical base64url.');
  }
  const bodyBytes = Buffer.isBuffer(body) ? body : Buffer.from(body);
  if (bodyBytes.length > 24 * 1024) {
    throw new RangeError('Device request body exceeds the POC limit.');
  }
  const bodyHash = createHash('sha256').update(bodyBytes).digest('hex');
  return [
    'DR-DEVICE-REQUEST-V1',
    deviceId.toLowerCase(),
    method,
    path,
    timestamp,
    nonce,
    bodyHash,
  ].join('\n');
}
export function signDeviceRequest(privateKeyPem, request) {
  requireNonEmptyText(privateKeyPem, 'privateKeyPem', 16_384);
  return cryptoSign(null, Buffer.from(deviceRequestMessage(request), 'utf8'), privateKeyPem)
    .toString('base64url');
}

export function verifyDeviceRequest(publicKeyPem, request, signatureBase64Url) {
  try {
    requireNonEmptyText(publicKeyPem, 'publicKeyPem', 16_384);
    requireNonEmptyText(signatureBase64Url, 'signature', 256);
    const publicKey = createPublicKey(publicKeyPem);
    if (publicKey.asymmetricKeyType !== 'ed25519') return false;
    const signature = Buffer.from(signatureBase64Url, 'base64url');
    if (signature.length !== 64 || signature.toString('base64url') !== signatureBase64Url) return false;
    return cryptoVerify(
      null,
      Buffer.from(deviceRequestMessage(request), 'utf8'),
      publicKey,
      signature,
    );
  } catch {
    return false;
  }
}
