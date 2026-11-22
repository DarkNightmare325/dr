'use strict';

// Read-only diagnostic for support: never writes, repairs, unlocks, or changes license state.
const { app, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { getWindowsDeviceFingerprint } = require('../electron/device-security.cjs');

const REGISTRY_KEY = 'HKCU\\Software\\SaadatClinic\\DeviceSecurity';
const STATE_FILE = 'device-security.enc';

function readRegistryBlob() {
  if (process.platform !== 'win32') return null;
  try {
    const output = execFileSync('reg.exe', ['query', REGISTRY_KEY, '/v', 'StateBlob'], {
      encoding: 'utf8', windowsHide: true, timeout: 5000,
    });
    return output.match(/\bStateBlob\s+REG_SZ\s+([^\r\n]+)/i)?.[1]?.trim() || null;
  } catch {
    return null;
  }
}

function decodeState(blob) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows protected storage is unavailable.');
  if (typeof blob !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(blob)) {
    throw new Error('Protected state encoding is invalid.');
  }
  const parsed = JSON.parse(safeStorage.decryptString(Buffer.from(blob, 'base64')));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Protected state is invalid.');
  return parsed;
}

function summarize(state, currentFingerprint) {
  if (!state) return null;
  return {
    version: state.version ?? null,
    revision: Number.isSafeInteger(state.revision) ? state.revision : null,
    locked: state.locked === true,
    lockReason: typeof state.lockReason === 'string' ? state.lockReason : null,
    boundFingerprintMatchesCurrent: typeof state.boundFingerprint === 'string'
      ? state.boundFingerprint === currentFingerprint : null,
    observedFingerprintMatchesCurrent: typeof state.observedFingerprint === 'string'
      ? state.observedFingerprint === currentFingerprint : null,
    backupCreated: state.backupStatus?.created === true,
    backupFileCount: Number.isSafeInteger(state.backupStatus?.fileCount) ? state.backupStatus.fileCount : null,
    hasChallenge: typeof state.challengeId === 'string' && state.challengeId.length > 0,
  };
}

app.whenReady().then(() => {
  try {
    if (process.platform !== 'win32') throw new Error('This diagnostic is intended for Windows only.');
    const userDataDirectory = app.getPath('userData');
    const currentFingerprint = getWindowsDeviceFingerprint();
    const filePath = path.join(userDataDirectory, STATE_FILE);
    let fileBlob = null;
    let fileError = null;
    let registryBlob = null;
    let registryError = null;
    let fileState = null;
    let registryState = null;

    try {
      if (fs.existsSync(filePath)) fileBlob = fs.readFileSync(filePath, 'utf8').trim();
    } catch (error) { fileError = error.message; }
    try { registryBlob = readRegistryBlob(); } catch (error) { registryError = error.message; }

    try { if (fileBlob) fileState = decodeState(fileBlob); }
    catch (error) { fileError = error.message; }
    try { if (registryBlob) registryState = decodeState(registryBlob); }
    catch (error) { registryError = error.message; }

    let selected = fileState || registryState;
    let mirrorsConflict = false;
    if (fileState && registryState && JSON.stringify(fileState) !== JSON.stringify(registryState)) {
      const fileRevision = Number.isSafeInteger(fileState.revision) ? fileState.revision : 0;
      const registryRevision = Number.isSafeInteger(registryState.revision) ? registryState.revision : 0;
      mirrorsConflict = fileRevision === registryRevision;
      if (fileRevision !== registryRevision) selected = fileRevision > registryRevision ? fileState : registryState;
      else selected = null;
    }

    const output = {
      diagnosticVersion: 1,
      appName: app.getName(),
      userDataFolder: path.basename(userDataDirectory),
      currentFingerprintAvailable: true,
      stateFile: { present: Boolean(fileBlob), readable: Boolean(fileState), error: fileError },
      registryMirror: { present: Boolean(registryBlob), readable: Boolean(registryState), error: registryError },
      mirrorsConflict,
      selectedState: summarize(selected, currentFingerprint),
      note: 'Read-only: no file, registry value, license, backup, or device state was modified.',
    };
    process.stdout.write(JSON.stringify(output, null, 2) + '\n');
    app.quit();
  } catch (error) {
    process.stderr.write(JSON.stringify({ diagnosticVersion: 1, error: error.message }) + '\n');
    app.exit(2);
  }
}).catch(error => {
  process.stderr.write(JSON.stringify({ diagnosticVersion: 1, error: error.message }) + '\n');
  app.exit(2);
});
