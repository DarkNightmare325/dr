import { createHash, createPublicKey, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { homedir } from 'node:os';
import { createDeviceKeyPair, signDeviceChallenge, verifyDeviceChallenge } from './identity-crypto.mjs';

const PRODUCT_ENTROPY = 'DR.Clinic.DeviceIdentity.v1';
const MAX_KEY_FILE_BYTES = 64 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function powershellPath() {
  const root = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
  return path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

function runDpapiTransform(input, mode, {
  platform = process.platform,
  runner = spawnSync,
  executable = powershellPath(),
} = {}) {
  if (platform !== 'win32') {
    throw new Error('Device private-key protection requires Windows DPAPI.');
  }
  if (!Buffer.isBuffer(input) || input.length < 1 || input.length > 32 * 1024) {
    throw new TypeError('DPAPI input must be a buffer between 1 byte and 32 KiB.');
  }
  if (mode !== 'protect' && mode !== 'unprotect') throw new TypeError('Unsupported DPAPI operation.');

  const script = [
    "$ErrorActionPreference = 'Stop'",
    'try {',
    '  Add-Type -AssemblyName System.Security',
    '  $encoded = [Console]::In.ReadToEnd()',
    '  $payload = [Convert]::FromBase64String($encoded)',
    "  $entropy = [Text.Encoding]::UTF8.GetBytes('" + PRODUCT_ENTROPY + "')",
    '  $scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser',
    "  if ('" + mode + "' -eq 'protect') {",
    '    $result = [System.Security.Cryptography.ProtectedData]::Protect($payload, $entropy, $scope)',
    '  } else {',
    '    $result = [System.Security.Cryptography.ProtectedData]::Unprotect($payload, $entropy, $scope)',
    '  }',
    '  [Console]::Out.Write([Convert]::ToBase64String($result))',
    '} catch {',
    "  [Console]::Error.Write('DPAPI operation failed')",
    '  exit 1',
    '}',
  ].join('\n');
  const encodedCommand = Buffer.from(script, 'utf16le').toString('base64');
  const result = runner(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encodedCommand], {
    input: input.toString('base64'),
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10_000,
    maxBuffer: 64 * 1024,
  });
  if (result.error || result.status !== 0 || typeof result.stdout !== 'string') {
    throw new Error('Windows DPAPI could not protect or unlock the device key.');
  }
  const encoded = result.stdout.trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length > 48 * 1024) {
    throw new Error('Windows DPAPI returned invalid protected data.');
  }
  const output = Buffer.from(encoded, 'base64');
  if (output.length < 1 || output.toString('base64') !== encoded) {
    throw new Error('Windows DPAPI returned invalid protected data.');
  }
  return output;
}

export function protectForCurrentUser(input, options) {
  return runDpapiTransform(input, 'protect', options);
}

export function unprotectForCurrentUser(input, options) {
  return runDpapiTransform(input, 'unprotect', options);
}

export function defaultDeviceKeyFilePath(env = process.env) {
  const localAppData = env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local');
  return path.join(localAppData, 'DR Clinic', 'Device', 'device-identity.json');
}

function fingerprintFor(publicKeyPem) {
  const key = createPublicKey(publicKeyPem);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Device public key must use Ed25519.');
  return createHash('sha256').update(key.export({ type: 'spki', format: 'der' })).digest('hex');
}

function validateRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)
    || Object.keys(record).sort().join(',') !== 'deviceId,encryptedPrivateKey,fingerprintSha256,publicKeyPem,version'
    || record.version !== 1
    || typeof record.deviceId !== 'string' || !UUID_PATTERN.test(record.deviceId)
    || typeof record.publicKeyPem !== 'string' || record.publicKeyPem.length < 80 || record.publicKeyPem.length > 16_384
    || typeof record.fingerprintSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(record.fingerprintSha256)
    || typeof record.encryptedPrivateKey !== 'string'
    || record.encryptedPrivateKey.length < 20 || record.encryptedPrivateKey.length > 48 * 1024) {
    throw new Error('Stored device identity file is invalid.');
  }
  if (fingerprintFor(record.publicKeyPem) !== record.fingerprintSha256) {
    throw new Error('Stored device identity fingerprint does not match its public key.');
  }
  return record;
}

export async function saveDeviceKeyPair({
  filePath = defaultDeviceKeyFilePath(),
  deviceId = randomUUID(),
  keyPair = createDeviceKeyPair(),
  protect = protectForCurrentUser,
} = {}) {
  if (typeof filePath !== 'string' || filePath.length < 1) throw new TypeError('A device key file path is required.');
  if (!UUID_PATTERN.test(deviceId)) throw new TypeError('Device ID must be a UUID.');
  const fingerprint = fingerprintFor(keyPair?.publicKeyPem);
  if (fingerprint !== keyPair.fingerprintSha256) throw new Error('Device key-pair fingerprint is inconsistent.');
  if (typeof keyPair.privateKeyPem !== 'string' || keyPair.privateKeyPem.length < 80 || keyPair.privateKeyPem.length > 16_384) {
    throw new Error('Device private key is invalid.');
  }
  const protectedBytes = protect(Buffer.from(keyPair.privateKeyPem, 'utf8'));
  if (!Buffer.isBuffer(protectedBytes) || protectedBytes.length < 1) throw new Error('Device private key was not protected.');

  const record = {
    version: 1,
    deviceId,
    publicKeyPem: keyPair.publicKeyPem,
    fingerprintSha256: fingerprint,
    encryptedPrivateKey: protectedBytes.toString('base64'),
  };
  const serialized = JSON.stringify(record);
  if (Buffer.byteLength(serialized, 'utf8') > MAX_KEY_FILE_BYTES) throw new Error('Protected device identity file exceeds the size limit.');
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, serialized + '\n', { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  return Object.freeze({ filePath, deviceId, publicKeyPem: keyPair.publicKeyPem, fingerprintSha256: fingerprint });
}

export async function loadDeviceKeyPair({
  filePath = defaultDeviceKeyFilePath(),
  unprotect = unprotectForCurrentUser,
} = {}) {
  const fileStat = await stat(filePath);
  if (!fileStat.isFile() || fileStat.size < 1 || fileStat.size > MAX_KEY_FILE_BYTES) {
    throw new Error('Stored device identity file is missing or has an invalid size.');
  }
  const source = await readFile(filePath, 'utf8');
  let record;
  try { record = JSON.parse(source); } catch { throw new Error('Stored device identity file is invalid JSON.'); }
  validateRecord(record);
  const protectedBytes = Buffer.from(record.encryptedPrivateKey, 'base64');
  if (protectedBytes.length < 1 || protectedBytes.toString('base64') !== record.encryptedPrivateKey) {
    throw new Error('Stored device private key payload is invalid.');
  }
  const privateKeyPem = unprotect(protectedBytes).toString('utf8');
  const proof = randomUUID();
  const signature = signDeviceChallenge(privateKeyPem, proof);
  if (!verifyDeviceChallenge(record.publicKeyPem, proof, signature)) {
    throw new Error('Stored device private key does not match its public key.');
  }
  return Object.freeze({
    deviceId: record.deviceId,
    publicKeyPem: record.publicKeyPem,
    privateKeyPem,
    fingerprintSha256: record.fingerprintSha256,
  });
}

export async function removeDeviceKeyPairFile(filePath = defaultDeviceKeyFilePath()) {
  await rm(filePath, { force: true });
}
