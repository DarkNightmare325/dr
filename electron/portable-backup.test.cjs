'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { webcrypto } = crypto;
const { decryptBackup, createEncryptedBackup, createStorageSnapshot } = require('./portable-backup.cjs');
const data = {
  currencyUnit: 'IRR',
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

test('migrates legacy backup money into Rial and does not rescale official tariffs', () => {
  const legacy = {
    ...data,
    tariffs: [{
      id: 'tar_legacy_free', tariffType: 'free', serviceCode: 'M-1',
      serviceName: 'خدمت دستی', freePrice: 100, contractPrice: 100,
      insuranceShare: 0, patientShare: 0, version: '1405-V1',
      validFromJalali: '1405/01/01',
    }],
    payments: [{
      id: 'pay-legacy', fileNumber: 1, grossAmount: 200, discount: 0,
      netAmount: 200, cashAmount: 100, cardAmount: 100,
      dateJalali: '1405/08/20',
    }],
    expenses: [{ id: 'expense-legacy', amount: 50, dateJalali: '1405/08/20' }],
  };
  delete legacy.currencyUnit;
  const restored = decryptBackup(envelope(legacy));
  assert.equal(restored.currencyUnit, 'IRR');
  assert.equal(restored.tariffs[0].contractPrice, 1_000);
  assert.equal(restored.payments[0].netAmount, 2_000);
  assert.equal(restored.expenses[0].amount, 500);
});

test('fails closed when a legacy backup contains a tariff with unknown currency provenance', () => {
  const legacy = {
    ...data,
    tariffs: [{
      id: 'unknown-import', tariffType: 'free', serviceCode: 'U-1',
      serviceName: 'تعرفه ناشناس', freePrice: 100, contractPrice: 100,
      insuranceShare: 0, patientShare: 0, version: '1',
      validFromJalali: '1405/01/01',
    }],
  };
  delete legacy.currencyUnit;
  assert.throws(() => decryptBackup(envelope(legacy)), /واحد پول تعرفه/);
});

test('maps doctor payroll settlements to their encrypted SQLite collection', async () => {
  const withSettlement = {
    ...data,
    doctorPayrollPayments: [{
      id: 'doctor-settlement-1', doctorId: 'doctor-1', periodKey: '1405/03',
      allocations: [{ bucket: 'free', amount: 1 }],
    }],
  };
  const snapshot = await createStorageSnapshot(envelope(withSettlement), undefined, null, async () => false, false);
  assert.deepEqual(snapshot.doctor_payroll_payments, withSettlement.doctorPayrollPayments);
});

test('refuses to create a new encrypted backup without an explicit Rial marker', () => {
  const oldData = { ...data };
  delete oldData.currencyUnit;
  assert.throws(() => createEncryptedBackup(envelope(oldData), 'portable-password', data.users), /واحد پول صریح ریال/);
});
