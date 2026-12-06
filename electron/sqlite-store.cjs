'use strict';
const fs = require('node:fs');
const path = require('node:path');

const COLLECTIONS = Object.freeze({
  users: { table: 'users', columns: r => [r.username ?? null, r.role ?? null, r.isActive === false ? 0 : 1] },
  patients: { table: 'patients', columns: r => [intOrNull(r.fileNumber), digits(r.nationalId)] },
  appointments: { table: 'appointments', columns: r => [intOrNull(r.fileNumber), r.doctorId ?? null, r.dateJalali ?? null, r.time ?? null, r.status ?? null] },
  treatments: { table: 'treatments', columns: r => [intOrNull(r.fileNumber), r.insurerId ?? null, r.dateJalali ?? null] },
  payments: { table: 'payments', columns: r => [intOrNull(r.fileNumber), intOrNull(r.receiptNumber), r.dateJalali ?? null] },
  installment_plans: { table: 'installment_plans', columns: r => [intOrNull(r.fileNumber), intOrNull(r.planNumber)] },
  insurers: { table: 'insurers', columns: r => [r.name ?? null] },
  tariffs: { table: 'tariffs', columns: r => [r.insuranceId ?? null, r.version ?? null, r.serviceCode ?? null] },
  claims: { table: 'claims', columns: r => [intOrNull(r.fileNumber), r.treatmentId ?? null, r.insurerId ?? null, r.status ?? null] },
  insurance_receipts: { table: 'insurance_receipts', columns: r => [r.claimId ?? null, r.treatmentId ?? null, r.insurerId ?? null, intOrNull(r.fileNumber)] },
  expenses: { table: 'expenses', columns: r => [r.dateJalali ?? null, r.category ?? null] },
  staff: { table: 'staff', columns: r => [digits(r.nationalId), r.role ?? null, r.status ?? null] },
  shifts: { table: 'shifts', columns: r => [r.staffId ?? null, r.dateJalali ?? null] },
  doctor_commission_payments: { table: 'doctor_commission_payments', columns: r => [r.doctorId ?? null, r.periodKey ?? null] },
  doctor_payroll_payments: { table: 'doctor_payroll_payments', columns: r => [r.doctorId ?? null, r.periodKey ?? null] },
  inventory: { table: 'inventory', columns: r => [r.name ?? null, r.category ?? null] },
  inventory_tx: { table: 'inventory_tx', columns: r => [r.itemId ?? null, r.type ?? null, r.dateJalali ?? null] },
  options: { table: 'options', columns: r => [r.categoryKey ?? null, r.label ?? null] },
  features: { table: 'features', columns: r => [r.key ?? null, r.isLocked ? 1 : 0] },
  audit: { table: 'audit', columns: r => [r.actorId ?? null, r.module ?? null, r.action ?? null, r.timestampJalali ?? null] },
});
const SETTINGS = new Set(['identity', 'workday']);
const STORAGE_KEYS = new Set([...Object.keys(COLLECTIONS), ...SETTINGS]);
// Delete child rows before parents so foreign-key RESTRICT constraints remain valid.
// Collection upserts happen first; this order applies only to rows omitted from a new snapshot.
const COLLECTION_DELETE_ORDER = Object.freeze([
  'insurance_receipts', 'claims', 'appointments', 'payments', 'installment_plans',
  'treatments', 'tariffs', 'shifts', 'doctor_commission_payments',
  'doctor_payroll_payments', 'inventory_tx', 'patients', 'insurers', 'staff',
  'inventory', 'users', 'expenses', 'options', 'features', 'audit',
]);
const SCHEMA_VERSION = 5;

function intOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw new Error('شناسه عددی در داده ذخیره‌شده معتبر نیست.');
  return n;
}
function digits(value) {
  if (value == null) return null;
  const s = String(value).trim()
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  return s || null;
}
function parseValue(key, value) {
  let data = value;
  if (typeof value === 'string') {
    try { data = JSON.parse(value); } catch { throw new Error('JSON مجموعه «' + key + '» معتبر نیست.'); }
  }
  if (COLLECTIONS[key]) {
    if (!Array.isArray(data) || !data.every(r => r && typeof r === 'object' && !Array.isArray(r) && typeof r.id === 'string' && r.id.trim())) {
      throw new Error('مجموعه «' + key + '» باید آرایه‌ای از رکوردهای دارای شناسه معتبر باشد.');
    }
    const ids = new Set();
    for (const record of data) {
      if (ids.has(record.id)) throw new Error('شناسه تکراری در مجموعه «' + key + '» مجاز نیست.');
      ids.add(record.id);
    }
    return data;
  }
  if (SETTINGS.has(key) && data && typeof data === 'object' && !Array.isArray(data)) return data;
  throw new Error('کلید ذخیره‌سازی ناشناخته یا مقدار نامعتبر است.');
}

function assertPayloadSize(values) {
  let totalBytes = 0;
  for (const value of Object.values(values)) {
    let serialized;
    try { serialized = typeof value === 'string' ? value : JSON.stringify(value); }
    catch { throw new Error('داده ارسالی برای ذخیره‌سازی قابل سریال‌سازی نیست.'); }
    if (typeof serialized !== 'string') throw new Error('ساختار داده ذخیره‌سازی معتبر نیست.');
    const bytes = Buffer.byteLength(serialized, 'utf8');
    totalBytes += bytes;
    if (bytes > 90 * 1024 * 1024 || totalBytes > 90 * 1024 * 1024) {
      throw new Error('حجم داده ذخیره‌سازی از سقف مجاز بیشتر است.');
    }
  }
}

function applySchemaV1(db) {
  db.exec([
    'CREATE TABLE IF NOT EXISTS collection_state(collection TEXT PRIMARY KEY)',
    'CREATE TABLE IF NOT EXISTS clinic_settings(setting_key TEXT PRIMARY KEY, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)))',
    'CREATE TABLE IF NOT EXISTS users(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, username TEXT COLLATE NOCASE UNIQUE, role TEXT, is_active INTEGER NOT NULL, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)))',
    'CREATE TABLE IF NOT EXISTS patients(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, file_number INTEGER UNIQUE, national_id TEXT UNIQUE, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)))',
    'CREATE TABLE IF NOT EXISTS appointments(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, patient_file_number INTEGER, doctor_id TEXT, date_jalali TEXT, time TEXT, status TEXT, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)), FOREIGN KEY(patient_file_number) REFERENCES patients(file_number) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)',
    'CREATE TABLE IF NOT EXISTS treatments(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, patient_file_number INTEGER NOT NULL, insurer_id TEXT, date_jalali TEXT, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)), FOREIGN KEY(patient_file_number) REFERENCES patients(file_number) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)',
    'CREATE TABLE IF NOT EXISTS payments(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, patient_file_number INTEGER NOT NULL, receipt_number INTEGER UNIQUE, date_jalali TEXT, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)), FOREIGN KEY(patient_file_number) REFERENCES patients(file_number) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)',
    'CREATE TABLE IF NOT EXISTS installment_plans(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, patient_file_number INTEGER NOT NULL, plan_number INTEGER UNIQUE, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)), FOREIGN KEY(patient_file_number) REFERENCES patients(file_number) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)',
    'CREATE TABLE IF NOT EXISTS insurers(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, name TEXT, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)))',
    'CREATE TABLE IF NOT EXISTS tariffs(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, insurer_id TEXT NOT NULL, version TEXT, service_code TEXT, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)), FOREIGN KEY(insurer_id) REFERENCES insurers(record_id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)',
    'CREATE TABLE IF NOT EXISTS claims(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, patient_file_number INTEGER NOT NULL, treatment_id TEXT NOT NULL, insurer_id TEXT NOT NULL, status TEXT, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)), FOREIGN KEY(patient_file_number) REFERENCES patients(file_number) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED, FOREIGN KEY(treatment_id) REFERENCES treatments(record_id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED, FOREIGN KEY(insurer_id) REFERENCES insurers(record_id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)',
    'CREATE TABLE IF NOT EXISTS insurance_receipts(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, claim_id TEXT NOT NULL, treatment_id TEXT NOT NULL, insurer_id TEXT NOT NULL, patient_file_number INTEGER NOT NULL, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)), FOREIGN KEY(claim_id) REFERENCES claims(record_id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED, FOREIGN KEY(treatment_id) REFERENCES treatments(record_id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED, FOREIGN KEY(insurer_id) REFERENCES insurers(record_id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED, FOREIGN KEY(patient_file_number) REFERENCES patients(file_number) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)',
    'CREATE TABLE IF NOT EXISTS expenses(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, date_jalali TEXT, category TEXT, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)))',
    'CREATE TABLE IF NOT EXISTS staff(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, national_id TEXT UNIQUE, role TEXT, status TEXT, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)))',
    'CREATE TABLE IF NOT EXISTS shifts(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, staff_id TEXT NOT NULL, date_jalali TEXT, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)), FOREIGN KEY(staff_id) REFERENCES staff(record_id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)',
    'CREATE TABLE IF NOT EXISTS doctor_commission_payments(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, doctor_id TEXT NOT NULL, period_key TEXT, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)), FOREIGN KEY(doctor_id) REFERENCES staff(record_id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)',
    'CREATE TABLE IF NOT EXISTS inventory(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, name TEXT, category TEXT, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)))',
    'CREATE TABLE IF NOT EXISTS inventory_tx(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, item_id TEXT NOT NULL, type TEXT, date_jalali TEXT, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)), FOREIGN KEY(item_id) REFERENCES inventory(record_id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)',
    'CREATE TABLE IF NOT EXISTS options(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, category_key TEXT, label TEXT, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)))',
    'CREATE TABLE IF NOT EXISTS features(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, feature_key TEXT, is_locked INTEGER NOT NULL, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)))',
    'CREATE TABLE IF NOT EXISTS audit(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, actor_id TEXT, module TEXT, action TEXT, timestamp_jalali TEXT, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)))',
    'CREATE INDEX IF NOT EXISTS idx_appointments_patient_date ON appointments(patient_file_number, date_jalali, time)',
    'CREATE INDEX IF NOT EXISTS idx_treatments_patient_date ON treatments(patient_file_number, date_jalali)',
    'CREATE INDEX IF NOT EXISTS idx_payments_patient_date ON payments(patient_file_number, date_jalali)',
    'CREATE INDEX IF NOT EXISTS idx_claims_patient_status ON claims(patient_file_number, status)',
    'CREATE INDEX IF NOT EXISTS idx_inventory_tx_item_date ON inventory_tx(item_id, date_jalali)',
    'CREATE INDEX IF NOT EXISTS idx_audit_actor_time ON audit(actor_id, timestamp_jalali)',
  ].join(';'));
}

function applySchemaV2(db) {
  // Free tariffs have no insurer. Rebuild the table without NOT NULL while preserving existing rows.
  db.exec('ALTER TABLE tariffs RENAME TO tariffs_v1');
  db.exec('CREATE TABLE tariffs(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, insurer_id TEXT, version TEXT, service_code TEXT, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)), FOREIGN KEY(insurer_id) REFERENCES insurers(record_id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)');
  const rows = db.prepare('SELECT record_id, ordinal, insurer_id, version, service_code, payload_json FROM tariffs_v1 ORDER BY ordinal').all();
  const insert = db.prepare('INSERT INTO tariffs VALUES (?, ?, ?, ?, ?, ?)');
  for (const row of rows) {
    const payload = JSON.parse(row.payload_json);
    const isFree = payload.tariffType === 'free' || !row.insurer_id;
    if (isFree) {
      payload.tariffType = 'free';
      delete payload.insuranceId;
    } else {
      payload.tariffType = 'insurance';
      payload.insuranceId = row.insurer_id;
    }
    insert.run(row.record_id, row.ordinal, isFree ? null : row.insurer_id, row.version, row.service_code, JSON.stringify(payload));
  }
  db.exec('DROP TABLE tariffs_v1');
}

function applySchemaV3(db) {
  db.exec([
    'CREATE TABLE IF NOT EXISTS doctor_payroll_payments(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, doctor_id TEXT NOT NULL, period_key TEXT, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)), FOREIGN KEY(doctor_id) REFERENCES staff(record_id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)',
    'CREATE INDEX IF NOT EXISTS idx_doctor_payroll_payments_doctor_period ON doctor_payroll_payments(doctor_id, period_key)',
  ].join(';'));
}

function applySchemaV4(db) {
  // The clinic application's persisted monetary contract is integer Rials.
  // Schema v4 records that contract for databases created by earlier versions;
  // it intentionally does not read, scale, recalculate, or rewrite any payload.
  db.exec(
    "CREATE TABLE IF NOT EXISTS financial_currency_metadata(id INTEGER PRIMARY KEY CHECK(id = 1), currency_unit TEXT NOT NULL CHECK(currency_unit = 'IRR'), migration_version INTEGER NOT NULL, applied_at TEXT NOT NULL)"
  );
  const existing = db.prepare(
    'SELECT currency_unit, migration_version, applied_at FROM financial_currency_metadata WHERE id = 1'
  ).get();
  if (existing) {
    if (existing.currency_unit !== 'IRR' ||
        !Number.isSafeInteger(existing.migration_version) || existing.migration_version < 1 ||
        typeof existing.applied_at !== 'string' || !Number.isFinite(Date.parse(existing.applied_at))) {
      throw new Error('نشانگر واحد پول موجود در دیتابیس معتبر نیست؛ هیچ مبلغی تغییر نکرد.');
    }
    return;
  }
  db.prepare('INSERT INTO financial_currency_metadata(id, currency_unit, migration_version, applied_at) VALUES (1, ?, ?, ?)')
    .run('IRR', 2, new Date().toISOString());
}


function flattenRecordFields(insert, collection, recordId, value, parentPath = '', ordinal = 0) {
  const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value === 'object' ? 'object' :
    typeof value === 'boolean' ? 'boolean' : typeof value === 'number' ? 'number' : 'string';
  const scalar = type === 'null' || type === 'object' || type === 'array' ? null :
    type === 'boolean' ? (value ? '1' : '0') : String(value);
  const fieldName = parentPath === '' ? '' : parentPath.slice(parentPath.lastIndexOf('/') + 1);
  insert.run(collection, recordId, parentPath, fieldName, ordinal, type, scalar);
  if (type === 'object' || type === 'array') {
    const entries = Array.isArray(value) ? value.map((v, i) => [String(i), v]) : Object.entries(value);
    entries.forEach(([key, child], index) => {
      const escaped = String(key).replace(/~/g, '~0').replace(/\//g, '~1');
      flattenRecordFields(insert, collection, recordId, child, parentPath + '/' + escaped, index);
    });
  }
}

function rebuildValue(rows, parentPath = '') {
  const current = rows.find(row => row.path === parentPath);
  if (!current) return undefined;
  if (current.value_type === 'null') return null;
  if (current.value_type === 'string') return current.text_value ?? '';
  if (current.value_type === 'number') return Number(current.text_value);
  if (current.value_type === 'boolean') return current.text_value === '1';
  const children = rows.filter(row => row.parent_path === parentPath).sort((a, b) => a.ordinal - b.ordinal);
  if (current.value_type === 'array') return children.map(child => rebuildValue(rows, child.path));
  const result = {};
  for (const child of children) {
    const key = child.path.slice(child.path.lastIndexOf('/') + 1).replace(/~1/g, '/').replace(/~0/g, '~');
    result[key] = rebuildValue(rows, child.path);
  }
  return result;
}

function applySchemaV5(db) {
  db.exec('CREATE TABLE record_fields(collection TEXT NOT NULL, record_id TEXT NOT NULL, path TEXT NOT NULL, parent_path TEXT NOT NULL, field_name TEXT NOT NULL, ordinal INTEGER NOT NULL, value_type TEXT NOT NULL CHECK(value_type IN (\\'object\\',\\'array\\',\\'string\\',\\'number\\',\\'boolean\\',\\'null\\')), text_value TEXT, PRIMARY KEY(collection, record_id, path))');
  db.exec('CREATE INDEX idx_record_fields_parent ON record_fields(collection, record_id, parent_path, ordinal)');
  db.exec('CREATE TABLE setting_fields(setting_key TEXT NOT NULL, path TEXT NOT NULL, parent_path TEXT NOT NULL, field_name TEXT NOT NULL, ordinal INTEGER NOT NULL, value_type TEXT NOT NULL CHECK(value_type IN (\\'object\\',\\'array\\',\\'string\\',\\'number\\',\\'boolean\\',\\'null\\')), text_value TEXT, PRIMARY KEY(setting_key, path))');
  db.exec('CREATE INDEX idx_setting_fields_parent ON setting_fields(setting_key, parent_path, ordinal)');
  const insertField = db.prepare('INSERT INTO record_fields(collection, record_id, path, parent_path, field_name, ordinal, value_type, text_value) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const insertSettingField = db.prepare('INSERT INTO setting_fields(setting_key, path, parent_path, field_name, ordinal, value_type, text_value) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  for (const key of Object.keys(COLLECTIONS)) {
    const table = COLLECTIONS[key].table;
    const rows = db.prepare('SELECT record_id, payload_json FROM ' + table + ' ORDER BY ordinal').all();
    for (const row of rows) {
      const value = JSON.parse(row.payload_json);
      const save = (v, parent = '', index = 0) => {
        const type = v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'object' ? 'object' :
          typeof v === 'boolean' ? 'boolean' : typeof v === 'number' ? 'number' : 'string';
        const scalar = type === 'null' || type === 'object' || type === 'array' ? null : type === 'boolean' ? (v ? '1' : '0') : String(v);
        const fieldName = parent === '' ? '' : parent.slice(parent.lastIndexOf('/') + 1);
        insertField.run(key, row.record_id, parent, parent, fieldName, index, type, scalar);
        const entries = type === 'array' ? v.map((x, i) => [String(i), x]) : type === 'object' ? Object.entries(v) : [];
        entries.forEach(([name, child], i) => {
          const escaped = String(name).replace(/~/g, '~0').replace(/\\//g, '~1');
          save(child, parent + '/' + escaped, i);
        });
      };
      save(value);
    }
  }
  for (const row of db.prepare('SELECT setting_key, payload_json FROM clinic_settings').all()) {
    const value = JSON.parse(row.payload_json);
    const save = (v, parent = '', index = 0) => {
      const type = v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'object' ? 'object' :
        typeof v === 'boolean' ? 'boolean' : typeof v === 'number' ? 'number' : 'string';
      const scalar = type === 'null' || type === 'object' || type === 'array' ? null : type === 'boolean' ? (v ? '1' : '0') : String(v);
      const fieldName = parent === '' ? '' : parent.slice(parent.lastIndexOf('/') + 1);
      insertSettingField.run(row.setting_key, parent, parent, fieldName, index, type, scalar);
      const entries = type === 'array' ? v.map((x, i) => [String(i), x]) : type === 'object' ? Object.entries(v) : [];
      entries.forEach(([name, child], i) => {
        const escaped = String(name).replace(/~/g, '~0').replace(/\\//g, '~1');
        save(child, parent + '/' + escaped, i);
      });
    };
    save(value);
  }

  for (const key of COLLECTION_DELETE_ORDER) db.exec('DROP TABLE ' + COLLECTIONS[key].table);
  db.exec('DROP TABLE clinic_settings');

  db.exec([
    'CREATE TABLE clinic_settings(setting_key TEXT PRIMARY KEY)',
    'CREATE TABLE users(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, username TEXT COLLATE NOCASE UNIQUE, role TEXT, is_active INTEGER NOT NULL)',
    'CREATE TABLE patients(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, file_number INTEGER UNIQUE, national_id TEXT UNIQUE)',
    'CREATE TABLE appointments(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, patient_file_number INTEGER, doctor_id TEXT, date_jalali TEXT, time TEXT, status TEXT, FOREIGN KEY(patient_file_number) REFERENCES patients(file_number) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)',
    'CREATE TABLE treatments(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, patient_file_number INTEGER NOT NULL, insurer_id TEXT, date_jalali TEXT, FOREIGN KEY(patient_file_number) REFERENCES patients(file_number) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)',
    'CREATE TABLE payments(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, patient_file_number INTEGER NOT NULL, receipt_number INTEGER UNIQUE, date_jalali TEXT, FOREIGN KEY(patient_file_number) REFERENCES patients(file_number) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)',
    'CREATE TABLE installment_plans(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, patient_file_number INTEGER NOT NULL, plan_number INTEGER UNIQUE, FOREIGN KEY(patient_file_number) REFERENCES patients(file_number) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)',
    'CREATE TABLE insurers(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, name TEXT)',
    'CREATE TABLE tariffs(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, insurer_id TEXT, version TEXT, service_code TEXT, FOREIGN KEY(insurer_id) REFERENCES insurers(record_id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)',
    'CREATE TABLE claims(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, patient_file_number INTEGER NOT NULL, treatment_id TEXT NOT NULL, insurer_id TEXT NOT NULL, status TEXT, FOREIGN KEY(patient_file_number) REFERENCES patients(file_number) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED, FOREIGN KEY(treatment_id) REFERENCES treatments(record_id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED, FOREIGN KEY(insurer_id) REFERENCES insurers(record_id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)',
    'CREATE TABLE insurance_receipts(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, claim_id TEXT NOT NULL, treatment_id TEXT NOT NULL, insurer_id TEXT NOT NULL, patient_file_number INTEGER NOT NULL, FOREIGN KEY(claim_id) REFERENCES claims(record_id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED, FOREIGN KEY(treatment_id) REFERENCES treatments(record_id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED, FOREIGN KEY(insurer_id) REFERENCES insurers(record_id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED, FOREIGN KEY(patient_file_number) REFERENCES patients(file_number) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)',
    'CREATE TABLE expenses(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, date_jalali TEXT, category TEXT)',
    'CREATE TABLE staff(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, national_id TEXT UNIQUE, role TEXT, status TEXT)',
    'CREATE TABLE shifts(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, staff_id TEXT NOT NULL, date_jalali TEXT, FOREIGN KEY(staff_id) REFERENCES staff(record_id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)',
    'CREATE TABLE doctor_commission_payments(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, doctor_id TEXT NOT NULL, period_key TEXT, FOREIGN KEY(doctor_id) REFERENCES staff(record_id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)',
    'CREATE TABLE doctor_payroll_payments(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, doctor_id TEXT NOT NULL, period_key TEXT, FOREIGN KEY(doctor_id) REFERENCES staff(record_id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)',
    'CREATE TABLE inventory(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, name TEXT, category TEXT)',
    'CREATE TABLE inventory_tx(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, item_id TEXT NOT NULL, type TEXT, date_jalali TEXT, FOREIGN KEY(item_id) REFERENCES inventory(record_id) ON UPDATE RESTRICT ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED)',
    'CREATE TABLE options(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, category_key TEXT, label TEXT)',
    'CREATE TABLE features(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, feature_key TEXT, is_locked INTEGER NOT NULL)',
    'CREATE TABLE audit(record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, actor_id TEXT, module TEXT, action TEXT, timestamp_jalali TEXT)',
    'CREATE INDEX idx_appointments_patient_date ON appointments(patient_file_number, date_jalali, time)',
    'CREATE INDEX idx_treatments_patient_date ON treatments(patient_file_number, date_jalali)',
    'CREATE INDEX idx_payments_patient_date ON payments(patient_file_number, date_jalali)',
    'CREATE INDEX idx_claims_patient_status ON claims(patient_file_number, status)',
    'CREATE INDEX idx_inventory_tx_item_date ON inventory_tx(item_id, date_jalali)',
    'CREATE INDEX idx_audit_actor_time ON audit(actor_id, timestamp_jalali)',
    'CREATE INDEX idx_doctor_payroll_payments_doctor_period ON doctor_payroll_payments(doctor_id, period_key)',
  ].join(';'));
}

const MIGRATIONS = Object.freeze([
  { version: 1, up: applySchemaV1 },
  { version: 2, up: applySchemaV2 },
  { version: 3, up: applySchemaV3 },
  { version: 4, up: applySchemaV4 },
  { version: 5, up: applySchemaV5 },
]);

function createSchema(db) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  const appliedRows = db.prepare('SELECT version FROM schema_migrations ORDER BY version').all();
  const applied = new Set(appliedRows.map(row => row.version));

  if (appliedRows.some(row => !Number.isSafeInteger(row.version) || row.version < 1 || row.version > SCHEMA_VERSION)) {
    throw new Error('نسخه دیتابیس از نسخه نرم‌افزار جدیدتر است.');
  }
  for (let index = 0; index < appliedRows.length; index += 1) {
    if (appliedRows[index].version !== index + 1) {
      throw new Error('تاریخچه مهاجرت دیتابیس ناقص یا نامعتبر است؛ برای جلوگیری از آسیب به اطلاعات، برنامه متوقف شد.');
    }
  }

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    const applyMigration = db.transaction(() => {
      migration.up(db);
      db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)')
        .run(migration.version, new Date().toISOString());
    });
    applyMigration();
  }
}

const INSERT_SQL = {
  users: 'INSERT INTO users VALUES (?, ?, ?, ?, ?)',
  patients: 'INSERT INTO patients VALUES (?, ?, ?, ?)',
  appointments: 'INSERT INTO appointments VALUES (?, ?, ?, ?, ?, ?, ?)',
  treatments: 'INSERT INTO treatments VALUES (?, ?, ?, ?, ?)',
  payments: 'INSERT INTO payments VALUES (?, ?, ?, ?, ?)',
  installment_plans: 'INSERT INTO installment_plans VALUES (?, ?, ?, ?)',
  insurers: 'INSERT INTO insurers VALUES (?, ?, ?)',
  tariffs: 'INSERT INTO tariffs VALUES (?, ?, ?, ?, ?)',
  claims: 'INSERT INTO claims VALUES (?, ?, ?, ?, ?, ?)',
  insurance_receipts: 'INSERT INTO insurance_receipts VALUES (?, ?, ?, ?, ?, ?)',
  expenses: 'INSERT INTO expenses VALUES (?, ?, ?, ?)',
  staff: 'INSERT INTO staff VALUES (?, ?, ?, ?, ?)',
  shifts: 'INSERT INTO shifts VALUES (?, ?, ?, ?)',
  doctor_commission_payments: 'INSERT INTO doctor_commission_payments VALUES (?, ?, ?, ?)',
  doctor_payroll_payments: 'INSERT INTO doctor_payroll_payments VALUES (?, ?, ?, ?)',
  inventory: 'INSERT INTO inventory VALUES (?, ?, ?, ?)',
  inventory_tx: 'INSERT INTO inventory_tx VALUES (?, ?, ?, ?, ?)',
  options: 'INSERT INTO options VALUES (?, ?, ?, ?)',
  features: 'INSERT INTO features VALUES (?, ?, ?, ?)',
  audit: 'INSERT INTO audit VALUES (?, ?, ?, ?, ?, ?)',
};

class ClinicSqliteStore {
  constructor({ Database, databasePath, encryptionKey }) {
    if (typeof Database !== 'function') throw new Error('درایور SQLite بارگذاری نشد.');
    if (!Buffer.isBuffer(encryptionKey) || encryptionKey.length !== 32) throw new Error('کلید رمزنگاری دیتابیس معتبر نیست.');
    this.databasePath = databasePath;
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    this.db = new Database(databasePath);
    try {
      const hex = encryptionKey.toString('hex');
      this.db.exec("PRAGMA cipher = 'sqlcipher'; PRAGMA legacy = 4;");
      this.db.exec('PRAGMA key = "x\'' + hex + '\'";');
      this.db.prepare('SELECT count(*) AS count FROM sqlite_master').get();
      // SQLite3 Multiple Ciphers exposes the selected cipher via PRAGMA cipher (not SQLCipher's cipher_version pragma).
      const activeCipher = this.db.pragma('cipher', { simple: true });
      if (activeCipher !== 'sqlcipher') {
        throw new Error('موتور رمزنگاری SQLCipher در SQLite فعال یا قابل تأیید نیست؛ دیتابیس بدون رمزنگاری پذیرفته نشد.');
      }
      this.db.pragma('foreign_keys = ON');
      this.db.pragma('busy_timeout = 5000');
      this.db.pragma('synchronous = FULL');
      this.db.pragma('secure_delete = ON');
      this.db.pragma('temp_store = MEMORY');
      const hasMigrationHistory = this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get();
      if (hasMigrationHistory) {
        const latestMigration = this.db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get()?.version || 0;
        if (latestMigration > 0 && latestMigration < SCHEMA_VERSION) {
          this.createSafetyBackup('rial-migration');
        }
      }
      createSchema(this.db);
      this.assertCurrencyMetadata();
      this.db.pragma('journal_mode = WAL');
      this.db.pragma('wal_autocheckpoint = 1000');
      const check = this.db.pragma('quick_check');
      if (!check.length || check[0].quick_check !== 'ok') throw new Error('بررسی سلامت دیتابیس ناموفق بود.');
      this.assertForeignKeys();
    } catch (error) {
      try { this.db.close(); } catch {}
      throw error;
    }
  }

  assertCurrencyMetadata() {
    let metadata;
    try {
      metadata = this.db.prepare(
        'SELECT currency_unit, migration_version, applied_at FROM financial_currency_metadata WHERE id = 1'
      ).get();
    } catch {
      throw new Error('نشانگر واحد پول دیتابیس در دسترس نیست؛ برای جلوگیری از محاسبه با واحد نامشخص، دیتابیس باز نشد.');
    }
    if (!metadata || metadata.currency_unit !== 'IRR' ||
        !Number.isSafeInteger(metadata.migration_version) || metadata.migration_version < 1 ||
        typeof metadata.applied_at !== 'string' || !Number.isFinite(Date.parse(metadata.applied_at))) {
      throw new Error('نشانگر واحد پول دیتابیس معتبر نیست؛ برای جلوگیری از محاسبه با واحد نامشخص، بازیابی امن لازم است.');
    }
  }

  getItem(key) {
    if (!STORAGE_KEYS.has(key)) throw new Error('کلید ذخیره‌سازی معتبر نیست.');
    if (SETTINGS.has(key)) {
      if (!this.db.prepare('SELECT 1 FROM clinic_settings WHERE setting_key = ?').get(key)) return null;
      const rows = this.db.prepare('SELECT path, parent_path, ordinal, value_type, text_value FROM setting_fields WHERE setting_key = ? ORDER BY length(path), parent_path, ordinal').all(key);
      return JSON.stringify(rebuildValue(rows, ''));
    }
    if (!this.db.prepare('SELECT 1 FROM collection_state WHERE collection = ?').get(key)) return null;
    const records = this.db.prepare('SELECT record_id FROM ' + COLLECTIONS[key].table + ' ORDER BY ordinal').all();
    return JSON.stringify(records.map(({ record_id }) => {
      const rows = this.db.prepare('SELECT path, parent_path, ordinal, value_type, text_value FROM record_fields WHERE collection = ? AND record_id = ? ORDER BY length(path), parent_path, ordinal').all(key, record_id);
      return rebuildValue(rows, '');
    }));
  }

  setItem(key, value) { this.setMany({ [key]: value }); }

  setMany(values) {
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('درخواست ذخیره گروهی معتبر نیست.');
    assertPayloadSize(values);
    const parsed = Object.entries(values).map(([key, value]) => [key, parseValue(key, value)]);
    const transaction = this.db.transaction(() => {
      this.db.pragma('defer_foreign_keys = ON');
      const pendingDeletes = new Map();
      for (const [key, data] of parsed) {
        if (COLLECTIONS[key]) {
          this.writeCollection(key, data, { deferDeletes: true });
          pendingDeletes.set(key, data);
        } else {
          this.writeCollection(key, data);
        }
      }
      for (const key of COLLECTION_DELETE_ORDER) {
        if (pendingDeletes.has(key)) this.deleteMissingRecords(key, pendingDeletes.get(key));
      }
    });
    transaction();
    this.assertForeignKeys();
  }

  writeCollection(key, data, options = {}) {
    if (SETTINGS.has(key)) {
      this.db.prepare('INSERT INTO clinic_settings(setting_key) VALUES (?) ON CONFLICT(setting_key) DO NOTHING').run(key);
      this.db.prepare('DELETE FROM setting_fields WHERE setting_key = ?').run(key);
      const insert = this.db.prepare('INSERT INTO setting_fields(setting_key, path, parent_path, field_name, ordinal, value_type, text_value) VALUES (?, ?, ?, ?, ?, ?, ?)');
      const save = (value, parent = '', ordinal = 0) => {
        const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value === 'object' ? 'object' : typeof value === 'boolean' ? 'boolean' : typeof value === 'number' ? 'number' : 'string';
        const scalar = type === 'null' || type === 'object' || type === 'array' ? null : type === 'boolean' ? (value ? '1' : '0') : String(value);
        const fieldName = parent === '' ? '' : parent.slice(parent.lastIndexOf('/') + 1);
        insert.run(key, parent, parent, fieldName, ordinal, type, scalar);
        const entries = type === 'array' ? value.map((v, i) => [String(i), v]) : type === 'object' ? Object.entries(value) : [];
        entries.forEach(([name, child], index) => save(child, parent + '/' + String(name).replace(/~/g, '~0').replace(/\\//g, '~1'), index));
      };
      save(data);
      return;
    }
    const table = COLLECTIONS[key].table;
    const normalizedData = key === 'tariffs'
      ? data.map((record) => {
          const type = record.tariffType ?? (record.insuranceId ? 'insurance' : 'free');
          if (type === 'free') {
            const { insuranceId: _emptyInsurer, ...freeTariff } = record;
            return { ...freeTariff, tariffType: 'free' };
          }
          return { ...record, tariffType: 'insurance' };
        })
      : data;
    const tableColumns = this.db.pragma('table_info(' + table + ')').map((column) => column.name);
    const mutableColumns = tableColumns.filter((column) => column !== 'record_id');
    if (!mutableColumns.length || !tableColumns.includes('record_id')) {
      throw new Error('ساختار جدول «' + table + '» برای ذخیره‌سازی رکوردها معتبر نیست.');
    }
    const upsertSql = INSERT_SQL[key] + ' ON CONFLICT(record_id) DO UPDATE SET ' +
      mutableColumns.map((column) => column + ' = excluded.' + column).join(', ');
    const upsert = this.db.prepare(upsertSql);
    const insertField = this.db.prepare('INSERT INTO record_fields(collection, record_id, path, parent_path, field_name, ordinal, value_type, text_value) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    normalizedData.forEach((record, ordinal) => {
      upsert.run(record.id, ordinal, ...COLLECTIONS[key].columns(record));
      this.db.prepare('DELETE FROM record_fields WHERE collection = ? AND record_id = ?').run(key, record.id);
      const save = (value, parent = '', index = 0) => {
        const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value === 'object' ? 'object' : typeof value === 'boolean' ? 'boolean' : typeof value === 'number' ? 'number' : 'string';
        const scalar = type === 'null' || type === 'object' || type === 'array' ? null : type === 'boolean' ? (value ? '1' : '0') : String(value);
        const fieldName = parent === '' ? '' : parent.slice(parent.lastIndexOf('/') + 1);
        insertField.run(key, record.id, parent, parent, fieldName, index, type, scalar);
        const entries = type === 'array' ? value.map((v, i) => [String(i), v]) : type === 'object' ? Object.entries(value) : [];
        entries.forEach(([name, child], childIndex) => save(child, parent + '/' + String(name).replace(/~/g, '~0').replace(/\\//g, '~1'), childIndex));
      };
      save(record);
    });
    this.db.prepare('INSERT OR IGNORE INTO collection_state(collection) VALUES (?)').run(key);
    if (!options.deferDeletes) this.deleteMissingRecords(key, normalizedData);
  }

  deleteMissingRecords(key, data) {
    const table = COLLECTIONS[key].table;
    const retainedIds = new Set(data.map((record) => record.id));
    const existingIds = this.db.prepare('SELECT record_id FROM ' + table).all();
    const remove = this.db.prepare('DELETE FROM ' + table + ' WHERE record_id = ?');
    const removeFields = this.db.prepare('DELETE FROM record_fields WHERE collection = ? AND record_id = ?');
    for (const { record_id: id } of existingIds) {
      if (!retainedIds.has(id)) {
        removeFields.run(key, id);
        remove.run(id);
      }
    }
  }

  replaceAll(values) {
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('داده بازیابی معتبر نیست.');
    assertPayloadSize(values);
    const parsed = Object.entries(values).map(([key, value]) => [key, parseValue(key, value)]);
    this.createSafetyBackup();
    const transaction = this.db.transaction(() => {
      this.db.pragma('defer_foreign_keys = ON');
      for (const key of COLLECTION_DELETE_ORDER) {
        this.db.prepare('DELETE FROM ' + COLLECTIONS[key].table).run();
      }
      this.db.prepare('DELETE FROM record_fields').run();
      this.db.prepare('DELETE FROM setting_fields').run();
      this.db.prepare('DELETE FROM clinic_settings').run();
      this.db.prepare('DELETE FROM collection_state').run();
      for (const [key, data] of parsed) this.writeCollection(key, data);
    });
    transaction();
    this.assertForeignKeys();
  }

  assertForeignKeys() {
    const errors = this.db.pragma('foreign_key_check');
    if (errors.length) throw new Error('ارتباط رکوردها در دیتابیس معتبر نیست (' + errors[0].table + ').');
  }

  createSafetyBackup(label = 'restore') {
    const checkpoint = this.db.pragma('wal_checkpoint(TRUNCATE)')[0];
    if (checkpoint && checkpoint.busy) throw new Error('تهیه نسخه ایمنی دیتابیس انجام نشد؛ بازیابی متوقف شد.');
    if (fs.existsSync(this.databasePath)) {
      fs.copyFileSync(this.databasePath, this.databasePath + '.pre-' + label + '-' + Date.now() + '.bak', fs.constants.COPYFILE_EXCL);
    }
  }

  hasStoredData() {
    return this.db.prepare('SELECT COUNT(*) AS count FROM collection_state').get().count > 0 ||
      this.db.prepare('SELECT COUNT(*) AS count FROM clinic_settings').get().count > 0;
  }

  getCounts() {
    const counts = {};
    for (const [key, config] of Object.entries(COLLECTIONS)) counts[key] = this.db.prepare('SELECT COUNT(*) AS count FROM ' + config.table).get().count;
    return counts;
  }

  integrityCheck() {
    const result = this.db.pragma('integrity_check');
    return result.length > 0 && result.every(row => row.integrity_check === 'ok') && this.db.pragma('foreign_key_check').length === 0;
  }

  close() {
    if (this.db && this.db.open) {
      this.db.pragma('wal_checkpoint(TRUNCATE)');
      this.db.close();
    }
  }
}

module.exports = { ClinicSqliteStore, STORAGE_KEYS, COLLECTIONS, SCHEMA_VERSION, parseValue };
