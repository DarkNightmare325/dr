import { pathToFileURL } from 'node:url';
import { access } from 'node:fs/promises';
import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { StringDecoder } from 'node:string_decoder';
import { loadConfig } from './config.mjs';
import { createPostgresPool } from './postgres.mjs';
import { bootstrapFirstManager, IdentityError } from './security/identity-store.mjs';
import { readSetupPayload } from './setup-input.mjs';
import { isValidPasswordLength, MIN_PASSWORD_LENGTH } from './security/password-policy.mjs';
import { createDeviceKeyPair } from './security/identity-crypto.mjs';
import {
  defaultDeviceKeyFilePath,
  loadDeviceKeyPair,
  removeDeviceKeyPairFile,
  saveDeviceKeyPair,
} from './security/device-key-store.mjs';

function readHidden(prompt) {
  const input = process.stdin;
  if (!input.isTTY || typeof input.setRawMode !== 'function') {
    throw new Error('Run bootstrap:poc directly in an interactive Windows PowerShell terminal.');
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
        if (byte === 3) {
          finish(new Error('Bootstrap cancelled.'));
          return;
        }
        if (byte === 13 || byte === 10) {
          if (byte === 13) {
            finish();
            return;
          }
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

async function readVisibleInputs({ existingDeviceKeyFile = false, databaseName } = {}) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const username = await rl.question('Manager username: ');
    const displayName = await rl.question('Manager display name: ');
    const suggestedDeviceName = hostname().slice(0, 100) || 'Clinic Host PC';
    if (process.env.DR_HOST_POC_INSTALLER_CONFIRMED !== 'YES') {
      const confirmation = await rl.question('Type the exact target database name (' + databaseName + ') to confirm first-run setup: ');
      if (confirmation.trim() !== databaseName) throw new Error('Target database confirmation did not match. Setup cancelled.');
    }
    const enteredDeviceName = await rl.question('This device name [' + suggestedDeviceName + ']: ');
    let reuseExistingDeviceKey = false;
    if (existingDeviceKeyFile) {
      const answer = await rl.question('A protected device identity already exists. Type REUSE to retry with that exact key: ');
      reuseExistingDeviceKey = answer.trim() === 'REUSE';
    }
    return {
      username,
      displayName,
      deviceName: enteredDeviceName.trim() || suggestedDeviceName,
      reuseExistingDeviceKey,
    };
  } finally {
    rl.close();
  }
}

export async function runFirstManagerBootstrap({
  env = process.env,
  promptHidden = readHidden,
  promptVisible = readVisibleInputs,
  keyFilePath = defaultDeviceKeyFilePath(env),
} = {}) {
  const config = loadConfig(env);
  if (!/(?:_poc|_test)$/.test(config.postgres.database)) {
    throw new Error('POC bootstrap is restricted to a database ending in _poc or _test.');
  }
  if (config.postgres.database === 'dr_host_integration_poc') {
    throw new Error('The dedicated PostgreSQL integration-test database is never a bootstrap target.');
  }
  if (config.postgres.user !== 'dr_host_migrator') {
    throw new Error('POC bootstrap must use the dedicated dr_host_migrator identity.');
  }

  process.stdout.write('First-run setup for a disposable DR Host database.\n');
  process.stdout.write('This creates the first Manager and trusts this Windows user account as the first device.\n');
  process.stdout.write('No default username or password is created. The device private key is protected by Windows DPAPI.\n\n');

  let existingDeviceKeyFile = false;
  try { await access(keyFilePath); existingDeviceKeyFile = true; } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  process.stdout.write('Target database: ' + config.postgres.database + ' on ' + config.postgres.host + ':' + config.postgres.port + '\n');
  let setupPayload = null;
  let visible;
  if (process.argv.includes('--stdin-json')) {
    setupPayload = await readSetupPayload();
    const allowedKeys = new Set([
      'username', 'displayName', 'deviceName', 'reuseExistingDeviceKey', 'password', 'passwordConfirmation',
    ]);
    if (Object.keys(setupPayload).some((key) => !allowedKeys.has(key))
      || Object.keys(setupPayload).length !== allowedKeys.size) {
      throw new Error('Setup input is missing required fields or contains unsupported fields.');
    }
    const suggestedDeviceName = hostname().slice(0, 100) || 'Clinic Host PC';
    if (typeof setupPayload.username !== 'string'
      || !setupPayload.username.trim()
      || setupPayload.username.length > 100
      || typeof setupPayload.displayName !== 'string'
      || !setupPayload.displayName.trim()
      || setupPayload.displayName.length > 150
      || typeof setupPayload.deviceName !== 'string'
      || setupPayload.deviceName.length > 100
      || typeof setupPayload.reuseExistingDeviceKey !== 'boolean') {
      throw new Error('Manager or device setup details are invalid.');
    }
    visible = {
      username: setupPayload.username.trim(),
      displayName: setupPayload.displayName.trim(),
      deviceName: setupPayload.deviceName.trim() || suggestedDeviceName,
      reuseExistingDeviceKey: setupPayload.reuseExistingDeviceKey,
    };
  } else {
    visible = await promptVisible({ existingDeviceKeyFile, databaseName: config.postgres.database });
  }
  if (existingDeviceKeyFile && visible.reuseExistingDeviceKey !== true) {
    throw new Error('A protected device identity already exists. Re-run and explicitly type REUSE to continue with that key; it was not overwritten.');
  }
  const password = setupPayload ? setupPayload.password : await promptHidden('Choose Manager password (minimum ' + MIN_PASSWORD_LENGTH + ' characters): ');
  const confirmation = setupPayload ? setupPayload.passwordConfirmation : await promptHidden('Confirm Manager password: ');
  if (!isValidPasswordLength(password) || !isValidPasswordLength(confirmation)) {
    throw new Error('Manager password must contain at least ' + MIN_PASSWORD_LENGTH + ' characters and at most 1024 characters.');
  }
  if (password !== confirmation) throw new Error('The passwords do not match.');

  let keyPair;
  let deviceId;
  let savedKey;
  let createdKeyFile = false;
  if (existingDeviceKeyFile) {
    keyPair = await loadDeviceKeyPair({ filePath: keyFilePath });
    deviceId = keyPair.deviceId;
    savedKey = {
      filePath: keyFilePath,
      deviceId,
      publicKeyPem: keyPair.publicKeyPem,
      fingerprintSha256: keyPair.fingerprintSha256,
    };
    process.stdout.write('Reusing the existing DPAPI-protected device identity.\n');
  } else {
    keyPair = createDeviceKeyPair();
    deviceId = randomUUID();
    savedKey = await saveDeviceKeyPair({ filePath: keyFilePath, deviceId, keyPair });
    createdKeyFile = true;
  }
  const pool = createPostgresPool(config.postgres);
  try {
    let result;
    try {
      result = await bootstrapFirstManager(pool, {
        username: visible.username,
        displayName: visible.displayName,
        password,
        timeZone: 'Asia/Tehran',
        deviceName: visible.deviceName,
        deviceId,
        publicKeyPem: savedKey.publicKeyPem,
        privateKeyPem: keyPair.privateKeyPem,
      });
    } catch (error) {
      const definitelyNotCommitted = error instanceof IdentityError
        && ['BOOTSTRAP_ALREADY_COMPLETED', 'BOOTSTRAP_ENVIRONMENT_REJECTED', 'BOOTSTRAP_STATE_INVALID', 'INVALID_INPUT', 'INVALID_DEVICE_KEY'].includes(error.code);
      if (createdKeyFile && definitelyNotCommitted) {
        await removeDeviceKeyPairFile(keyFilePath);
      }
      throw error;
    }
    process.stdout.write('\nFirst Manager and first device were created successfully.\n');
    process.stdout.write(JSON.stringify({
      clinicInstanceId: result.clinicInstanceId,
      managerUserId: result.managerUserId,
      username: result.username,
      deviceId: result.deviceId,
      deviceName: result.deviceName,
      devicePublicKeyFingerprint: result.devicePublicKeyFingerprint,
      protectedDeviceKeyFile: savedKey.filePath,
    }, null, 2) + '\n');
    process.stdout.write('Keep this Windows user profile and its DPAPI-protected device key safe. No password or private key was printed.\n');
    return result;
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runFirstManagerBootstrap();
}
