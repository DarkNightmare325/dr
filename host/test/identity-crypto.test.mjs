import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import {
  createDeviceKeyPair,
  createOpaqueToken,
  hashOpaqueToken,
  hashPassword,
  signDeviceChallenge,
  verifyDeviceChallenge,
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
