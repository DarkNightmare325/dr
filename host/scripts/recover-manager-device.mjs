import { pathToFileURL } from 'node:url';
import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { StringDecoder } from 'node:string_decoder';
import { loadConfig } from '../src/config.mjs';
import { createPostgresPool } from '../src/postgres.mjs';
import { createDeviceKeyPair } from '../src/security/identity-crypto.mjs';
import {
  defaultDeviceKeyFilePath,
  loadDeviceKeyPair,
  removeDeviceKeyPairFile,
  saveDeviceKeyPair,
} from '../src/security/device-key-store.mjs';
import { IdentityError, registerManagerRecoveryDevice } from '../src/security/identity-store.mjs';
import { readSetupPayload } from '../src/setup-input.mjs';
import { isValidPasswordLength, MIN_PASSWORD_LENGTH } from '../src/security/password-policy.mjs';

function readHidden(prompt) {
  const input = process.stdin;
  if (!input.isTTY || typeof input.setRawMode !== 'function') {
    throw new Error('Run the Host Preview installer from an interactive Windows PowerShell terminal.');
  }
  return new Promise((resolve, reject) => {
    const decoder = new StringDecoder('utf8');
    let value = '';
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      input.removeListener('data', onData);
      try { input.setRawMode(false); } catch { /* Best-effort terminal restoration. */ }
      input.pause();
      process.stdout.write('\n');
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk) => {
      for (const byte of chunk) {
        if (byte === 3) return finish(new Error('Device recovery cancelled.'));
        if (byte === 13 || byte === 10) {
          if (byte === 13) return finish();
          continue;
        }
        if (byte === 8 || byte === 127) {
          value = Array.from(value).slice(0, -1).join('');
          continue;
        }
        if (byte >= 32) value += decoder.write(Buffer.from([byte]));
      }
    };
    process.stdout.write(prompt);
    input.setRawMode(true);
    input.on('data', onData);
    input.resume();
  });
}

async function runManagerDeviceRecovery() {
  const config = loadConfig();
  if (config.postgres.user !== 'dr_host_migrator'
    || !config.postgres.database.endsWith('_poc')
    || config.postgres.database === 'dr_host_integration_poc') {
    throw new Error('Manager device recovery is restricted to the persistent Host POC database and migration role.');
  }

  const keyFilePath = defaultDeviceKeyFilePath();
  const suggestedName = hostname().slice(0, 100) || 'Clinic Host PC';
  let username;
  let deviceName;
  let password;

  if (process.argv.includes('--stdin-json')) {
    const payload = await readSetupPayload();
    const allowedKeys = new Set(['username', 'deviceName', 'password']);
    if (Object.keys(payload).some((key) => !allowedKeys.has(key))
      || Object.keys(payload).length !== allowedKeys.size) {
      throw new Error('Setup input must contain only username, deviceName, and password.');
    }
    if (typeof payload.username !== 'string'
      || !payload.username.trim()
      || payload.username.length > 100) {
      throw new Error('Manager username is empty or too long.');
    }
    if (typeof payload.deviceName !== 'string' || payload.deviceName.length > 100) {
      throw new Error('Device name is invalid.');
    }
    username = payload.username.trim();
    deviceName = payload.deviceName.trim() || suggestedName;
    password = payload.password;
  } else {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      username = await rl.question('Existing Manager username: ');
      deviceName = (await rl.question('This device name [' + suggestedName + ']: ')).trim() || suggestedName;
    } finally {
      rl.close();
    }
    password = await readHidden('Existing Manager password (hidden): ');
  }

  if (!isValidPasswordLength(password)) {
    throw new Error('Manager password must contain at least ' + MIN_PASSWORD_LENGTH + ' characters and at most 1024 characters.');
  }

  let keyPair;
  let createdKeyFile = false;
  let saved;
  try {
    keyPair = await loadDeviceKeyPair({ filePath: keyFilePath });
    saved = {
      filePath: keyFilePath,
      deviceId: keyPair.deviceId,
      publicKeyPem: keyPair.publicKeyPem,
      fingerprintSha256: keyPair.fingerprintSha256,
    };
    process.stdout.write('Reusing the existing Windows DPAPI-protected device identity.\n');
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    keyPair = createDeviceKeyPair();
    const deviceId = randomUUID();
    saved = await saveDeviceKeyPair({
      filePath: keyFilePath,
      deviceId,
      keyPair,
    });
    createdKeyFile = true;
  }

  const pool = createPostgresPool(config.postgres);
  try {
    let result;
    try {
      result = await registerManagerRecoveryDevice(pool, {
        username,
        password,
        deviceId: keyPair.deviceId ?? saved.deviceId,
        deviceName,
        publicKeyPem: saved.publicKeyPem,
        privateKeyPem: keyPair.privateKeyPem,
      });
    } catch (error) {
      if (createdKeyFile && error instanceof IdentityError) {
        await removeDeviceKeyPairFile(keyFilePath);
      }
      throw error;
    }
    process.stdout.write('HOST_POC_MANAGER_DEVICE_RECOVERED\n');
    process.stdout.write(JSON.stringify({
      managerUserId: result.managerUserId,
      clinicInstanceId: result.clinicInstanceId,
      clinicIdentityCreated: result.clinicIdentityCreated,
      deviceId: result.deviceId,
      deviceName: result.deviceName,
      deviceAlreadyRegistered: result.deviceAlreadyRegistered,
      devicePublicKeyFingerprint: result.devicePublicKeyFingerprint,
      protectedDeviceKeyFile: keyFilePath,
    }, null, 2) + '\n');
    process.stdout.write('The private key remains protected by Windows DPAPI for this Windows user.\n');
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runManagerDeviceRecovery();
}
