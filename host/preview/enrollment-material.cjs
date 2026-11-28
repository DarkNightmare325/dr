'use strict';

function isPresent(existsSync, filePath) {
  try { return existsSync(filePath) === true; } catch { return false; }
}

function inspectEnrollmentMaterial({
  paths,
  existsSync,
  readFile,
  readTrustBundle,
  loadDeviceKeyPair,
  validateEnrollmentRequest,
} = {}) {
  if (!paths || typeof paths !== 'object'
    || typeof existsSync !== 'function'
    || typeof readFile !== 'function'
    || typeof readTrustBundle !== 'function'
    || typeof loadDeviceKeyPair !== 'function'
    || typeof validateEnrollmentRequest !== 'function') {
    throw new TypeError('Enrollment material inspection requires trusted file and validator adapters.');
  }
  for (const key of ['deviceKeyPath', 'trustPath', 'pendingKeyPath', 'pendingRequestPath']) {
    if (typeof paths[key] !== 'string' || paths[key].length < 1) {
      throw new TypeError('Enrollment material path is missing: ' + key);
    }
  }

  const deviceKeyFilePresent = isPresent(existsSync, paths.deviceKeyPath);
  const trustFilePresent = isPresent(existsSync, paths.trustPath);
  const pendingKeyFilePresent = isPresent(existsSync, paths.pendingKeyPath);
  const pendingRequestFilePresent = isPresent(existsSync, paths.pendingRequestPath);
  const pendingEnrollmentFilesPresent = pendingKeyFilePresent || pendingRequestFilePresent;

  const state = {
    deviceKeyFilePresent,
    trustFilePresent,
    pendingEnrollmentFilesPresent,
    deviceConfigured: false,
    trustConfigured: false,
    pendingEnrollmentConfigured: false,
    deviceError: deviceKeyFilePresent ? 'HOST_DEVICE_IDENTITY_INVALID' : 'HOST_DEVICE_NOT_CONFIGURED',
    trustError: trustFilePresent ? 'HOST_TRUST_INVALID' : 'HOST_TRUST_NOT_CONFIGURED',
    pendingEnrollmentError: pendingEnrollmentFilesPresent ? 'PENDING_ENROLLMENT_CORRUPT' : null,
  };

  const operations = [];
  if (trustFilePresent) {
    operations.push((async () => {
      try {
        await readTrustBundle(paths.trustPath);
        state.trustConfigured = true;
        state.trustError = null;
      } catch {
        state.trustConfigured = false;
        state.trustError = 'HOST_TRUST_INVALID';
      }
    })());
  }
  if (deviceKeyFilePresent) {
    operations.push((async () => {
      try {
        const identity = await loadDeviceKeyPair(paths.deviceKeyPath);
        if (!identity || typeof identity.deviceId !== 'string'
          || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(identity.deviceId)
          || typeof identity.fingerprintSha256 !== 'string'
          || !/^[a-f0-9]{64}$/.test(identity.fingerprintSha256)
          || typeof identity.publicKeyPem !== 'string'
          || typeof identity.privateKeyPem !== 'string') {
          throw new Error('HOST_DEVICE_IDENTITY_INVALID');
        }
        state.deviceConfigured = true;
        state.deviceError = null;
      } catch {
        state.deviceConfigured = false;
        state.deviceError = 'HOST_DEVICE_IDENTITY_INVALID';
      }
    })());
  }
  if (pendingKeyFilePresent && pendingRequestFilePresent) {
    operations.push((async () => {
      try {
        const raw = await readFile(paths.pendingRequestPath);
        const request = validateEnrollmentRequest(JSON.parse(raw));
        const pending = await loadDeviceKeyPair(paths.pendingKeyPath);
        if (!pending || pending.fingerprintSha256 !== request.fingerprintSha256) {
          state.pendingEnrollmentError = 'PENDING_DEVICE_KEY_MISMATCH';
          return;
        }
        state.pendingEnrollmentConfigured = true;
        state.pendingEnrollmentError = null;
      } catch {
        state.pendingEnrollmentConfigured = false;
        if (state.pendingEnrollmentError !== 'PENDING_DEVICE_KEY_MISMATCH') {
          state.pendingEnrollmentError = 'PENDING_ENROLLMENT_CORRUPT';
        }
      }
    })());
  }
  return Promise.all(operations).then(() => Object.freeze(state));
}

module.exports = { inspectEnrollmentMaterial };
