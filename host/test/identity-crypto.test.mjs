import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import {
  createDeviceKeyPair,
  createDeviceRequestNonce,
  createOpaqueToken,
  hashOpaqueToken,
  hashPassword,
  signDeviceChallenge,
  signDeviceRequest,
  verifyDeviceChallenge,
  verifyDeviceRequest,
  verifyPassword,
} from '../src/security/identity-crypto.mjs';

test('opaque tokens are random and only a stable SHA-256 digest is suitable for persistence', () => {
  const first = createOpaqueToken();
  const second = createOpaqueToken();
  assert.match(first, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(first, second);
  assert.match(hashOpaqueToken(first), /^[a-f0-9]{64}$/);
  assert.equal(hashOpaqueToken(first), hashOpaqueToken(first));
  assert.notEqual(hashOpaqueToken(first), first);
});

test('password hashes use distinct salts and verify without exposing the password', async () => {
  const password = 'local-poc-password-with-adequate-length';
  const first = await hashPassword(password);
  const second = await hashPassword(password);
  assert.match(first, /^scrypt\$1\$32768\$8\$1\$/);
  assert.notEqual(first, second);
  assert.equal(await verifyPassword(password, first), true);
  assert.equal(await verifyPassword('incorrect-password', first), false);
  assert.equal(await verifyPassword(password, second), true);
});

test('password verification fails closed for malformed or unsupported hashes', async () => {
  assert.equal(await verifyPassword('password', ''), false);
  assert.equal(await verifyPassword('password', 'scrypt$999$999999999$8$1$bad$bad'), false);
  assert.equal(await verifyPassword('', 'scrypt$1$32768$8$1$bad$bad'), false);
});

test('Ed25519 device proof is bound to the exact one-time challenge', () => {
  const device = createDeviceKeyPair();
  const challenge = createOpaqueToken();
  const signature = signDeviceChallenge(device.privateKeyPem, challenge);
  assert.match(device.fingerprintSha256, /^[a-f0-9]{64}$/);
  assert.equal(verifyDeviceChallenge(device.publicKeyPem, challenge, signature), true);
  assert.equal(verifyDeviceChallenge(device.publicKeyPem, 'different-challenge', signature), false);
  assert.equal(verifyDeviceChallenge(device.publicKeyPem, challenge, 'not-a-signature'), false);
});

test('device proof rejects unsupported key types and malformed key material', () => {
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const signature = 'A'.repeat(86);
  assert.equal(verifyDeviceChallenge(rsa.publicKey.export({ type: 'spki', format: 'pem' }), 'challenge', signature), false);
  assert.equal(verifyDeviceChallenge('not a public key', 'challenge', signature), false);
});


test('signed device requests bind method, path, device, timestamp, nonce and exact body bytes', () => {
  const device = createDeviceKeyPair();
  const deviceId = '09f3a149-bcaf-4b7d-b5cb-1bfb1fe3e0b3';
  const timestamp = String(Date.now());
  const nonce = createDeviceRequestNonce();
  const body = Buffer.from('{"username":"manager","password":"synthetic"}', 'utf8');
  const request = {
    deviceId,
    method: 'POST',
    path: '/api/v1/auth/login',
    timestamp,
    nonce,
    body,
  };
  const signature = signDeviceRequest(device.privateKeyPem, request);
  assert.match(nonce, /^[A-Za-z0-9_-]{22}$/);
  assert.match(signature, /^[A-Za-z0-9_-]{86}$/);
  assert.equal(verifyDeviceRequest(device.publicKeyPem, request, signature), true);
  assert.equal(verifyDeviceRequest(device.publicKeyPem, { ...request, method: 'GET' }, signature), false);
  assert.equal(verifyDeviceRequest(device.publicKeyPem, { ...request, path: '/api/v1/auth/session' }, signature), false);
  assert.equal(verifyDeviceRequest(device.publicKeyPem, { ...request, deviceId: '19f3a149-bcaf-4b7d-b5cb-1bfb1fe3e0b3' }, signature), false);
  assert.equal(verifyDeviceRequest(device.publicKeyPem, { ...request, timestamp: String(Number(timestamp) + 1) }, signature), false);
  assert.equal(verifyDeviceRequest(device.publicKeyPem, { ...request, nonce: createDeviceRequestNonce() }, signature), false);
  assert.equal(verifyDeviceRequest(device.publicKeyPem, { ...request, body: Buffer.from(body.toString() + ' ') }, signature), false);
});

test('signed device request creation rejects ambiguous or malformed canonical fields', () => {
  const device = createDeviceKeyPair();
  const base = {
    deviceId: '09f3a149-bcaf-4b7d-b5cb-1bfb1fe3e0b3',
    method: 'POST',
    path: '/api/v1/auth/login',
    timestamp: String(Date.now()),
    nonce: createDeviceRequestNonce(),
    body: Buffer.alloc(0),
  };
  assert.throws(() => signDeviceRequest(device.privateKeyPem, { ...base, method: 'post' }), /uppercase HTTP method/);
  assert.throws(() => signDeviceRequest(device.privateKeyPem, { ...base, path: '/api/v1/auth/login\\nGET /' }), /path is invalid/);
  assert.throws(() => signDeviceRequest(device.privateKeyPem, { ...base, nonce: 'not-a-nonce' }), /128-bit base64url/);
  assert.throws(() => signDeviceRequest(device.privateKeyPem, { ...base, timestamp: '1' }), /Unix milliseconds/);
});
