'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const Database = require('better-sqlite3-multiple-ciphers');
const { ClinicSqliteStore, STORAGE_KEYS } = require('./sqlite-store.cjs');

function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'saadat-sqlite-'));
  const databasePath = path.join(directory, 'clinic.sqlite');
  const key = randomBytes(32);
  const store = new ClinicSqliteStore({ Database, databasePath, encryptionKey: key });
  return { directory, databasePath, key, store };
}

function patient(id, fileNumber, nationalId) {
  return { id, fileNumber, nationalId, firstName: 'آزمایشی', lastName: 'بیمار' };
}

test('applies schema migrations exactly once and records the installed version', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  assert.deepEqual(f.store.db.prepare('SELECT version FROM schema_migrations ORDER BY version').all(), [{ version: 1 }, { version: 2 }, { version: 3 }, { version: 4 }]);
  f.store.close();
  const reopened = new ClinicSqliteStore({ Database, databasePath: f.databasePath, encryptionKey: f.key });
  assert.deepEqual(reopened.db.prepare('SELECT version FROM schema_migrations ORDER BY version').all(), [{ version: 1 }, { version: 2 }, { version: 3 }, { version: 4 }]);
  reopened.close();
});

test('rolls back schema v4 and preserves legacy payloads when Rial provenance is unknown', (t) => {
  const f = fixture();
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    insurers: [{ id: 'ins-1', name: 'بیمه آزمایشی' }],
    tariffs: [{
      id: 'unknown-imported-tariff', tariffType: 'insurance',
      insuranceId: 'ins-1', serviceCode: 'I-1',
      serviceName: 'تعرفه با واحد نامعلوم',
      freePrice: 0, contractPrice: 900,
      insuranceShare: 0, patientShare: 0,
      version: '1', validFromJalali: '1405/01/01',
    }],
  });
  f.store.db.exec("DELETE FROM schema_migrations WHERE version > 1; DROP TABLE IF EXISTS financial_currency_metadata;");
  f.store.close();
  t.after(() => fs.rmSync(f.directory, { recursive: true, force: true }));

  assert.throws(
    () => new ClinicSqliteStore({ Database, databasePath: f.databasePath, encryptionKey: f.key }),
    /واحد پول تعرفه.*از روی شناسه قابل تشخیص نیست/,
  );

  const raw = new Database(f.databasePath);
  try {
    raw.exec("PRAGMA cipher = 'sqlcipher'; PRAGMA legacy = 4;");
    raw.exec('PRAGMA key = "x\'' + f.key.toString('hex') + '\'";');
    assert.deepEqual(raw.prepare('SELECT version FROM schema_migrations ORDER BY version').all(), [
      { version: 1 }, { version: 2 }, { version: 3 },
    ]);
    const tariff = JSON.parse(raw.prepare('SELECT payload_json FROM tariffs WHERE record_id = ?').get('unknown-imported-tariff').payload_json);
    assert.equal(tariff.contractPrice, 900, 'the original legacy amount stays untouched after migration failure');
    assert.equal(
      raw.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'financial_currency_metadata'").get(),
      undefined,
      'no Rial marker is written for a failed migration',
    );
  } finally {
    raw.close();
  }
  assert.equal(fs.readdirSync(f.directory).some(name => name.includes('.pre-rial-migration-') && name.endsWith('.bak')), true);
});

test('refuses a database whose persistent Rial currency marker is missing', (t) => {
  const f = fixture();
  f.store.db.prepare('DELETE FROM financial_currency_metadata WHERE id = 1').run();
  f.store.close();
  t.after(() => fs.rmSync(f.directory, { recursive: true, force: true }));
  assert.throws(
    () => new ClinicSqliteStore({ Database, databasePath: f.databasePath, encryptionKey: f.key }),
    /نشانگر واحد پول دیتابیس معتبر نیست/,
  );
});

test('refuses databases created by a newer unsupported schema version', (t) => {
  const f = fixture();
  f.store.db.prepare('UPDATE schema_migrations SET version = 999 WHERE version = 1').run();
  f.store.close();
  t.after(() => fs.rmSync(f.directory, { recursive: true, force: true }));
  assert.throws(
    () => new ClinicSqliteStore({ Database, databasePath: f.databasePath, encryptionKey: f.key }),
    /نسخه دیتابیس از نسخه نرم‌افزار جدیدتر است/,
  );
});

test('stores split doctor payroll payments in the encrypted SQLite collection', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    staff: [{ id: 'doctor-1', fullName: 'پزشک آزمایشی', nationalId: '', role: 'doctor', status: 'active' }],
    doctor_payroll_payments: [{
      id: 'doctor-pay-1',
      doctorId: 'doctor-1',
      doctorName: 'پزشک آزمایشی',
      periodKey: '1405/03',
      paidAtJalali: '1405/04/02',
      paidBy: 'مدیر',
      method: 'کارت',
      purpose: 'پرداخت ترکیبی',
      allocations: [{ bucket: 'free', amount: 1000 }, { bucket: 'insurance', amount: 2000 }],
    }],
  });
  assert.deepEqual(JSON.parse(f.store.getItem('doctor_payroll_payments'))[0].allocations, [
    { bucket: 'free', amount: 1000 }, { bucket: 'insurance', amount: 2000 },
  ]);
  assert.equal(f.store.integrityCheck(), true);
});

test('stores collection records in encrypted SQLite and preserves order', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678'), patient('p-2', 2, '0023456789')],
    identity: { name: 'مطب آزمایشی' },
  });
  assert.deepEqual(JSON.parse(f.store.getItem('patients')), [
    patient('p-1', 1, '0012345678'), patient('p-2', 2, '0023456789'),
  ]);
  assert.deepEqual(JSON.parse(f.store.getItem('identity')), { name: 'مطب آزمایشی' });
  assert.equal(f.store.integrityCheck(), true);
  const header = fs.readFileSync(f.databasePath).subarray(0, 16).toString('utf8');
  assert.notEqual(header, 'SQLite format 3\u0000');
});


test('appends repeated treatment for the same tooth without deleting insurance-linked history', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  const first = {
    id: 'treatment-first', fileNumber: 1, patientName: 'آزمایشی بیمار',
    serviceCode: 'RCT-01', serviceName: 'درمان ریشه', toothNumber: 16,
    dateJalali: '1405/08/28', grossAmount: 1000, netPayable: 1000,
  };
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    insurers: [{ id: 'insurer-1', name: 'بیمه آزمایشی' }],
    treatments: [first],
    claims: [{
      id: 'claim-first', fileNumber: 1, treatmentId: first.id,
      insurerId: 'insurer-1', status: 'submitted',
    }],
    insurance_receipts: [{
      id: 'receipt-first', fileNumber: 1, claimId: 'claim-first',
      treatmentId: first.id, insurerId: 'insurer-1', amount: 800,
    }],
  });

  const second = {
    ...first,
    id: 'treatment-second',
    dateJalali: '1405/08/28',
  };
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    treatments: [first, second],
  });

  const saved = JSON.parse(f.store.getItem('treatments'));
  assert.equal(saved.length, 2);
  assert.deepEqual(saved.map((record) => record.toothNumber), [16, 16]);
  assert.deepEqual(saved.map((record) => record.serviceCode), ['RCT-01', 'RCT-01']);
  assert.deepEqual(JSON.parse(f.store.getItem('claims')).map((record) => record.id), ['claim-first']);
  assert.deepEqual(JSON.parse(f.store.getItem('insurance_receipts')).map((record) => record.id), ['receipt-first']);
  assert.equal(f.store.integrityCheck(), true);
});

test('stores free tariffs without an insurer and preserves insurer foreign keys', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    insurers: [{ id: 'ins-1', name: 'بیمه آزمایشی' }],
    tariffs: [
      { id: 'tar-free', tariffType: 'free', insuranceId: '', serviceCode: 'F-1', serviceName: 'خدمت آزاد', freePrice: 1200, contractPrice: 1200, insuranceShare: 0, patientShare: 0, version: '1', validFromJalali: '1405/01/01' },
      { id: 'tar_ins', tariffType: 'insurance', insuranceId: 'ins-1', serviceCode: 'I-1', serviceName: 'خدمت بیمه', freePrice: 0, contractPrice: 900, insuranceShare: 0, patientShare: 0, version: '1', validFromJalali: '1405/01/01' },
    ],
  });
  assert.deepEqual(f.store.db.prepare('SELECT record_id, insurer_id FROM tariffs ORDER BY ordinal').all(), [
    { record_id: 'tar-free', insurer_id: null },
    { record_id: 'tar_ins', insurer_id: 'ins-1' },
  ]);
  const stored = JSON.parse(f.store.getItem('tariffs'));
  assert.equal(Object.hasOwn(stored[0], 'insuranceId'), false);
  assert.equal(stored[0].tariffType, 'free');
  assert.equal(f.store.integrityCheck(), true);
});

test('migrates a version-1 tariff table without losing existing insurer tariffs', (t) => {
  const f = fixture();
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    appointments: [{
      id: 'apt-legacy', fileNumber: 1, patientName: 'آزمایشی بیمار', patientPhone: '',
      doctorId: 'doctor-1', doctorName: 'پزشک', dateJalali: '1405/08/20',
      time: '09:00', durationMinutes: 30, reason: 'معاینه',
      amount: 12_500_000, status: 'registered', createdBy: 'مدیر',
      createdAtJalali: '1405/08/20',
    }],
    treatments: [{
      id: 't-legacy', fileNumber: 1, serviceRole: 'performed',
      serviceCode: 'MANUAL-1', serviceName: 'خدمت دستی',
      tariffVersion: 'ثبت دستی', grossAmount: 1_000,
      insuranceShare: 0, patientShare: 1_000, discount: 100,
      netPayable: 900, dateJalali: '1405/08/20', time: '09:00',
    }],
    payments: [{
      id: 'pay-legacy', fileNumber: 1, receiptNumber: 10,
      grossAmount: 900, discount: 0, netAmount: 900,
      cashAmount: 900, cardAmount: 0, paymentMethod: 'نقدی',
      dateJalali: '1405/08/20', time: '10:00', createdBy: 'صندوق',
    }],
    expenses: [{
      id: 'expense-legacy', dateJalali: '1405/08/20',
      category: 'مواد مصرفی', amount: 500, method: 'نقدی',
      description: 'هزینه قدیمی', createdBy: 'مدیر',
    }],
    staff: [{
      id: 'assistant-1', fullName: 'دستیار آزمایشی', nationalId: '',
      role: 'assistant', status: 'active', baseRate: 80_000_000,
      overtimeRate: 2_500_000,
      payrollAdjustments: [{ id: 'adjustment-1', amount: 3_000_000 }],
      payrollPayments: [{ id: 'salary-1', amount: 4_000_000 }],
    }],
    insurers: [{ id: 'ins-1', name: 'بیمه آزمایشی', capAmount: 100 }],
    tariffs: [{ id: 'tar_ins', tariffType: 'insurance', insuranceId: 'ins-1', serviceCode: 'I-1', serviceName: 'خدمت بیمه', freePrice: 0, contractPrice: 900, insuranceShare: 0, patientShare: 0, version: '1', validFromJalali: '1405/01/01' }],
    workday: {
      dateJalali: '1405/08/20', isOpen: false, openedAtJalali: '1405/08/20 - 08:00',
      snapshot: {
        appointmentsCount: 0, treatmentsCount: 0, grossRevenue: 0,
        insuranceCollected: 0, cashCollected: 0, posCollected: 0,
        expensesTotal: 0, inventoryChanges: 0,
      },
    },
  });
  f.store.db.exec([
    'ALTER TABLE tariffs RENAME TO tariffs_v2',
    'CREATE TABLE tariffs(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, insurer_id TEXT NOT NULL, version TEXT, service_code TEXT, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)), FOREIGN KEY(insurer_id) REFERENCES insurers(record_id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)',
    'INSERT INTO tariffs SELECT * FROM tariffs_v2',
    'DROP TABLE tariffs_v2',
    'DELETE FROM schema_migrations WHERE version > 1',
    'DROP TABLE doctor_payroll_payments',
    'DROP TABLE IF EXISTS financial_currency_metadata',
  ].join(';'));
  f.store.close();
  t.after(() => fs.rmSync(f.directory, { recursive: true, force: true }));
  const migrated = new ClinicSqliteStore({ Database, databasePath: f.databasePath, encryptionKey: f.key });
  assert.deepEqual(migrated.db.prepare('SELECT version FROM schema_migrations ORDER BY version').all(), [{ version: 1 }, { version: 2 }, { version: 3 }, { version: 4 }]);
  assert.deepEqual(migrated.db.prepare('SELECT record_id, insurer_id FROM tariffs').all(), [{ record_id: 'tar_ins', insurer_id: 'ins-1' }]);
  assert.equal(JSON.parse(migrated.getItem('tariffs'))[0].contractPrice, 9_000);
  assert.equal(JSON.parse(migrated.getItem('insurers'))[0].capAmount, 1_000);
  assert.equal(JSON.parse(migrated.getItem('appointments'))[0].amount, 12_500_000);
  assert.equal(JSON.parse(migrated.getItem('treatments'))[0].grossAmount, 10_000);
  assert.equal(JSON.parse(migrated.getItem('treatments'))[0].netPayable, 9_000);
  assert.equal(JSON.parse(migrated.getItem('payments'))[0].netAmount, 9_000);
  assert.equal(JSON.parse(migrated.getItem('expenses'))[0].amount, 5_000);
  const migratedPatient = JSON.parse(migrated.getItem('patients'))[0];
  assert.equal(migratedPatient.balance, 0);
  assert.equal(JSON.parse(migrated.getItem('staff'))[0].baseRate, 80_000_000);
  assert.equal(JSON.parse(migrated.getItem('staff'))[0].overtimeRate, 2_500_000);
  assert.equal(JSON.parse(migrated.getItem('staff'))[0].payrollAdjustments[0].amount, 3_000_000);
  assert.equal(JSON.parse(migrated.getItem('staff'))[0].payrollPayments[0].amount, 40_000_000);
  const migratedWorkday = JSON.parse(migrated.getItem('workday'));
  assert.equal(migratedWorkday.snapshot.appointmentsCount, 1);
  assert.equal(migratedWorkday.snapshot.treatmentsCount, 1);
  assert.equal(migratedWorkday.snapshot.grossRevenue, 9_000);
  assert.equal(migratedWorkday.snapshot.cashCollected, 9_000);
  assert.equal(migratedWorkday.snapshot.expensesTotal, 5_000);
  assert.deepEqual(migrated.db.prepare('SELECT currency_unit, migration_version FROM financial_currency_metadata').all(), [{ currency_unit: 'IRR', migration_version: 1 }]);
  assert.equal(fs.readdirSync(f.directory).some(name => name.includes('.pre-rial-migration-') && name.endsWith('.bak')), true);
  assert.equal(migrated.integrityCheck(), true);
  migrated.close();
});

test('rejects orphaned payment records and rolls back the entire transaction', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({ patients: [patient('p-1', 1, '0012345678')], payments: [] });
  assert.throws(() => f.store.setMany({
    patients: [],
    payments: [{ id: 'pay-1', fileNumber: 999, receiptNumber: 1 }],
  }));
  assert.equal(JSON.parse(f.store.getItem('patients')).length, 1);
  assert.deepEqual(JSON.parse(f.store.getItem('payments')), []);
});

test('enforces unique national identifiers after Persian-digit normalization', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  assert.throws(() => f.store.setMany({
    patients: [
      patient('p-1', 1, '0012345678'),
      patient('p-2', 2, '۰۰۱۲۳۴۵۶۷۸'),
    ],
  }));
  assert.equal(f.store.getItem('patients'), null);
});

test('failed restore leaves the previous snapshot intact and creates an encrypted safety copy', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({ patients: [patient('p-1', 1, '0012345678')], payments: [] });
  assert.throws(() => f.store.replaceAll({
    patients: [],
    payments: [{ id: 'pay-orphan', fileNumber: 404, receiptNumber: 2 }],
  }));
  assert.equal(JSON.parse(f.store.getItem('patients')).length, 1);
  assert.equal(fs.readdirSync(f.directory).some(name => name.includes('.pre-restore-') && name.endsWith('.bak')), true);
});

test('database cannot be opened with a different encryption key', (t) => {
  const f = fixture();
  f.store.close();
  assert.throws(() => new ClinicSqliteStore({
    Database,
    databasePath: f.databasePath,
    encryptionKey: randomBytes(32),
  }));
  fs.rmSync(f.directory, { recursive: true, force: true });
});


test('partial collection writes leave unrelated collections untouched', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    payments: [{ id: 'pay-1', fileNumber: 1, receiptNumber: 10 }],
  });
  f.store.setMany({ patients: [patient('p-1', 1, '0012345678'), patient('p-2', 2, '0023456789')] });
  assert.equal(JSON.parse(f.store.getItem('patients')).length, 2);
  assert.equal(JSON.parse(f.store.getItem('payments')).length, 1);
});


test('imports legacy JSON-string collection values without changing their records', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  const legacyPatients = [patient('legacy-p1', 7, '۰۰۱۲۳۴۵۶۷۸')];
  f.store.setMany({
    patients: JSON.stringify(legacyPatients),
    identity: JSON.stringify({ name: 'مطب قدیمی' }),
  });
  assert.deepEqual(JSON.parse(f.store.getItem('patients')), legacyPatients);
  assert.deepEqual(JSON.parse(f.store.getItem('identity')), { name: 'مطب قدیمی' });
});


test('valid full restore replaces all collections and survives reopening the encrypted database', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({ patients: [patient('before', 1, '0012345678')], payments: [] });
  const snapshot = Object.fromEntries([...STORAGE_KEYS].map((key) => [
    key,
    key === 'identity' || key === 'workday' ? {} : [],
  ]));
  snapshot.patients = [patient('restored', 8, '0087654321')];
  snapshot.payments = [];
  f.store.replaceAll(snapshot);
  assert.deepEqual(JSON.parse(f.store.getItem('patients')), [patient('restored', 8, '0087654321')]);
  assert.equal(f.store.integrityCheck(), true);
  f.store.close();
  const reopened = new ClinicSqliteStore({ Database, databasePath: f.databasePath, encryptionKey: f.key });
  try {
    assert.deepEqual(JSON.parse(reopened.getItem('patients')), [patient('restored', 8, '0087654321')]);
    assert.equal(reopened.integrityCheck(), true);
  } finally { reopened.close(); }
});


test('financial treatment and audit writes roll back together when the audit insert fails', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    treatments: [{ id: 't-1', fileNumber: 1, grossAmount: 1000 }],
    audit: [],
  });
  assert.throws(() => f.store.setMany({
    treatments: [{ id: 't-1', fileNumber: 1, grossAmount: 2500 }],
    audit: [{ id: 'duplicate-audit' }, { id: 'duplicate-audit' }],
  }));
  assert.equal(JSON.parse(f.store.getItem('treatments'))[0].grossAmount, 1000);
  assert.deepEqual(JSON.parse(f.store.getItem('audit')), []);
});


test('treatment and audit collections roll back together when the audit write fails', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    users: [{ id: 'actor-1', username: 'actor', role: 'doctor', isActive: true }],
    patients: [patient('patient-1', 1, '0012345678')],
    treatments: [{ id: 't-atomic', fileNumber: 1, grossAmount: 1000 }],
    audit: [],
  });
  f.store.db.exec(`
    CREATE TRIGGER reject_audit_insert
    BEFORE INSERT ON audit
    BEGIN
      SELECT RAISE(ABORT, 'simulated audit storage failure');
    END;
  `);
  assert.throws(() => f.store.setMany({
    treatments: [{ id: 't-atomic', fileNumber: 1, grossAmount: 1500 }],
    audit: [{ id: 'audit-atomic', actorId: 'actor-1', module: 'درمان', action: 'ویرایش اطلاعات مالی درمان', timestampJalali: '1405/08/29' }],
  }), /simulated audit storage failure/);
  assert.equal(JSON.parse(f.store.getItem('treatments'))[0].grossAmount, 1000);
  assert.deepEqual(JSON.parse(f.store.getItem('audit')), []);
});
