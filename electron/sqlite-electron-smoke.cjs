'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { app, safeStorage } = require('electron');
const Database = require('better-sqlite3-multiple-ciphers');
const { ClinicSqliteStore } = require('./sqlite-store.cjs');

async function runSmokeTest() {
  await app.whenReady();
  assert.equal(await safeStorage.isAsyncEncryptionAvailable(), true, 'Windows safeStorage must be available');

  const keyEnvelope = JSON.stringify({ version: 1, key: randomBytes(32).toString('base64') });
  const encryptedEnvelope = await safeStorage.encryptStringAsync(keyEnvelope);
  const decryptedEnvelope = await safeStorage.decryptStringAsync(encryptedEnvelope);
  assert.equal(decryptedEnvelope.result, keyEnvelope, 'safeStorage async encryption round-trip failed');
  const legacyCiphertext = safeStorage.encryptString(keyEnvelope);
  const legacyDecrypted = await safeStorage.decryptStringAsync(legacyCiphertext);
  assert.equal(legacyDecrypted.result, keyEnvelope, 'legacy safeStorage ciphertext could not be decrypted asynchronously');

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-electron-sqlite-'));
  const databasePath = path.join(directory, 'clinic.sqlite');
  const databaseKey = randomBytes(32);
  let store = null;
  try {
    store = new ClinicSqliteStore({ Database, databasePath, encryptionKey: databaseKey });
    const expectedPatient = {
      id: 'electron-smoke-patient',
      fileNumber: 12345,
      nationalId: '0012345678',
      firstName: 'آزمایشی',
      lastName: 'Electron',
    };
    store.setMany({ patients: [expectedPatient], payments: [] });
    const cipherVersion = store.db.pragma('cipher_version');
    assert.ok(cipherVersion.some((row) => typeof row.cipher_version === 'string' && row.cipher_version.trim()),
      'SQLCipher-compatible runtime must expose its active cipher version');
    store.close();
    store = null;

    store = new ClinicSqliteStore({ Database, databasePath, encryptionKey: databaseKey });
    assert.deepEqual(JSON.parse(store.getItem('patients')), [expectedPatient]);
    assert.equal(store.integrityCheck(), true);
    store.close();
    store = null;

    const header = fs.readFileSync(databasePath).subarray(0, 16);
    assert.notEqual(header.toString('utf8'), 'SQLite format 3\u0000', 'database file must be encrypted');
    assert.throws(() => new ClinicSqliteStore({
      Database,
      databasePath,
      encryptionKey: randomBytes(32),
    }), 'database must reject an incorrect key');
  } finally {
    try { store?.close(); } catch {}
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

runSmokeTest()
  .then(() => {
    console.log('Electron safeStorage + encrypted SQLite smoke test passed.');
    app.quit();
  })
  .catch((error) => {
    console.error('Electron safeStorage + encrypted SQLite smoke test failed:', error);
    process.exitCode = 1;
    app.quit();
  });
