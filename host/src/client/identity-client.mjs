import https from 'node:https';
import { readFile, stat } from 'node:fs/promises';
import { loadDeviceKeyPair, defaultDeviceKeyFilePath } from '../security/device-key-store.mjs';
import { createPinnedHttpsAgent, validateHostTrustBundle } from '../security/host-trust.mjs';
import {
  createDeviceRequestNonce,
  signDeviceChallenge,
  signDeviceRequest,
} from '../security/identity-crypto.mjs';

const MAX_REQUEST_BYTES = 24 * 1024;
const MAX_RESPONSE_BYTES = 64 * 1024;
const ACCESS_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const DEVICE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UUID_PATTERN = DEVICE_ID_PATTERN;
const COMMAND_ID_PATTERN = /^[a-z][a-z0-9_]*(?:\\.[a-z0-9_]+)*$/;

export class HostApiError extends Error {
  constructor(status, code) {
    super('Host API request failed: ' + code);
    this.name = 'HostApiError';
    this.status = status;
    this.code = code;
  }
}

export class HostTransportError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = 'HostTransportError';
  }
}

function parseHostUrl(baseUrl, trustBundle) {
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new TypeError('A valid HTTPS Host base URL is required.');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash
    || (url.pathname !== '/' && url.pathname !== '')) {
    throw new TypeError('Host base URL must be an HTTPS origin without credentials, path, query or fragment.');
  }
  const hostname = url.hostname.startsWith('[') && url.hostname.endsWith(']')
    ? url.hostname.slice(1, -1)
    : url.hostname;
  if (typeof trustBundle?.serverName !== 'string'
    || hostname.toLowerCase() !== trustBundle.serverName.toLowerCase()) {
    throw new Error('Host URL name does not match the provisioned trust bundle.');
  }
  return Object.freeze({
    protocol: 'https:',
    hostname,
    port: Number(url.port || 443),
  });
}

function encodeBody(body) {
  if (body === undefined) return Buffer.alloc(0);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new TypeError('Host API body must be a JSON object.');
  }
  const bytes = Buffer.from(JSON.stringify(body), 'utf8');
  if (bytes.length > MAX_REQUEST_BYTES) {
    throw new RangeError('Host API request body exceeds the allowed size.');
  }
  return bytes;
}

function requestJson({ target, agent, method, pathname, bodyBytes, headers, timeoutMs }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve(value);
    };

    const request = https.request({
      ...target,
      method,
      path: pathname,
      agent,
      headers: {
        accept: 'application/json',
        ...headers,
        ...(bodyBytes.length > 0 ? {
          'content-type': 'application/json; charset=utf-8',
          'content-length': String(bodyBytes.length),
        } : {}),
      },
    }, (response) => {
      const chunks = [];
      let totalBytes = 0;
      response.on('data', (chunk) => {
        totalBytes += chunk.length;
        if (totalBytes > MAX_RESPONSE_BYTES) {
          finish(new HostTransportError('Host response exceeded the allowed size.'));
          response.destroy();
          return;
        }
        chunks.push(chunk);
      });
      response.once('aborted', () => finish(new HostTransportError('Host closed the response unexpectedly.')));
      response.once('error', () => finish(new HostTransportError('Host response could not be read.')));
      response.once('end', () => {
        if (settled) return;
        const status = response.statusCode || 0;
        if (status >= 300 && status < 400) {
          finish(new HostApiError(status, 'REDIRECT_NOT_ALLOWED'));
          return;
        }
        let payload;
        try {
          const raw = Buffer.concat(chunks, totalBytes).toString('utf8');
          payload = raw.length ? JSON.parse(raw) : {};
        } catch {
          finish(new HostTransportError('Host returned an invalid JSON response.'));
          return;
        }
        if (status < 200 || status >= 300) {
          const code = typeof payload?.error === 'string' ? payload.error : 'HTTP_ERROR';
          finish(new HostApiError(status, code));
          return;
        }
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          finish(new HostTransportError('Host returned an invalid response shape.'));
          return;
        }
        finish(null, payload);
      });
    });

    request.once('error', (error) => {
      if (error instanceof HostTransportError) finish(error);
      else finish(new HostTransportError('Could not establish a trusted connection to the clinic Host.', { cause: error }));
    });
    request.setTimeout(timeoutMs, () => {
      request.destroy(new HostTransportError('Clinic Host request timed out.'));
    });
    request.end(bodyBytes);
  });
}

function validateTimeout(timeoutMs) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 250 || timeoutMs > 30_000) {
    throw new RangeError('Host API timeout must be between 250 and 30000 milliseconds.');
  }
}

function requireText(value, field, maxLength = 1024) {
  if (typeof value !== 'string' || value.length < 1 || value.length > maxLength) {
    throw new TypeError(field + ' must be a non-empty string within the allowed length.');
  }
  return value;
}

export class HostIdentityClient {
  #target;
  #agent;
  #deviceId;
  #privateKeyPem;
  #clock;
  #nonceFactory;
  #timeoutMs;
  #accessToken = null;
  #closed = false;

  constructor({
    baseUrl,
    trustBundle,
    deviceIdentity,
    timeoutMs = 5_000,
    clock = Date.now,
    nonceFactory = createDeviceRequestNonce,
  } = {}) {
    validateTimeout(timeoutMs);
    if (!deviceIdentity || !DEVICE_ID_PATTERN.test(deviceIdentity.deviceId || '')
      || typeof deviceIdentity.privateKeyPem !== 'string' || deviceIdentity.privateKeyPem.length < 80) {
      throw new TypeError('A protected, enrolled device identity is required by the Host Client.');
    }
    if (typeof clock !== 'function' || typeof nonceFactory !== 'function') {
      throw new TypeError('Host Client clock and nonce factory must be functions.');
    }
    this.#target = parseHostUrl(baseUrl, trustBundle);
    this.#agent = createPinnedHttpsAgent(trustBundle, { expectedServerName: trustBundle.serverName });
    this.#deviceId = deviceIdentity.deviceId;
    this.#privateKeyPem = deviceIdentity.privateKeyPem;
    this.#clock = clock;
    this.#nonceFactory = nonceFactory;
    this.#timeoutMs = timeoutMs;
  }

  async #send(method, pathname, { body, accessToken } = {}) {
    if (this.#closed) throw new Error('Host Client is closed.');
    const bodyBytes = encodeBody(body);
    const timestamp = String(this.#clock());
    const nonce = this.#nonceFactory();
    const signature = signDeviceRequest(this.#privateKeyPem, {
      deviceId: this.#deviceId,
      method,
      path: pathname,
      timestamp,
      nonce,
      body: bodyBytes,
    });
    const headers = {
      'x-dr-device-id': this.#deviceId,
      'x-dr-device-timestamp': timestamp,
      'x-dr-device-nonce': nonce,
      'x-dr-device-signature': signature,
    };
    if (accessToken) {
      if (!ACCESS_TOKEN_PATTERN.test(accessToken)) throw new TypeError('Stored Host session token is invalid.');
      headers.authorization = 'Bearer ' + accessToken;
    }
    return requestJson({
      target: this.#target,
      agent: this.#agent,
      method,
      pathname,
      bodyBytes,
      headers,
      timeoutMs: this.#timeoutMs,
    });
  }

  async login({ username, password } = {}) {
    requireText(username, 'username', 120);
    requireText(password, 'password', 1024);
    const challenge = await this.#send('POST', '/api/v1/auth/device-challenge', { body: {} });
    if (typeof challenge.challenge !== 'string' || challenge.challenge.length < 20) {
      throw new HostTransportError('Host returned an invalid device authentication challenge.');
    }
    const challengeSignature = signDeviceChallenge(this.#privateKeyPem, challenge.challenge);
    const result = await this.#send('POST', '/api/v1/auth/login', {
      body: { username, password, challenge: challenge.challenge, signature: challengeSignature },
    });
    if (typeof result.accessToken !== 'string' || !ACCESS_TOKEN_PATTERN.test(result.accessToken)) {
      throw new HostTransportError('Host returned an invalid session token.');
    }
    this.#accessToken = result.accessToken;
    try {
      return await this.getSession();
    } catch (error) {
      this.#accessToken = null;
      throw error;
    }
  }

  async getSession() {
    if (!this.#accessToken) throw new HostApiError(401, 'AUTHENTICATION_REQUIRED');
    return this.#send('GET', '/api/v1/auth/session', { accessToken: this.#accessToken });
  }

  async logout() {
    if (!this.#accessToken) return false;
    const result = await this.#send('POST', '/api/v1/auth/logout', {
      body: {},
      accessToken: this.#accessToken,
    });
    if (result.loggedOut !== true) throw new HostTransportError('Host did not confirm logout.');
    this.#accessToken = null;
    return true;
  }

  async query(queryId, { criteria = {}, page = {} } = {}) {
    if (!this.#accessToken) throw new HostApiError(401, 'AUTHENTICATION_REQUIRED');
    requireText(queryId, 'queryId', 160);
    if (!/^[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*$/.test(queryId)) {
      throw new TypeError('queryId must be a canonical Host query identifier.');
    }
    if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria)
      || !page || typeof page !== 'object' || Array.isArray(page)) {
      throw new TypeError('Host query criteria and page must be objects.');
    }
    return this.#send('POST', '/api/v1/queries/' + queryId, {
      body: { version: 1, criteria, page },
      accessToken: this.#accessToken,
    });
  }

  async command(commandId, { idempotencyKey, payload = {} } = {}) {
    if (!this.#accessToken) throw new HostApiError(401, 'AUTHENTICATION_REQUIRED');
    requireText(commandId, 'commandId', 160);
    if (!COMMAND_ID_PATTERN.test(commandId)) {
      throw new TypeError('commandId must be a canonical Host command identifier.');
    }
    if (typeof idempotencyKey !== 'string' || !UUID_PATTERN.test(idempotencyKey)) {
      throw new TypeError('A stable UUID idempotencyKey is required for Host commands.');
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)
      || Object.getPrototypeOf(payload) !== Object.prototype) {
      throw new TypeError('Host command payload must be a plain JSON object.');
    }
    return this.#send('POST', '/api/v1/commands/' + commandId, {
      body: { version: 1, idempotencyKey, payload },
      accessToken: this.#accessToken,
    });
  }

  async createEnrollmentChallenge({ deviceName, publicKeyPem } = {}) {
    requireText(deviceName, 'deviceName', 120);
    requireText(publicKeyPem, 'publicKeyPem', 16_384);
    if (!this.#accessToken) throw new HostApiError(401, 'AUTHENTICATION_REQUIRED');
    return this.#send('POST', '/api/v1/devices/enrollment-challenges', {
      body: { deviceName, publicKeyPem },
      accessToken: this.#accessToken,
    });
  }

  async revokeDevice(deviceId, reason = 'Manager revoked device') {
    if (!DEVICE_ID_PATTERN.test(deviceId || '')) throw new TypeError('Device ID must be a UUID.');
    requireText(reason, 'reason', 500);
    if (!this.#accessToken) throw new HostApiError(401, 'AUTHENTICATION_REQUIRED');
    return this.#send('POST', '/api/v1/devices/' + deviceId + '/revoke', {
      body: { reason },
      accessToken: this.#accessToken,
    });
  }

  close() {
    if (this.#closed) return;
    this.#closed = true;
    this.#accessToken = null;
    this.#privateKeyPem = '';
    this.#agent.destroy();
  }
}

/**
 * The one-time enrollment endpoint is the only route that does not require an
 * already-enrolled device request signature. The candidate device must still
 * sign the exact Manager-approved challenge with its own Ed25519 private key.
 */
export async function completeDeviceEnrollment({
  baseUrl,
  trustBundle,
  challenge,
  candidatePrivateKeyPem,
  timeoutMs = 5_000,
} = {}) {
  validateTimeout(timeoutMs);
  requireText(challenge, 'challenge', 512);
  requireText(candidatePrivateKeyPem, 'candidatePrivateKeyPem', 16_384);
  const target = parseHostUrl(baseUrl, trustBundle);
  const agent = createPinnedHttpsAgent(trustBundle, { expectedServerName: trustBundle.serverName });
  try {
    const bodyBytes = encodeBody({
      challenge,
      signature: signDeviceChallenge(candidatePrivateKeyPem, challenge),
    });
    return await requestJson({
      target,
      agent,
      method: 'POST',
      pathname: '/api/v1/devices/enroll',
      bodyBytes,
      headers: {},
      timeoutMs,
    });
  } finally {
    agent.destroy();
  }
}



const MAX_TRUST_BUNDLE_FILE_BYTES = 96 * 1024;

/**
 * Create the main-process Client from locally provisioned trust material and
 * the current Windows user's DPAPI-protected device identity. Callers never
 * need to receive or pass the device private key themselves.
 */
export async function createHostIdentityClientFromFiles({
  baseUrl,
  trustBundleFilePath,
  deviceIdentityFilePath = defaultDeviceKeyFilePath(),
  timeoutMs = 5_000,
} = {}) {
  if (typeof trustBundleFilePath !== 'string' || trustBundleFilePath.trim() === '') {
    throw new TypeError('A provisioned Host trust-bundle file path is required.');
  }
  if (typeof deviceIdentityFilePath !== 'string' || deviceIdentityFilePath.trim() === '') {
    throw new TypeError('A protected device identity file path is required.');
  }

  const trustStat = await stat(trustBundleFilePath);
  if (!trustStat.isFile() || trustStat.size < 1 || trustStat.size > MAX_TRUST_BUNDLE_FILE_BYTES) {
    throw new HostTransportError('The provisioned Host trust bundle is missing or has an invalid size.');
  }

  const trustText = await readFile(trustBundleFilePath, 'utf8');
  if (Buffer.byteLength(trustText, 'utf8') > MAX_TRUST_BUNDLE_FILE_BYTES) {
    throw new HostTransportError('The provisioned Host trust bundle exceeds the allowed size.');
  }

  let trustBundle;
  try {
    trustBundle = JSON.parse(trustText);
  } catch (error) {
    throw new HostTransportError('The provisioned Host trust bundle is not valid JSON.', { cause: error });
  }
  validateHostTrustBundle(trustBundle);
  parseHostUrl(baseUrl, trustBundle);

  // Unprotect only after the public trust file and requested Host origin have
  // been validated. The DPAPI adapter binds the private key to CurrentUser.
  const deviceIdentity = await loadDeviceKeyPair({ filePath: deviceIdentityFilePath });
  return new HostIdentityClient({
    baseUrl,
    trustBundle,
    deviceIdentity: {
      deviceId: deviceIdentity.deviceId,
      privateKeyPem: deviceIdentity.privateKeyPem,
    },
    timeoutMs,
  });
}
