import test from 'node:test';
import assert from 'node:assert/strict';
import { parseClinicBackup } from './backup';

const arrays = [
  'patients', 'appointments', 'treatments', 'payments', 'installmentPlans',
  'insurers', 'tariffs', 'claims', 'expenses', 'staffList', 'shifts',
  'inventory', 'inventoryTransactions', 'configurableOptions', 'featureFlags',
  'auditLogs',
] as const;

function validData() {
  return Object.fromEntries([
    ['currencyUnit', 'IRR'],
    ...arrays.map((key) => [key, []]),
    ['workDay', { dateJalali: '1405/08/18', isOpen: true, openedAtJalali: '1405/08/18 - 08:00' }],
    ['clinicIdentity', { name: 'مطب آزمایشی' }],
    ['users', []],
  ]);
}

test('accepts the optional doctor payroll payment collection in v2 clinic backups', () => {
  const data = { ...validData(), doctorPayrollPayments: [{ id: 'pay-1', doctorId: 'doctor-1', periodKey: '1405/03', allocations: [] }] };
  const fixture = { schemaVersion: 2, application: 'saadat-clinic-desktop', data };
  assert.ok(parseClinicBackup(JSON.stringify(fixture)));
});

test('accepts a versioned backup', () => {
  const result = parseClinicBackup(JSON.stringify({
    schemaVersion: 2,
    application: 'saadat-clinic-desktop',
    exportedAt: '2026-11-09T00:00:00.000Z',
    data: validData(),
  }));
  assert.ok(result);
  assert.deepEqual(result.patients, []);
});

test('accepts backups with a UTF-8 byte-order mark', () => {
  const raw = JSON.stringify({ ...validData(), clinicIdentity: { name: 'مطب آزمایشی' } });
  const result = parseClinicBackup(String.fromCharCode(0xfeff) + raw);
  assert.ok(result);
  assert.equal((result.clinicIdentity as { name: string }).name, 'مطب آزمایشی');
});

test('accepts legacy backups and their identity field', () => {
  const result = parseClinicBackup(JSON.stringify({
    ...validData(),
    identity: { name: 'مطب قدیمی' },
  }));
  assert.ok(result);
  assert.equal((result.identity as { name: string }).name, 'مطب قدیمی');
});

test('rejects missing required collections and malformed JSON', () => {
  const incomplete = validData() as Record<string, unknown>;
  delete incomplete.payments;
  assert.equal(parseClinicBackup(JSON.stringify(incomplete)), null);
  assert.equal(parseClinicBackup('{not-json'), null);
});

test('rejects unsupported versions and non-array users', () => {
  assert.equal(parseClinicBackup(JSON.stringify({
    schemaVersion: 99,
    application: 'saadat-clinic-desktop',
    data: validData(),
  })), null);

  const invalid = validData() as Record<string, unknown>;
  invalid.users = {};
  assert.equal(parseClinicBackup(JSON.stringify(invalid)), null);
});

test('rejects workday records that cannot be safely restored', () => {
  const invalid = validData() as Record<string, unknown>;
  invalid.workDay = { isOpen: true };
  assert.equal(parseClinicBackup(JSON.stringify(invalid)), null);
});

test('rejects oversized backup payloads', () => {
  assert.equal(parseClinicBackup('x'.repeat(90 * 1024 * 1024 + 1)), null);
});

test('rejects backup collections containing malformed entries', () => {
  const invalidPatient = validData() as Record<string, unknown>;
  invalidPatient.patients = [null];
  assert.equal(parseClinicBackup(JSON.stringify(invalidPatient)), null);

  const invalidTreatment = validData() as Record<string, unknown>;
  invalidTreatment.treatments = ['not-a-record'];
  assert.equal(parseClinicBackup(JSON.stringify(invalidTreatment)), null);
});

test('rejects user collections containing malformed entries', () => {
  const invalid = validData() as Record<string, unknown>;
  invalid.users = [null];
  assert.equal(parseClinicBackup(JSON.stringify(invalid)), null);
});


test('encrypts portable backups and restores them with the correct password', async () => {
  const { encryptClinicBackup, decryptClinicBackup } = await import('./backup');
  const raw = JSON.stringify({
    schemaVersion: 2,
    application: 'saadat-clinic-desktop',
    data: validData(),
  });
  const encrypted = await encryptClinicBackup(raw, 'clinic-backup-passphrase');
  assert.notEqual(encrypted, raw);
  assert.equal(await decryptClinicBackup(encrypted, 'clinic-backup-passphrase'), raw);
  assert.equal(await decryptClinicBackup(String.fromCharCode(0xfeff) + encrypted, 'clinic-backup-passphrase'), raw);
});

test('rejects encrypted backups with an incorrect password', async () => {
  const { encryptClinicBackup, decryptClinicBackup } = await import('./backup');
  const raw = JSON.stringify({
    schemaVersion: 2,
    application: 'saadat-clinic-desktop',
    data: validData(),
  });
  const encrypted = await encryptClinicBackup(raw, 'clinic-backup-passphrase');
  assert.equal(await decryptClinicBackup(encrypted, 'incorrect-backup-password'), null);
});

test('requires a strong-enough backup password', async () => {
  const { encryptClinicBackup } = await import('./backup');
  await assert.rejects(() => encryptClinicBackup('{}', 'short'));
});

test('rejects encrypted backup tampering and altered cryptographic metadata', async () => {
  const { encryptClinicBackup, decryptClinicBackup } = await import('./backup');
  const raw = JSON.stringify({
    schemaVersion: 2,
    application: 'saadat-clinic-desktop',
    data: validData(),
  });
  const encrypted = await encryptClinicBackup(raw, 'clinic-backup-passphrase');

  const tamperedCiphertext = JSON.parse(encrypted) as Record<string, unknown>;
  const ciphertext = String(tamperedCiphertext.ciphertext);
  tamperedCiphertext.ciphertext = (ciphertext[0] === 'A' ? 'B' : 'A') + ciphertext.slice(1);
  assert.equal(await decryptClinicBackup(JSON.stringify(tamperedCiphertext), 'clinic-backup-passphrase'), null);

  const tamperedMetadata = JSON.parse(encrypted) as Record<string, unknown>;
  tamperedMetadata.iterations = 1000;
  assert.equal(await decryptClinicBackup(JSON.stringify(tamperedMetadata), 'clinic-backup-passphrase'), null);
});


test('accepts legacy unmarked backups for desktop migration but rejects unknown currency markers', () => {
  const legacy = validData() as Record<string, unknown>;
  delete legacy.currencyUnit;
  assert.ok(parseClinicBackup(JSON.stringify(legacy)));
  const invalid = { ...validData(), currencyUnit: 'TOMAN' };
  assert.equal(parseClinicBackup(JSON.stringify(invalid)), null);
});

test('rejects malformed encrypted backup envelopes without throwing', async () => {
  const { decryptClinicBackup } = await import('./backup');
  const malformed = [
    JSON.stringify({ schemaVersion: 3, application: 'other-app' }),
    JSON.stringify({
      schemaVersion: 3,
      application: 'saadat-clinic-desktop',
      encryption: 'AES-256-GCM',
      kdf: 'PBKDF2-SHA-256',
      iterations: 600000,
      salt: 'not-base64!',
      iv: 'also-invalid!',
      ciphertext: 'invalid!',
    }),
  ];
  for (const item of malformed) assert.equal(await decryptClinicBackup(item, 'clinic-backup-passphrase'), null);
});

test('continues to accept validated legacy plaintext backups for migration', async () => {
  const { decryptClinicBackup } = await import('./backup');
  const legacy = JSON.stringify({
    schemaVersion: 2,
    application: 'saadat-clinic-desktop',
    data: validData(),
  });
  assert.equal(await decryptClinicBackup(legacy), legacy);
  assert.equal(await decryptClinicBackup(String.fromCharCode(0xfeff) + legacy), legacy);
});



test('refuses to encrypt malformed or incomplete backup data', async () => {
  const { encryptClinicBackup } = await import('./backup');
  await assert.rejects(() => encryptClinicBackup('{"patients":[]}', 'clinic-backup-passphrase'), /ساختار فایل پشتیبان معتبر نیست/);
});

test('refuses to encrypt a structurally valid legacy backup without an explicit Rial marker', async () => {
  const { encryptClinicBackup } = await import('./backup');
  const legacy = validData() as Record<string, unknown>;
  delete legacy.currencyUnit;
  await assert.rejects(
    () => encryptClinicBackup(JSON.stringify(legacy), 'clinic-backup-passphrase'),
    /واحد پول آن‌ها صریحاً ریال است/,
  );
});

test('rejects non-canonical base64 in encrypted backup fields', async () => {
  const { encryptClinicBackup, decryptClinicBackup } = await import('./backup');
  const raw = JSON.stringify({ schemaVersion: 2, application: 'saadat-clinic-desktop', data: validData() });
  const encrypted = JSON.parse(await encryptClinicBackup(raw, 'clinic-backup-passphrase')) as Record<string, unknown>;
  encrypted.salt = '!!!!';
  assert.equal(await decryptClinicBackup(JSON.stringify(encrypted), 'clinic-backup-passphrase'), null);
});

test('rejects encrypted backups with passwords outside the supported length', async () => {
  const { encryptClinicBackup, decryptClinicBackup } = await import('./backup');
  const raw = JSON.stringify({ schemaVersion: 2, application: 'saadat-clinic-desktop', data: validData() });
  const encrypted = await encryptClinicBackup(raw, 'clinic-backup-passphrase');
  assert.equal(await decryptClinicBackup(encrypted, 'short'), null);
  assert.equal(await decryptClinicBackup(encrypted, 'x'.repeat(129)), null);
});

test('rejects encrypted envelope whose UTF-8 byte size exceeds the recovery limit', async () => {
  const { decryptClinicBackup } = await import('./backup');
  assert.equal(await decryptClinicBackup('{"note":"' + 'م'.repeat(47 * 1024 * 1024) + '"}'), null);
});
