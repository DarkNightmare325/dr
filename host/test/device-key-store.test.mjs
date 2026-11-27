import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  loadDeviceKeyPair,
  protectForCurrentUser,
  saveDeviceKeyPair,
  unprotectForCurrentUser,
} from '../src/security/device-key-store.mjs';
import { createDeviceKeyPair } from '../src/security/identity-crypto.mjs';

test('DPAPI refuses non-Windows environments', () => {
  assert.throws(
    () => protectForCurrentUser(Buffer.from('secret'), { platform: 'linux' }),
    /requires Windows DPAPI/,
  );
  assert.throws(
    () => unprotectForCurrentUser(Buffer.from('secret'), { platform: 'linux' }),
    /requires Windows DPAPI/,
  );
});

test('DPAPI adapter sends payload on stdin and requests CurrentUser protection', () => {
  const secret = Buffer.from('private device key material');
  let captured;
  const output = Buffer.from('protected ciphertext');
  const result = protectForCurrentUser(secret, {
    platform: 'win32',
    executable: 'powershell.exe',
    runner: (_executable, args, options) => {
      captured = {
        args,
        options,
        script: Buffer.from(args[4], 'base64').toString('utf16le'),
      };
      return { status: 0, stdout: output.toString('base64'), stderr: '' };
    },
  });
  assert.deepEqual(result, output);
  assert.equal(captured.options.input, secret.toString('base64'));
  assert.equal(captured.args[3], '-EncodedCommand');
  assert.match(captured.script, /DataProtectionScope\]::CurrentUser/);
  assert.match(captured.script, /ProtectedData\]::Protect/);
  assert.match(captured.script, /DR\.Clinic\.DeviceIdentity\.v1/);
  assert.equal(captured.options.windowsHide, true);
});

test('device key file stores only protected private-key bytes and validates key-pair binding', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'dr-device-key-test-'));
  const filePath = path.join(directory, 'identity.json');
  const keyPair = createDeviceKeyPair();
  const xor = (value) => Buffer.from(value.map((byte) => byte ^ 0x5a));
  try {
    const saved = await saveDeviceKeyPair({
      filePath,
      keyPair,
      protect: xor,
    });
    assert.match(saved.deviceId, /^[0-9a-f-]{36}$/i);
    const rawFile = await readFile(filePath, 'utf8');
    assert.equal(rawFile.includes(keyPair.privateKeyPem), false);

    const loaded = await loadDeviceKeyPair({
      filePath,
      unprotect: xor,
    });
    assert.equal(loaded.deviceId, saved.deviceId);
    assert.equal(loaded.publicKeyPem, keyPair.publicKeyPem);
    assert.equal(loaded.privateKeyPem, keyPair.privateKeyPem);
    assert.equal(loaded.fingerprintSha256, keyPair.fingerprintSha256);

    await assert.rejects(
      () => saveDeviceKeyPair({ filePath, keyPair, protect: xor }),
      (error) => error.code === 'EEXIST',
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('Windows DPAPI current-user round trip protects a generated device key', {
  skip: process.platform !== 'win32',
}, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'dr-device-key-dpapi-'));
  const filePath = path.join(directory, 'identity.json');
  const keyPair = createDeviceKeyPair();
  try {
    const saved = await saveDeviceKeyPair({ filePath, keyPair });
    const rawFile = await readFile(filePath, 'utf8');
    assert.equal(rawFile.includes(keyPair.privateKeyPem), false);
    const loaded = await loadDeviceKeyPair({ filePath });
    assert.equal(loaded.deviceId, saved.deviceId);
    assert.equal(loaded.privateKeyPem, keyPair.privateKeyPem);
    assert.equal(loaded.fingerprintSha256, keyPair.fingerprintSha256);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
