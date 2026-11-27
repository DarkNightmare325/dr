'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const Database = require('better-sqlite3-multiple-ciphers');
const { ClinicSqliteStore, STORAGE_KEYS } = require('./sqlite-store.cjs');
const { mergeTariffs } = require('./storage-authorization.cjs');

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
  assert.deepEqual(f.store.db.prepare('SELECT version FROM schema_migrations ORDER BY version').all(), [{ version: 1 }, { version: 2 }, { version: 3 }, { version: 4 }, { version: 5 }, { version: 6 }, { version: 7 }, { version: 8 }, { version: 9 }, { version: 10 }, { version: 11 }, { version: 12 }, { version: 13 }, { version: 14 }, { version: 15 }, { version: 16 }, { version: 17 }, { version: 18 }, { version: 19 }, { version: 20 }, { version: 21 }, { version: 22 }, { version: 23 }, { version: 24 }, { version: 25 }, { version: 26 }]);
  f.store.close();
  const reopened = new ClinicSqliteStore({ Database, databasePath: f.databasePath, encryptionKey: f.key });
  assert.deepEqual(reopened.db.prepare('SELECT version FROM schema_migrations ORDER BY version').all(), [{ version: 1 }, { version: 2 }, { version: 3 }, { version: 4 }, { version: 5 }, { version: 6 }, { version: 7 }, { version: 8 }, { version: 9 }, { version: 10 }, { version: 11 }, { version: 12 }, { version: 13 }, { version: 14 }, { version: 15 }, { version: 16 }, { version: 17 }, { version: 18 }, { version: 19 }, { version: 20 }, { version: 21 }, { version: 22 }, { version: 23 }, { version: 24 }, { version: 25 }, { version: 26 }]);
  reopened.close();
});

test('schema v16 migrates patient search keys in bounded batches without mutating the active SELECT cursor', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  const rows = Array.from({ length: 1205 }, (_, index) => ({
    ...patient('patient-' + index, index + 1, String(index + 1).padStart(10, '0')),
    firstName: 'نام' + index,
    lastName: 'خانواده' + index,
    mobile: '09' + String(index).padStart(9, '0'),
  }));
  f.store.setMany({ patients: rows });
  f.store.db.exec([
    'DELETE FROM schema_migrations WHERE version >= 16',
    'DROP INDEX IF EXISTS idx_patients_first_name_search',
    'DROP INDEX IF EXISTS idx_patients_last_name_search',
    'DROP INDEX IF EXISTS idx_patients_full_name_search',
    'DROP INDEX IF EXISTS idx_patients_mobile_search',
    'DROP INDEX IF EXISTS idx_patients_phone_search',
    'ALTER TABLE patients DROP COLUMN first_name_search',
    'ALTER TABLE patients DROP COLUMN last_name_search',
    'ALTER TABLE patients DROP COLUMN full_name_search',
    'ALTER TABLE patients DROP COLUMN mobile_search',
    'ALTER TABLE patients DROP COLUMN phone_search',
  ].join(';'));
  f.store.close();

  const migrated = new ClinicSqliteStore({ Database, databasePath: f.databasePath, encryptionKey: f.key });
  try {
    assert.equal(migrated.db.prepare('SELECT COUNT(*) AS count FROM patients WHERE first_name_search IS NOT NULL').get().count, 1205);
    const lastPatient = migrated.db.prepare(
      'SELECT first_name_search, last_name_search, full_name_search, mobile_search, phone_search FROM patients WHERE record_id = ?'
    ).get('patient-1204');
    assert.deepEqual(lastPatient, {
      first_name_search: 'نام1204',
      last_name_search: 'خانواده1204',
      full_name_search: 'نام1204 خانواده1204',
      mobile_search: '09000001204',
      phone_search: '',
    });
    assert.equal(migrated.db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get().version, 26);
    assert.equal(migrated.integrityCheck(), true);
  } finally {
    migrated.close();
  }
});

test('schema v4 records the Rial marker for an existing ledger without changing any amount', (t) => {
  const f = fixture();
  const original = {
    patients: [{
      ...patient('p-1', 1, '0012345678'),
      balance: 1_450_000,
      installmentBalance: 230_000,
    }],
    insurers: [{ id: 'ins-1', name: 'بیمه آزمایشی' }],
    treatments: [{
      id: 't-1', fileNumber: 1, serviceName: 'درمان آزمایشی',
      grossAmount: 500_000, discount: 25_000, netPayable: 475_000,
      insuranceShare: 300_000, patientShare: 175_000,
    }],
    payments: [{
      id: 'pay-1', fileNumber: 1, receiptNumber: 5001,
      grossAmount: 475_000, discount: 0, netAmount: 475_000,
      cashAmount: 200_000, cardAmount: 275_000,
    }],
    tariffs: [{
      id: 'unknown-imported-tariff', tariffType: 'insurance',
      insuranceId: 'ins-1', serviceCode: 'I-1',
      serviceName: 'تعرفه قدیمی',
      freePrice: 0, contractPrice: 900_000,
      insuranceShare: 720_000, patientShare: 180_000,
      version: '1', validFromJalali: '1405/01/01',
    }],
    claims: [{
      id: 'claim-1', fileNumber: 1, treatmentId: 't-1', insurerId: 'ins-1',
      claimedAmount: 300_000, expectedInsuranceAmount: 300_000,
      acceptedAmount: 250_000, rejectedAmount: 50_000,
    }],
    expenses: [{ id: 'expense-1', amount: 125_000, category: 'سایر' }],
  };
  f.store.setMany(original);
  // Simulate the installed pre-v4 database: schema v3, with no currency marker.
  f.store.db.exec([
    "DELETE FROM schema_migrations WHERE version > 3",
    "DROP TABLE IF EXISTS financial_currency_metadata",
    "DROP INDEX IF EXISTS idx_patients_first_name_search",
    "DROP INDEX IF EXISTS idx_patients_last_name_search",
    "DROP INDEX IF EXISTS idx_patients_full_name_search",
    "DROP INDEX IF EXISTS idx_patients_mobile_search",
    "DROP INDEX IF EXISTS idx_patients_phone_search",
    "ALTER TABLE patients DROP COLUMN first_name_search",
    "ALTER TABLE patients DROP COLUMN last_name_search",
    "ALTER TABLE patients DROP COLUMN full_name_search",
    "ALTER TABLE patients DROP COLUMN mobile_search",
    "ALTER TABLE patients DROP COLUMN phone_search",
  ].join(';'));
  f.store.close();
  let migrated = null;
  t.after(() => {
    try { migrated?.close(); } catch {}
    fs.rmSync(f.directory, { recursive: true, force: true });
  });

  migrated = new ClinicSqliteStore({ Database, databasePath: f.databasePath, encryptionKey: f.key });
  for (const [key, expected] of Object.entries(original)) {
    assert.deepEqual(JSON.parse(migrated.getItem(key)), expected, key + ' payloads and amounts must remain unchanged');
  }
  assert.deepEqual(
    migrated.db.prepare('SELECT currency_unit, migration_version FROM financial_currency_metadata').all(),
    [{ currency_unit: 'IRR', migration_version: 2 }],
  );
  assert.deepEqual(
    migrated.db.prepare('SELECT version FROM schema_migrations ORDER BY version').all(),
    [{ version: 1 }, { version: 2 }, { version: 3 }, { version: 4 }, { version: 5 }, { version: 6 }, { version: 7 }, { version: 8 }, { version: 9 }, { version: 10 }, { version: 11 }, { version: 12 }, { version: 13 }, { version: 14 }, { version: 15 }, { version: 16 }, { version: 17 }, { version: 18 }, { version: 19 }, { version: 20 }, { version: 21 }, { version: 22 }, { version: 23 }, { version: 24 }, { version: 25 }, { version: 26 }],
  );
  assert.equal(migrated.integrityCheck(), true);
  migrated.close();
  migrated = null;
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

test('audit_changes append records and paginate through SQLite ordinal cursors', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({ audit: [
    { id: 'old-1', actorId: 'u1', module: 'patients', action: 'قدیمی ۱', timestampJalali: '1405/01/01', outcome: 'success' },
    { id: 'old-2', actorId: 'u1', module: 'patients', action: 'قدیمی ۲', timestampJalali: '1405/01/02', outcome: 'success' },
  ] });
  f.store.setMany({ audit_changes: { upsert: [
    { id: 'new-1', actorId: 'u1', module: 'payments', action: 'جدید ۱', timestampJalali: '1405/08/01', outcome: 'success' },
    { id: 'new-2', actorId: 'u1', module: 'payments', action: 'جدید ۲', timestampJalali: '1405/08/02', outcome: 'success' },
  ] } });
  assert.equal(f.store.db.prepare("SELECT record_count FROM collection_counters WHERE collection = 'audit'").get().record_count, 4);
  const first = f.store.queryAuditLogs({ limit: 2 });
  assert.deepEqual(first.rows.map(row => row.id), ['new-1', 'new-2']);
  assert.equal(first.total, 4);
  assert.equal(first.hasMore, true);
  const second = f.store.queryAuditLogs({ limit: 2, cursor: first.nextCursor });
  assert.deepEqual(second.rows.map(row => row.id), ['old-1', 'old-2']);
  assert.equal(second.hasMore, false);
  assert.deepEqual(JSON.parse(f.store.getItem('audit')).map(row => row.id), ['new-1', 'new-2', 'old-1', 'old-2']);
  assert.deepEqual(f.store.getRecentAuditLogs(1).map(row => row.id), ['new-1']);
  f.store.setItem('audit', [{ id: 'snapshot-log', module: 'test', action: 'جایگزینی کامل', outcome: 'success' }]);
  assert.equal(f.store.db.prepare("SELECT record_count FROM collection_counters WHERE collection = 'audit'").get().record_count, 1);
  assert.equal(f.store.queryAuditLogs({ limit: 10 }).total, 1);
  f.store.db.prepare("DELETE FROM collection_counters WHERE collection = 'audit'").run();
  assert.throws(() => f.store.queryAuditLogs({ limit: 10 }), /شمارنده تاریخچه ممیزی معتبر نیست/);
  assert.ok(f.store.db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_audit_ordinal'").get());
  assert.throws(() => f.store.setMany({ audit_changes: { upsert: [{ id: 'dup' }, { id: 'dup' }] } }), /یکتا نیست/);
  assert.throws(() => f.store.setMany({ audit_changes: { upsert: Array.from({ length: 5001 }, (_, i) => ({ id: 'log-' + i })) } }), /معتبر نیست/);
});

test('adds ordinal indexes for patient directory and high-volume history collections', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  const indexes = new Set(f.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(row => row.name));
  for (const name of [
    'idx_patients_ordinal',
    'idx_claims_ordinal',
    'idx_installment_plans_ordinal',
    'idx_inventory_tx_ordinal',
    'idx_expenses_ordinal',
  ]) assert.ok(indexes.has(name), name);
  const patientPlan = f.store.db.prepare(
    'EXPLAIN QUERY PLAN SELECT payload_json FROM patients ORDER BY ordinal ASC LIMIT 8 OFFSET 0'
  ).all();
  assert.ok(patientPlan.some(row => String(row.detail || '').includes('idx_patients_ordinal')));
});

test('inventory transaction patches append immutable rows and paginate with indexed cursors', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  const item = { id: 'inv-1', name: 'ماسک', category: 'consumables', categoryLabel: 'مواد مصرفی',
    quantity: 10, alertThreshold: 3, unit: 'عدد', status: 'normal',
    lastRestockedJalali: '1405/08/01', isActive: true };
  f.store.setItem('inventory', [item]);
  f.store.setMany({ inventory_tx_changes: { upsert: [
    { id: 'tx-1', itemId: 'inv-1', itemName: 'ماسک', type: 'in', quantity: 1, dateJalali: '1405/08/01', description: 'اول', createdBy: 'مدیر' },
    { id: 'tx-2', itemId: 'inv-1', itemName: 'ماسک', type: 'out', quantity: 2, dateJalali: '1405/08/02', description: 'دوم', createdBy: 'مدیر' },
    { id: 'tx-3', itemId: 'inv-1', itemName: 'ماسک', type: 'in', quantity: 3, dateJalali: '1405/08/03', description: 'سوم', createdBy: 'مدیر' },
  ] } });
  assert.equal(f.store.db.prepare("SELECT record_count FROM collection_counters WHERE collection = 'inventory_tx'").get().record_count, 3);
  const first = f.store.queryInventoryTransactions({ limit: 2, sort: 'newest' });
  assert.deepEqual(first.rows.map(row => row.id), ['tx-1', 'tx-2']);
  assert.equal(first.total, 3);
  assert.equal(first.hasMore, true);
  const second = f.store.queryInventoryTransactions({ limit: 2, cursor: first.nextCursor, sort: 'newest' });
  assert.deepEqual(second.rows.map(row => row.id), ['tx-3']);
  assert.equal(second.hasMore, false);
  assert.equal(f.store.queryInventoryTransactions({ limit: 10, type: 'out' }).total, 1);
  assert.equal(f.store.queryInventoryTransactions({ limit: 10, query: 'سوم' }).rows[0].id, 'tx-3');
  assert.deepEqual(f.store.getRecentInventoryTransactions(1).map(row => row.id), ['tx-1']);
  assert.throws(() => f.store.setMany({ inventory_tx_changes: { upsert: [
    { id: 'tx-1', itemId: 'inv-1', itemName: 'ماسک', type: 'in', quantity: 1, dateJalali: '1405/08/01', description: 'تکراری', createdBy: 'مدیر' },
  ] } }), /قابل بازنویسی نیست/);
  assert.equal(f.store.db.prepare("SELECT record_count FROM collection_counters WHERE collection = 'inventory_tx'").get().record_count, 3);
  f.store.setItem('inventory_tx', JSON.parse(f.store.getItem('inventory_tx')));
  assert.equal(f.store.db.prepare("SELECT record_count FROM collection_counters WHERE collection = 'inventory_tx'").get().record_count, 3);
  assert.ok(f.store.db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_inventory_tx_type_ordinal'").get());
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

test('migrates an empty version-1 tariff table without touching financial values', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.db.exec([
    'ALTER TABLE tariffs RENAME TO tariffs_v2',
    'CREATE TABLE tariffs(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, insurer_id TEXT NOT NULL, version TEXT, service_code TEXT, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)), FOREIGN KEY(insurer_id) REFERENCES insurers(record_id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)',
    'DROP TABLE tariffs_v2',
    'DELETE FROM schema_migrations WHERE version > 1',
    'DROP INDEX IF EXISTS idx_patients_first_name_search',
    'DROP INDEX IF EXISTS idx_patients_last_name_search',
    'DROP INDEX IF EXISTS idx_patients_full_name_search',
    'DROP INDEX IF EXISTS idx_patients_mobile_search',
    'DROP INDEX IF EXISTS idx_patients_phone_search',
    'ALTER TABLE patients DROP COLUMN first_name_search',
    'ALTER TABLE patients DROP COLUMN last_name_search',
    'ALTER TABLE patients DROP COLUMN full_name_search',
    'ALTER TABLE patients DROP COLUMN mobile_search',
    'ALTER TABLE patients DROP COLUMN phone_search',
    'DROP TABLE doctor_payroll_payments',
    'DROP TABLE IF EXISTS financial_currency_metadata',
  ].join(';'));
  f.store.close();

  const migrated = new ClinicSqliteStore({ Database, databasePath: f.databasePath, encryptionKey: f.key });
  const tariffColumns = migrated.db.prepare('PRAGMA table_info(tariffs)').all();
  assert.equal(tariffColumns.find(column => column.name === 'insurer_id').notnull, 0);
  assert.deepEqual(
    migrated.db.prepare('SELECT currency_unit, migration_version FROM financial_currency_metadata').all(),
    [{ currency_unit: 'IRR', migration_version: 2 }],
  );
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
  f.store.setMany({
    patients: [patient('before', 1, '0012345678')],
    payments: [],
    audit: [
      { id: 'old-audit-1', module: 'patients', action: 'قدیمی ۱', outcome: 'success' },
      { id: 'old-audit-2', module: 'patients', action: 'قدیمی ۲', outcome: 'success' },
    ],
  });
  assert.equal(f.store.queryAuditLogs({ limit: 10 }).total, 2);
  const snapshot = Object.fromEntries([...STORAGE_KEYS].map((key) => [
    key,
    key === 'identity' || key === 'workday' ? {} : [],
  ]));
  snapshot.patients = [patient('restored', 8, '0087654321')];
  snapshot.payments = [];
  snapshot.audit = [
    { id: 'restored-audit', module: 'restore', action: 'رویداد بازیابی', outcome: 'success' },
  ];
  f.store.replaceAll(snapshot);
  assert.deepEqual(JSON.parse(f.store.getItem('patients')), [patient('restored', 8, '0087654321')]);
  assert.equal(f.store.queryAuditLogs({ limit: 10 }).total, 1);
  assert.deepEqual(f.store.queryAuditLogs({ limit: 10 }).rows.map(row => row.id), ['restored-audit']);
  assert.equal(f.store.integrityCheck(), true);
  f.store.close();
  const reopened = new ClinicSqliteStore({ Database, databasePath: f.databasePath, encryptionKey: f.key });
  try {
    assert.deepEqual(JSON.parse(reopened.getItem('patients')), [patient('restored', 8, '0087654321')]);
    assert.equal(reopened.queryAuditLogs({ limit: 10 }).total, 1);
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


test('recent treatment query reads at most ten visible rows from SQLite with filters applied before LIMIT', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  const records = Array.from({ length: 40 }, (_, index) => ({
    id: 't-' + index,
    fileNumber: 1,
    dateJalali: '۱۴۰۵/۰۱/۰۲',
    serviceRole: index % 9 === 0 ? 'insurance_claim' : 'performed',
    isHiddenFromReception: index % 4 === 0,
    isInsuranceOnly: index % 7 === 0,
  }));
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    treatments: records,
  });
  const allVisible = f.store.getRecentTreatments({
    limit: 10,
    dateJalali: '1405/01/02',
    excludeHidden: true,
    excludeInsuranceOnly: true,
    excludeInsuranceClaim: true,
  });
  assert.equal(allVisible.length, 10);
  assert.ok(allVisible.every(record =>
    record.dateJalali === '۱۴۰۵/۰۱/۰۲' &&
    record.isHiddenFromReception !== true &&
    record.isInsuranceOnly !== true &&
    record.serviceRole !== 'insurance_claim'
  ));
  assert.equal(allVisible[0].id, 't-1');
  assert.equal(allVisible[9].id, 't-17');
  assert.throws(() => f.store.getRecentTreatments({ limit: 11 }), /بین ۱ تا ۱۰/);
  const indexes = f.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(row => row.name);
  assert.ok(indexes.includes('idx_treatments_recent_ordinal'));
  assert.ok(indexes.includes('idx_treatments_date_recent'));
});

test('insurance receipts can be appended in bounded patches and claim totals remain exact', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    insurers: [{ id: 'ins-1', name: 'بیمه آزمایشی' }],
    treatments: [{ id: 'billing-1', fileNumber: 1, insurerId: 'ins-1', dateJalali: '1405/04/02', serviceRole: 'insurance_claim' }],
    claims: [{ id: 'claim-1', fileNumber: 1, treatmentId: 'billing-1', insurerId: 'ins-1', submissionStatus: 'submitted', acceptedAmount: 1000, rejectedAmount: 200, managerDecision: 'remain_receivable' }],
    insurance_receipts: [{ id: 'receipt-1', claimId: 'claim-1', treatmentId: 'billing-1', fileNumber: 1, insurerId: 'ins-1', amount: 250, dateJalali: '1405/04/03', method: 'بانکی' }],
  });
  const appended = { id: 'receipt-2', claimId: 'claim-1', treatmentId: 'billing-1', fileNumber: 1,
    insurerId: 'ins-1', amount: 300, dateJalali: '1405/04/04', method: 'بانکی' };
  f.store.setMany({ insurance_receipt_changes: { upsert: [appended] } });
  assert.equal(f.store.getInsuranceReceiptTotalByClaim('claim-1'), 550);
  const summary = f.store.getInsuranceClaimAccountingSummary();
  assert.equal(summary.totalReceived, 550);
  assert.equal(summary.totalOutstanding, 650);
  assert.deepEqual(summary.receiptTotalsByClaim, [{ claimId: 'claim-1', received: 550 }]);
  assert.throws(() => f.store.setMany({ insurance_receipt_changes: { upsert: [{ ...appended, amount: 999 }] } }), /قبلاً ثبت شده/);
  assert.equal(f.store.getInsuranceReceiptTotalByClaim('claim-1'), 550);

  const all = f.store.getInsuranceReceiptsByFilter({ limit: 1, sort: 'desc' });
  assert.equal(all.total, 2);
  assert.equal(all.rows.length, 1);
  assert.equal(all.rows[0].id, 'receipt-2');
  assert.equal(f.store.getInsuranceReceiptsByFilter({ claimId: 'claim-1', limit: 5 }).total, 2);
  assert.equal(f.store.getInsuranceReceiptsByFilter({ insurerId: 'missing', limit: 5 }).total, 0);
  assert.throws(() => f.store.getInsuranceReceiptsByFilter({ dateStart: '1405/04/01' }), /با هم مشخص/);

  const indexes = f.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(row => row.name);
  assert.ok(indexes.includes('idx_insurance_receipts_claim_date'));
});


test('expenses append in bounded patches and SQL summaries retain complete ledger totals', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    expenses: [
      { id: 'expense-old', dateJalali: '1405/04/01', amount: 100, category: 'سایر', method: 'نقد', description: 'قدیمی', createdBy: 'مدیر' },
    ],
  });
  const added = [
    { id: 'expense-new-1', dateJalali: '1405/04/02', amount: 250, category: 'سایر', method: 'نقد', description: 'جدید ۱', createdBy: 'مدیر' },
    { id: 'expense-new-2', dateJalali: '1405/04/03', amount: 350, category: 'مواد مصرفی', method: 'کارت', description: 'جدید ۲', createdBy: 'مدیر' },
  ];
  f.store.setMany({ expense_changes: { upsert: added } });
  assert.deepEqual(f.store.getExpenseAccountingSummary(), { recordCount: 3, totalAmount: 700 });
  assert.deepEqual(f.store.getExistingExpenseIds(['expense-new-1', 'missing', 'expense-old']), ['expense-new-1', 'expense-old']);
  const all = f.store.getExpensesByFilter({ limit: 2, sort: 'desc' });
  assert.equal(all.total, 3);
  assert.deepEqual(all.rows.map(row => row.id), ['expense-new-2', 'expense-new-1']);
  assert.equal(all.hasMore, true);
  const category = f.store.getExpensesByFilter({ category: 'سایر', limit: 10 });
  assert.equal(category.total, 2);
  assert.equal(f.store.getExpensesByFilter({ dateStart: '1405/04/01', dateEnd: '1405/04/02' }).total, 2);
  assert.throws(() => f.store.setMany({ expense_changes: { upsert: [{ ...added[0], amount: 999 }] } }), /قبلاً ثبت شده/);
  assert.deepEqual(f.store.getExpenseAccountingSummary(), { recordCount: 3, totalAmount: 700 });
});


test('report source activity queries return bounded pages for appointments expenses and insurance receipts', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    insurers: [{ id: 'receipt-insurer', name: 'بیمه آزمایشی' }],
    treatments: [{ id: 'receipt-treatment', fileNumber: 1, insurerId: 'receipt-insurer', dateJalali: '1405/04/02', serviceRole: 'performed' }],
    claims: [{ id: 'receipt-claim', fileNumber: 1, treatmentId: 'receipt-treatment', insurerId: 'receipt-insurer' }],
    appointments: Array.from({ length: 7 }, (_, index) => ({
      id: 'appointment-' + index, fileNumber: 1, dateJalali: index % 2 ? '۱۴۰۵/۰۴/۰۲' : '1405/04/02',
      time: '09:00', isDeleted: index === 6,
    })),
    expenses: Array.from({ length: 6 }, (_, index) => ({
      id: 'expense-' + index, dateJalali: '1405/04/02', amount: 100 + index, category: 'test',
    })),
    insurance_receipts: Array.from({ length: 5 }, (_, index) => ({
      id: 'insurance-receipt-' + index, claimId: 'receipt-claim', treatmentId: 'receipt-treatment',
      insurerId: 'receipt-insurer', fileNumber: 1, dateJalali: '1405/04/02', amount: 200 + index,
      doctorId: 'doctor-a',
    })),
  });

  const appointments = f.store.getAppointmentsByFilter({ dateStart: '1405/04/01', dateEnd: '1405/04/31', limit: 2 });
  assert.equal(appointments.total, 6);
  assert.equal(appointments.rows.length, 2);
  assert.equal(appointments.hasMore, true);
  assert.equal(f.store.getAppointmentsByFilter({ dateStart: '1405/04/01', dateEnd: '1405/04/31', limit: 10, offset: 4 }).rows.length, 2);

  const expenses = f.store.getExpensesByFilter({ dateStart: '1405/04/01', dateEnd: '1405/04/31', limit: 2, offset: 2 });
  assert.equal(expenses.total, 6);
  assert.deepEqual(expenses.rows.map(row => row.id), ['expense-2', 'expense-3']);
  assert.equal(expenses.hasMore, true);

  const receipts = f.store.getInsuranceReceiptsByFilter({ dateStart: '1405/04/01', dateEnd: '1405/04/31', limit: 3 });
  assert.equal(receipts.total, 5);
  assert.equal(receipts.rows.length, 3);
  assert.equal(receipts.hasMore, true);
  assert.equal(f.store.getInsuranceReceiptsByFilter({ dateStart: '1405/04/01', dateEnd: '1405/04/31', limit: 5, offset: 3 }).rows.length, 2);

  assert.throws(() => f.store.getAppointmentsByFilter({ dateStart: '1405/04/01' }), /تاریخ شروع و پایان/);
  assert.throws(() => f.store.getExpensesByFilter({ dateEnd: '1405/04/31' }), /تاریخ شروع و پایان/);
  assert.throws(() => f.store.getInsuranceReceiptsByFilter({ dateStart: '1405/04/01' }), /تاریخ شروع و پایان/);
});


test('report range summary aggregates activity in SQLite without loading full activity arrays', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    insurers: [{ id: 'ins-1', name: 'بیمه آزمایشی' }],
    appointments: [
      { id: 'apt-1', fileNumber: 1, dateJalali: '1405/04/02', time: '09:00' },
      { id: 'apt-2', fileNumber: 1, dateJalali: '1405/04/03', time: '10:00' },
      { id: 'apt-deleted', fileNumber: 1, dateJalali: '1405/04/04', time: '11:00', isDeleted: true },
      { id: 'apt-outside', fileNumber: 1, dateJalali: '1405/05/01', time: '11:00' },
    ],
    treatments: [
      { id: 'performed-1', fileNumber: 1, dateJalali: '1405/04/02', serviceRole: 'performed', grossAmount: 1000, netPayable: 300, insuranceShare: 700, discount: 10 },
      { id: 'billing-1', fileNumber: 1, dateJalali: '1405/04/02', serviceRole: 'insurance_claim', parentTreatmentId: 'performed-1', grossAmount: 700 },
      { id: 'outside-treatment', fileNumber: 1, dateJalali: '1405/05/01', serviceRole: 'performed', grossAmount: 9000, netPayable: 9000 },
    ],
    claims: [{ id: 'claim-1', fileNumber: 1, insurerId: 'ins-1', treatmentId: 'billing-1' }],
    insurance_receipts: [
      { id: 'receipt-1', claimId: 'claim-1', treatmentId: 'billing-1', insurerId: 'ins-1', fileNumber: 1, dateJalali: '1405/04/03', amount: 40 },
      { id: 'receipt-outside', claimId: 'claim-1', treatmentId: 'billing-1', insurerId: 'ins-1', fileNumber: 1, dateJalali: '1405/05/01', amount: 900 },
    ],
    payments: [
      { id: 'pay-1', fileNumber: 1, receiptNumber: 16001, dateJalali: '1405/04/02', grossAmount: 150, netAmount: 150, cashAmount: 100, cardAmount: 50, discount: 10 },
      { id: 'pay-2', fileNumber: 1, receiptNumber: 16002, dateJalali: '1405/04/03', grossAmount: 50, netAmount: 0, cashAmount: 0, cardAmount: 0, discount: 50, isFullDiscountZeroReceipt: true },
      { id: 'pay-outside', fileNumber: 1, receiptNumber: 16003, dateJalali: '1405/05/01', netAmount: 9000, cashAmount: 9000, discount: 0 },
    ],
    expenses: [
      { id: 'expense-1', dateJalali: '1405/04/04', amount: 30, category: 'test' },
      { id: 'expense-outside', dateJalali: '1405/05/01', amount: 900, category: 'test' },
    ],
  });

  assert.deepEqual(f.store.getReportRangeSummary('1405/04/01', '1405/04/31'), {
    appointmentCount: 2,
    treatmentCount: 1,
    paymentCount: 2,
    realPaymentCount: 1,
    discountPaymentCount: 2,
    insuranceReceiptCount: 1,
    treatmentGross: 1000,
    treatmentPatientShare: 300,
    treatmentInsuranceShare: 700,
    treatmentDiscount: 10,
    paymentDiscount: 60,
    paymentCash: 100,
    paymentCard: 50,
    insuranceReceived: 40,
    expensesTotal: 30,
  });
  const restricted = f.store.getReportRangeSummary('1405/04/01', '1405/04/31', {
    includeAppointments: false, includeTreatments: false, includePayments: false,
    includeInsuranceReceipts: false, includeExpenses: false,
  });
  assert.deepEqual(restricted, {
    appointmentCount: 0, treatmentCount: 0, paymentCount: 0, realPaymentCount: 0,
    discountPaymentCount: 0, insuranceReceiptCount: 0,
    treatmentGross: 0, treatmentPatientShare: 0, treatmentInsuranceShare: 0, treatmentDiscount: 0,
    paymentDiscount: 0, paymentCash: 0, paymentCard: 0, insuranceReceived: 0, expensesTotal: 0,
  });
  assert.equal(f.store.getReportRangeSummary('1405/04/01', '1405/04/31', {
    treatmentStart: '1405/04/02', treatmentEnd: '1405/04/02',
  }).treatmentCount, 1);
  const indexes = f.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(row => row.name);
  assert.ok(indexes.includes('idx_appointments_date'));
  assert.throws(() => f.store.getReportRangeSummary('1405/05/01', '1405/04/31'), /شروع بازه گزارش/);
});


test('employee payroll discount totals aggregate monthly deductions by employee in SQLite', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678'), patient('p-2', 2, '0023456789')],
    payments: [
      { id: 'employee-a-1', fileNumber: 1, receiptNumber: 15001, dateJalali: '1405/07/02', discountCategory: 'employee', discountEmployeeId: 'staff-a', discount: 120, discountDeductFromSalary: true },
      { id: 'employee-a-2', fileNumber: 1, receiptNumber: 15002, dateJalali: '۱۴۰۵/۰۷/۰۳', discountCategory: 'employee', discountEmployeeId: 'staff-a', discount: 80, discountDeductFromSalary: false },
      { id: 'employee-b-1', fileNumber: 2, receiptNumber: 15003, dateJalali: '1405/07/04', discountCategory: 'employee', discountEmployeeId: 'staff-b', discount: 300, discountDeductFromSalary: true },
      { id: 'other-category', fileNumber: 1, receiptNumber: 15004, dateJalali: '1405/07/04', discountCategory: 'doctor', discountEmployeeId: 'staff-a', discount: 999, discountDeductFromSalary: true },
      { id: 'other-month', fileNumber: 1, receiptNumber: 15005, dateJalali: '1405/06/31', discountCategory: 'employee', discountEmployeeId: 'staff-a', discount: 700, discountDeductFromSalary: true },
    ],
  });
  assert.deepEqual(f.store.getEmployeeDiscountTotals('1405/06/01', '1405/07/31'), [
    { employeeId: 'staff-a', month: '1405/06', recordCount: 1, discountTotal: 700, salaryDeductionTotal: 700 },
    { employeeId: 'staff-a', month: '1405/07', recordCount: 2, discountTotal: 200, salaryDeductionTotal: 120 },
    { employeeId: 'staff-b', month: '1405/07', recordCount: 1, discountTotal: 300, salaryDeductionTotal: 300 },
  ]);
  const indexes = f.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(row => row.name);
  assert.ok(indexes.includes('idx_payments_employee_discount_month'));
  assert.throws(() => f.store.getEmployeeDiscountTotals('1405/07/31', '1405/07/02'), /بازه/);
});


test('doctor report summary aggregates complete treatment totals without loading the doctor ledger', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678'), patient('p-2', 2, '0023456789')],
    treatments: [
      { id: 't-1', fileNumber: 1, doctorId: 'doctor-a', dateJalali: '1405/04/02', grossAmount: 1000, patientShare: 800, discount: 100, insuranceShare: 200, netPayable: 700 },
      { id: 't-2', fileNumber: 1, doctorId: 'doctor-a', dateJalali: '۱۴۰۵/۰۴/۰۳', grossAmount: 2000, patientShare: 1500, discount: 200, insuranceShare: 500, netPayable: 1300 },
      { id: 'hidden', fileNumber: 1, doctorId: 'doctor-a', dateJalali: '1405/04/04', grossAmount: 9000, discount: 0, insuranceShare: 0, netPayable: 9000, isHiddenFromReception: true },
      { id: 'insurance-only', fileNumber: 1, doctorId: 'doctor-a', dateJalali: '1405/04/05', grossAmount: 8000, discount: 0, insuranceShare: 8000, netPayable: 0, isInsuranceOnly: true },
      { id: 'full-discount', fileNumber: 1, doctorId: 'doctor-a', dateJalali: '1405/04/07', grossAmount: 400, patientShare: 0, discount: 400, netPayable: 0, isFullDiscount: true },
      { id: 'claim-row', fileNumber: 1, doctorId: 'doctor-a', dateJalali: '1405/04/06', serviceRole: 'insurance_claim', grossAmount: 7000 },
      { id: 'other-doctor', fileNumber: 2, doctorId: 'doctor-b', dateJalali: '1405/04/02', grossAmount: 6000, netPayable: 6000 },
      { id: 'out-of-range', fileNumber: 1, doctorId: 'doctor-a', dateJalali: '1405/05/02', grossAmount: 5000, netPayable: 5000 },
    ],
    payments: [
      { id: 'doctor-discount', fileNumber: 1, receiptNumber: 17001, dateJalali: '1405/04/08', discountDoctorId: 'doctor-a', discountCategory: 'doctor', discount: 75 },
      { id: 'employee-discount', fileNumber: 1, receiptNumber: 17002, dateJalali: '1405/04/08', discountDoctorId: 'doctor-a', discountCategory: 'employee', discount: 900 },
    ],
  });
  assert.deepEqual(f.store.getDoctorReportSummary('doctor-a', '1405/04/01', '1405/04/31', {
    excludeHidden: true, excludeInsuranceOnly: true,
  }), {
    recordCount: 3,
    grossTotal: 3400,
    discountTotal: 700,
    insuranceShareTotal: 700,
    patientShareTotal: 2000,
    commissionBase: 2400,
    doctorPaymentDiscount: 75,
  });
  assert.equal(f.store.getDoctorReportSummary('doctor-a', '1405/04/01', '1405/04/31', {
    excludeHidden: true, excludeInsuranceOnly: true, includePayments: false,
  }).doctorPaymentDiscount, 0);
  assert.throws(() => f.store.getDoctorReportSummary('doctor-a', '1405/05/01', '1405/04/31'), /بازه گزارش پزشک/);
});


test('doctor payroll monthly totals aggregate treatment bases, insurance receipts, and write-offs in SQLite', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    insurers: [{ id: 'ins-1', name: 'بیمه آزمایشی' }],
    treatments: [
      { id: 'free-june', fileNumber: 1, doctorId: 'doc-1', dateJalali: '1405/06/03', grossAmount: 1000, patientShare: 1000, discount: 50 },
      { id: 'free-july', fileNumber: 1, doctorId: 'doc-1', dateJalali: '۱۴۰۵/۰۷/۰۲', grossAmount: 2000, patientShare: 2000, discount: 100 },
      { id: 'franchise-july', fileNumber: 1, doctorId: 'doc-1', dateJalali: '1405/07/05', grossAmount: 1000, franchiseAmount: 300, discount: 20 },
      { id: 'insured-july', fileNumber: 1, doctorId: 'doc-1', insurerId: 'ins-1', dateJalali: '1405/07/07', grossAmount: 1200, insuranceShare: 700, discount: 10 },
      { id: 'hidden-july', fileNumber: 1, doctorId: 'doc-1', dateJalali: '1405/07/08', grossAmount: 900, discount: 0, isHiddenFromReception: true },
      { id: 'insurance-only-july', fileNumber: 1, doctorId: 'doc-1', dateJalali: '1405/07/09', insurerId: 'ins-1', grossAmount: 800, insuranceShare: 800, isInsuranceOnly: true },
      { id: 'claim-line', fileNumber: 1, doctorId: 'doc-1', dateJalali: '1405/07/10', serviceRole: 'insurance_claim', grossAmount: 9999 },
    ],
    claims: [
      { id: 'claim-writeoff', fileNumber: 1, treatmentId: 'insured-july', insurerId: 'ins-1', managerDecision: 'discount', rejectedAmount: 90, decisionDateJalali: '1405/07/12' },
    ],
    insurance_receipts: [
      { id: 'receipt-june', fileNumber: 1, claimId: 'claim-writeoff', treatmentId: 'insured-july', insurerId: 'ins-1', doctorId: 'doc-1', dateJalali: '1405/06/20', amount: 400 },
      { id: 'receipt-july', fileNumber: 1, claimId: 'claim-writeoff', treatmentId: 'insured-july', insurerId: 'ins-1', doctorId: 'doc-1', dateJalali: '1405/07/20', amount: 1500 },
    ],
  });

  assert.deepEqual(f.store.getDoctorPayrollMonthlyTotals('doc-1', '1405/06/01', '1405/07/31', {
    excludeHidden: true,
    excludeInsuranceOnly: true,
  }), [
    {
      month: '1405/06',
      freeBase: 1000,
      freeDiscount: 50,
      franchiseBase: 0,
      franchiseDiscount: 0,
      insuranceServiceBase: 0,
      insuranceServiceDiscount: 0,
      insuranceReceiptBase: 400,
      insuranceWriteOff: 0,
    },
    {
      month: '1405/07',
      freeBase: 2000,
      freeDiscount: 100,
      franchiseBase: 300,
      franchiseDiscount: 20,
      insuranceServiceBase: 700,
      insuranceServiceDiscount: 10,
      insuranceReceiptBase: 1500,
      insuranceWriteOff: 90,
    },
  ]);

  const withoutInsuranceDetails = f.store.getDoctorPayrollMonthlyTotals(
    'doc-1', '1405/07/01', '1405/07/31',
    { includeInsuranceReceipts: false, includeClaims: false, excludeHidden: true, excludeInsuranceOnly: true },
  );
  assert.equal(withoutInsuranceDetails[0].insuranceReceiptBase, 0);
  assert.equal(withoutInsuranceDetails[0].insuranceWriteOff, 0);
  const indexes = f.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(row => row.name);
  assert.ok(indexes.includes('idx_insurance_receipts_doctor_date'));
});

test('recent payment query reads only the ten newest matching receipts from its own table', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  const records = Array.from({ length: 25 }, (_, index) => ({
    id: 'pay-' + index,
    fileNumber: index % 2 === 0 ? 1 : 2,
    receiptNumber: 6000 + index,
    dateJalali: index < 18 ? '۱۴۰۵/۰۲/۰۳' : '۱۴۰۵/۰۲/۰۲',
    netAmount: 1000 + index,
  }));
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678'), patient('p-2', 2, '0023456789')],
    payments: records,
  });
  const latest = f.store.getRecentPayments({ limit: 10, fileNumber: 1, dateJalali: '1405/02/03' });
  assert.equal(latest.length, 9);
  assert.deepEqual(latest.map(record => record.id), ['pay-0', 'pay-2', 'pay-4', 'pay-6', 'pay-8', 'pay-10', 'pay-12', 'pay-14', 'pay-16']);
  const clinicLatest = f.store.getRecentPayments({ limit: 10 });
  assert.deepEqual(clinicLatest.map(record => record.id), records.slice(0, 10).map(record => record.id));
  assert.throws(() => f.store.getRecentPayments({ limit: 0 }), /بین ۱ تا ۱۰/);
  const indexes = f.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(row => row.name);
  assert.ok(indexes.includes('idx_payments_recent_ordinal'));
  assert.ok(indexes.includes('idx_payments_date_recent'));
});


test('appointment activity patches update one row and preserve all older appointments', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  const rows = Array.from({ length: 245 }, (_, index) => ({
    id: 'appointment-' + index,
    fileNumber: 1,
    doctorId: 'doc-a',
    doctorName: 'Doctor A',
    dateJalali: '1405/08/01',
    time: String(Math.floor(index / 60)).padStart(2, '0') + ':' + String(index % 60).padStart(2, '0'),
    status: 'registered',
    patientName: 'Patient ' + index,
  }));
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    appointments: rows,
  });
  const edited = { ...rows[244], status: 'done', followUp: 'تماس انجام شد' };
  f.store.setMany({
    activity_changes: {
      appointments: { upsert: [edited], deleteIds: [] },
    },
  });
  assert.equal(f.store.getActivityRecord('appointments', 'appointment-244').status, 'done');
  assert.equal(f.store.getActivityRecord('appointments', 'appointment-0').status, 'registered');
  assert.equal(f.store.getAppointmentsByFilter({
    dateStart: '1405/08/01', dateEnd: '1405/08/01', limit: 200, offset: 0,
  }).total, 245);
  assert.equal(f.store.getRecentAppointments(200).length, 200);
  assert.throws(() => f.store.setMany({
    activity_changes: {
      appointments: { upsert: [], deleteIds: ['appointment-0'] },
    },
  }), /فهرست تغییرات محدود|نوبت/);
});


test('appointment cache and doctor-day conflict lookup read only one indexed schedule', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    staff: [{ id: 'doc-a', fullName: 'Doctor A', role: 'doctor', status: 'active' }],
    appointments: Array.from({ length: 260 }, (_, index) => ({
      id: 'appt-' + index,
      fileNumber: 1,
      doctorId: index % 2 === 0 ? 'doc-a' : 'doc-b',
      dateJalali: index % 3 === 0 ? '1405/08/01' : '1405/08/02',
      time: String(Math.floor(index / 2)).padStart(2, '0') + ':00',
      status: 'registered',
    })),
  });
  assert.equal(f.store.getRecentAppointments(120).length, 120);
  const day = f.store.getAppointmentsForDoctorDate('1405/08/01', 'doc-a');
  assert.ok(day.length > 0);
  assert.ok(day.every(row => row.doctorId === 'doc-a' && row.dateJalali === '1405/08/01'));
  assert.throws(() => f.store.getAppointmentsForDoctorDate('1405/08/01', ''), /شناسه پزشک/);
});


test('appointment date counts and SQL pages respect month, doctor, patient and cancellation filters', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678'), patient('p-2', 2, '0023456789')],
    staff: [
      { id: 'doc-a', fullName: 'Doctor A', role: 'doctor', status: 'active' },
      { id: 'doc-b', fullName: 'Doctor B', role: 'doctor', status: 'active' },
    ],
    appointments: [
      { id: 'a-1', fileNumber: 1, doctorId: 'doc-a', dateJalali: '1405/08/01', time: '09:00', status: 'registered' },
      { id: 'a-2', fileNumber: 2, doctorId: 'doc-a', dateJalali: '۱۴۰۵/۰۸/۰۱', time: '10:00', status: 'done' },
      { id: 'a-3', fileNumber: 1, doctorId: 'doc-b', dateJalali: '1405/08/02', time: '11:00', status: 'registered' },
      { id: 'a-cancelled', fileNumber: 1, doctorId: 'doc-a', dateJalali: '1405/08/02', time: '12:00', status: 'cancelled' },
      { id: 'a-deleted', fileNumber: 1, doctorId: 'doc-a', dateJalali: '1405/08/02', time: '13:00', status: 'registered', isDeleted: true },
      { id: 'a-outside', fileNumber: 1, doctorId: 'doc-a', dateJalali: '1405/09/01', time: '14:00', status: 'registered' },
    ],
  });
  assert.deepEqual(f.store.getAppointmentCountsByDate('1405/08/01', '1405/08/31'), [
    { dateJalali: '1405/08/01', count: 2 },
    { dateJalali: '1405/08/02', count: 1 },
  ]);
  const page = f.store.getAppointmentsByFilter({
    dateStart: '1405/08/01', dateEnd: '1405/08/31',
    fileNumber: 1, doctorId: 'doc-a', limit: 10, offset: 0,
  });
  const future = f.store.getAppointmentsByFilter({
    dateStart: '1405/08/01', dateEnd: '1405/08/31',
    fileNumber: 1, doctorId: 'doc-a', excludeNonActionable: true, limit: 10, offset: 0,
  });
  assert.deepEqual(future.rows.map(row => row.id), ['a-1']);
  assert.equal(future.total, 1);
  assert.deepEqual(page.rows.map(row => row.id), ['a-1', 'a-cancelled']);
  assert.equal(page.total, 2);
  assert.equal(page.hasMore, false);
  assert.throws(() => f.store.getAppointmentsByFilter({
    dateStart: '1405/08/01', dateEnd: '1405/08/31', doctorId: 12,
  }), /شناسه پزشک/);
  const indexes = f.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(row => row.name);
  assert.ok(indexes.includes('idx_appointments_doctor_date_time'));
});


test('patient organization suggestions are distinct, trimmed and bounded in SQLite', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [
      { ...patient('p-1', 1, '0012345678'), organizationName: ' شرکت الف ' },
      { ...patient('p-2', 2, '0023456789'), organizationName: 'شرکت الف' },
      { ...patient('p-3', 3, '0034567890'), organizationName: 'شرکت ب' },
      { ...patient('p-4', 4, '0045678901'), organizationName: '' },
      { ...patient('p-5', 5, '0056789012'), organizationName: null },
    ],
  });
  assert.deepEqual(f.store.getPatientOrganizationOptions(1), { values: ['شرکت الف'], hasMore: true });
  assert.deepEqual(f.store.getPatientOrganizationOptions(10), { values: ['شرکت الف', 'شرکت ب'], hasMore: false });
  assert.throws(() => f.store.getPatientOrganizationOptions(501), /تعداد گزینه‌های سازمان/);
  const indexes = f.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(row => row.name);
  assert.ok(indexes.includes('idx_patients_organization_name'));
});


test('patient referral index returns only active insurer letters in bounded SQL pages and tracks row updates', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [
      { ...patient('p-1', 1, '0012345678'), referralLetters: [
        { id: 'ref-1', insurerId: 'ins-a', number: 'A-1', dateJalali: '1405/01/01' },
        { id: 'ref-2', insurerId: 'ins-a', number: 'A-2', dateJalali: '1405/02/01' },
        { id: 'ref-3', insurerId: 'ins-b', number: 'B-1', dateJalali: '1405/03/01' },
      ] },
      { ...patient('p-2', 2, '0023456789'), referralLetters: [
        { id: 'ref-4', insurerId: 'ins-a', number: 'A-3', dateJalali: '1405/04/01' },
      ] },
      { ...patient('p-3', 3, '0034567890'), isActive: false, referralLetters: [
        { id: 'ref-5', insurerId: 'ins-a', number: 'A-4', dateJalali: '1405/05/01' },
      ] },
    ],
  });

  const first = f.store.getPatientReferralsByInsurer('ins-a', { limit: 2, offset: 0 });
  assert.deepEqual(first.rows.map(row => [row.patient.id, row.letter.id]), [['p-1', 'ref-1'], ['p-1', 'ref-2']]);
  assert.equal(first.total, 3);
  assert.equal(first.hasMore, true);
  const second = f.store.getPatientReferralsByInsurer('ins-a', { limit: 2, offset: 2 });
  assert.deepEqual(second.rows.map(row => [row.patient.id, row.letter.id]), [['p-2', 'ref-4']]);
  assert.equal(second.hasMore, false);

  const existingPatient = f.store.getPatientById('p-1');
  f.store.setMany({ patient_changes: { upsert: [{
    ...existingPatient,
    referralLetters: [{ id: 'ref-new', insurerId: 'ins-a', number: 'A-5', dateJalali: '1405/06/01' }],
  }] } });
  assert.deepEqual(f.store.getPatientReferralsByInsurer('ins-a').rows.map(row => row.letter.id), ['ref-new', 'ref-4']);
  assert.deepEqual(f.store.getPatientReferralsByInsurer('ins-b').rows, []);
  const indexes = f.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(row => row.name);
  assert.ok(indexes.includes('idx_patient_referrals_insurer_patient'));
  assert.ok(indexes.includes('idx_patient_referrals_patient'));
  assert.throws(() => f.store.getPatientReferralsByInsurer('', { limit: 1 }), /شناسه بیمه/);
});


test('debtor report returns bounded patient pages and full SQL balance total', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [
      { ...patient('p-1', 1, '0012345678'), firstName: 'علی', balance: 1200 },
      { ...patient('p-2', 2, '0023456789'), firstName: 'رضا', balance: 3000 },
      { ...patient('p-3', 3, '0034567890'), firstName: 'سارا', balance: 0 },
      { ...patient('p-4', 4, '0045678901'), firstName: 'مینا', balance: 500 },
      { ...patient('p-5', 5, '0056789012'), firstName: 'آرش', balance: -250 },
    ],
  });
  const first = f.store.getDebtorPatients({ limit: 2, offset: 0 });
  assert.deepEqual(first.rows.map(row => row.id), ['p-1', 'p-2']);
  assert.equal(first.total, 3);
  assert.equal(first.balanceTotal, 4700);
  assert.equal(first.hasMore, true);
  const second = f.store.getDebtorPatients({ limit: 2, offset: 2 });
  assert.deepEqual(second.rows.map(row => row.id), ['p-4']);
  assert.equal(second.balanceTotal, 4700);
  assert.equal(second.hasMore, false);
  assert.throws(() => f.store.getDebtorPatients({ limit: 201 }), /صفحه‌بندی گزارش/);
  const indexes = f.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(row => row.name);
  assert.ok(indexes.includes('idx_patients_positive_balance'));
});


test('patient-scoped activity queries return only the requested patient and bounded page', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678'), patient('p-2', 2, '0023456789')],
    treatments: Array.from({ length: 35 }, (_, index) => ({
      id: 't-' + index,
      fileNumber: index % 2 === 0 ? 1 : 2,
      dateJalali: '1405/03/01',
      serviceRole: 'performed',
    })),
    payments: Array.from({ length: 31 }, (_, index) => ({
      id: 'pay-' + index,
      fileNumber: index % 2 === 0 ? 1 : 2,
      receiptNumber: 7000 + index,
      dateJalali: '1405/03/01',
      netAmount: 1000 + index,
    })),
  });
  const treatments = f.store.getTreatmentsForPatient(1, { limit: 7, offset: 3 });
  assert.equal(treatments.total, 18);
  assert.equal(treatments.rows.length, 7);
  assert.equal(treatments.hasMore, true);
  assert.ok(treatments.rows.every(row => row.fileNumber === 1));
  assert.deepEqual(treatments.rows.map(row => row.id), ['t-6', 't-8', 't-10', 't-12', 't-14', 't-16', 't-18']);

  const payments = f.store.getPaymentsForPatient(2, { limit: 5, offset: 2 });
  assert.equal(payments.total, 15);
  assert.equal(payments.rows.length, 5);
  assert.ok(payments.rows.every(row => row.fileNumber === 2));
  assert.deepEqual(payments.rows.map(row => row.id), ['pay-5', 'pay-7', 'pay-9', 'pay-11', 'pay-13']);
  assert.throws(() => f.store.getTreatmentsForPatient(1, { limit: 201 }), /بین ۱ تا ۲۰۰/);
});

test('activity patient lookup and claim-linked treatment query avoid full unrelated ledgers', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678'), patient('p-2', 2, '0023456789')],
    insurers: [{ id: 'ins-1', name: 'بیمه آزمایشی' }],
    treatments: [
      { id: 't-1', fileNumber: 1, dateJalali: '1405/03/01', serviceRole: 'performed' },
      { id: 't-2', fileNumber: 2, dateJalali: '1405/03/01', serviceRole: 'insurance_claim', parentTreatmentId: 't-3' },
      { id: 't-3', fileNumber: 2, dateJalali: '1405/03/01', serviceRole: 'performed' },
      { id: 't-4', fileNumber: 2, dateJalali: '1405/03/01', isHiddenFromReception: true, serviceRole: 'performed' },
    ],
    claims: [{ id: 'clm-1', fileNumber: 2, treatmentId: 't-2', insurerId: 'ins-1', status: 'submitted' }],
  });
  assert.deepEqual(
    f.store.getActivityPatientFileNumbers('treatments', '1405/03/01', {
      excludeHidden: true, excludeInsuranceOnly: true, excludeInsuranceClaim: true,
    }),
    [1, 2],
  );
  assert.deepEqual(f.store.getTreatmentsForClaims().map(row => row.id), ['t-2', 't-3']);
  assert.equal(f.store.getMaximumReceiptNumber(), 5000);
  const indexes = f.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(row => row.name);
  assert.ok(indexes.includes('idx_claims_treatment'));
  assert.ok(indexes.includes('idx_treatments_doctor_date'));
  assert.ok(indexes.includes('idx_payments_discount_employee_date'));
});


test('date-range activity queries apply indexed patient and doctor filters before pagination', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678'), patient('p-2', 2, '0023456789')],
    treatments: Array.from({ length: 24 }, (_, index) => ({
      id: 'range-t-' + index,
      fileNumber: index % 2 ? 1 : 2,
      doctorId: index % 3 ? 'doctor-a' : 'doctor-b',
      dateJalali: '1405/04/' + String(index % 12 + 1).padStart(2, '0'),
      serviceRole: 'performed',
    })),
    payments: Array.from({ length: 24 }, (_, index) => ({
      id: 'range-pay-' + index,
      fileNumber: index % 2 ? 1 : 2,
      receiptNumber: 9000 + index,
      dateJalali: '1405/04/' + String(index % 12 + 1).padStart(2, '0'),
      discountEmployeeId: index % 3 ? 'staff-a' : 'staff-b',
      discountCategory: index % 3 ? 'employee' : 'doctor',
      netAmount: 5000 + index,
    })),
  });

  const treatmentPage = f.store.getTreatmentsByFilter({
    dateStart: '1405/04/03', dateEnd: '1405/04/08',
    doctorId: 'doctor-a', limit: 50,
  });
  assert.ok(treatmentPage.total > 0);
  assert.equal(treatmentPage.rows.length, treatmentPage.total);
  assert.ok(treatmentPage.rows.every(row =>
    row.doctorId === 'doctor-a' && row.dateJalali >= '1405/04/03' && row.dateJalali <= '1405/04/08'
  ));

  const paymentPage = f.store.getPaymentsByFilter({
    dateStart: '1405/04/01', dateEnd: '1405/04/12',
    discountEmployeeId: 'staff-a', discountCategory: 'employee',
    limit: 4, offset: 1,
  });
  assert.equal(paymentPage.total, 16);
  assert.equal(paymentPage.rows.length, 4);
  assert.equal(paymentPage.hasMore, true);
  assert.ok(paymentPage.rows.every(row =>
    row.discountEmployeeId === 'staff-a' && row.discountCategory === 'employee'
  ));
  assert.throws(() => f.store.getPaymentsByFilter({ dateStart: '1405/04/01' }), /شروع و پایان/);
});


test('installment receipt filter reads only linked installment payments', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    payments: [
      { id: 'ordinary', fileNumber: 1, receiptNumber: 10001, dateJalali: '1405/05/01', installmentPaymentKind: undefined, netAmount: 10000 },
      { id: 'installment-1', fileNumber: 1, receiptNumber: 10002, dateJalali: '1405/05/02', installmentPaymentKind: 'installment', installmentPlanId: 'plan-1', installmentId: 'inst-1', netAmount: 2000 },
      { id: 'installment-2', fileNumber: 1, receiptNumber: 10003, dateJalali: '1405/05/03', installmentPaymentKind: 'installment', installmentPlanId: 'plan-1', installmentId: 'inst-2', netAmount: 3000 },
      { id: 'downpayment', fileNumber: 1, receiptNumber: 10004, dateJalali: '1405/05/04', installmentPaymentKind: 'downpayment', installmentPlanId: 'plan-1', netAmount: 5000 },
    ],
  });
  const page = f.store.getPaymentsByFilter({ installmentPaymentKind: 'installment', installmentPlanId: 'plan-1', limit: 10 });
  assert.equal(page.total, 2);
  assert.deepEqual(page.rows.map(row => row.id), ['installment-1', 'installment-2']);
  const indexes = f.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(row => row.name);
  assert.ok(indexes.includes('idx_payments_installment_receipts'));
});


test('claim treatment lookup returns only batch-linked billing and performed treatment rows', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678'), patient('p-2', 2, '0023456789')],
    insurers: [{ id: 'ins-1', name: 'بیمه آزمایشی' }],
    treatments: [
      { id: 'performed-1', fileNumber: 1, doctorName: 'دکتر الف', grossAmount: 10000, insuranceShare: 8000, serviceRole: 'performed' },
      { id: 'billing-1', fileNumber: 1, parentTreatmentId: 'performed-1', serviceRole: 'insurance_claim' },
      { id: 'performed-2', fileNumber: 2, doctorName: 'دکتر ب', grossAmount: 20000, insuranceShare: 15000, serviceRole: 'performed' },
      { id: 'billing-2', fileNumber: 2, parentTreatmentId: 'performed-2', serviceRole: 'insurance_claim' },
      { id: 'unlinked', fileNumber: 2, doctorName: 'دکتر ج', serviceRole: 'performed' },
    ],
    claims: [
      { id: 'claim-a', fileNumber: 1, treatmentId: 'billing-1', insurerId: 'ins-1' },
      { id: 'claim-b', fileNumber: 2, treatmentId: 'billing-2', insurerId: 'ins-1' },
    ],
  });
  assert.deepEqual(
    f.store.getTreatmentsForClaims(['claim-a']).map(row => row.id),
    ['performed-1', 'billing-1'],
  );
  assert.deepEqual(
    f.store.getTreatmentsForClaims().map(row => row.id),
    ['performed-1', 'billing-1', 'performed-2', 'billing-2'],
  );
  assert.throws(() => f.store.getTreatmentsForClaims([]), /شناسه اسناد بیمه/);
});


test('activity record and receipt maximum are fetched by indexed identifier and aggregate', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    treatments: [{ id: 'single-treatment', fileNumber: 1, dateJalali: '1405/05/01', serviceRole: 'performed' }],
    payments: [
      { id: 'pay-a', fileNumber: 1, receiptNumber: 10001, dateJalali: '1405/05/01', netAmount: 1000 },
      { id: 'pay-b', fileNumber: 1, receiptNumber: 10003, dateJalali: '1405/05/02', netAmount: 2500 },
    ],
  });
  assert.equal(f.store.getActivityRecord('treatments', 'single-treatment').id, 'single-treatment');
  assert.equal(f.store.getActivityRecord('payments', 'pay-a').receiptNumber, 10001);
  assert.equal(f.store.getActivityRecord('payments', 'missing'), null);
  assert.equal(f.store.getMaximumReceiptNumber(), 10003);
  assert.deepEqual(f.store.getPaymentSummary(), { recordCount: 2, netRevenue: 3500 });
  assert.throws(() => f.store.getActivityRecord('patients', 'p-1'), /شناسه سابقه مالی/);
});


test('daily activity and doctor commission summaries aggregate in SQLite', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    insurers: [{ id: 'ins-1', name: 'بیمه آزمایشی' }],
    treatments: [
      { id: 't-1', fileNumber: 1, dateJalali: '1405/06/01', doctorId: 'doc-1', patientShare: 10000, discount: 1000, grossAmount: 12000, serviceRole: 'performed' },
      { id: 't-2', fileNumber: 1, dateJalali: '1405/06/02', doctorId: 'doc-1', patientShare: 8000, discount: 0, grossAmount: 8000, serviceRole: 'performed', isFullDiscount: true },
      { id: 't-3', fileNumber: 1, dateJalali: '1405/06/03', doctorId: 'doc-1', patientShare: 10000, discount: 0, grossAmount: 10000, serviceRole: 'insurance_claim' },
      { id: 't-4', fileNumber: 1, dateJalali: '1405/06/04', doctorId: 'doc-1', patientShare: 9000, discount: 0, grossAmount: 9000, serviceRole: 'performed', isInsuranceOnly: true },
    ],
    claims: [{ id: 'claim-1', fileNumber: 1, treatmentId: 't-1', insurerId: 'ins-1', status: 'submitted' }],
    payments: [
      { id: 'pay-1', fileNumber: 1, receiptNumber: 11001, dateJalali: '1405/06/01', cashAmount: 4000, cardAmount: 5000, netAmount: 9000, discount: 1000, discountCategory: 'doctor', discountDoctorId: 'doc-1' },
      { id: 'pay-2', fileNumber: 1, receiptNumber: 11002, dateJalali: '1405/06/02', cashAmount: 2000, cardAmount: 1000, netAmount: 3000, discount: 500, discountCategory: 'employee', discountDoctorId: 'doc-1' },
    ],
    appointments: [
      { id: 'apt-1', fileNumber: 1, doctorId: 'doc-1', dateJalali: '1405/06/01', time: '09:00', status: 'registered' },
      { id: 'apt-2', fileNumber: 1, doctorId: 'doc-1', dateJalali: '۱۴۰۵/۰۶/۰۱', time: '10:00', status: 'cancelled' },
      { id: 'apt-3', fileNumber: 1, doctorId: 'doc-1', dateJalali: '1405/06/01', time: '11:00', status: 'registered', isDeleted: true },
    ],
    insurance_receipts: [
      { id: 'ins-receipt-today', claimId: 'claim-1', treatmentId: 't-1', insurerId: 'ins-1', fileNumber: 1, dateJalali: '1405/06/01', amount: 1200 },
      { id: 'ins-receipt-other-day', claimId: 'claim-1', treatmentId: 't-1', insurerId: 'ins-1', fileNumber: 1, dateJalali: '1405/06/02', amount: 900 },
    ],
    expenses: [
      { id: 'expense-today', dateJalali: '1405/06/01', amount: 350 },
      { id: 'expense-other-day', dateJalali: '1405/06/02', amount: 700 },
    ],
  });
  assert.deepEqual(f.store.getDailyActivitySummary('1405/06/01'), {
    appointmentsCount: 2, paymentCount: 1, cashCollected: 4000, posCollected: 5000, paymentRevenue: 9000,
    treatmentsCount: 1, insuranceCollected: 1200, expensesTotal: 350, inventoryChanges: 0,
  });
  const indexes = f.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(row => row.name);
  assert.ok(indexes.includes('idx_insurance_receipts_date'));
  assert.deepEqual(f.store.getDoctorPatientCommissionTotals('doc-1', '1405/06'), {
    commissionBase: 17000, doctorDiscountTotal: 1000,
  });
});


test('dashboard financial summary aggregates monthly periods and active patient debt in SQLite', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [
      { ...patient('p-1', 1, '0012345678'), balance: 250, isActive: true },
      { ...patient('p-2', 2, '0023456789'), balance: -100, isActive: true },
      { ...patient('p-3', 3, '0034567890'), balance: 600, isActive: false },
    ],
    insurers: [{ id: 'ins-1', name: 'بیمه آزمایشی' }],
    treatments: [{ id: 't-1', fileNumber: 1, serviceRole: 'performed', dateJalali: '1405/06/01' }],
    claims: [{ id: 'claim-1', fileNumber: 1, treatmentId: 't-1', insurerId: 'ins-1', status: 'submitted' }],
    payments: [
      { id: 'pay-1', fileNumber: 1, receiptNumber: 15001, dateJalali: '1405/06/01', netAmount: 900 },
      { id: 'pay-2', fileNumber: 1, receiptNumber: 15002, dateJalali: '1405/06/08', netAmount: 500 },
    ],
    insurance_receipts: [
      { id: 'receipt-1', fileNumber: 1, claimId: 'claim-1', treatmentId: 't-1', insurerId: 'ins-1', dateJalali: '1405/06/01', amount: 100 },
      { id: 'receipt-2', fileNumber: 1, claimId: 'claim-1', treatmentId: 't-1', insurerId: 'ins-1', dateJalali: '1405/06/25', amount: 300 },
    ],
    expenses: [
      { id: 'expense-1', dateJalali: '1405/06/01', amount: 40 },
      { id: 'expense-2', dateJalali: '1405/06/10', amount: 50 },
      { id: 'expense-3', dateJalali: '1405/06/22', amount: 70 },
    ],
  });

  assert.deepEqual(f.store.getDashboardFinancialSummary(
    '1405/06/01', '1405/06/01', '1405/06/31',
  ), {
    todayIncome: 1000,
    todayDebt: 250,
    monthIncomeTotal: 1800,
    monthExpenseTotal: 160,
    monthNetTotal: 1640,
    monthPeriodFinancials: [
      { startDay: 1, endDay: 7, income: 1000, expense: 40 },
      { startDay: 8, endDay: 14, income: 500, expense: 50 },
      { startDay: 15, endDay: 21, income: 0, expense: 0 },
      { startDay: 22, endDay: 31, income: 300, expense: 70 },
    ],
  });

  const indexNames = f.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(row => row.name);
  assert.ok(indexNames.includes('idx_insurance_receipts_date'));
  assert.ok(indexNames.includes('idx_expenses_date'));
  assert.ok(indexNames.includes('idx_patients_active_balance'));
  assert.equal(f.store.getDashboardFinancialSummary(
    '1405/06/01', '1405/06/01', '1405/06/31', { includeFinancials: false },
  ).monthIncomeTotal, 0);
  assert.equal(f.store.getDashboardFinancialSummary(
    '1405/06/01', '1405/06/01', '1405/06/31', { includeDebt: false },
  ).todayDebt, 0);
});


test('patient_changes upserts only submitted patient rows and never deletes omitted records', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  const first = { ...patient('p-1', 1, '0012345678'), firstName: 'علی', lastName: 'اول' };
  const second = { ...patient('p-2', 2, '0023456789'), firstName: 'مریم', lastName: 'دوم' };
  f.store.setMany({ patients: [first, second] });

  const updated = { ...first, firstName: 'علی‌رضا', mobile: '09120000000' };
  const added = { ...patient('p-3', 3, '0034567890'), firstName: 'سارا', lastName: 'سوم' };
  f.store.setMany({ patient_changes: { upsert: [updated, added] } });

  assert.equal(f.store.getCounts().patients, 3);
  assert.equal(f.store.getPatientById('p-1').firstName, 'علی‌رضا');
  assert.equal(f.store.getPatientById('p-2').lastName, 'دوم');
  assert.equal(f.store.getPatientById('p-3').fileNumber, 3);
  assert.deepEqual(f.store.getPatientsByFilter({ limit: 10 }).rows.map(row => row.id), ['p-1', 'p-2', 'p-3']);
  assert.deepEqual(f.store.getPatientsByIds(['p-1', 'p-3']).map(row => row.id), ['p-1', 'p-3']);
  assert.equal(f.store.getMaximumPatientFileNumber(), 3);
  assert.equal(f.store.getPatientCreationMetadata('0023456789').duplicateNationalId, true);
  assert.equal(f.store.getPatientCreationMetadata('0023456789', 'p-2').duplicateNationalId, false);
  assert.throws(() => f.store.setMany({
    patient_changes: { upsert: [{ ...added, id: 'p-4' }, { ...added, id: 'p-4' }] },
  }), /شناسه یا شماره پرونده/);
  assert.equal(f.store.getCounts().patients, 3);
});


test('patient creation metadata checks duplicate national IDs and allocates next file number with optional exclusion', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [
      patient('p-1', 1, '0012345678'),
      patient('p-2', 4, '0098765432'),
    ],
  });
  assert.deepEqual(f.store.getPatientCreationMetadata('۰۰۱۲۳۴۵۶۷۸'), {
    duplicateNationalId: true, nextFileNumber: 5,
  });
  assert.deepEqual(f.store.getPatientCreationMetadata('۰۰۱۲۳۴۵۶۷۸', 'p-1'), {
    duplicateNationalId: false, nextFileNumber: 5,
  });
  assert.deepEqual(f.store.getPatientCreationMetadata('۰۰۱۲۳۴۵۶۷۸', 'p-2'), {
    duplicateNationalId: true, nextFileNumber: 5,
  });
  assert.throws(() => f.store.getPatientCreationMetadata('123'), /کد ملی/);
});

test('patient directory search and pagination use normalized indexed columns', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [
      { ...patient('p-1', 1, '0012345678'), firstName: 'علی', lastName: 'رضایی', mobile: '۰۹۱۲۱۲۳۴۵۶۷', phone: '۰۲۱۱۲۳۴۵۶۷۸' },
      { ...patient('p-2', 2, '0023456789'), firstName: 'علی', lastName: 'محمدی', mobile: '09125556666', phone: '02176543210' },
      { ...patient('p-3', 3, '0034567890'), firstName: 'مریم', lastName: 'کاظمی', mobile: '09127778888', phone: '' },
    ],
  });

  assert.deepEqual(f.store.getPatientsByFilter({ query: 'علی', limit: 1, offset: 0 }).rows.map(row => row.id), ['p-1']);
  assert.equal(f.store.getPatientsByFilter({ query: 'علی', limit: 1, offset: 0 }).total, 2);
  assert.deepEqual(f.store.getPatientsByFilter({ query: 'علی', limit: 1, offset: 1 }).rows.map(row => row.id), ['p-2']);
  assert.deepEqual(f.store.getPatientsByFilter({ query: '0912', limit: 10 }).rows.map(row => row.id), ['p-1', 'p-2', 'p-3']);
  assert.deepEqual(f.store.getPatientsByFilter({ query: '۰۲۱۱۲', limit: 10 }).rows.map(row => row.id), ['p-1']);
  assert.deepEqual(f.store.getPatientsByFilter({ query: '0023456789', limit: 10 }).rows.map(row => row.id), ['p-2']);
  assert.deepEqual(f.store.getPatientsByFilter({
    query: '0023456789', limit: 10, allowNationalIdSearch: false,
  }).rows.map(row => row.id), []);
  assert.deepEqual(f.store.getPatientsByFilter({ query: '2', limit: 10 }).rows.map(row => row.id), ['p-2']);
  assert.deepEqual(f.store.getPatientsByFilter({ limit: 2, offset: 1 }).rows.map(row => row.id), ['p-2', 'p-3']);

  const indexes = f.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(row => row.name);
  for (const name of [
    'idx_patients_first_name_search', 'idx_patients_last_name_search', 'idx_patients_full_name_search',
    'idx_patients_mobile_search', 'idx_patients_phone_search',
  ]) assert.ok(indexes.includes(name));
});

test('patient treatment overview returns distinct teeth and referral-scoped insurance usage without loading the patient ledger', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678'), patient('p-2', 2, '0023456789')],
    insurers: [{ id: 'ins-1', name: 'بیمه آزمایشی' }, { id: 'ins-2', name: 'بیمه دیگر' }],
    treatments: [
      { id: 'performed-1', fileNumber: 1, toothNumber: 26, dateJalali: '1405/04/02', serviceRole: 'performed', insuranceShare: 800 },
      { id: 'billing-1', fileNumber: 1, dateJalali: '1405/04/02', serviceRole: 'insurance_claim', parentTreatmentId: 'performed-1' },
      { id: 'performed-2', fileNumber: 1, toothNumber: 36, dateJalali: '1405/04/01', serviceRole: 'performed', insuranceShare: 450 },
      { id: 'billing-2', fileNumber: 1, dateJalali: '1405/04/01', serviceRole: 'insurance_claim', parentTreatmentId: 'performed-2' },
      { id: 'performed-3', fileNumber: 1, toothNumber: 26, dateJalali: '1405/04/02', serviceRole: 'performed', insuranceShare: 200 },
      { id: 'unrelated-patient', fileNumber: 2, toothNumber: 46, serviceRole: 'performed', insuranceShare: 900 },
    ],
    claims: [
      { id: 'claim-expected', fileNumber: 1, treatmentId: 'billing-1', insurerId: 'ins-1', referralLetterId: 'ref-1', expectedInsuranceAmount: 100 },
      { id: 'claim-legacy-parent', fileNumber: 1, treatmentId: 'billing-2', insurerId: 'ins-1', referralLetterId: 'ref-1' },
      { id: 'claim-legacy-fallback', fileNumber: 1, treatmentId: 'performed-3', insurerId: 'ins-1', letterOfIntroNumber: 'A-10', letterOfIntroDateJalali: '1405/04/01' },
      { id: 'claim-other-referral', fileNumber: 1, treatmentId: 'performed-3', insurerId: 'ins-1', referralLetterId: 'ref-other', expectedInsuranceAmount: 999 },
      { id: 'claim-invalid-amount', fileNumber: 1, treatmentId: 'performed-3', insurerId: 'ins-1', referralLetterId: 'ref-invalid', expectedInsuranceAmount: null },
      { id: 'claim-other-insurer', fileNumber: 1, treatmentId: 'performed-3', insurerId: 'ins-2', referralLetterId: 'ref-1', expectedInsuranceAmount: 999 },
      { id: 'claim-other-patient', fileNumber: 2, treatmentId: 'unrelated-patient', insurerId: 'ins-1', referralLetterId: 'ref-1', expectedInsuranceAmount: 999 },
    ],
  });

  assert.deepEqual(f.store.getPatientTreatmentOverview(1, 'ins-1', {
    id: 'ref-1', number: 'A-10', dateJalali: '1405/04/01',
  }), {
    toothNumbers: [26, 36],
    referralInsuranceUsage: 750,
  });
  assert.deepEqual(f.store.getPatientTreatmentOverview(2).toothNumbers, [46]);
  assert.equal(f.store.getPatientTreatmentOverview(1, 'ins-1', {
    id: 'ref-invalid', number: 'A-10', dateJalali: '1405/04/01',
  }).referralInsuranceUsage, null);
  assert.deepEqual(f.store.getPatientTreatmentOverview(1, null, null, { dateJalali: '1405/04/01' }).toothNumbers, [36]);
  assert.deepEqual(f.store.getPatientTreatmentOverview(1, null, null, { dateJalali: '1405/04/02' }).toothNumbers, [26]);
  const indexes = f.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(row => row.name);
  assert.ok(indexes.includes('idx_treatments_patient_tooth'));
  assert.ok(indexes.includes('idx_treatments_patient_date_tooth'));
});


test('tariff merge accepts an indexed SQLite history callback instead of an entire treatment ledger', (t) => {
  const insurers = [{ id: 'ins-1', name: 'بیمه آزمایشی' }];
  const existing = [{
    id: 'tariff-1', tariffType: 'insurance', insuranceId: 'ins-1',
    serviceCode: 'S100', serviceName: 'خدمت', freePrice: 0, contractPrice: 1000,
    insuranceShare: 800, patientShare: 200, version: '1405-V1', validFromJalali: '1405/01/01', isActive: true,
  }];
  const updated = [{ ...existing[0], contractPrice: 1100, insuranceShare: 880, patientShare: 220 }];
  assert.throws(() => mergeTariffs(
    existing, updated,
    { role: 'manager', permissions: [] },
    insurers, '[]',
    () => true,
  ), /نسخه جدید بسازید/);
  assert.doesNotThrow(() => mergeTariffs(
    existing, updated,
    { role: 'manager', permissions: [] },
    insurers, '[]',
    () => false,
  ));
});

test('tariff history lookup checks matching historical treatment records', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    treatments: [
      { id: 'legacy-match', fileNumber: 1, dateJalali: '1405/06/01', serviceRole: 'performed', serviceCode: 'S100', tariffVersion: '1405-V1', insurerId: 'ins-1' },
      { id: 'claim-only', fileNumber: 1, dateJalali: '1405/06/01', serviceRole: 'insurance_claim', serviceCode: 'S100', tariffVersion: '1405-V1', insurerId: 'ins-1' },
    ],
  });
  assert.equal(f.store.hasTreatmentUsingTariff({
    id: 'tariff-1', serviceCode: 'S100', version: '1405-V1', tariffType: 'insurance', insuranceId: 'ins-1',
    insuranceName: 'بیمه آزمایشی',
  }), true);
  assert.equal(f.store.hasTreatmentUsingTariff({
    id: 'tariff-2', serviceCode: 'S200', version: '1405-V1', tariffType: 'free',
  }), false);
});


test('activity_changes applies indexed row upserts/deletes without rebuilding the complete treatment and payment collections', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  const originalTreatments = Array.from({ length: 75 }, (_, index) => ({
    id: 't-' + index, fileNumber: 1, dateJalali: '1405/06/01', serviceRole: 'performed',
    serviceName: 'درمان ' + index, netPayable: index + 100,
  }));
  const originalPayments = Array.from({ length: 43 }, (_, index) => ({
    id: 'pay-' + index, fileNumber: 1, receiptNumber: 12000 + index, dateJalali: '1405/06/01',
    grossAmount: 1000, discount: 0, netAmount: 1000, cashAmount: 1000, cardAmount: 0,
  }));
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    treatments: originalTreatments,
    payments: originalPayments,
  });
  f.store.setMany({
    activity_changes: {
      treatments: {
        upsert: [
          { ...originalTreatments[24], serviceName: 'ویرایش شده' },
          { id: 't-new', fileNumber: 1, dateJalali: '1405/06/02', serviceRole: 'performed', serviceName: 'جدید', netPayable: 900 },
        ],
        deleteIds: ['t-50'],
      },
      payments: {
        upsert: [{ ...originalPayments[12], netAmount: 800, grossAmount: 800, cashAmount: 800 }],
        deleteIds: ['pay-30'],
      },
    },
  });

  const indexNames = f.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(row => row.name);
  assert.ok(indexNames.includes('idx_claims_patient_insurer_referral'));
  assert.ok(indexNames.includes('idx_claims_patient_insurer_letter_fallback'));
  assert.ok(indexNames.includes('idx_payments_receipt_number'));
  assert.equal(f.store.db.prepare('SELECT COUNT(*) AS count FROM treatments').get().count, 75);
  assert.equal(f.store.db.prepare('SELECT COUNT(*) AS count FROM payments').get().count, 42);
  assert.equal(f.store.getActivityRecord('treatments', 't-24').serviceName, 'ویرایش شده');
  assert.equal(f.store.getActivityRecord('treatments', 't-new').serviceName, 'جدید');
  assert.equal(f.store.getActivityRecord('treatments', 't-50'), null);
  assert.equal(f.store.getActivityRecord('payments', 'pay-12').netAmount, 800);
  assert.equal(f.store.getActivityRecord('payments', 'pay-30'), null);
  assert.equal(f.store.getRecentTreatments({ limit: 10 })[0].id, 't-new');
});

test('activity_changes validates keys, ids, limits, and write integrity', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({ patients: [patient('p-1', 1, '0012345678')], treatments: [], payments: [] });
  assert.throws(() => f.store.setMany({ activity_changes: { appointments: { upsert: [], deleteIds: [] } } }), /معتبر نیست/);
  assert.throws(() => f.store.setMany({ activity_changes: { treatments: { upsert: [{ id: 'x' }, { id: 'x' }], deleteIds: [] } } }), /یکتا نیست/);
  assert.throws(() => f.store.setMany({ activity_changes: { payments: { upsert: [{ id: 'x' }], deleteIds: ['x'] } } }), /هم‌زمان/);
  assert.throws(() => f.store.setMany({ activity_changes: { treatments: { upsert: Array.from({ length: 501 }, (_, index) => ({ id: 't-' + index })), deleteIds: [] } } }), /معتبر نیست/);
  assert.throws(() => f.store.setMany({ activity_changes: { payments: { upsert: [{ id: 'bad-parent', fileNumber: 404, receiptNumber: 90001 }], deleteIds: [] } } }), /FOREIGN KEY/);
  assert.equal(f.store.db.prepare('SELECT COUNT(*) AS count FROM payments').get().count, 0);
});

test('referral insurance cap context only returns claims and treatments for the selected patient referral', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678'), patient('p-2', 2, '0023456789')],
    insurers: [{ id: 'ins-1', name: 'بیمه' }],
    treatments: [
      { id: 'billing-1', fileNumber: 1, serviceRole: 'insurance_claim', parentTreatmentId: 'performed-1' },
      { id: 'performed-1', fileNumber: 1, serviceRole: 'performed' },
      { id: 'billing-2', fileNumber: 2, serviceRole: 'insurance_claim', parentTreatmentId: 'performed-2' },
      { id: 'performed-2', fileNumber: 2, serviceRole: 'performed' },
    ],
    claims: [
      { id: 'claim-1', fileNumber: 1, treatmentId: 'billing-1', insurerId: 'ins-1', referralLetterId: 'ref-1' },
      { id: 'claim-2', fileNumber: 2, treatmentId: 'billing-2', insurerId: 'ins-1', referralLetterId: 'ref-1' },
    ],
  });
  const context = f.store.getReferralInsuranceCapContext(1, 'ins-1', { id: 'ref-1' });
  assert.deepEqual(context.claims.map(row => row.id), ['claim-1']);
  assert.deepEqual(context.treatments.map(row => row.id).sort(), ['billing-1', 'performed-1']);
});


test('doctor commission SQL aggregates Jalali dates stored with Persian digits as well as Latin digits', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    treatments: [
      { id: 'jalali-en', fileNumber: 1, dateJalali: '1405/06/02', doctorId: 'doc-1', patientShare: 1000, discount: 0, serviceRole: 'performed' },
      { id: 'jalali-fa', fileNumber: 1, dateJalali: '۱۴۰۵/۰۶/۰۳', doctorId: 'doc-1', patientShare: 2000, discount: 0, serviceRole: 'performed' },
    ],
    payments: [
      { id: 'disc-en', fileNumber: 1, receiptNumber: 15001, dateJalali: '1405/06/02', discount: 100, discountDoctorId: 'doc-1', discountCategory: 'doctor' },
      { id: 'disc-fa', fileNumber: 1, receiptNumber: 15002, dateJalali: '۱۴۰۵/۰۶/۰۳', discount: 200, discountDoctorId: 'doc-1', discountCategory: 'doctor' },
    ],
  });
  assert.deepEqual(f.store.getDoctorPatientCommissionTotals('doc-1', '1405/06'), {
    commissionBase: 3000, doctorDiscountTotal: 300,
  });
});


test('claim treatment lookup handles more than 500 claims without dropping linked history', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  const count = 525;
  const treatments = [];
  const claims = [];
  for (let index = 0; index < count; index += 1) {
    const performedId = 'perf-' + index;
    const billingId = 'bill-' + index;
    treatments.push(
      { id: performedId, fileNumber: 1, serviceRole: 'performed', dateJalali: '1405/06/01' },
      { id: billingId, fileNumber: 1, serviceRole: 'insurance_claim', parentTreatmentId: performedId, dateJalali: '1405/06/01' },
    );
    claims.push({ id: 'claim-' + index, fileNumber: 1, treatmentId: billingId, insurerId: 'ins-1' });
  }
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    insurers: [{ id: 'ins-1', name: 'بیمه' }],
    treatments,
    claims,
  });
  const selected = f.store.getTreatmentsForClaims(claims.map(row => row.id));
  assert.equal(selected.length, count * 2);
  assert.deepEqual(selected.map(row => row.id), treatments.map(row => row.id));
  assert.equal(f.store.isTreatmentLinkedToClaim('perf-524'), true);
  assert.equal(f.store.isTreatmentLinkedToClaim('bill-524'), true);
  assert.equal(f.store.isTreatmentLinkedToClaim('perf-0-unrelated'), false);
});

test('daily and payment aggregate queries reject values beyond JavaScript safe integer range', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    payments: [
      { id: 'huge-1', fileNumber: 1, receiptNumber: 16001, dateJalali: '1405/07/01', netAmount: Number.MAX_SAFE_INTEGER, cashAmount: Number.MAX_SAFE_INTEGER, cardAmount: 0 },
      { id: 'huge-2', fileNumber: 1, receiptNumber: 16002, dateJalali: '1405/07/01', netAmount: Number.MAX_SAFE_INTEGER, cashAmount: Number.MAX_SAFE_INTEGER, cardAmount: 0 },
    ],
  });
  assert.throws(() => f.store.getPaymentSummary(), /محدوده عددی امن/);
  assert.throws(() => f.store.getDailyActivitySummary('1405/07/01'), /محدوده عددی امن/);
});

test('isTreatmentLinkedToClaim detects both billing rows and their performed parent', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    insurers: [{ id: 'ins-1', name: 'بیمه' }],
    treatments: [
      { id: 'performed', fileNumber: 1, serviceRole: 'performed' },
      { id: 'billing', fileNumber: 1, serviceRole: 'insurance_claim', parentTreatmentId: 'performed' },
      { id: 'ordinary', fileNumber: 1, serviceRole: 'performed' },
    ],
    claims: [{ id: 'claim-1', fileNumber: 1, treatmentId: 'billing', insurerId: 'ins-1' }],
  });
  assert.equal(f.store.isTreatmentLinkedToClaim('performed'), true);
  assert.equal(f.store.isTreatmentLinkedToClaim('billing'), true);
  assert.equal(f.store.isTreatmentLinkedToClaim('ordinary'), false);
});


test('referral insurance cap context retrieves more than 500 claims using patient and referral-scoped SQL', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  const claimCount = 520;
  const treatments = [];
  const claims = [];
  for (let index = 0; index < claimCount; index += 1) {
    const performedId = 'ref-perf-' + index;
    const billingId = 'ref-bill-' + index;
    treatments.push(
      { id: performedId, fileNumber: 1, insurerId: 'ins-1', referralLetterId: 'ref-1', serviceRole: 'performed' },
      { id: billingId, fileNumber: 1, insurerId: 'ins-1', referralLetterId: 'ref-1', parentTreatmentId: performedId, serviceRole: 'insurance_claim' },
    );
    claims.push({
      id: 'ref-claim-' + index, fileNumber: 1, insurerId: 'ins-1',
      referralLetterId: 'ref-1', treatmentId: billingId,
    });
  }
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    insurers: [{ id: 'ins-1', name: 'بیمه' }],
    treatments,
    claims,
  });
  const context = f.store.getReferralInsuranceCapContext(1, 'ins-1', { id: 'ref-1' });
  assert.equal(context.claims.length, claimCount);
  assert.equal(context.treatments.length, claimCount * 2);
  assert.equal(context.treatments[0].id, 'ref-perf-0');
  assert.equal(context.treatments[context.treatments.length - 1].id, 'ref-bill-519');
});


test('limited claim projection reads only expected insurer amounts through a SQL join', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    insurers: [{ id: 'ins-1', name: 'بیمه' }],
    treatments: [
      { id: 'performed-a', fileNumber: 1, serviceRole: 'performed', insuranceShare: 700 },
      { id: 'billing-a', fileNumber: 1, serviceRole: 'insurance_claim', parentTreatmentId: 'performed-a' },
      { id: 'performed-b', fileNumber: 1, serviceRole: 'performed', insuranceShare: 500 },
    ],
    claims: [
      { id: 'claim-a', fileNumber: 1, treatmentId: 'billing-a', insurerId: 'ins-1', claimedAmount: 800 },
      { id: 'claim-b', fileNumber: 1, treatmentId: 'performed-b', insurerId: 'ins-1', claimedAmount: 600, expectedInsuranceAmount: 550 },
    ],
  });
  assert.deepEqual(f.store.getClaimExpectedInsuranceAmounts(), [
    { id: 'claim-a', expectedInsuranceAmount: 700 },
    { id: 'claim-b', expectedInsuranceAmount: 550 },
  ]);
});


test('activity collection initialization guard distinguishes one-time import from an existing ledger', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  assert.equal(f.store.isCollectionInitialized('treatments'), false);
  assert.equal(f.store.isCollectionInitialized('payments'), false);
  f.store.setMany({ treatments: [], payments: [] });
  assert.equal(f.store.isCollectionInitialized('treatments'), true);
  assert.equal(f.store.isCollectionInitialized('payments'), true);
  assert.throws(() => f.store.isCollectionInitialized('unknown'), /نام مجموعه/);
});


test('limited claim summary rejects numeric strings and unsafe insurer-share values instead of converting them', (t) => {
  const f = fixture();
  t.after(() => { try { f.store.close(); } catch {} fs.rmSync(f.directory, { recursive: true, force: true }); });
  f.store.setMany({
    patients: [patient('p-1', 1, '0012345678')],
    insurers: [{ id: 'ins-1', name: 'بیمه' }],
    treatments: [{ id: 't-1', fileNumber: 1, serviceRole: 'performed', insuranceShare: 700 }],
    claims: [{
      id: 'claim-string', fileNumber: 1, treatmentId: 't-1', insurerId: 'ins-1',
      claimedAmount: 700, expectedInsuranceAmount: '700',
    }],
  });
  assert.throws(() => f.store.getClaimExpectedInsuranceAmounts(), /محدوده عددی امن/);
});
