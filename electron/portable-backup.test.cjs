'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { webcrypto } = crypto;
const { decryptBackup, createEncryptedBackup, createStorageSnapshot } = require('./portable-backup.cjs');
const data = {
  users: [{ id: 'm1', username: 'manager', role: 'manager', isActive: true, passwordHash: 'hash' }],
  patients: [], appointments: [], treatments: [], payments: [], installmentPlans: [],
  insurers: [], tariffs: [], claims: [], expenses: [], staffList: [], shifts: [],
  inventory: [], inventoryTransactions: [], configurableOptions: [], featureFlags: [], auditLogs: [],
  workDay: { dateJalali: '1405/08/20', isOpen: true, openedAtJalali: '1405/08/20' },
};
const envelope = (value) => JSON.stringify({ schemaVersion: 2, application: 'saadat-clinic-desktop', data: value });
function encryptedEnvelope(value, password = 'portable-password') {
  const raw = envelope(value), salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(Buffer.from(password), salt, 600000, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(raw, 'utf8'), cipher.final(), cipher.getAuthTag()]);
  return JSON.stringify({ schemaVersion: 3, application: 'saadat-clinic-desktop', encryption: 'AES-256-GCM', kdf: 'PBKDF2-SHA-256', iterations: 600000, salt: salt.toString('base64'), iv: iv.toString('base64'), ciphertext: ciphertext.toString('base64') });
}
test('validates and maps legacy plaintext backups into all SQLite storage keys', async () => {
  const snapshot = await createStorageSnapshot(envelope(data), undefined, { username: 'manager' }, async () => false, false);
  assert.equal(snapshot.users[0].id, 'm1');
  assert.deepEqual(snapshot.patients, []);
  assert.deepEqual(snapshot.insurance_receipts, []);
  assert.equal(snapshot.workday.dateJalali, '1405/08/20');
});
test('preserves trusted current accounts when restoring a data-only clinic backup', async () => {
  const dataOnly = { ...data };
  delete dataOnly.users;
  const snapshot = await createStorageSnapshot(
    envelope(dataOnly),
    undefined,
    null,
    async () => false,
    false,
    data.users,
    { name: 'مطب فعلی', subtitle: 'برند فعلی', setupCompleted: true },
  );
  assert.equal(snapshot.identity.name, 'مطب فعلی');
  assert.equal(snapshot.users[0].id, 'm1');
  assert.equal(snapshot.users[0].passwordHash, 'hash');
  assert.deepEqual(snapshot.patients, []);
});

test('uses explicitly supplied backup accounts instead of trusted local accounts', async () => {
  const importedUsers = [
    { id: 'test-manager', username: 'manager-test', role: 'manager', isActive: true, passwordHash: 'test-manager-hash' },
    { id: 'test-reception', username: 'reception-test', role: 'receptionist', isActive: true, passwordHash: 'test-reception-hash' },
  ];
  const backupData = { ...data, users: importedUsers };
  const localUsers = [{ id: 'local-manager', username: 'local-manager', role: 'manager', isActive: true, passwordHash: 'local-hash' }];
  const snapshot = await createStorageSnapshot(
    envelope(backupData), undefined, null, async () => false, false,
    localUsers, { name: 'برند فعلی', setupCompleted: true },
  );
  assert.deepEqual(snapshot.users.map(user => user.username), ['manager-test', 'reception-test']);
  assert.equal(snapshot.identity.name, 'برند فعلی');
});

test('restores a backup in a healthy manager session without asking for backup manager credentials', async () => {
  const snapshot = await createStorageSnapshot(
    encryptedEnvelope(data),
    'portable-password',
    null,
    async () => false,
    false,
  );
  assert.equal(snapshot.users[0].id, 'm1');
  assert.deepEqual(snapshot.patients, []);
});

test('accepts emergency recovery when the manager credentials from the backup are supplied', async () => {
  const snapshot = await createStorageSnapshot(
    encryptedEnvelope(data),
    'portable-password',
    { username: ' MANAGER ', password: 'correct' },
    async (password, hash) => password === 'correct' && hash === 'hash',
    true,
  );
  assert.equal(snapshot.users[0].id, 'm1');
  assert.deepEqual(snapshot.patients, []);
});

test('rejects damaged backup structures and incorrect recovery credentials', async () => {
  assert.throws(() => decryptBackup('{broken', undefined), /JSON/);
  assert.throws(() => decryptBackup(envelope({ ...data, patients: null }), undefined), /مجموعه/);
  await assert.rejects(() => createStorageSnapshot(encryptedEnvelope(data), 'portable-password', { username: 'manager', password: 'wrong' }, async () => false), /نام کاربری/);
});
test('creates portable backups with trusted manager hashes from the main process', () => {
  const rendererData = { ...data, users: [{ id: 'm1', username: 'manager', role: 'manager', isActive: true }] };
  const file = createEncryptedBackup(envelope(rendererData), 'portable-password', data.users);
  const restored = decryptBackup(file, 'portable-password');
  assert.equal(restored.users[0].passwordHash, 'hash');
  assert.equal(restored.users[0].role, 'manager');
  assert.equal(restored.patients.length, 0);
});

test('refuses to create a portable backup without a valid trusted manager', () => {
  assert.throws(() => createEncryptedBackup(envelope(data), 'portable-password', []), /حساب مدیر/);
});

test('decrypts schema 3 AES-GCM portable backups with the documented KDF', async () => {
  const file = encryptedEnvelope(data);
  assert.equal(decryptBackup(file, 'portable-password').patients.length, 0);
  assert.throws(() => decryptBackup(file, 'incorrect-password'), /رمز فایل پشتیبان صحیح نیست یا داده رمزنگاری‌شده آسیب دیده است/);
});

test('damaged-storage recovery refuses forgeable plaintext legacy backups', async () => {
  await assert.rejects(() => createStorageSnapshot(envelope(data), undefined, { username: 'manager', password: 'correct' }, async () => true, true), /رمزنگاری‌شده/);
});

test('decrypts backups encrypted by the renderer Web Crypto API', async () => {
  const password = 'renderer-backup-password';
  const raw = envelope(data);
  const salt = webcrypto.getRandomValues(new Uint8Array(16));
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const material = await webcrypto.subtle.importKey('raw', Buffer.from(password, 'utf8'), 'PBKDF2', false, ['deriveKey']);
  const key = await webcrypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );
  const encrypted = await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, Buffer.from(raw, 'utf8'));
  const file = JSON.stringify({
    schemaVersion: 3,
    application: 'saadat-clinic-desktop',
    encryption: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA-256',
    iterations: 600000,
    salt: Buffer.from(salt).toString('base64'),
    iv: Buffer.from(iv).toString('base64'),
    ciphertext: Buffer.from(encrypted).toString('base64'),
  });
  assert.equal(decryptBackup(file, password).patients.length, 0);
});
