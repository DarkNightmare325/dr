'use strict';
const fs = require('node:fs');
const path = require('node:path');

const COLLECTIONS = Object.freeze({
  users: { table: 'users', columns: r => [r.username ?? null, r.role ?? null, r.isActive === false ? 0 : 1] },
  patients: { table: 'patients', columns: r => [
    intOrNull(r.fileNumber), digits(r.nationalId),
    normalizePatientSearchText(r.firstName), normalizePatientSearchText(r.lastName),
    normalizePatientSearchText(String(r.firstName || '') + ' ' + String(r.lastName || '')),
    normalizePatientPhone(r.mobile), normalizePatientPhone(r.phone),
  ] },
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
const SCHEMA_VERSION = 26;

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
function normalizePatientPhone(value) {
  return (digits(value) || '').replace(/\\D/g, '');
}
function normalizePatientSearchText(value) {
  return String(value ?? '')
    .trim()
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('fa-IR');
}
function recentLimit(value = 10) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 10) {
    throw new Error('تعداد رکوردهای آخر باید عدد صحیحی بین ۱ تا ۱۰ باشد.');
  }
  return value;
}


function activityPage(options = {}) {
  const limit = options.limit === undefined ? 100 : options.limit;
  const offset = options.offset === undefined ? 0 : options.offset;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) {
    throw new Error('تعداد رکوردهای هر صفحه باید عدد صحیحی بین ۱ تا ۲۰۰ باشد.');
  }
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 10_000_000) {
    throw new Error('موقعیت صفحه‌بندی رکوردها معتبر نیست.');
  }
  return { limit, offset };
}

function jalaliDateVariants(value) {
  if (value === undefined || value === null || value === '') return [];
  if (typeof value !== 'string') throw new Error('تاریخ فیلتر رکوردهای آخر معتبر نیست.');
  const latin = digits(value).replace(/-/g, '/');
  if (!/^\d{4}\/\d{1,2}\/\d{1,2}$/.test(latin)) {
    throw new Error('تاریخ فیلتر رکوردهای آخر معتبر نیست.');
  }
  const parts = latin.split('/');
  const normalized = [parts[0].padStart(4, '0'), parts[1].padStart(2, '0'), parts[2].padStart(2, '0')].join('/');
  const persian = normalized.replace(/\d/g, digit => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)]);
  return [...new Set([normalized, persian, normalized.replace(/\//g, '-'), persian.replace(/\//g, '-')])];
}

function appendRecentFilters(where, params, options = {}) {
  if (options.fileNumber !== undefined && options.fileNumber !== null) {
    const fileNumber = intOrNull(options.fileNumber);
    if (!Number.isSafeInteger(fileNumber) || fileNumber <= 0) throw new Error('شماره پرونده فیلتر رکوردهای آخر معتبر نیست.');
    where.push('patient_file_number = ?');
    params.push(fileNumber);
  }
  const dates = jalaliDateVariants(options.dateJalali);
  if (dates.length) {
    where.push('date_jalali IN (' + dates.map(() => '?').join(', ') + ')');
    params.push(...dates);
  }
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


function parsePatientChanges(value) {
  let data = value;
  if (typeof value === 'string') {
    try { data = JSON.parse(value); } catch { throw new Error('ساختار تغییرات محدود پرونده‌های بیمار معتبر نیست.'); }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      !Array.isArray(data.upsert) || data.upsert.length > 200 ||
      Object.keys(data).some(key => key !== 'upsert')) {
    throw new Error('ساختار تغییرات محدود پرونده‌های بیمار معتبر نیست.');
  }
  const ids = new Set();
  for (const record of data.upsert) {
    if (!record || typeof record !== 'object' || Array.isArray(record) ||
        typeof record.id !== 'string' || !record.id.trim() || record.id.length > 128 ||
        ids.has(record.id) || !Number.isSafeInteger(record.fileNumber) || record.fileNumber <= 0) {
      throw new Error('شناسه یا شماره پرونده در تغییرات محدود بیماران معتبر یا یکتا نیست.');
    }
    ids.add(record.id);
  }
  if (!data.upsert.length) throw new Error('تغییر معتبری برای ذخیره پرونده بیمار ارسال نشده است.');
  return { upsert: data.upsert };
}

function parseExpenseChanges(value) {
  let data = value;
  if (typeof value === 'string') {
    try { data = JSON.parse(value); } catch { throw new Error('ساختار تغییرات محدود هزینه‌ها معتبر نیست.'); }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      !Array.isArray(data.upsert) || data.upsert.length < 1 || data.upsert.length > 200 ||
      Object.keys(data).some(key => key !== 'upsert')) {
    throw new Error('ساختار تغییرات محدود هزینه‌ها معتبر نیست.');
  }
  const ids = new Set();
  for (const record of data.upsert) {
    if (!record || typeof record !== 'object' || Array.isArray(record) ||
        typeof record.id !== 'string' || !record.id.trim() || record.id.length > 128 || ids.has(record.id)) {
      throw new Error('شناسه هزینه در تغییرات محدود معتبر یا یکتا نیست.');
    }
    ids.add(record.id);
  }
  return { upsert: data.upsert };
}

function parseInsuranceReceiptChanges(value) {
  let data = value;
  if (typeof value === 'string') {
    try { data = JSON.parse(value); } catch { throw new Error('ساختار تغییرات رسیدهای بیمه معتبر نیست.'); }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      !Array.isArray(data.upsert) || data.upsert.length < 1 || data.upsert.length > 200 ||
      Object.keys(data).some(key => key !== 'upsert')) {
    throw new Error('ساختار تغییرات رسیدهای بیمه معتبر نیست.');
  }
  const ids = new Set();
  for (const record of data.upsert) {
    if (!record || typeof record !== 'object' || Array.isArray(record) ||
        typeof record.id !== 'string' || !record.id.trim() || record.id.length > 128 || ids.has(record.id)) {
      throw new Error('شناسه رسید وصول بیمه معتبر یا یکتا نیست.');
    }
    ids.add(record.id);
  }
  return { upsert: data.upsert };
}

function parseActivityChanges(value) {
  let data = value;
  if (typeof value === 'string') {
    try { data = JSON.parse(value); } catch { throw new Error('ساختار تغییرات محدود درمان و پرداخت معتبر نیست.'); }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('ساختار تغییرات محدود درمان و پرداخت معتبر نیست.');
  }
  const result = {};
  for (const [key, patch] of Object.entries(data)) {
    if (!['appointments', 'treatments', 'payments'].includes(key) || !patch || typeof patch !== 'object' || Array.isArray(patch) ||
        !Array.isArray(patch.upsert) || !Array.isArray(patch.deleteIds) ||
        patch.upsert.length > 500 || patch.deleteIds.length > 500 ||
        (!patch.upsert.length && !patch.deleteIds.length) ||
        Object.keys(patch).some(field => field !== 'upsert' && field !== 'deleteIds') ||
        (key === 'appointments' && patch.deleteIds.length > 0)) {
      throw new Error('فهرست تغییرات محدود درمان یا پرداخت معتبر نیست.');
    }
    const upsertIds = new Set();
    for (const record of patch.upsert) {
      if (!record || typeof record !== 'object' || Array.isArray(record) ||
          typeof record.id !== 'string' || !record.id.trim() || record.id.length > 128 ||
          upsertIds.has(record.id)) {
        throw new Error('شناسه رکورد ارسالی درمان یا پرداخت معتبر یا یکتا نیست.');
      }
      upsertIds.add(record.id);
    }
    const deleteIds = new Set();
    for (const id of patch.deleteIds) {
      if (typeof id !== 'string' || !id.trim() || id.length > 128 ||
          deleteIds.has(id) || upsertIds.has(id)) {
        throw new Error('شناسه حذف درمان یا پرداخت معتبر نیست یا هم‌زمان ویرایش شده است.');
      }
      deleteIds.add(id);
    }
    result[key] = { upsert: patch.upsert, deleteIds: [...deleteIds] };
  }
  if (!Object.keys(result).length) throw new Error('هیچ تغییر معتبری برای ثبت ارسال نشده است.');
  return result;
}

function parseInventoryTransactionChanges(value) {
  let data = value;
  if (typeof value === 'string') {
    try { data = JSON.parse(value); } catch { throw new Error('ساختار تغییرات افزایشی گردش انبار معتبر نیست.'); }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      !Array.isArray(data.upsert) || data.upsert.length < 1 || data.upsert.length > 200 ||
      Object.keys(data).some(key => key !== 'upsert')) throw new Error('ساختار تغییرات افزایشی گردش انبار معتبر نیست.');
  const ids = new Set();
  for (const record of data.upsert) {
    if (!record || typeof record !== 'object' || Array.isArray(record) ||
        typeof record.id !== 'string' || !record.id.trim() || record.id.length > 128 || ids.has(record.id)) {
      throw new Error('شناسه گردش انبار معتبر یا یکتا نیست.');
    }
    ids.add(record.id);
  }
  return { upsert: data.upsert };
}

function parseAuditChanges(value) {
  let data = value;
  if (typeof value === 'string') {
    try { data = JSON.parse(value); } catch { throw new Error('ساختار تغییرات افزایشی گزارش ممیزی معتبر نیست.'); }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      !Array.isArray(data.upsert) || data.upsert.length < 1 || data.upsert.length > 5000 ||
      Object.keys(data).some(key => key !== 'upsert')) throw new Error('ساختار تغییرات افزایشی گزارش ممیزی معتبر نیست.');
  const ids = new Set();
  for (const record of data.upsert) {
    if (!record || typeof record !== 'object' || Array.isArray(record) ||
        typeof record.id !== 'string' || !record.id.trim() || record.id.length > 128 || ids.has(record.id)) {
      throw new Error('شناسه رویداد ممیزی معتبر یا یکتا نیست.');
    }
    ids.add(record.id);
  }
  return { upsert: data.upsert };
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

function applySchemaV5(db) {
  // Dedicated indexes keep the recent-activity queries bounded as clinic history grows.
  db.exec([
    'CREATE INDEX IF NOT EXISTS idx_treatments_recent_ordinal ON treatments(ordinal)',
    'CREATE INDEX IF NOT EXISTS idx_treatments_date_recent ON treatments(date_jalali, ordinal)',
    'CREATE INDEX IF NOT EXISTS idx_treatments_patient_recent ON treatments(patient_file_number, ordinal)',
    'CREATE INDEX IF NOT EXISTS idx_payments_recent_ordinal ON payments(ordinal)',
    'CREATE INDEX IF NOT EXISTS idx_payments_date_recent ON payments(date_jalali, ordinal)',
    'CREATE INDEX IF NOT EXISTS idx_payments_patient_recent ON payments(patient_file_number, ordinal)',
  ].join(';'));
}


function applySchemaV6(db) {
  // Index the lookup paths used by patient history, claim printing, and payroll
  // so each view can query only its own records instead of hydrating clinic-wide ledgers.
  db.exec([
    'CREATE INDEX IF NOT EXISTS idx_claims_treatment ON claims(treatment_id)',
    "CREATE INDEX IF NOT EXISTS idx_treatments_doctor_date ON treatments(json_extract(payload_json, '$.doctorId'), date_jalali, ordinal)",
    "CREATE INDEX IF NOT EXISTS idx_payments_discount_employee_date ON payments(date_jalali, json_extract(payload_json, '$.discountEmployeeId'), ordinal)",
    "CREATE INDEX IF NOT EXISTS idx_payments_discount_doctor_date ON payments(date_jalali, json_extract(payload_json, '$.discountDoctorId'), ordinal)",
  ].join(';'));
}


function applySchemaV7(db) {
  db.exec("CREATE INDEX IF NOT EXISTS idx_payments_installment_receipts ON payments(json_extract(payload_json, '$.installmentPaymentKind'), json_extract(payload_json, '$.installmentPlanId'), json_extract(payload_json, '$.installmentId'), ordinal)");
}

function applySchemaV8(db) {
  db.exec("CREATE INDEX IF NOT EXISTS idx_treatments_tariff_lookup ON treatments(json_extract(payload_json, '$.performedTariffId'), json_extract(payload_json, '$.serviceCode'), json_extract(payload_json, '$.tariffVersion'), json_extract(payload_json, '$.insurerId'))");
}

function applySchemaV9(db) {
  db.exec([
    "CREATE INDEX IF NOT EXISTS idx_claims_patient_insurer_referral ON claims(patient_file_number, insurer_id, json_extract(payload_json, '$.referralLetterId'), ordinal)",
    "CREATE INDEX IF NOT EXISTS idx_claims_patient_insurer_letter_fallback ON claims(patient_file_number, insurer_id, json_extract(payload_json, '$.letterOfIntroNumber'), json_extract(payload_json, '$.letterOfIntroDateJalali'), ordinal)",
    "CREATE INDEX IF NOT EXISTS idx_payments_receipt_number ON payments(receipt_number)",
  ].join(';'));
}

function applySchemaV10(db) {
  // Dashboard aggregates must read only indexed date ranges and one balance aggregate.
  db.exec([
    "CREATE INDEX IF NOT EXISTS idx_insurance_receipts_date ON insurance_receipts(json_extract(payload_json, '$.dateJalali'))",
    "CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(date_jalali)",
    "CREATE INDEX IF NOT EXISTS idx_patients_active_balance ON patients(json_extract(payload_json, '$.isActive'), CAST(json_extract(payload_json, '$.balance') AS INTEGER))",
  ].join(';'));
}

function applySchemaV11(db) {
  // Patient dental charts need only the small distinct set of treated tooth numbers.
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_treatments_patient_tooth ON treatments(patient_file_number, CAST(json_extract(payload_json, '$.toothNumber') AS INTEGER))"
  );
}

function applySchemaV12(db) {
  // Restricted treatment-history views are scoped to one patient and the current work date.
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_treatments_patient_date_tooth ON treatments(patient_file_number, date_jalali, CAST(json_extract(payload_json, '$.toothNumber') AS INTEGER))"
  );
}

function applySchemaV13(db) {
  // Employee payroll discount summaries group one month by employee directly in SQLite.
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_payments_employee_discount_month ON payments(json_extract(payload_json, '$.discountCategory'), date_jalali, json_extract(payload_json, '$.discountEmployeeId'))"
  );
}

function applySchemaV14(db) {
  db.exec('CREATE INDEX IF NOT EXISTS idx_appointments_date ON appointments(date_jalali)');
}

function applySchemaV15(db) {
  // Monthly doctor payroll aggregates filter insurer receipts by doctor and Jalali date.
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_insurance_receipts_doctor_date ON insurance_receipts(json_extract(payload_json, '$.doctorId'), json_extract(payload_json, '$.dateJalali'))"
  );
}

function applySchemaV16(db) {
  // Denormalized normalized keys allow bounded indexed directory search without rewriting patient payloads.
  db.exec([
    'ALTER TABLE patients ADD COLUMN first_name_search TEXT',
    'ALTER TABLE patients ADD COLUMN last_name_search TEXT',
    'ALTER TABLE patients ADD COLUMN full_name_search TEXT',
    'ALTER TABLE patients ADD COLUMN mobile_search TEXT',
    'ALTER TABLE patients ADD COLUMN phone_search TEXT',
  ].join(';'));
  const selectBatch = db.prepare(
    'SELECT rowid AS row_id, record_id, payload_json FROM patients WHERE rowid > ? ORDER BY rowid ASC LIMIT 500'
  );
  const update = db.prepare(
    'UPDATE patients SET first_name_search = ?, last_name_search = ?, full_name_search = ?, mobile_search = ?, phone_search = ? WHERE record_id = ?'
  );
  // Do not write through an active SELECT cursor on the same table. Keyset batches
  // keep the migration bounded in memory and avoid SQLITE_BUSY on better-sqlite3.
  let lastRowId = 0;
  while (true) {
    const rows = selectBatch.all(lastRowId);
    if (!rows.length) break;
    for (const row of rows) {
      const patient = JSON.parse(row.payload_json);
      update.run(
        normalizePatientSearchText(patient.firstName),
        normalizePatientSearchText(patient.lastName),
        normalizePatientSearchText(String(patient.firstName || '') + ' ' + String(patient.lastName || '')),
        normalizePatientPhone(patient.mobile),
        normalizePatientPhone(patient.phone),
        row.record_id,
      );
    }
    lastRowId = rows[rows.length - 1].row_id;
  }
  db.exec([
    'CREATE INDEX IF NOT EXISTS idx_patients_first_name_search ON patients(first_name_search, ordinal)',
    'CREATE INDEX IF NOT EXISTS idx_patients_last_name_search ON patients(last_name_search, ordinal)',
    'CREATE INDEX IF NOT EXISTS idx_patients_full_name_search ON patients(full_name_search, ordinal)',
    'CREATE INDEX IF NOT EXISTS idx_patients_mobile_search ON patients(mobile_search, ordinal)',
    'CREATE INDEX IF NOT EXISTS idx_patients_phone_search ON patients(phone_search, ordinal)',
  ].join(';'));
}

function applySchemaV17(db) {
  // Patient debt reports only need rows with a positive integer Rial balance.
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_patients_positive_balance ON patients(CAST(json_extract(payload_json, '$.balance') AS INTEGER), ordinal) WHERE CAST(json_extract(payload_json, '$.balance') AS INTEGER) > 0"
  );
}

function applySchemaV18(db) {
  db.exec([
    "CREATE TABLE IF NOT EXISTS patient_referrals(referral_id TEXT PRIMARY KEY, patient_record_id TEXT NOT NULL, insurer_id TEXT NOT NULL, ordinal INTEGER NOT NULL, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)), FOREIGN KEY(patient_record_id) REFERENCES patients(record_id) ON DELETE CASCADE)",
    'CREATE INDEX IF NOT EXISTS idx_patient_referrals_insurer_patient ON patient_referrals(insurer_id, patient_record_id, ordinal)',
    'CREATE INDEX IF NOT EXISTS idx_patient_referrals_patient ON patient_referrals(patient_record_id, ordinal)',
  ].join(';'));
  const selectBatch = db.prepare(
    'SELECT rowid AS row_id, record_id, payload_json FROM patients WHERE rowid > ? ORDER BY rowid ASC LIMIT 500'
  );
  const insert = db.prepare(
    'INSERT OR IGNORE INTO patient_referrals(referral_id, patient_record_id, insurer_id, ordinal, payload_json) VALUES (?, ?, ?, ?, ?)'
  );
  let lastRowId = 0;
  while (true) {
    const rows = selectBatch.all(lastRowId);
    if (!rows.length) break;
    for (const row of rows) {
      const patient = JSON.parse(row.payload_json);
      const letters = Array.isArray(patient.referralLetters) ? patient.referralLetters : [];
      letters.forEach((letter, ordinal) => {
        if (!letter || typeof letter !== 'object' || Array.isArray(letter) ||
            typeof letter.id !== 'string' || !letter.id.trim() ||
            typeof letter.insurerId !== 'string' || !letter.insurerId.trim()) return;
        insert.run(letter.id, row.record_id, letter.insurerId, ordinal, JSON.stringify(letter));
      });
    }
    lastRowId = rows[rows.length - 1].row_id;
  }
}

function applySchemaV19(db) {
  const organization = "TRIM(COALESCE(json_extract(payload_json, '$.organizationName'), ''))";
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_patients_organization_name ON patients(" + organization + ") WHERE " + organization + " <> ''"
  );
}

function applySchemaV20(db) {
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_appointments_doctor_date_time ON appointments(doctor_id, date_jalali, time, ordinal)'
  );
}

function applySchemaV21(db) {
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_insurance_receipts_claim_date ON insurance_receipts(claim_id, json_extract(payload_json, '$.dateJalali'))"
  );
}

function applySchemaV22(db) {
  db.exec('CREATE INDEX IF NOT EXISTS idx_audit_ordinal ON audit(ordinal ASC)');
}

function applySchemaV23(db) {
  db.exec([
    'CREATE TABLE IF NOT EXISTS collection_counters(collection TEXT PRIMARY KEY, record_count INTEGER NOT NULL CHECK(record_count >= 0))',
    "INSERT OR IGNORE INTO collection_counters(collection, record_count) VALUES ('audit', (SELECT COUNT(*) FROM audit))",
  ].join(';'));
}

function applySchemaV24(db) {
  // Keep directory and append-only ledger reads in ordinal order without a full-table sort.
  db.exec([
    'CREATE INDEX IF NOT EXISTS idx_patients_ordinal ON patients(ordinal ASC)',
    'CREATE INDEX IF NOT EXISTS idx_claims_ordinal ON claims(ordinal ASC)',
    'CREATE INDEX IF NOT EXISTS idx_installment_plans_ordinal ON installment_plans(ordinal ASC)',
    'CREATE INDEX IF NOT EXISTS idx_inventory_tx_ordinal ON inventory_tx(ordinal ASC)',
    'CREATE INDEX IF NOT EXISTS idx_expenses_ordinal ON expenses(ordinal ASC)',
  ].join(';'));
}

function applySchemaV25(db) {
  db.exec([
    'CREATE INDEX IF NOT EXISTS idx_inventory_tx_type_ordinal ON inventory_tx(type, ordinal ASC)',
    "INSERT OR IGNORE INTO collection_counters(collection, record_count) VALUES ('inventory_tx', (SELECT COUNT(*) FROM inventory_tx))",
  ].join(';'));
}

function applySchemaV26(db) {
  // Insurance receipt dates live in immutable JSON payloads; index the expression
  // used by bounded date filters and daily/range summaries.
  db.exec("CREATE INDEX IF NOT EXISTS idx_insurance_receipts_date ON insurance_receipts(json_extract(payload_json, '$.dateJalali'))");
}

const MIGRATIONS = Object.freeze([
  { version: 1, up: applySchemaV1 },
  { version: 2, up: applySchemaV2 },
  { version: 3, up: applySchemaV3 },
  { version: 4, up: applySchemaV4 },
  { version: 5, up: applySchemaV5 },
  { version: 6, up: applySchemaV6 },
  { version: 7, up: applySchemaV7 },
  { version: 8, up: applySchemaV8 },
  { version: 9, up: applySchemaV9 },
  { version: 10, up: applySchemaV10 },
  { version: 11, up: applySchemaV11 },
  { version: 12, up: applySchemaV12 },
  { version: 13, up: applySchemaV13 },
  { version: 14, up: applySchemaV14 },
  { version: 15, up: applySchemaV15 },
  { version: 16, up: applySchemaV16 },
  { version: 17, up: applySchemaV17 },
  { version: 18, up: applySchemaV18 },
  { version: 19, up: applySchemaV19 },
  { version: 20, up: applySchemaV20 },
  { version: 21, up: applySchemaV21 },
  { version: 22, up: applySchemaV22 },
  { version: 23, up: applySchemaV23 },
  { version: 24, up: applySchemaV24 },
  { version: 25, up: applySchemaV25 },
  { version: 26, up: applySchemaV26 },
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
  users: 'INSERT INTO users VALUES (?, ?, ?, ?, ?, ?)',
  patients: 'INSERT INTO patients(record_id, ordinal, file_number, national_id, first_name_search, last_name_search, full_name_search, mobile_search, phone_search, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  appointments: 'INSERT INTO appointments VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  treatments: 'INSERT INTO treatments VALUES (?, ?, ?, ?, ?, ?)',
  payments: 'INSERT INTO payments VALUES (?, ?, ?, ?, ?, ?)',
  installment_plans: 'INSERT INTO installment_plans VALUES (?, ?, ?, ?, ?)',
  insurers: 'INSERT INTO insurers VALUES (?, ?, ?, ?)',
  tariffs: 'INSERT INTO tariffs VALUES (?, ?, ?, ?, ?, ?)',
  claims: 'INSERT INTO claims VALUES (?, ?, ?, ?, ?, ?, ?)',
  insurance_receipts: 'INSERT INTO insurance_receipts VALUES (?, ?, ?, ?, ?, ?, ?)',
  expenses: 'INSERT INTO expenses VALUES (?, ?, ?, ?, ?)',
  staff: 'INSERT INTO staff VALUES (?, ?, ?, ?, ?, ?)',
  shifts: 'INSERT INTO shifts VALUES (?, ?, ?, ?, ?)',
  doctor_commission_payments: 'INSERT INTO doctor_commission_payments VALUES (?, ?, ?, ?, ?)',
  doctor_payroll_payments: 'INSERT INTO doctor_payroll_payments VALUES (?, ?, ?, ?, ?)',
  inventory: 'INSERT INTO inventory VALUES (?, ?, ?, ?, ?)',
  inventory_tx: 'INSERT INTO inventory_tx VALUES (?, ?, ?, ?, ?, ?)',
  options: 'INSERT INTO options VALUES (?, ?, ?, ?, ?)',
  features: 'INSERT INTO features VALUES (?, ?, ?, ?, ?)',
  audit: 'INSERT INTO audit VALUES (?, ?, ?, ?, ?, ?, ?)',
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

  queryAuditLogs(options = {}) {
    const limit = options.limit === undefined ? 100 : options.limit;
    const cursor = options.cursor === undefined || options.cursor === null ? null : options.cursor;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw new Error('تعداد رویدادهای هر صفحه باید عدد صحیحی بین ۱ تا ۲۰۰ باشد.');
    if (cursor !== null && !Number.isSafeInteger(cursor)) throw new Error('نشانگر صفحه‌بندی گزارش ممیزی معتبر نیست.');
    const rows = cursor === null
      ? this.db.prepare('SELECT ordinal, payload_json FROM audit ORDER BY ordinal ASC LIMIT ?').all(limit + 1)
      : this.db.prepare('SELECT ordinal, payload_json FROM audit WHERE ordinal > ? ORDER BY ordinal ASC LIMIT ?').all(cursor, limit + 1);
    const hasMore = rows.length > limit;
    const pageRows = rows.slice(0, limit);
    const counter = this.db.prepare("SELECT record_count AS value FROM collection_counters WHERE collection = 'audit'").get();
    if (!counter || !Number.isSafeInteger(counter.value) || counter.value < 0) {
      throw new Error('شمارنده تاریخچه ممیزی معتبر نیست؛ برای جلوگیری از نمایش ناقص سابقه، صفحه‌بندی متوقف شد.');
    }
    const total = counter.value;
    return { rows: pageRows.map(row => JSON.parse(row.payload_json)), total,
      nextCursor: pageRows.length ? pageRows[pageRows.length - 1].ordinal : null, hasMore };
  }

  getRecentAuditLogs(limit = 200) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new Error('تعداد رویدادهای اخیر ممیزی باید بین ۱ تا ۵۰۰ باشد.');
    return this.queryAuditLogs({ limit }).rows;
  }

  getItem(key) {
    if (!STORAGE_KEYS.has(key)) throw new Error('کلید ذخیره‌سازی معتبر نیست.');
    if (SETTINGS.has(key)) {
      const row = this.db.prepare('SELECT payload_json FROM clinic_settings WHERE setting_key = ?').get(key);
      return row ? row.payload_json : null;
    }
    if (!this.db.prepare('SELECT 1 FROM collection_state WHERE collection = ?').get(key)) return null;
    const rows = this.db.prepare('SELECT payload_json FROM ' + COLLECTIONS[key].table + ' ORDER BY ordinal').all();
    return JSON.stringify(rows.map(row => JSON.parse(row.payload_json)));
  }

  getRecentTreatments(options = {}) {
    const limit = recentLimit(options.limit);
    const where = [];
    const params = [];
    appendRecentFilters(where, params, options);
    if (options.excludeHidden === true) {
      where.push("COALESCE(json_extract(payload_json, '$.isHiddenFromReception'), 0) <> 1");
    }
    if (options.excludeInsuranceOnly === true) {
      where.push("COALESCE(json_extract(payload_json, '$.isInsuranceOnly'), 0) <> 1");
    }
    if (options.excludeInsuranceClaim === true) {
      where.push("COALESCE(json_extract(payload_json, '$.serviceRole'), '') <> 'insurance_claim'");
    }
    const sql = 'SELECT payload_json FROM treatments' +
      (where.length ? ' WHERE ' + where.join(' AND ') : '') +
      ' ORDER BY ordinal ASC LIMIT ?';
    return this.db.prepare(sql).all(...params, limit).map(row => JSON.parse(row.payload_json));
  }

  getRecentPayments(options = {}) {
    const limit = recentLimit(options.limit);
    const where = [];
    const params = [];
    appendRecentFilters(where, params, options);
    if (typeof options.installmentPlanId === 'string' && options.installmentPlanId) {
      where.push("json_extract(payload_json, '$.installmentPlanId') = ?");
      params.push(options.installmentPlanId);
    }
    if (typeof options.installmentId === 'string' && options.installmentId) {
      where.push("json_extract(payload_json, '$.installmentId') = ?");
      params.push(options.installmentId);
    }
    const sql = 'SELECT payload_json FROM payments' +
      (where.length ? ' WHERE ' + where.join(' AND ') : '') +
      ' ORDER BY ordinal ASC LIMIT ?';
    return this.db.prepare(sql).all(...params, limit).map(row => JSON.parse(row.payload_json));
  }



  getRecentAppointments(limit = 200) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
      throw new Error('تعداد نوبت‌های cache شده معتبر نیست.');
    }
    return this.db.prepare(
      "SELECT payload_json FROM appointments WHERE COALESCE(json_extract(payload_json, '$.isDeleted'), 0) <> 1 " +
      'ORDER BY date_jalali DESC, time DESC, ordinal DESC LIMIT ?'
    ).all(limit).map(row => JSON.parse(row.payload_json));
  }

  getAppointmentsForDoctorDate(dateJalali, doctorId) {
    if (typeof doctorId !== 'string' || !doctorId.trim() || doctorId.length > 128) {
      throw new Error('شناسه پزشک برای بررسی تداخل نوبت معتبر نیست.');
    }
    const variants = jalaliDateVariants(dateJalali);
    if (!variants.length) throw new Error('تاریخ بررسی تداخل نوبت معتبر نیست.');
    return this.db.prepare(
      "SELECT payload_json FROM appointments WHERE doctor_id = ? AND date_jalali IN (" +
      variants.map(() => '?').join(', ') + ") " +
      "AND COALESCE(json_extract(payload_json, '$.isDeleted'), 0) <> 1 " +
      "ORDER BY time ASC, ordinal ASC"
    ).all(doctorId, ...variants).map(row => JSON.parse(row.payload_json));
  }

  getAppointmentsByFilter(options = {}) {
    const { limit, offset } = activityPage(options);
    if (typeof options.dateStart !== 'string' || typeof options.dateEnd !== 'string') {
      throw new Error('تاریخ شروع و پایان فهرست نوبت‌ها باید مشخص باشند.');
    }
    const starts = jalaliDateVariants(options.dateStart);
    const ends = jalaliDateVariants(options.dateEnd);
    if (!starts.length || starts.length !== ends.length) throw new Error('بازه تاریخ نوبت‌ها معتبر نیست.');
    const where = [
      '(' + starts.map(() => '(date_jalali >= ? AND date_jalali <= ?)').join(' OR ') + ')',
      "COALESCE(json_extract(payload_json, '$.isDeleted'), 0) <> 1",
    ];
    const params = starts.flatMap((value, index) => [value, ends[index]]);
    if (options.fileNumber !== undefined && options.fileNumber !== null) {
      const fileNumber = intOrNull(options.fileNumber);
      if (!Number.isSafeInteger(fileNumber) || fileNumber <= 0) throw new Error('شماره پرونده برای فیلتر نوبت معتبر نیست.');
      where.push('patient_file_number = ?');
      params.push(fileNumber);
    }
    if (options.doctorId !== undefined && options.doctorId !== null && options.doctorId !== '') {
      if (typeof options.doctorId !== 'string' || options.doctorId.length > 128) throw new Error('شناسه پزشک برای فیلتر نوبت معتبر نیست.');
      where.push('doctor_id = ?');
      params.push(options.doctorId);
    }
    if (options.excludeNonActionable === true) {
      where.push("json_extract(payload_json, '$.status') NOT IN ('cancelled', 'done')");
    }
    const clause = ' WHERE ' + where.join(' AND ');
    const total = this.db.prepare('SELECT COUNT(*) AS total FROM appointments' + clause).get(...params).total;
    const rows = this.db.prepare('SELECT payload_json FROM appointments' + clause + ' ORDER BY date_jalali ASC, time ASC, ordinal ASC LIMIT ? OFFSET ?')
      .all(...params, limit, offset).map(row => JSON.parse(row.payload_json));
    return { rows, total, hasMore: offset + rows.length < total };
  }

  getAppointmentCountsByDate(dateStart, dateEnd) {
    if (typeof dateStart !== 'string' || typeof dateEnd !== 'string') {
      throw new Error('تاریخ شروع و پایان شمارش نوبت‌ها باید مشخص باشند.');
    }
    const starts = jalaliDateVariants(dateStart);
    const ends = jalaliDateVariants(dateEnd);
    if (!starts.length || starts.length !== ends.length) throw new Error('بازه شمارش نوبت‌ها معتبر نیست.');
    const where = [
      '(' + starts.map(() => '(date_jalali >= ? AND date_jalali <= ?)').join(' OR ') + ')',
      "COALESCE(json_extract(payload_json, '$.isDeleted'), 0) <> 1",
      "COALESCE(json_extract(payload_json, '$.status'), '') <> 'cancelled'",
    ];
    const rows = this.db.prepare(
      'SELECT date_jalali, COUNT(*) AS record_count FROM appointments WHERE ' +
      where.join(' AND ') + ' GROUP BY date_jalali'
    ).all(...starts.flatMap((value, index) => [value, ends[index]]));
    const grouped = new Map();
    for (const row of rows) {
      const key = typeof row.date_jalali === 'string' ? digits(row.date_jalali).replace(/-/g, '/') : '';
      if (!/^\d{4}\/\d{2}\/\d{2}$/.test(key) ||
          !Number.isSafeInteger(row.record_count) || row.record_count < 0) {
        throw new Error('شمارش نوبت‌های تقویم معتبر نیست.');
      }
      const next = (grouped.get(key) || 0) + row.record_count;
      if (!Number.isSafeInteger(next)) throw new Error('شمارش نوبت‌های تقویم از محدوده امن خارج شده است.');
      grouped.set(key, next);
    }
    return [...grouped.entries()]
      .sort((left, right) => left[0].localeCompare(right[0]))
      .map(([dateJalali, count]) => ({ dateJalali, count }));
  }

  queryInventoryTransactions(options = {}) {
    const limit = options.limit === undefined ? 100 : options.limit;
    const cursor = options.cursor === undefined || options.cursor === null ? null : options.cursor;
    const query = typeof options.query === 'string' ? options.query.trim() : '';
    const type = options.type === undefined ? 'all' : options.type;
    const sort = options.sort === undefined ? 'newest' : options.sort;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200 ||
        (cursor !== null && !Number.isSafeInteger(cursor)) || query.length > 128 ||
        !['all', 'in', 'out'].includes(type) || !['newest', 'oldest'].includes(sort)) {
      throw new Error('فیلتر یا صفحه‌بندی گردش‌های انبار معتبر نیست.');
    }
    const where = [], params = [];
    if (type !== 'all') { where.push('type = ?'); params.push(type); }
    if (query) {
      where.push("(json_extract(payload_json, '$.itemName') LIKE ? OR " +
        "json_extract(payload_json, '$.description') LIKE ? OR " +
        "json_extract(payload_json, '$.createdBy') LIKE ?)");
      const pattern = '%' + query + '%';
      params.push(pattern, pattern, pattern);
    }
    if (cursor !== null) { where.push(sort === 'newest' ? 'ordinal > ?' : 'ordinal < ?'); params.push(cursor); }
    const clause = where.length ? ' WHERE ' + where.join(' AND ') : '';
    const direction = sort === 'newest' ? 'ASC' : 'DESC';
    const rows = this.db.prepare('SELECT ordinal, payload_json FROM inventory_tx' + clause +
      ' ORDER BY ordinal ' + direction + ' LIMIT ?').all(...params, limit + 1);
    const hasMore = rows.length > limit;
    const pageRows = rows.slice(0, limit);
    let total;
    if (type === 'all' && !query) {
      const counter = this.db.prepare("SELECT record_count AS value FROM collection_counters WHERE collection = 'inventory_tx'").get();
      if (!counter || !Number.isSafeInteger(counter.value) || counter.value < 0) {
        throw new Error('شمارنده تاریخچه گردش انبار معتبر نیست؛ برای جلوگیری از نمایش ناقص سوابق، صفحه‌بندی متوقف شد.');
      }
      total = counter.value;
    } else {
      const filters = [], filterParams = [];
      if (type !== 'all') { filters.push('type = ?'); filterParams.push(type); }
      if (query) {
        filters.push("(json_extract(payload_json, '$.itemName') LIKE ? OR " +
          "json_extract(payload_json, '$.description') LIKE ? OR " +
          "json_extract(payload_json, '$.createdBy') LIKE ?)");
        const pattern = '%' + query + '%';
        filterParams.push(pattern, pattern, pattern);
      }
      total = this.db.prepare('SELECT COUNT(*) AS value FROM inventory_tx' +
        (filters.length ? ' WHERE ' + filters.join(' AND ') : '')).get(...filterParams).value;
    }
    if (!Number.isSafeInteger(total) || total < 0) throw new Error('تعداد گردش‌های انبار از محدوده عددی امن خارج است.');
    return { rows: pageRows.map(row => JSON.parse(row.payload_json)), total,
      nextCursor: pageRows.length ? pageRows[pageRows.length - 1].ordinal : null, hasMore };
  }

  getRecentInventoryTransactions(limit = 200) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new Error('تعداد گردش‌های اخیر انبار معتبر نیست.');
    return this.queryInventoryTransactions({ limit, sort: 'newest' }).rows;
  }

  getExpensesByFilter(options = {}) {
    const { limit, offset } = activityPage(options);
    const where = [];
    const params = [];
    if (options.dateStart !== undefined || options.dateEnd !== undefined) {
      if (typeof options.dateStart !== 'string' || typeof options.dateEnd !== 'string') {
        throw new Error('تاریخ شروع و پایان فهرست هزینه‌ها باید با هم مشخص باشند.');
      }
      const starts = jalaliDateVariants(options.dateStart);
      const ends = jalaliDateVariants(options.dateEnd);
      if (!starts.length || starts.length !== ends.length) throw new Error('بازه تاریخ هزینه‌ها معتبر نیست.');
      where.push('(' + starts.map(() => '(date_jalali >= ? AND date_jalali <= ?)').join(' OR ') + ')');
      params.push(...starts.flatMap((value, index) => [value, ends[index]]));
    }
    if (options.category !== undefined) {
      if (typeof options.category !== 'string' || !options.category.trim() || options.category.length > 120) {
        throw new Error('فیلتر سرفصل هزینه معتبر نیست.');
      }
      where.push("json_extract(payload_json, '$.category') = ?");
      params.push(options.category);
    }
    const clause = where.length ? ' WHERE ' + where.join(' AND ') : '';
    const direction = options.sort === 'desc' ? 'DESC' : 'ASC';
    const total = this.db.prepare('SELECT COUNT(*) AS total FROM expenses' + clause).get(...params).total;
    const rows = this.db.prepare(
      'SELECT payload_json FROM expenses' + clause +
      ' ORDER BY date_jalali ' + direction + ', ordinal ' + direction + ' LIMIT ? OFFSET ?'
    ).all(...params, limit, offset).map(row => JSON.parse(row.payload_json));
    return { rows, total, hasMore: offset + rows.length < total };
  }

  getExistingExpenseIds(ids) {
    if (!Array.isArray(ids) || ids.length > 500 ||
        ids.some(id => typeof id !== 'string' || !id.trim() || id.length > 128)) {
      throw new Error('فهرست شناسه‌های هزینه برای بررسی مهاجرت معتبر نیست.');
    }
    const uniqueIds = [...new Set(ids)];
    if (!uniqueIds.length) return [];
    const placeholders = uniqueIds.map(() => '?').join(', ');
    return this.db.prepare(
      'SELECT record_id FROM expenses WHERE record_id IN (' + placeholders + ') ORDER BY record_id ASC'
    ).all(...uniqueIds).map(row => row.record_id);
  }

  getRecentExpenses(limit = 200) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
      throw new Error('تعداد هزینه‌های cache شده معتبر نیست.');
    }
    return this.db.prepare(
      'SELECT payload_json FROM expenses ORDER BY date_jalali DESC, ordinal DESC LIMIT ?'
    ).all(limit).map(row => JSON.parse(row.payload_json));
  }

  getExpenseAccountingSummary() {
    const row = this.db.prepare(
      "SELECT COUNT(*) AS record_count, COALESCE(SUM(CAST(COALESCE(json_extract(payload_json, '$.amount'), 0) AS INTEGER)), 0) AS amount_total FROM expenses"
    ).get();
    if (!Number.isSafeInteger(row.record_count) || row.record_count < 0 ||
        !Number.isSafeInteger(row.amount_total) || row.amount_total < 0) {
      throw new Error('خلاصه هزینه‌های حسابداری از محدوده عددی امن خارج شده است.');
    }
    return { recordCount: row.record_count, totalAmount: row.amount_total };
  }

  getInsuranceReceiptsByFilter(options = {}) {
    const { limit, offset } = activityPage(options);
    const where = [];
    const params = [];
    if (options.dateStart !== undefined || options.dateEnd !== undefined) {
      if (typeof options.dateStart !== 'string' || typeof options.dateEnd !== 'string') {
        throw new Error('تاریخ شروع و پایان فهرست وصولی بیمه باید با هم مشخص باشند.');
      }
      const starts = jalaliDateVariants(options.dateStart);
      const ends = jalaliDateVariants(options.dateEnd);
      if (!starts.length || starts.length !== ends.length) throw new Error('بازه تاریخ وصولی بیمه معتبر نیست.');
      const dateExpression = "json_extract(payload_json, '$.dateJalali')";
      where.push('(' + starts.map(() => '(' + dateExpression + ' >= ? AND ' + dateExpression + ' <= ?)').join(' OR ') + ')');
      params.push(...starts.flatMap((value, index) => [value, ends[index]]));
    }
    for (const [key, column] of [['claimId', 'claim_id'], ['insurerId', 'insurer_id']]) {
      const value = options[key];
      if (value === undefined || value === null || value === '') continue;
      if (typeof value !== 'string' || !value.trim() || value.length > 128) {
        throw new Error('فیلتر فهرست وصولی بیمه معتبر نیست.');
      }
      where.push(column + ' = ?');
      params.push(value);
    }
    const clause = where.length ? ' WHERE ' + where.join(' AND ') : '';
    const direction = options.sort === 'desc' ? 'DESC' : 'ASC';
    const total = this.db.prepare('SELECT COUNT(*) AS total FROM insurance_receipts' + clause).get(...params).total;
    const rows = this.db.prepare(
      "SELECT payload_json FROM insurance_receipts" + clause +
      " ORDER BY json_extract(payload_json, '$.dateJalali') " + direction +
      ', ordinal ' + direction + ' LIMIT ? OFFSET ?'
    ).all(...params, limit, offset).map(row => JSON.parse(row.payload_json));
    return { rows, total, hasMore: offset + rows.length < total };
  }

  getInsuranceReceiptTotalByClaim(claimId) {
    if (typeof claimId !== 'string' || !claimId.trim() || claimId.length > 128) {
      throw new Error('شناسه مطالبه برای محاسبه وصول بیمه معتبر نیست.');
    }
    const row = this.db.prepare(
      "SELECT COALESCE(SUM(CAST(COALESCE(json_extract(payload_json, '$.amount'), 0) AS INTEGER)), 0) AS total " +
      'FROM insurance_receipts WHERE claim_id = ?'
    ).get(claimId);
    if (!Number.isSafeInteger(row.total) || row.total < 0) {
      throw new Error('مجموع وصول مطالبه بیمه از محدوده عددی امن خارج شده است.');
    }
    return row.total;
  }

  getInsuranceClaimAccountingSummary() {
    const totalRow = this.db.prepare(
      "SELECT COALESCE(SUM(CAST(COALESCE(json_extract(payload_json, '$.amount'), 0) AS INTEGER)), 0) AS total " +
      'FROM insurance_receipts'
    ).get();
    if (!Number.isSafeInteger(totalRow.total) || totalRow.total < 0) {
      throw new Error('مجموع وصول بیمه از محدوده عددی امن خارج شده است.');
    }
    const rows = this.db.prepare(
      "SELECT c.payload_json, COALESCE(r.received, 0) AS received " +
      "FROM claims AS c LEFT JOIN (" +
      " SELECT claim_id, SUM(CAST(COALESCE(json_extract(payload_json, '$.amount'), 0) AS INTEGER)) AS received " +
      " FROM insurance_receipts GROUP BY claim_id" +
      ") AS r ON r.claim_id = c.record_id ORDER BY c.ordinal ASC"
    ).all();
    let totalOutstanding = 0;
    let activeOutstanding = 0;
    let closedOutstanding = 0;
    const receiptTotalsByClaim = [];
    for (const row of rows) {
      const claim = JSON.parse(row.payload_json);
      const received = row.received;
      if (!Number.isSafeInteger(received) || received < 0) {
        throw new Error('مجموع وصول یک مطالبه بیمه از محدوده عددی امن خارج شده است.');
      }
      receiptTotalsByClaim.push({ claimId: claim.id, received });
      let outstanding = 0;
      if (claim.submissionStatus === 'submitted' &&
          Number.isSafeInteger(claim.acceptedAmount) && claim.acceptedAmount >= 0 &&
          Number.isSafeInteger(claim.rejectedAmount) && claim.rejectedAmount >= 0) {
        const rejectedReceivable = claim.managerDecision === 'transfer_to_patient' || claim.managerDecision === 'discount'
          ? 0 : claim.rejectedAmount;
        const due = claim.acceptedAmount + rejectedReceivable;
        if (!Number.isSafeInteger(due) || due < 0) {
          throw new Error('مانده مطالبه بیمه از محدوده عددی امن خارج شده است.');
        }
        outstanding = Math.max(0, due - received);
      }
      totalOutstanding += outstanding;
      if (claim.isClosed === true) closedOutstanding += outstanding;
      else activeOutstanding += outstanding;
      if (![totalOutstanding, activeOutstanding, closedOutstanding].every(Number.isSafeInteger)) {
        throw new Error('مجموع مطالبات بیمه از محدوده عددی امن خارج شده است.');
      }
    }
    return {
      totalReceived: totalRow.total,
      totalOutstanding,
      activeOutstanding,
      closedOutstanding,
      receiptTotalsByClaim,
    };
  }

  getInsuranceReceiptById(id) {
    if (typeof id !== 'string' || !id.trim() || id.length > 128) {
      throw new Error('شناسه رسید وصول بیمه معتبر نیست.');
    }
    const row = this.db.prepare('SELECT payload_json FROM insurance_receipts WHERE record_id = ?').get(id);
    return row ? JSON.parse(row.payload_json) : null;
  }

  getTreatmentsByFilter(options = {}) {
    const { limit, offset } = activityPage(options);
    const where = [], params = [];
    if (options.fileNumber !== undefined && options.fileNumber !== null) {
      const number = intOrNull(options.fileNumber);
      if (!Number.isSafeInteger(number) || number <= 0) throw new Error('شماره پرونده معتبر نیست.');
      where.push('patient_file_number = ?'); params.push(number);
    }
    if (options.dateStart !== undefined || options.dateEnd !== undefined) {
      if (typeof options.dateStart !== 'string' || typeof options.dateEnd !== 'string') throw new Error('تاریخ شروع و پایان گزارش درمان باید مشخص باشند.');
      const starts = jalaliDateVariants(options.dateStart), ends = jalaliDateVariants(options.dateEnd);
      where.push('(' + starts.map(() => '(date_jalali >= ? AND date_jalali <= ?)').join(' OR ') + ')');
      starts.forEach((start, index) => params.push(start, ends[index]));
    }
    if (options.doctorId) {
      if (typeof options.doctorId !== 'string' || options.doctorId.length > 128) throw new Error('شناسه پزشک معتبر نیست.');
      where.push("json_extract(payload_json, '$.doctorId') = ?"); params.push(options.doctorId);
    }
    if (options.excludeHidden) where.push("COALESCE(json_extract(payload_json, '$.isHiddenFromReception'), 0) <> 1");
    if (options.excludeInsuranceOnly) where.push("COALESCE(json_extract(payload_json, '$.isInsuranceOnly'), 0) <> 1");
    if (options.excludeInsuranceClaim) where.push("COALESCE(json_extract(payload_json, '$.serviceRole'), '') <> 'insurance_claim'");
    const clause = where.length ? ' WHERE ' + where.join(' AND ') : '';
    const total = this.db.prepare('SELECT COUNT(*) AS total FROM treatments' + clause).get(...params).total;
    const rows = this.db.prepare('SELECT payload_json FROM treatments' + clause + ' ORDER BY ordinal ASC LIMIT ? OFFSET ?')
      .all(...params, limit, offset).map(row => JSON.parse(row.payload_json));
    return { rows, total, hasMore: offset + rows.length < total };
  }

  getPaymentsByFilter(options = {}) {
    const { limit, offset } = activityPage(options);
    const where = [], params = [];
    if (options.fileNumber !== undefined && options.fileNumber !== null) {
      const number = intOrNull(options.fileNumber);
      if (!Number.isSafeInteger(number) || number <= 0) throw new Error('شماره پرونده معتبر نیست.');
      where.push('patient_file_number = ?'); params.push(number);
    }
    if (options.dateStart !== undefined || options.dateEnd !== undefined) {
      if (typeof options.dateStart !== 'string' || typeof options.dateEnd !== 'string') throw new Error('تاریخ شروع و پایان گزارش پرداخت باید مشخص باشند.');
      const starts = jalaliDateVariants(options.dateStart), ends = jalaliDateVariants(options.dateEnd);
      where.push('(' + starts.map(() => '(date_jalali >= ? AND date_jalali <= ?)').join(' OR ') + ')');
      starts.forEach((start, index) => params.push(start, ends[index]));
    }
    for (const [key, field] of [['discountEmployeeId', 'discountEmployeeId'], ['discountDoctorId', 'discountDoctorId'],
      ['discountCategory', 'discountCategory'], ['installmentPaymentKind', 'installmentPaymentKind'], ['installmentPlanId', 'installmentPlanId'], ['installmentId', 'installmentId']]) {
      const value = options[key];
      if (value === undefined || value === null || value === '') continue;
      if (typeof value !== 'string' || value.length > 128) throw new Error('فیلتر پرداخت معتبر نیست.');
      where.push("json_extract(payload_json, '$." + field + "') = ?"); params.push(value);
    }
    const clause = where.length ? ' WHERE ' + where.join(' AND ') : '';
    const total = this.db.prepare('SELECT COUNT(*) AS total FROM payments' + clause).get(...params).total;
    const rows = this.db.prepare('SELECT payload_json FROM payments' + clause + ' ORDER BY ordinal ASC LIMIT ? OFFSET ?')
      .all(...params, limit, offset).map(row => JSON.parse(row.payload_json));
    return { rows, total, hasMore: offset + rows.length < total };
  }

  getTreatmentsForPatient(fileNumber, options = {}) {
    const normalizedFileNumber = intOrNull(fileNumber);
    if (!Number.isSafeInteger(normalizedFileNumber) || normalizedFileNumber <= 0) {
      throw new Error('شماره پرونده برای دریافت سوابق درمان معتبر نیست.');
    }
    const { limit, offset } = activityPage(options);
    const where = ['patient_file_number = ?'];
    const params = [normalizedFileNumber];
    const dates = jalaliDateVariants(options.dateJalali);
    if (dates.length) {
      where.push('date_jalali IN (' + dates.map(() => '?').join(', ') + ')');
      params.push(...dates);
    }
    if (options.excludeHidden === true) where.push("COALESCE(json_extract(payload_json, '$.isHiddenFromReception'), 0) <> 1");
    if (options.excludeInsuranceOnly === true) where.push("COALESCE(json_extract(payload_json, '$.isInsuranceOnly'), 0) <> 1");
    if (options.excludeInsuranceClaim === true) where.push("COALESCE(json_extract(payload_json, '$.serviceRole'), '') <> 'insurance_claim'");
    const clause = ' WHERE ' + where.join(' AND ');
    const total = this.db.prepare('SELECT COUNT(*) AS total FROM treatments' + clause).get(...params).total;
    const rows = this.db.prepare('SELECT payload_json FROM treatments' + clause + ' ORDER BY ordinal ASC LIMIT ? OFFSET ?')
      .all(...params, limit, offset).map(row => JSON.parse(row.payload_json));
    return { rows, total, hasMore: offset + rows.length < total };
  }

  getPaymentsForPatient(fileNumber, options = {}) {
    const normalizedFileNumber = intOrNull(fileNumber);
    if (!Number.isSafeInteger(normalizedFileNumber) || normalizedFileNumber <= 0) {
      throw new Error('شماره پرونده برای دریافت سوابق پرداخت معتبر نیست.');
    }
    const { limit, offset } = activityPage(options);
    const where = ['patient_file_number = ?'];
    const params = [normalizedFileNumber];
    const dates = jalaliDateVariants(options.dateJalali);
    if (dates.length) {
      where.push('date_jalali IN (' + dates.map(() => '?').join(', ') + ')');
      params.push(...dates);
    }
    if (typeof options.installmentPlanId === 'string' && options.installmentPlanId) {
      where.push("json_extract(payload_json, '$.installmentPlanId') = ?");
      params.push(options.installmentPlanId);
    }
    if (typeof options.installmentId === 'string' && options.installmentId) {
      where.push("json_extract(payload_json, '$.installmentId') = ?");
      params.push(options.installmentId);
    }
    const clause = ' WHERE ' + where.join(' AND ');
    const total = this.db.prepare('SELECT COUNT(*) AS total FROM payments' + clause).get(...params).total;
    const rows = this.db.prepare('SELECT payload_json FROM payments' + clause + ' ORDER BY ordinal ASC LIMIT ? OFFSET ?')
      .all(...params, limit, offset).map(row => JSON.parse(row.payload_json));
    return { rows, total, hasMore: offset + rows.length < total };
  }

  getActivityPatientFileNumbers(key, dateJalali, options = {}) {
    if (!['treatments', 'payments'].includes(key)) throw new Error('نوع گردش پرونده برای جستجوی بیماران معتبر نیست.');
    const dates = jalaliDateVariants(dateJalali);
    if (!dates.length) throw new Error('تاریخ گردش پرونده برای جستجوی بیماران الزامی است.');
    const where = ['date_jalali IN (' + dates.map(() => '?').join(', ') + ')'];
    if (key === 'treatments') {
      if (options.excludeHidden === true) where.push("COALESCE(json_extract(payload_json, '$.isHiddenFromReception'), 0) <> 1");
      if (options.excludeInsuranceOnly === true) where.push("COALESCE(json_extract(payload_json, '$.isInsuranceOnly'), 0) <> 1");
      if (options.excludeInsuranceClaim === true) where.push("COALESCE(json_extract(payload_json, '$.serviceRole'), '') <> 'insurance_claim'");
    }
    return this.db.prepare(
      'SELECT DISTINCT patient_file_number FROM ' + COLLECTIONS[key].table +
      ' WHERE ' + where.join(' AND ') + ' ORDER BY patient_file_number'
    ).all(...dates).map(row => row.patient_file_number);
  }


  getClaimExpectedInsuranceAmounts() {
    return this.db.prepare(
      "SELECT c.record_id AS id, COALESCE(json_extract(c.payload_json, '$.expectedInsuranceAmount'), CASE WHEN json_extract(billing.payload_json, '$.serviceRole') = 'insurance_claim' AND json_extract(billing.payload_json, '$.parentTreatmentId') IS NOT NULL THEN json_extract(parent.payload_json, '$.insuranceShare') ELSE json_extract(billing.payload_json, '$.insuranceShare') END, json_extract(c.payload_json, '$.claimedAmount'), 0) AS expected_insurance_amount FROM claims AS c LEFT JOIN treatments AS billing ON billing.record_id = c.treatment_id LEFT JOIN treatments AS parent ON parent.record_id = json_extract(billing.payload_json, '$.parentTreatmentId') ORDER BY c.ordinal ASC"
    ).all().map(row => {
      if (!Number.isSafeInteger(row.expected_insurance_amount) || row.expected_insurance_amount < 0) {
        throw new Error('مبلغ سهم بیمه یکی از مطالبات از محدوده عددی امن خارج شده است.');
      }
      return { id: row.id, expectedInsuranceAmount: row.expected_insurance_amount };
    });
  }

  getTreatmentsForClaims(claimIds) {
    if (claimIds !== undefined) {
      if (!Array.isArray(claimIds) || claimIds.length < 1 || claimIds.length > 20000 ||
          !claimIds.every(id => typeof id === 'string' && id.trim() && id.length <= 128)) {
        throw new Error('فهرست شناسه اسناد بیمه برای دریافت درمان‌های مرتبط معتبر نیست.');
      }
      const uniqueClaimIds = [...new Set(claimIds)];
      const treatmentIds = new Set();
      for (let offset = 0; offset < uniqueClaimIds.length; offset += 400) {
        const batch = uniqueClaimIds.slice(offset, offset + 400);
        const where = ' WHERE c.record_id IN (' + batch.map(() => '?').join(', ') + ')';
        const sql = [
          'SELECT DISTINCT related.record_id FROM (',
          'SELECT t.record_id FROM treatments AS t INNER JOIN claims AS c ON c.treatment_id = t.record_id' + where,
          'UNION',
          "SELECT parent.record_id FROM treatments AS billing INNER JOIN claims AS c ON c.treatment_id = billing.record_id INNER JOIN treatments AS parent ON parent.record_id = json_extract(billing.payload_json, '$.parentTreatmentId')" + where,
          ') AS related',
        ].join(' ');
        for (const row of this.db.prepare(sql).all(...batch, ...batch)) treatmentIds.add(row.record_id);
      }
      const ids = [...treatmentIds];
      const rows = [];
      for (let offset = 0; offset < ids.length; offset += 400) {
        const batch = ids.slice(offset, offset + 400);
        rows.push(...this.db.prepare(
          'SELECT record_id, ordinal, payload_json FROM treatments WHERE record_id IN (' +
          batch.map(() => '?').join(', ') + ')'
        ).all(...batch));
      }
      return rows.sort((a, b) => a.ordinal - b.ordinal).map(row => JSON.parse(row.payload_json));
    }
    const sql = [
      'SELECT DISTINCT related.payload_json, related.ordinal FROM (',
      'SELECT t.payload_json, t.ordinal FROM treatments AS t INNER JOIN claims AS c ON c.treatment_id = t.record_id',
      'UNION',
      "SELECT parent.payload_json, parent.ordinal FROM treatments AS billing INNER JOIN claims AS c ON c.treatment_id = billing.record_id INNER JOIN treatments AS parent ON parent.record_id = json_extract(billing.payload_json, '$.parentTreatmentId')",
      ') AS related ORDER BY related.ordinal ASC',
    ].join(' ');
    return this.db.prepare(sql).all().map(row => JSON.parse(row.payload_json));
  }

  isTreatmentLinkedToClaim(treatmentId) {
    if (typeof treatmentId !== 'string' || !treatmentId.trim() || treatmentId.length > 128) {
      throw new Error('شناسه درمان برای بررسی پیوند مطالبه معتبر نیست.');
    }
    const row = this.db.prepare(
      "SELECT 1 AS found FROM claims AS c INNER JOIN treatments AS billing ON billing.record_id = c.treatment_id WHERE c.treatment_id = ? OR json_extract(billing.payload_json, '$.parentTreatmentId') = ? LIMIT 1"
    ).get(treatmentId, treatmentId);
    return Boolean(row);
  }


  getDailyActivitySummary(dateJalali) {
    const dates = jalaliDateVariants(dateJalali);
    if (!dates.length) throw new Error('تاریخ خلاصه روز کاری معتبر نیست.');
    const where = 'date_jalali IN (' + dates.map(() => '?').join(', ') + ')';
    const payment = this.db.prepare(
      "SELECT COUNT(*) AS record_count, COALESCE(SUM(CAST(COALESCE(json_extract(payload_json, '$.cashAmount'), 0) AS INTEGER)), 0) AS cash_collected, COALESCE(SUM(CAST(COALESCE(json_extract(payload_json, '$.cardAmount'), 0) AS INTEGER)), 0) AS pos_collected, COALESCE(SUM(CAST(COALESCE(json_extract(payload_json, '$.netAmount'), 0) AS INTEGER)), 0) AS payment_revenue FROM payments WHERE " + where
    ).get(...dates);
    const treatment = this.db.prepare(
      "SELECT COUNT(*) AS record_count FROM treatments WHERE " + where + " AND COALESCE(json_extract(payload_json, '$.serviceRole'), '') <> 'insurance_claim'"
    ).get(...dates);
    const appointments = this.db.prepare(
      "SELECT COUNT(*) AS record_count FROM appointments WHERE " + where +
      " AND COALESCE(json_extract(payload_json, '$.isDeleted'), 0) <> 1"
    ).get(...dates);
    const insurance = this.db.prepare(
      "SELECT COALESCE(SUM(CAST(COALESCE(json_extract(payload_json, '$.amount'), 0) AS INTEGER)), 0) AS total " +
      "FROM insurance_receipts WHERE json_extract(payload_json, '$.dateJalali') IN (" + dates.map(() => '?').join(', ') + ')'
    ).get(...dates);
    const expenses = this.db.prepare(
      "SELECT COALESCE(SUM(CAST(COALESCE(json_extract(payload_json, '$.amount'), 0) AS INTEGER)), 0) AS total FROM expenses WHERE " + where
    ).get(...dates);
    const inventory = this.db.prepare(
      "SELECT COUNT(*) AS record_count FROM inventory_tx WHERE " + where
    ).get(...dates);
    const result = {
      appointmentsCount: appointments.record_count,
      paymentCount: payment.record_count,
      cashCollected: payment.cash_collected,
      posCollected: payment.pos_collected,
      paymentRevenue: payment.payment_revenue,
      treatmentsCount: treatment.record_count,
      insuranceCollected: insurance.total,
      expensesTotal: expenses.total,
      inventoryChanges: inventory.record_count,
    };
    if (!Object.values(result).every(Number.isSafeInteger) ||
        Object.values(result).some(value => value < 0)) {
      throw new Error('مجموع‌های روز کاری از محدوده عددی امن خارج شده‌اند؛ بستن روز متوقف شد.');
    }
    return result;
  }

  getDashboardFinancialSummary(todayJalali, monthStart, monthEnd, options = {}) {
    const normalizeDate = (value, label) => {
      if (typeof value !== 'string') throw new Error(label + ' معتبر نیست.');
      const normalized = digits(value).replace(/-/g, '/');
      if (!/^\d{4}\/\d{2}\/\d{2}$/.test(normalized)) throw new Error(label + ' معتبر نیست.');
      return normalized;
    };
    const today = normalizeDate(todayJalali, 'تاریخ روز داشبورد');
    const start = normalizeDate(monthStart, 'شروع ماه داشبورد');
    const end = normalizeDate(monthEnd, 'پایان ماه داشبورد');
    if (start.slice(0, 8) !== end.slice(0, 8) || !start.endsWith('/01') || !end.endsWith('/31')) {
      throw new Error('بازه ماه داشبورد معتبر نیست.');
    }

    const buildRange = (expression, rangeStart, rangeEnd) => {
      const starts = jalaliDateVariants(rangeStart);
      const ends = jalaliDateVariants(rangeEnd);
      return {
        sql: '(' + starts.map(() => '(' + expression + ' >= ? AND ' + expression + ' <= ?)').join(' OR ') + ')',
        params: starts.flatMap((value, index) => [value, ends[index]]),
      };
    };
    const sumExact = (table, dateExpression, amountExpression, dateValue) => {
      const dates = jalaliDateVariants(dateValue);
      const row = this.db.prepare(
        'SELECT COALESCE(SUM(CAST(COALESCE(' + amountExpression + ', 0) AS INTEGER)), 0) AS total FROM ' +
          table + ' WHERE ' + dateExpression + ' IN (' + dates.map(() => '?').join(', ') + ')'
      ).get(...dates);
      return row.total;
    };
    const sumByPeriod = (table, dateExpression, amountExpression) => {
      const ranges = [[1, 7], [8, 14], [15, 21], [22, 31]].map(([first, last]) => buildRange(
        dateExpression,
        start.slice(0, 8) + String(first).padStart(2, '0'),
        start.slice(0, 8) + String(last).padStart(2, '0'),
      ));
      const monthRange = buildRange(dateExpression, start, end);
      const selections = ranges.map((range, index) =>
        'COALESCE(SUM(CASE WHEN ' + range.sql + ' THEN CAST(COALESCE(' +
        amountExpression + ', 0) AS INTEGER) ELSE 0 END), 0) AS period_' + index
      );
      const row = this.db.prepare(
        'SELECT ' + selections.join(', ') + ' FROM ' + table + ' WHERE ' + monthRange.sql
      ).get(...ranges.flatMap(range => range.params), ...monthRange.params);
      return ranges.map((range, index) => row['period_' + index]);
    };

    const includeFinancials = options.includeFinancials !== false;
    const includeDebt = options.includeDebt !== false;
    const result = {
      todayIncome: 0,
      todayDebt: 0,
      monthIncomeTotal: 0,
      monthExpenseTotal: 0,
      monthNetTotal: 0,
      monthPeriodFinancials: [
        { startDay: 1, endDay: 7, income: 0, expense: 0 },
        { startDay: 8, endDay: 14, income: 0, expense: 0 },
        { startDay: 15, endDay: 21, income: 0, expense: 0 },
        { startDay: 22, endDay: 31, income: 0, expense: 0 },
      ],
    };

    if (includeFinancials) {
      const todayPayments = sumExact('payments', 'date_jalali', "json_extract(payload_json, '$.netAmount')", today);
      const todayReceipts = sumExact('insurance_receipts', "json_extract(payload_json, '$.dateJalali')", "json_extract(payload_json, '$.amount')", today);
      result.todayIncome = todayPayments + todayReceipts;

      const paymentPeriods = sumByPeriod('payments', 'date_jalali', "json_extract(payload_json, '$.netAmount')");
      const receiptPeriods = sumByPeriod('insurance_receipts', "json_extract(payload_json, '$.dateJalali')", "json_extract(payload_json, '$.amount')");
      const expensePeriods = sumByPeriod('expenses', 'date_jalali', "json_extract(payload_json, '$.amount')");
      result.monthPeriodFinancials = result.monthPeriodFinancials.map((period, index) => ({
        ...period,
        income: paymentPeriods[index] + receiptPeriods[index],
        expense: expensePeriods[index],
      }));
      result.monthIncomeTotal = result.monthPeriodFinancials.reduce((sum, period) => sum + period.income, 0);
      result.monthExpenseTotal = result.monthPeriodFinancials.reduce((sum, period) => sum + period.expense, 0);
      result.monthNetTotal = result.monthIncomeTotal - result.monthExpenseTotal;
    }

    if (includeDebt) {
      const row = this.db.prepare(
        "SELECT COALESCE(SUM(CAST(json_extract(payload_json, '$.balance') AS INTEGER)), 0) AS total " +
        "FROM patients WHERE json_extract(payload_json, '$.isActive') = 1 " +
        "AND CAST(json_extract(payload_json, '$.balance') AS INTEGER) > 0"
      ).get();
      result.todayDebt = row.total;
    }

    const nonNegativeTotals = [
      result.todayIncome, result.todayDebt, result.monthIncomeTotal, result.monthExpenseTotal,
      ...result.monthPeriodFinancials.flatMap(period => [period.income, period.expense]),
    ];
    if (!nonNegativeTotals.every(Number.isSafeInteger) || nonNegativeTotals.some(value => value < 0) ||
        !Number.isSafeInteger(result.monthNetTotal)) {
      throw new Error('مجموع‌های داشبورد از محدوده عددی امن خارج شده‌اند.');
    }
    return result;
  }

  getDoctorPatientCommissionTotals(doctorId, month) {
    if (typeof doctorId !== 'string' || !doctorId.trim() || doctorId.length > 128 ||
        typeof month !== 'string' || !/^\d{4}\/(0[1-9]|1[0-2])$/.test(month)) {
      throw new Error('شناسه پزشک یا ماه محاسبه کارانه معتبر نیست.');
    }
    const starts = jalaliDateVariants(month + '/01');
    const ends = jalaliDateVariants(month + '/31');
    const rangeClause = '(' + starts.map(() => '(date_jalali >= ? AND date_jalali <= ?)').join(' OR ') + ')';
    const rangeParams = [];
    starts.forEach((start, index) => rangeParams.push(start, ends[index]));
    const treatment = this.db.prepare(
      "SELECT COALESCE(SUM(CASE WHEN COALESCE(json_extract(payload_json, '$.isFullDiscount'), 0) = 1 THEN CAST(COALESCE(json_extract(payload_json, '$.grossAmount'), 0) AS INTEGER) ELSE MAX(0, CAST(COALESCE(json_extract(payload_json, '$.patientShare'), 0) AS INTEGER) - CAST(COALESCE(json_extract(payload_json, '$.discount'), 0) AS INTEGER)) END), 0) AS commission_base FROM treatments WHERE json_extract(payload_json, '$.doctorId') = ? AND " + rangeClause + " AND COALESCE(json_extract(payload_json, '$.serviceRole'), '') <> 'insurance_claim' AND COALESCE(json_extract(payload_json, '$.isInsuranceOnly'), 0) <> 1"
    ).get(doctorId, ...rangeParams);
    const payment = this.db.prepare(
      "SELECT COALESCE(SUM(CAST(COALESCE(json_extract(payload_json, '$.discount'), 0) AS INTEGER)), 0) AS doctor_discount FROM payments WHERE " + rangeClause + " AND json_extract(payload_json, '$.discountDoctorId') = ? AND CAST(COALESCE(json_extract(payload_json, '$.discount'), 0) AS INTEGER) > 0 AND (json_extract(payload_json, '$.discountCategory') = 'doctor' OR json_extract(payload_json, '$.discountCategory') IS NULL)"
    ).get(...rangeParams, doctorId);
    const result = { commissionBase: treatment.commission_base, doctorDiscountTotal: payment.doctor_discount };
    if (!Number.isSafeInteger(result.commissionBase) || result.commissionBase < 0 ||
        !Number.isSafeInteger(result.doctorDiscountTotal) || result.doctorDiscountTotal < 0) {
      throw new Error('مجموع مبنای کارانه پزشک یا تخفیف‌های او از محدوده عددی امن خارج شده است.');
    }
    return result;
  }

  hasTreatmentUsingTariff(tariff) {
    if (!tariff || typeof tariff.id !== 'string' || !tariff.id.trim() ||
        typeof tariff.serviceCode !== 'string' || typeof tariff.version !== 'string') {
      throw new Error('شناسه تعرفه برای بررسی سوابق درمان معتبر نیست.');
    }
    const targetType = tariff.tariffType ?? (tariff.insuranceId ? 'insurance' : 'free');
    const insurerId = tariff.insuranceId || null;
    const insurerName = typeof tariff.insuranceName === 'string' ? tariff.insuranceName : null;
    const row = this.db.prepare(
      [
        "SELECT 1 AS found FROM treatments",
        "WHERE COALESCE(json_extract(payload_json, '$.serviceRole'), '') <> 'insurance_claim'",
        "AND (",
        "  json_extract(payload_json, '$.performedTariffId') = ?",
        "  OR (",
        "    COALESCE(json_extract(payload_json, '$.performedTariffId'), '') = ''",
        "    AND json_extract(payload_json, '$.serviceCode') = ?",
        "    AND json_extract(payload_json, '$.tariffVersion') = ?",
        "    AND (",
        "      (? = 'free' AND COALESCE(json_extract(payload_json, '$.insurerId'), '') = '')",
        "      OR (? = 'insurance' AND (",
        "        json_extract(payload_json, '$.insurerId') = ?",
        "        OR (COALESCE(json_extract(payload_json, '$.insurerId'), '') = '' AND json_extract(payload_json, '$.insuranceName') = ?)",
        "      ))",
        "    )",
        "  )",
        ")",
        "LIMIT 1",
      ].join(' ')
    ).get(tariff.id, tariff.serviceCode, tariff.version, targetType, targetType, insurerId, insurerName);
    return Boolean(row);
  }

  getPaymentSummary() {
    const row = this.db.prepare(
      "SELECT COUNT(*) AS record_count, COALESCE(SUM(CAST(json_extract(payload_json, '$.netAmount') AS INTEGER)), 0) AS net_revenue FROM payments"
    ).get();
    if (!Number.isSafeInteger(row.record_count) || row.record_count < 0 ||
        !Number.isSafeInteger(row.net_revenue) || row.net_revenue < 0) {
      throw new Error('خلاصه دریافتی‌های مطب از محدوده عددی امن خارج شده است.');
    }
    return { recordCount: row.record_count, netRevenue: row.net_revenue };
  }


  getDoctorReportSummary(doctorId, dateStart, dateEnd, options = {}) {
    if (typeof doctorId !== 'string' || !doctorId.trim() || doctorId.length > 128) {
      throw new Error('شناسه پزشک برای خلاصه گزارش معتبر نیست.');
    }
    const normalizeDate = (value, label) => {
      if (typeof value !== 'string') throw new Error(label + ' معتبر نیست.');
      const normalized = digits(value).replace(/-/g, '/');
      if (!/^\d{4}\/\d{2}\/\d{2}$/.test(normalized)) throw new Error(label + ' معتبر نیست.');
      return normalized;
    };
    const start = normalizeDate(dateStart, 'شروع بازه گزارش پزشک');
    const end = normalizeDate(dateEnd, 'پایان بازه گزارش پزشک');
    if (start > end) throw new Error('بازه گزارش پزشک معتبر نیست.');
    const starts = jalaliDateVariants(start);
    const ends = jalaliDateVariants(end);
    if (!starts.length || starts.length !== ends.length) throw new Error('بازه گزارش پزشک معتبر نیست.');
    const filters = [
      "json_extract(payload_json, '$.doctorId') = ?",
      "COALESCE(json_extract(payload_json, '$.serviceRole'), '') <> 'insurance_claim'",
      '(' + starts.map(() => '(date_jalali >= ? AND date_jalali <= ?)').join(' OR ') + ')',
    ];
    if (options.excludeHidden === true) filters.push("COALESCE(json_extract(payload_json, '$.isHiddenFromReception'), 0) <> 1");
    if (options.excludeInsuranceOnly === true) filters.push("COALESCE(json_extract(payload_json, '$.isInsuranceOnly'), 0) <> 1");
    const row = this.db.prepare(
      [
        'SELECT COUNT(*) AS record_count,',
        "COALESCE(SUM(CAST(COALESCE(json_extract(payload_json, '$.grossAmount'), 0) AS INTEGER)), 0) AS gross_total,",
        "COALESCE(SUM(CAST(COALESCE(json_extract(payload_json, '$.discount'), 0) AS INTEGER)), 0) AS discount_total,",
        "COALESCE(SUM(CAST(COALESCE(json_extract(payload_json, '$.insuranceShare'), 0) AS INTEGER)), 0) AS insurance_share_total,",
        "COALESCE(SUM(CAST(COALESCE(json_extract(payload_json, '$.netPayable'), 0) AS INTEGER)), 0) AS patient_share_total,",
        "COALESCE(SUM(CASE WHEN COALESCE(json_extract(payload_json, '$.isInsuranceOnly'), 0) = 1 THEN 0",
        "WHEN COALESCE(json_extract(payload_json, '$.isFullDiscount'), 0) = 1 THEN CAST(COALESCE(json_extract(payload_json, '$.grossAmount'), 0) AS INTEGER)",
        "ELSE MAX(0, CAST(COALESCE(json_extract(payload_json, '$.patientShare'), 0) AS INTEGER) - CAST(COALESCE(json_extract(payload_json, '$.discount'), 0) AS INTEGER)) END), 0) AS commission_base",
        'FROM treatments WHERE ' + filters.join(' AND '),
      ].join(' ')
    ).get(doctorId, ...starts.flatMap((value, index) => [value, ends[index]]));

    const result = {
      recordCount: row.record_count,
      grossTotal: row.gross_total,
      discountTotal: row.discount_total,
      insuranceShareTotal: row.insurance_share_total,
      patientShareTotal: row.patient_share_total,
      commissionBase: row.commission_base,
      doctorPaymentDiscount: 0,
    };
    if (options.includePayments !== false) {
      const paymentStarts = jalaliDateVariants(start);
      const paymentEnds = jalaliDateVariants(end);
      const paymentRange = '(' + paymentStarts.map(() => '(date_jalali >= ? AND date_jalali <= ?)').join(' OR ') + ')';
      const payment = this.db.prepare(
        "SELECT COALESCE(SUM(CAST(COALESCE(json_extract(payload_json, '$.discount'), 0) AS INTEGER)), 0) AS discount_total " +
        "FROM payments WHERE json_extract(payload_json, '$.discountDoctorId') = ? " +
        "AND (json_extract(payload_json, '$.discountCategory') = 'doctor' OR json_extract(payload_json, '$.discountCategory') IS NULL) " +
        "AND " + paymentRange
      ).get(doctorId, ...paymentStarts.flatMap((value, index) => [value, paymentEnds[index]]));
      result.doctorPaymentDiscount = payment.discount_total;
    }
    if (!Object.values(result).every(value => Number.isSafeInteger(value) && value >= 0)) {
      throw new Error('خلاصه عملکرد پزشک از محدوده عددی امن خارج شده است.');
    }
    return result;
  }

  getDoctorPayrollMonthlyTotals(doctorId, dateStart, dateEnd, options = {}) {
    if (typeof doctorId !== 'string' || !doctorId.trim() || doctorId.length > 128) {
      throw new Error('شناسه پزشک برای خلاصه ماهانه کارانه معتبر نیست.');
    }
    const normalizeDate = (value, label) => {
      if (typeof value !== 'string') throw new Error(label + ' معتبر نیست.');
      const normalized = digits(value).replace(/-/g, '/');
      if (!/^\d{4}\/\d{2}\/\d{2}$/.test(normalized)) throw new Error(label + ' معتبر نیست.');
      return normalized;
    };
    const start = normalizeDate(dateStart, 'شروع بازه کارانه');
    const end = normalizeDate(dateEnd, 'پایان بازه کارانه');
    if (start > end) throw new Error('بازه ماهانه کارانه معتبر نیست.');
    const makeRange = expression => {
      const starts = jalaliDateVariants(start);
      const ends = jalaliDateVariants(end);
      return {
        sql: '(' + starts.map(() => '(' + expression + ' >= ? AND ' + expression + ' <= ?)').join(' OR ') + ')',
        params: starts.flatMap((value, index) => [value, ends[index]]),
      };
    };
    const buckets = new Map();
    const bucketFor = rawMonth => {
      const month = typeof rawMonth === 'string' ? digits(rawMonth).replace(/-/g, '/').slice(0, 7) : '';
      if (!/^\d{4}\/(0[1-9]|1[0-2])$/.test(month)) return null;
      if (!buckets.has(month)) buckets.set(month, {
        month, freeBase: 0, freeDiscount: 0, franchiseBase: 0, franchiseDiscount: 0,
        insuranceServiceBase: 0, insuranceServiceDiscount: 0, insuranceReceiptBase: 0, insuranceWriteOff: 0,
      });
      return buckets.get(month);
    };
    const addRows = (rows, fields) => {
      for (const row of rows) {
        const bucket = bucketFor(row.month_raw);
        if (!bucket) continue;
        for (const field of fields) {
          const amount = row[field];
          if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('مجموع ماهانه کارانه از محدوده عددی امن خارج شده است.');
          bucket[field] += amount;
          if (!Number.isSafeInteger(bucket[field])) throw new Error('مجموع ماهانه کارانه از محدوده عددی امن خارج شده است.');
        }
      }
    };

    const treatmentFilters = [
      "json_extract(payload_json, '$.doctorId') = ?",
      'date_jalali IS NOT NULL',
      "COALESCE(json_extract(payload_json, '$.serviceRole'), '') <> 'insurance_claim'",
    ];
    if (options.excludeHidden === true) treatmentFilters.push("COALESCE(json_extract(payload_json, '$.isHiddenFromReception'), 0) <> 1");
    if (options.excludeInsuranceOnly === true) treatmentFilters.push("COALESCE(json_extract(payload_json, '$.isInsuranceOnly'), 0) <> 1");
    const treatmentRange = makeRange('date_jalali');
    const treatmentRows = this.db.prepare(
      [
        "SELECT substr(date_jalali, 1, 7) AS month_raw,",
        "COALESCE(SUM(CASE WHEN COALESCE(json_extract(payload_json, '$.insurerId'), '') = ''",
        "AND CAST(COALESCE(json_extract(payload_json, '$.franchiseAmount'), 0) AS INTEGER) = 0",
        "AND CAST(COALESCE(json_extract(payload_json, '$.insuranceShare'), 0) AS INTEGER) = 0",
        "THEN COALESCE(NULLIF(CAST(COALESCE(json_extract(payload_json, '$.grossAmount'), 0) AS INTEGER), 0),",
        "CAST(COALESCE(json_extract(payload_json, '$.patientShare'), 0) AS INTEGER), 0) ELSE 0 END), 0) AS freeBase,",
        "COALESCE(SUM(CASE WHEN COALESCE(json_extract(payload_json, '$.insurerId'), '') = ''",
        "AND CAST(COALESCE(json_extract(payload_json, '$.franchiseAmount'), 0) AS INTEGER) = 0",
        "AND CAST(COALESCE(json_extract(payload_json, '$.insuranceShare'), 0) AS INTEGER) = 0",
        "THEN CAST(COALESCE(json_extract(payload_json, '$.discount'), 0) AS INTEGER) ELSE 0 END), 0) AS freeDiscount,",
        "COALESCE(SUM(CASE WHEN CAST(COALESCE(json_extract(payload_json, '$.franchiseAmount'), 0) AS INTEGER) > 0",
        "THEN CAST(COALESCE(json_extract(payload_json, '$.franchiseAmount'), 0) AS INTEGER) ELSE 0 END), 0) AS franchiseBase,",
        "COALESCE(SUM(CASE WHEN CAST(COALESCE(json_extract(payload_json, '$.franchiseAmount'), 0) AS INTEGER) > 0",
        "THEN CAST(COALESCE(json_extract(payload_json, '$.discount'), 0) AS INTEGER) ELSE 0 END), 0) AS franchiseDiscount,",
        "COALESCE(SUM(CASE WHEN CAST(COALESCE(json_extract(payload_json, '$.insuranceShare'), 0) AS INTEGER) > 0",
        "THEN CAST(COALESCE(json_extract(payload_json, '$.insuranceShare'), 0) AS INTEGER) ELSE 0 END), 0) AS insuranceServiceBase,",
        "COALESCE(SUM(CASE WHEN CAST(COALESCE(json_extract(payload_json, '$.insuranceShare'), 0) AS INTEGER) > 0",
        "THEN CAST(COALESCE(json_extract(payload_json, '$.discount'), 0) AS INTEGER) ELSE 0 END), 0) AS insuranceServiceDiscount",
        "FROM treatments WHERE " + treatmentFilters.join(' AND ') + " AND " + treatmentRange.sql,
        "GROUP BY substr(date_jalali, 1, 7)",
      ].join(' ')
    ).all(doctorId, ...treatmentRange.params);
    addRows(treatmentRows, [
      'freeBase', 'freeDiscount', 'franchiseBase', 'franchiseDiscount',
      'insuranceServiceBase', 'insuranceServiceDiscount',
    ]);

    if (options.includeInsuranceReceipts !== false) {
      const receiptDate = "json_extract(payload_json, '$.dateJalali')";
      const receiptRange = makeRange(receiptDate);
      const receiptRows = this.db.prepare(
        "SELECT substr(" + receiptDate + ", 1, 7) AS month_raw, " +
        "COALESCE(SUM(CAST(COALESCE(json_extract(payload_json, '$.amount'), 0) AS INTEGER)), 0) AS insuranceReceiptBase " +
        "FROM insurance_receipts WHERE json_extract(payload_json, '$.doctorId') = ? AND " + receiptDate + " IS NOT NULL AND " + receiptRange.sql +
        " GROUP BY substr(" + receiptDate + ", 1, 7)"
      ).all(doctorId, ...receiptRange.params);
      addRows(receiptRows, ['insuranceReceiptBase']);
    }

    if (options.includeClaims !== false) {
      const decisionDate = "COALESCE(NULLIF(json_extract(c.payload_json, '$.decisionDateJalali'), ''), t.date_jalali)";
      const claimsRange = makeRange(decisionDate);
      const claimFilters = [
        "json_extract(t.payload_json, '$.doctorId') = ?",
        "COALESCE(json_extract(t.payload_json, '$.serviceRole'), '') <> 'insurance_claim'",
        "json_extract(c.payload_json, '$.managerDecision') = 'discount'",
        "CAST(COALESCE(json_extract(c.payload_json, '$.rejectedAmount'), 0) AS INTEGER) > 0",
      ];
      if (options.excludeHidden === true) claimFilters.push("COALESCE(json_extract(t.payload_json, '$.isHiddenFromReception'), 0) <> 1");
      if (options.excludeInsuranceOnly === true) claimFilters.push("COALESCE(json_extract(t.payload_json, '$.isInsuranceOnly'), 0) <> 1");
      const claimRows = this.db.prepare(
        "SELECT substr(" + decisionDate + ", 1, 7) AS month_raw, " +
        "COALESCE(SUM(CAST(COALESCE(json_extract(c.payload_json, '$.rejectedAmount'), 0) AS INTEGER)), 0) AS insuranceWriteOff " +
        "FROM claims AS c INNER JOIN treatments AS t ON t.record_id = c.treatment_id " +
        "WHERE " + claimFilters.join(' AND ') + " AND " + claimsRange.sql +
        " GROUP BY substr(" + decisionDate + ", 1, 7)"
      ).all(doctorId, ...claimsRange.params);
      addRows(claimRows, ['insuranceWriteOff']);
    }
    return [...buckets.values()].sort((left, right) => left.month.localeCompare(right.month));
  }

  getReportRangeSummary(rangeStart, rangeEnd, options = {}) {
    const normalizeDate = (value, label) => {
      if (typeof value !== 'string') throw new Error(label + ' معتبر نیست.');
      const normalized = digits(value).replace(/-/g, '/');
      if (!/^\d{4}\/\d{2}\/\d{2}$/.test(normalized)) throw new Error(label + ' معتبر نیست.');
      return normalized;
    };
    const requestedStart = normalizeDate(rangeStart, 'شروع بازه گزارش');
    const requestedEnd = normalizeDate(rangeEnd, 'پایان بازه گزارش');
    if (requestedStart > requestedEnd) throw new Error('شروع بازه گزارش نمی‌تواند بعد از پایان آن باشد.');

    const buildRange = (expression, startValue, endValue, label) => {
      const start = normalizeDate(startValue, 'شروع ' + label);
      const end = normalizeDate(endValue, 'پایان ' + label);
      if (start > end) throw new Error('بازه ' + label + ' معتبر نیست.');
      const starts = jalaliDateVariants(start);
      const ends = jalaliDateVariants(end);
      if (!starts.length || starts.length !== ends.length) throw new Error('بازه ' + label + ' معتبر نیست.');
      return {
        sql: '(' + starts.map(() => '(' + expression + ' >= ? AND ' + expression + ' <= ?)').join(' OR ') + ')',
        params: starts.flatMap((value, index) => [value, ends[index]]),
      };
    };
    const resolveRange = (prefix, label) => buildRange(
      'date_jalali',
      options[prefix + 'Start'] || requestedStart,
      options[prefix + 'End'] || requestedEnd,
      label,
    );
    const safeResult = (result, label) => {
      for (const [key, value] of Object.entries(result)) {
        if (!Number.isSafeInteger(value) || value < 0) {
          throw new Error(label + ' از محدوده عددی امن خارج شده است (' + key + ').');
        }
      }
      return result;
    };

    const zero = {
      appointmentCount: 0,
      treatmentCount: 0,
      paymentCount: 0,
      realPaymentCount: 0,
      discountPaymentCount: 0,
      insuranceReceiptCount: 0,
      treatmentGross: 0,
      treatmentPatientShare: 0,
      treatmentInsuranceShare: 0,
      treatmentDiscount: 0,
      paymentDiscount: 0,
      paymentCash: 0,
      paymentCard: 0,
      insuranceReceived: 0,
      expensesTotal: 0,
    };
    const result = { ...zero };

    if (options.includeAppointments !== false) {
      const range = resolveRange('appointment', 'نوبت‌ها');
      const row = this.db.prepare(
        "SELECT COUNT(*) AS record_count FROM appointments WHERE " + range.sql +
        " AND COALESCE(json_extract(payload_json, '$.isDeleted'), 0) <> 1"
      ).get(...range.params);
      result.appointmentCount = row.record_count;
    }
    if (options.includeTreatments !== false) {
      const range = resolveRange('treatment', 'درمان‌ها');
      const filters = [
        "COALESCE(json_extract(payload_json, '$.serviceRole'), '') <> 'insurance_claim'",
      ];
      if (options.excludeHiddenTreatments === true) {
        filters.push("COALESCE(json_extract(payload_json, '$.isHiddenFromReception'), 0) <> 1");
      }
      if (options.excludeInsuranceOnlyTreatments === true) {
        filters.push("COALESCE(json_extract(payload_json, '$.isInsuranceOnly'), 0) <> 1");
      }
      const row = this.db.prepare(
        [
          'SELECT COUNT(*) AS record_count,',
          "COALESCE(SUM(CAST(COALESCE(json_extract(payload_json, '$.grossAmount'), 0) AS INTEGER)), 0) AS gross_total,",
          "COALESCE(SUM(CAST(COALESCE(json_extract(payload_json, '$.netPayable'), 0) AS INTEGER)), 0) AS patient_share_total,",
          "COALESCE(SUM(CAST(COALESCE(json_extract(payload_json, '$.insuranceShare'), 0) AS INTEGER)), 0) AS insurance_share_total,",
          "COALESCE(SUM(CAST(COALESCE(json_extract(payload_json, '$.discount'), 0) AS INTEGER)), 0) AS discount_total",
          'FROM treatments WHERE ' + range.sql + ' AND ' + filters.join(' AND '),
        ].join(' ')
      ).get(...range.params);
      Object.assign(result, {
        treatmentCount: row.record_count,
        treatmentGross: row.gross_total,
        treatmentPatientShare: row.patient_share_total,
        treatmentInsuranceShare: row.insurance_share_total,
        treatmentDiscount: row.discount_total,
      });
    }
    if (options.includePayments !== false) {
      const range = resolveRange('payment', 'پرداخت‌ها');
      const row = this.db.prepare(
        [
          'SELECT COUNT(*) AS record_count,',
          "COALESCE(SUM(CASE WHEN COALESCE(json_extract(payload_json, '$.isFullDiscountZeroReceipt'), 0) <> 1 AND CAST(COALESCE(json_extract(payload_json, '$.netAmount'), 0) AS INTEGER) > 0 THEN 1 ELSE 0 END), 0) AS real_payment_count,",
          "COALESCE(SUM(CASE WHEN COALESCE(json_extract(payload_json, '$.isFullDiscountZeroReceipt'), 0) = 1 OR CAST(COALESCE(json_extract(payload_json, '$.discount'), 0) AS INTEGER) > 0 THEN 1 ELSE 0 END), 0) AS discount_payment_count,",
          "COALESCE(SUM(CAST(COALESCE(json_extract(payload_json, '$.discount'), 0) AS INTEGER)), 0) AS discount_total,",
          "COALESCE(SUM(CASE WHEN COALESCE(json_extract(payload_json, '$.isFullDiscountZeroReceipt'), 0) <> 1 AND CAST(COALESCE(json_extract(payload_json, '$.netAmount'), 0) AS INTEGER) > 0 THEN CAST(COALESCE(json_extract(payload_json, '$.cashAmount'), 0) AS INTEGER) ELSE 0 END), 0) AS cash_total,",
          "COALESCE(SUM(CASE WHEN COALESCE(json_extract(payload_json, '$.isFullDiscountZeroReceipt'), 0) <> 1 AND CAST(COALESCE(json_extract(payload_json, '$.netAmount'), 0) AS INTEGER) > 0 THEN CAST(COALESCE(json_extract(payload_json, '$.cardAmount'), 0) AS INTEGER) ELSE 0 END), 0) AS card_total",
          'FROM payments WHERE ' + range.sql,
        ].join(' ')
      ).get(...range.params);
      Object.assign(result, {
        paymentCount: row.record_count,
        realPaymentCount: row.real_payment_count,
        discountPaymentCount: row.discount_payment_count,
        paymentDiscount: row.discount_total,
        paymentCash: row.cash_total,
        paymentCard: row.card_total,
      });
    }
    if (options.includeInsuranceReceipts !== false) {
      const range = buildRange("json_extract(payload_json, '$.dateJalali')",
        options.receiptStart || requestedStart, options.receiptEnd || requestedEnd, 'رسیدهای بیمه');
      const row = this.db.prepare(
        "SELECT COUNT(*) AS record_count, COALESCE(SUM(CAST(COALESCE(json_extract(payload_json, '$.amount'), 0) AS INTEGER)), 0) AS amount_total FROM insurance_receipts WHERE " + range.sql
      ).get(...range.params);
      result.insuranceReceiptCount = row.record_count;
      result.insuranceReceived = row.amount_total;
    }
    if (options.includeExpenses !== false) {
      const range = resolveRange('expense', 'هزینه‌ها');
      const row = this.db.prepare(
        "SELECT COUNT(*) AS record_count, COALESCE(SUM(CAST(COALESCE(json_extract(payload_json, '$.amount'), 0) AS INTEGER)), 0) AS amount_total FROM expenses WHERE " + range.sql
      ).get(...range.params);
      result.expensesTotal = row.amount_total;
    }

    return safeResult(result, 'خلاصه گزارش بازه‌ای');
  }

  getEmployeeDiscountTotals(monthStart, monthEnd) {
    const normalizeDate = (value, label) => {
      if (typeof value !== 'string') throw new Error(label + ' معتبر نیست.');
      const normalized = digits(value).replace(/-/g, '/');
      if (!/^\d{4}\/\d{2}\/\d{2}$/.test(normalized)) throw new Error(label + ' معتبر نیست.');
      return normalized;
    };
    const start = normalizeDate(monthStart, 'شروع ماه کسورات کارکنان');
    const end = normalizeDate(monthEnd, 'پایان ماه کسورات کارکنان');
    if (start > end) throw new Error('بازه کسورات کارکنان معتبر نیست.');
    const starts = jalaliDateVariants(start);
    const ends = jalaliDateVariants(end);
    if (!starts.length || starts.length !== ends.length) throw new Error('بازه ماه کسورات کارکنان معتبر نیست.');
    const ranges = starts.map((date, index) => '(date_jalali >= ? AND date_jalali <= ?)').join(' OR ');
    const rows = this.db.prepare(
      [
        "SELECT json_extract(payload_json, '$.discountEmployeeId') AS employee_id,",
        "substr(date_jalali, 1, 7) AS month_raw,",
        "COUNT(*) AS record_count,",
        "COALESCE(SUM(CAST(COALESCE(json_extract(payload_json, '$.discount'), 0) AS INTEGER)), 0) AS discount_total,",
        "COALESCE(SUM(CASE WHEN json_extract(payload_json, '$.discountDeductFromSalary') = 1",
        "  THEN CAST(COALESCE(json_extract(payload_json, '$.discount'), 0) AS INTEGER) ELSE 0 END), 0) AS salary_deduction_total",
        "FROM payments",
        "WHERE json_extract(payload_json, '$.discountCategory') = 'employee'",
        "AND COALESCE(json_extract(payload_json, '$.discountEmployeeId'), '') <> ''",
        "AND (" + ranges + ")",
        "GROUP BY json_extract(payload_json, '$.discountEmployeeId'), substr(date_jalali, 1, 7)",
        "ORDER BY employee_id ASC, month_raw ASC",
      ].join(' ')
    ).all(...starts.flatMap((date, index) => [date, ends[index]]));

    const grouped = new Map();
    for (const row of rows) {
      const month = typeof row.month_raw === 'string' ? digits(row.month_raw).replace(/-/g, '/').slice(0, 7) : '';
      if (typeof row.employee_id !== 'string' || !row.employee_id.trim() ||
          !/^\d{4}\/(0[1-9]|1[0-2])$/.test(month) ||
          !Number.isSafeInteger(row.record_count) || row.record_count < 0 ||
          !Number.isSafeInteger(row.discount_total) || row.discount_total < 0 ||
          !Number.isSafeInteger(row.salary_deduction_total) || row.salary_deduction_total < 0) {
        throw new Error('خلاصه کسورات حقوق کارکنان از محدوده عددی امن خارج شده است.');
      }
      const key = row.employee_id + ':' + month;
      const current = grouped.get(key) || {
        employeeId: row.employee_id, month, recordCount: 0, discountTotal: 0, salaryDeductionTotal: 0,
      };
      current.recordCount += row.record_count;
      current.discountTotal += row.discount_total;
      current.salaryDeductionTotal += row.salary_deduction_total;
      if (![current.recordCount, current.discountTotal, current.salaryDeductionTotal].every(Number.isSafeInteger)) {
        throw new Error('خلاصه کسورات حقوق کارکنان از محدوده عددی امن خارج شده است.');
      }
      grouped.set(key, current);
    }
    return [...grouped.values()].sort((left, right) =>
      left.employeeId.localeCompare(right.employeeId) || left.month.localeCompare(right.month)
    );
  }

  getClinicRecord(key, id) {
    if (!['treatments', 'payments', 'installment_plans', 'claims', 'insurance_receipts', 'expenses', 'doctor_commission_payments'].includes(key) ||
        typeof id !== 'string' || !id.trim() || id.length > 128) {
      throw new Error('شناسه رکورد برای دریافت اطلاعات معتبر نیست.');
    }
    const table = COLLECTIONS[key].table;
    const row = this.db.prepare('SELECT payload_json FROM ' + table + ' WHERE record_id = ?').get(id);
    return row ? JSON.parse(row.payload_json) : null;
  }

  getDebtorPatients(options = {}) {
    const limit = options.limit === undefined ? 100 : options.limit;
    const offset = options.offset === undefined ? 0 : options.offset;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200 ||
        !Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000) {
      throw new Error('صفحه‌بندی گزارش بدهکاران معتبر نیست.');
    }
    const balanceExpression = "CAST(json_extract(payload_json, '$.balance') AS INTEGER)";
    const where = balanceExpression + ' > 0';
    const summary = this.db.prepare(
      'SELECT COUNT(*) AS total, COALESCE(SUM(' + balanceExpression + '), 0) AS balance_total FROM patients WHERE ' + where
    ).get();
    if (!Number.isSafeInteger(summary.total) || summary.total < 0 ||
        !Number.isSafeInteger(summary.balance_total) || summary.balance_total < 0) {
      throw new Error('خلاصه بدهی بیماران از محدوده عددی امن خارج شده است.');
    }
    const rows = this.db.prepare(
      'SELECT payload_json FROM patients WHERE ' + where +
      ' ORDER BY ordinal ASC LIMIT ? OFFSET ?'
    ).all(limit, offset).map(row => JSON.parse(row.payload_json));
    for (const patient of rows) {
      if (!Number.isSafeInteger(patient.balance) || patient.balance <= 0) {
        throw new Error('مبلغ مانده یک پرونده در گزارش بدهکاران معتبر نیست.');
      }
    }
    return {
      rows,
      total: summary.total,
      balanceTotal: summary.balance_total,
      hasMore: offset + rows.length < summary.total,
    };
  }

  getPatientsByFilter(options = {}) {
    const limit = options.limit === undefined ? 8 : options.limit;
    const offset = options.offset === undefined ? 0 : options.offset;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
        !Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000) {
      throw new Error('صفحه‌بندی فهرست بیماران معتبر نیست.');
    }
    const rawQuery = typeof options.query === 'string' ? options.query.trim() : '';
    if (rawQuery.length > 128) throw new Error('عبارت جستجوی پرونده بیش از حد طولانی است.');
    const where = [];
    const params = [];
    if (options.includeInactive === false) {
      where.push("COALESCE(json_extract(payload_json, '$.isActive'), 1) <> 0");
    }
    if (options.hasTreatmentDate !== undefined) {
      const dates = jalaliDateVariants(options.hasTreatmentDate);
      if (!dates.length) throw new Error('تاریخ مجاز جستجوی درمان بیمار معتبر نیست.');
      where.push(
        "EXISTS (SELECT 1 FROM treatments AS t WHERE t.patient_file_number = patients.file_number " +
        "AND t.date_jalali IN (" + dates.map(() => '?').join(', ') + ") " +
        "AND COALESCE(json_extract(t.payload_json, '$.isHiddenFromReception'), 0) <> 1 " +
        "AND COALESCE(json_extract(t.payload_json, '$.isInsuranceOnly'), 0) <> 1 " +
        "AND COALESCE(json_extract(t.payload_json, '$.serviceRole'), '') <> 'insurance_claim')"
      );
      params.push(...dates);
    }
    if (options.hasPaymentDate !== undefined) {
      const dates = jalaliDateVariants(options.hasPaymentDate);
      if (!dates.length) throw new Error('تاریخ مجاز جستجوی پرداخت بیمار معتبر نیست.');
      where.push(
        "EXISTS (SELECT 1 FROM payments AS p WHERE p.patient_file_number = patients.file_number " +
        "AND p.date_jalali IN (" + dates.map(() => '?').join(', ') + "))"
      );
      params.push(...dates);
    }

    const search = [];
    const queryDigits = (digits(rawQuery) || '').replace(/\D/g, '');
    const normalized = normalizePatientSearchText(rawQuery);
    if (rawQuery) {
      if (/^\d+$/.test(queryDigits)) {
        const fileNumber = Number(queryDigits);
        if (Number.isSafeInteger(fileNumber) && fileNumber > 0) {
          const exact = this.db.prepare(
            'SELECT payload_json FROM patients WHERE file_number = ?' +
            (where.length ? ' AND ' + where.join(' AND ') : '') + ' LIMIT 1'
          ).get(fileNumber, ...params);
          if (exact) return { rows: [JSON.parse(exact.payload_json)], total: 1, hasMore: false };
        }
        const upper = queryDigits + '\uffff';
        if (options.allowNationalIdSearch !== false) {
          search.push('(national_id >= ? AND national_id < ?)');
          params.push(queryDigits, upper);
        }
        for (const column of ['mobile_search', 'phone_search']) {
          search.push('(' + column + ' >= ? AND ' + column + ' < ?)');
          params.push(queryDigits, upper);
        }
      } else {
        if (!normalized) return { rows: [], total: 0, hasMore: false };
        const upper = normalized + '\uffff';
        for (const column of ['first_name_search', 'last_name_search', 'full_name_search']) {
          search.push('(' + column + ' >= ? AND ' + column + ' < ?)');
          params.push(normalized, upper);
        }
      }
      if (!search.length) return { rows: [], total: 0, hasMore: false };
      where.push('(' + search.join(' OR ') + ')');
    }

    const whereSql = where.length ? ' WHERE ' + where.join(' AND ') : '';
    const total = this.db.prepare('SELECT COUNT(*) AS total FROM patients' + whereSql).get(...params).total;
    const rows = this.db.prepare(
      'SELECT payload_json FROM patients' + whereSql + ' ORDER BY ordinal ASC LIMIT ? OFFSET ?'
    ).all(...params, limit, offset).map(row => JSON.parse(row.payload_json));
    return { rows, total, hasMore: offset + rows.length < total };
  }

  getPatientsByIds(ids) {
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 200 ||
        ids.some(id => typeof id !== 'string' || !id.trim() || id.length > 128) ||
        new Set(ids).size !== ids.length) {
      throw new Error('فهرست شناسه‌های پرونده برای دریافت محدود معتبر نیست.');
    }
    return this.db.prepare(
      'SELECT payload_json FROM patients WHERE record_id IN (' + ids.map(() => '?').join(', ') + ') ORDER BY ordinal ASC'
    ).all(...ids).map(row => JSON.parse(row.payload_json));
  }

  getMaximumPatientFileNumber() {
    const value = this.db.prepare('SELECT COALESCE(MAX(file_number), 0) AS value FROM patients').get().value;
    if (!Number.isSafeInteger(value) || value < 0 || value >= Number.MAX_SAFE_INTEGER) {
      throw new Error('ظرفیت شماره‌گذاری پرونده‌ها تمام شده است.');
    }
    return value;
  }

  getPatientById(id) {
    if (typeof id !== 'string' || !id.trim() || id.length > 128) {
      throw new Error('شناسه بیمار برای دریافت پرونده معتبر نیست.');
    }
    const row = this.db.prepare('SELECT payload_json FROM patients WHERE record_id = ?').get(id);
    return row ? JSON.parse(row.payload_json) : null;
  }

  getPatientCreationMetadata(nationalId, excludeRecordId = null) {
    const normalizedNationalId = digits(nationalId);
    if (!normalizedNationalId || !/^\d{10}$/.test(normalizedNationalId)) {
      throw new Error('کد ملی برای ثبت پرونده معتبر نیست.');
    }
    const duplicate = this.db.prepare('SELECT 1 AS found FROM patients WHERE national_id = ? AND (? IS NULL OR record_id <> ?) LIMIT 1')
      .get(normalizedNationalId, excludeRecordId, excludeRecordId);
    const maximum = this.db.prepare('SELECT COALESCE(MAX(file_number), 0) AS value FROM patients').get().value;
    if (!Number.isSafeInteger(maximum) || maximum < 0 || maximum >= Number.MAX_SAFE_INTEGER) {
      throw new Error('ظرفیت شماره‌گذاری پرونده‌ها تمام شده است.');
    }
    return { duplicateNationalId: Boolean(duplicate), nextFileNumber: maximum + 1 };
  }

  getPatientByFileNumber(fileNumber) {
    const normalized = intOrNull(fileNumber);
    if (!Number.isSafeInteger(normalized) || normalized <= 0) throw new Error('شماره پرونده معتبر نیست.');
    const row = this.db.prepare('SELECT payload_json FROM patients WHERE file_number = ?').get(normalized);
    return row ? JSON.parse(row.payload_json) : null;
  }

  getPatientTreatmentOverview(fileNumber, insurerId = null, referralLetter = null, options = {}) {
    const normalizedFileNumber = intOrNull(fileNumber);
    if (!Number.isSafeInteger(normalizedFileNumber) || normalizedFileNumber <= 0) {
      throw new Error('شماره پرونده برای خلاصه سوابق درمان معتبر نیست.');
    }
    if (insurerId !== null && (typeof insurerId !== 'string' || !insurerId.trim() || insurerId.length > 128)) {
      throw new Error('شناسه بیمه‌گر برای محاسبه سقف معرفی‌نامه معتبر نیست.');
    }

    const toothFilters = [
      'patient_file_number = ?',
      "COALESCE(json_extract(payload_json, '$.serviceRole'), '') <> 'insurance_claim'",
      "json_type(payload_json, '$.toothNumber') IN ('integer', 'real', 'text')",
      "CAST(json_extract(payload_json, '$.toothNumber') AS INTEGER) > 0",
    ];
    if (options.excludeHidden === true) {
      toothFilters.push("COALESCE(json_extract(payload_json, '$.isHiddenFromReception'), 0) <> 1");
    }
    if (options.excludeInsuranceOnly === true) {
      toothFilters.push("COALESCE(json_extract(payload_json, '$.isInsuranceOnly'), 0) <> 1");
    }
    const dateVariants = options.dateJalali ? jalaliDateVariants(options.dateJalali) : [];
    if (options.dateJalali && !dateVariants.length) {
      throw new Error('تاریخ خلاصه سوابق درمان معتبر نیست.');
    }
    if (dateVariants.length) {
      toothFilters.push('date_jalali IN (' + dateVariants.map(() => '?').join(', ') + ')');
    }
    const toothRows = this.db.prepare(
      "SELECT DISTINCT CAST(json_extract(payload_json, '$.toothNumber') AS INTEGER) AS tooth_number " +
      "FROM treatments WHERE " + toothFilters.join(' AND ') + " ORDER BY tooth_number"
    ).all(normalizedFileNumber, ...dateVariants);
    const toothNumbers = toothRows.map(row => row.tooth_number)
      .filter(value => Number.isSafeInteger(value) && value > 0);

    let referralInsuranceUsage = 0;
    if (referralLetter !== null) {
      if (!insurerId || !referralLetter || typeof referralLetter !== 'object' ||
          typeof referralLetter.id !== 'string' || !referralLetter.id.trim() ||
          typeof referralLetter.number !== 'string' || typeof referralLetter.dateJalali !== 'string') {
        throw new Error('معرفی‌نامه برای محاسبه سقف بیمه معتبر نیست.');
      }
      const rows = this.db.prepare(
        [
          "SELECT CASE",
          "  WHEN json_type(c.payload_json, '$.expectedInsuranceAmount') IS NOT NULL",
          "    THEN json_extract(c.payload_json, '$.expectedInsuranceAmount')",
          "  ELSE COALESCE(",
          "    json_extract(CASE",
          "      WHEN COALESCE(json_extract(billing.payload_json, '$.serviceRole'), '') = 'insurance_claim'",
          "        AND parent.record_id IS NOT NULL THEN parent.payload_json",
          "      ELSE billing.payload_json",
          "    END, '$.insuranceShare'),",
          "    json_extract(c.payload_json, '$.claimedAmount')",
          "  )",
          "END AS insurance_usage",
          "FROM claims AS c",
          "LEFT JOIN treatments AS billing ON billing.record_id = c.treatment_id",
          "LEFT JOIN treatments AS parent ON parent.record_id = json_extract(billing.payload_json, '$.parentTreatmentId')",
          "WHERE c.patient_file_number = ? AND c.insurer_id = ?",
          "AND (json_extract(c.payload_json, '$.referralLetterId') = ? OR",
          "  (COALESCE(json_extract(c.payload_json, '$.referralLetterId'), '') = ''",
          "   AND json_extract(c.payload_json, '$.letterOfIntroNumber') = ?",
          "   AND json_extract(c.payload_json, '$.letterOfIntroDateJalali') = ?))",
          "ORDER BY c.ordinal ASC",
        ].join(' ')
      ).all(
        normalizedFileNumber, insurerId, referralLetter.id,
        referralLetter.number, referralLetter.dateJalali,
      );

      let total = 0;
      for (const row of rows) {
        const amount = row.insurance_usage;
        if (!Number.isSafeInteger(amount) || amount < 0) {
          referralInsuranceUsage = null;
          break;
        }
        total += amount;
        if (!Number.isSafeInteger(total)) {
          referralInsuranceUsage = null;
          break;
        }
      }
      if (referralInsuranceUsage !== null) referralInsuranceUsage = total;
    }

    return { toothNumbers, referralInsuranceUsage };
  }

  getReferralInsuranceCapContext(fileNumber, insurerId, referralLetter) {
    if (!Number.isSafeInteger(fileNumber) || fileNumber <= 0 ||
        typeof insurerId !== 'string' || !insurerId.trim() ||
        !referralLetter || typeof referralLetter !== 'object' ||
        typeof referralLetter.id !== 'string' || !referralLetter.id.trim()) {
      throw new Error('شناسه پرونده، بیمه‌گر یا معرفی‌نامه برای بررسی سقف معتبر نیست.');
    }
    const claims = this.db.prepare(
      "SELECT payload_json FROM claims WHERE patient_file_number = ? AND insurer_id = ? AND (json_extract(payload_json, '$.referralLetterId') = ? OR (COALESCE(json_extract(payload_json, '$.referralLetterId'), '') = '' AND json_extract(payload_json, '$.letterOfIntroNumber') = ? AND json_extract(payload_json, '$.letterOfIntroDateJalali') = ?)) ORDER BY ordinal ASC"
    ).all(fileNumber, insurerId, referralLetter.id, referralLetter.number ?? null, referralLetter.dateJalali ?? null)
      .map(row => JSON.parse(row.payload_json));
    if (!claims.length) return { claims: [], treatments: [] };
    const claimIds = claims.map(claim => claim.id);
    const treatments = this.getTreatmentsForClaims(claimIds);
    return { claims, treatments };
  }

  writeInventoryTransactionChanges(changes) {
    if (!changes || !Array.isArray(changes.upsert) || !changes.upsert.length || changes.upsert.length > 200) {
      throw new Error('فهرست تغییرات افزایشی گردش انبار معتبر نیست.');
    }
    const allowed = new Set(['id', 'itemId', 'itemName', 'type', 'quantity', 'dateJalali', 'description', 'createdBy']);
    const minimum = this.db.prepare('SELECT MIN(ordinal) AS value FROM inventory_tx').get().value;
    const firstOrdinal = minimum === null ? 0 : minimum - changes.upsert.length;
    if (!Number.isSafeInteger(firstOrdinal) || !Number.isSafeInteger(firstOrdinal + changes.upsert.length - 1)) {
      throw new Error('ترتیب ثبت گردش انبار از محدوده عددی امن خارج شده است.');
    }
    const insert = this.db.prepare(INSERT_SQL.inventory_tx);
    const existing = this.db.prepare('SELECT 1 FROM inventory_tx WHERE record_id = ?');
    changes.upsert.forEach((record, index) => {
      if (!record || typeof record !== 'object' || Array.isArray(record) ||
          Object.keys(record).some(field => !allowed.has(field)) ||
          typeof record.id !== 'string' || !record.id.trim() || record.id.length > 128 ||
          typeof record.itemId !== 'string' || !record.itemId.trim() || record.itemId.length > 128 ||
          typeof record.itemName !== 'string' || !record.itemName.trim() || record.itemName.length > 160 ||
          !['in', 'out'].includes(record.type) || !Number.isSafeInteger(record.quantity) || record.quantity <= 0 ||
          typeof record.dateJalali !== 'string' || !record.dateJalali.trim() ||
          typeof record.description !== 'string' || record.description.length > 500 ||
          typeof record.createdBy !== 'string' || !record.createdBy.trim() || record.createdBy.length > 120) {
        throw new Error('اطلاعات گردش انبار برای ذخیره افزایشی معتبر نیست.');
      }
      if (existing.get(record.id)) throw new Error('شناسه گردش انبار قبلاً ثبت شده است؛ تاریخچه گردش‌ها قابل بازنویسی نیست.');
      insert.run(record.id, firstOrdinal + index, ...COLLECTIONS.inventory_tx.columns(record), JSON.stringify(record));
    });
    const updated = this.db.prepare("UPDATE collection_counters SET record_count = record_count + ? WHERE collection = 'inventory_tx'").run(changes.upsert.length);
    if (updated.changes !== 1) throw new Error('شمارنده تاریخچه گردش انبار در دسترس نیست؛ ثبت تغییر متوقف شد.');
    this.db.prepare("INSERT OR IGNORE INTO collection_state(collection) VALUES ('inventory_tx')").run();
  }

  writeAuditChanges(changes) {
    const rows = changes.upsert;
    const minimum = this.db.prepare('SELECT MIN(ordinal) AS value FROM audit').get().value;
    const firstOrdinal = minimum === null ? 0 : minimum - rows.length;
    if (!Number.isSafeInteger(firstOrdinal) || !Number.isSafeInteger(firstOrdinal + rows.length - 1)) {
      throw new Error('ترتیب ثبت رویدادهای ممیزی از محدوده عددی امن خارج است.');
    }
    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO audit(record_id, ordinal, actor_id, module, action, timestamp_jalali, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    let insertedCount = 0;
    rows.forEach((record, index) => {
      insertedCount += insert.run(record.id, firstOrdinal + index,
        record.actorId ?? null, record.module ?? null, record.action ?? null,
        record.timestampJalali ?? null, JSON.stringify(record)).changes;
    });
    if (insertedCount > 0) {
      this.db.prepare("UPDATE collection_counters SET record_count = record_count + ? WHERE collection = 'audit'").run(insertedCount);
    }
    this.db.prepare("INSERT OR IGNORE INTO collection_state(collection) VALUES ('audit')").run();
  }

  writeActivityChanges(changes) {
    const prepared = [];
    for (const [key, patch] of Object.entries(changes)) {
      const table = COLLECTIONS[key].table;
      const columns = this.db.pragma('table_info(' + table + ')').map(column => column.name);
      const mutableColumns = columns.filter(column => column !== 'record_id');
      if (!columns.includes('record_id') || !mutableColumns.length) {
        throw new Error('ساختار جدول برای تغییر رکوردی معتبر نیست.');
      }
      const upsertSql = INSERT_SQL[key] + ' ON CONFLICT(record_id) DO UPDATE SET ' +
        mutableColumns.map(column => column + ' = excluded.' + column).join(', ');
      prepared.push({
        key,
        table,
        patch,
        existingOrdinal: this.db.prepare('SELECT ordinal FROM ' + table + ' WHERE record_id = ?'),
        nextOrdinal: this.db.prepare('SELECT COALESCE(MIN(ordinal), 0) - 1 AS value FROM ' + table),
        upsert: this.db.prepare(upsertSql),
        remove: this.db.prepare('DELETE FROM ' + table + ' WHERE record_id = ?'),
      });
    }
    for (const entry of prepared) {
      const existingOrdinals = new Map(entry.patch.upsert.map(record => [
        record.id, entry.existingOrdinal.get(record.id)?.ordinal ?? null,
      ]));
      const newRecordCount = [...existingOrdinals.values()].filter(ordinal => ordinal === null).length;
      let nextOrdinal = entry.nextOrdinal.get().value - Math.max(0, newRecordCount - 1);
      for (const record of entry.patch.upsert) {
        const previousOrdinal = existingOrdinals.get(record.id);
        const ordinal = previousOrdinal === null ? nextOrdinal++ : previousOrdinal;
        entry.upsert.run(record.id, ordinal, ...COLLECTIONS[entry.key].columns(record), JSON.stringify(record));
      }
      for (const id of entry.patch.deleteIds) entry.remove.run(id);
      this.db.prepare('INSERT OR IGNORE INTO collection_state(collection) VALUES (?)').run(entry.key);
    }
  }

  getActivityRecord(key, id) {
    if (!['appointments', 'treatments', 'payments'].includes(key) || typeof id !== 'string' || !id.trim() || id.length > 128) {
      throw new Error('شناسه سابقه مالی معتبر نیست.');
    }
    const table = COLLECTIONS[key].table;
    const row = this.db.prepare('SELECT payload_json FROM ' + table + ' WHERE record_id = ?').get(id);
    return row ? JSON.parse(row.payload_json) : null;
  }

  getMaximumReceiptNumber() {
    return this.db.prepare('SELECT COALESCE(MAX(receipt_number), 5000) AS value FROM payments').get().value;
  }

  setItem(key, value) { this.setMany({ [key]: value }); }

  setMany(values) {
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('درخواست ذخیره گروهی معتبر نیست.');
    assertPayloadSize(values);
    if (Object.prototype.hasOwnProperty.call(values, 'patients') &&
        Object.prototype.hasOwnProperty.call(values, 'patient_changes')) {
      throw new Error('ذخیره هم‌زمان جایگزینی کامل و تغییر محدود پرونده‌های بیمار مجاز نیست.');
    }
    if (Object.prototype.hasOwnProperty.call(values, 'audit') && Object.prototype.hasOwnProperty.call(values, 'audit_changes')) {
      throw new Error('ذخیره هم‌زمان جایگزینی کامل و ثبت افزایشی گزارش ممیزی مجاز نیست.');
    }
    if (Object.prototype.hasOwnProperty.call(values, 'inventory_tx') && Object.prototype.hasOwnProperty.call(values, 'inventory_tx_changes')) {
      throw new Error('ذخیره هم‌زمان فهرست کامل و تغییرات افزایشی گردش انبار مجاز نیست.');
    }
    const parsed = Object.entries(values).map(([key, value]) => [key,
      key === 'activity_changes' ? parseActivityChanges(value)
        : key === 'patient_changes' ? parsePatientChanges(value)
          : key === 'insurance_receipt_changes' ? parseInsuranceReceiptChanges(value)
            : key === 'expense_changes' ? parseExpenseChanges(value)
              : key === 'audit_changes' ? parseAuditChanges(value)
                : key === 'inventory_tx_changes' ? parseInventoryTransactionChanges(value)
                  : parseValue(key, value)]);
    const transaction = this.db.transaction(() => {
      this.db.pragma('defer_foreign_keys = ON');
      const pendingDeletes = new Map();
      for (const [key, data] of parsed) {
        if (key === 'activity_changes') {
          this.writeActivityChanges(data);
          continue;
        }
        if (key === 'patient_changes') {
          this.writePatientChanges(data);
          continue;
        }
        if (key === 'insurance_receipt_changes') {
          this.writeInsuranceReceiptChanges(data);
          continue;
        }
        if (key === 'expense_changes') {
          this.writeExpenseChanges(data);
          continue;
        }
        if (key === 'audit_changes') {
          this.writeAuditChanges(data);
          continue;
        }
        if (key === 'inventory_tx_changes') {
          this.writeInventoryTransactionChanges(data);
          continue;
        }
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
      if (parsed.some(([key]) => key === 'audit')) {
        this.db.prepare("UPDATE collection_counters SET record_count = (SELECT COUNT(*) FROM audit) WHERE collection = 'audit'").run();
      }
      if (parsed.some(([key]) => key === 'inventory_tx')) {
        this.db.prepare("UPDATE collection_counters SET record_count = (SELECT COUNT(*) FROM inventory_tx) WHERE collection = 'inventory_tx'").run();
      }
    });
    transaction();
    this.assertForeignKeys();
  }

  syncPatientReferralRows(patient) {
    if (!patient || typeof patient.id !== 'string' || !patient.id.trim()) {
      throw new Error('شناسه پرونده برای به‌روزرسانی نمایه معرفی‌نامه معتبر نیست.');
    }
    this.db.prepare('DELETE FROM patient_referrals WHERE patient_record_id = ?').run(patient.id);
    const letters = Array.isArray(patient.referralLetters) ? patient.referralLetters : [];
    const insert = this.db.prepare(
      'INSERT INTO patient_referrals(referral_id, patient_record_id, insurer_id, ordinal, payload_json) VALUES (?, ?, ?, ?, ?)'
    );
    letters.forEach((letter, ordinal) => {
      if (!letter || typeof letter !== 'object' || Array.isArray(letter) ||
          typeof letter.id !== 'string' || !letter.id.trim() ||
          typeof letter.insurerId !== 'string' || !letter.insurerId.trim()) return;
      insert.run(letter.id, patient.id, letter.insurerId, ordinal, JSON.stringify(letter));
    });
  }

  getPatientOrganizationOptions(limit = 200) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
      throw new Error('تعداد گزینه‌های سازمان معتبر نیست.');
    }
    const organization = "TRIM(COALESCE(json_extract(payload_json, '$.organizationName'), ''))";
    const rows = this.db.prepare(
      'SELECT DISTINCT ' + organization + ' AS value FROM patients ' +
      'WHERE ' + organization + " <> '' ORDER BY value COLLATE NOCASE ASC LIMIT ?"
    ).all(limit + 1).map(row => row.value).filter(value => typeof value === 'string' && value.length > 0);
    return {
      values: rows.slice(0, limit),
      hasMore: rows.length > limit,
    };
  }

  getPatientReferralsByInsurer(insurerId, options = {}) {
    if (typeof insurerId !== 'string' || !insurerId.trim() || insurerId.length > 128) {
      throw new Error('شناسه بیمه برای فهرست معرفی‌نامه‌ها معتبر نیست.');
    }
    const limit = options.limit === undefined ? 100 : options.limit;
    const offset = options.offset === undefined ? 0 : options.offset;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
        !Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000) {
      throw new Error('صفحه‌بندی معرفی‌نامه‌های بیمه معتبر نیست.');
    }
    const where = [
      'pr.insurer_id = ?',
      "COALESCE(json_extract(p.payload_json, '$.isActive'), 1) <> 0",
    ];
    const params = [insurerId];
    const total = this.db.prepare(
      'SELECT COUNT(*) AS total FROM patient_referrals AS pr INNER JOIN patients AS p ON p.record_id = pr.patient_record_id WHERE ' + where.join(' AND ')
    ).get(...params).total;
    const rows = this.db.prepare(
      'SELECT p.payload_json AS patient_json, pr.payload_json AS referral_json ' +
      'FROM patient_referrals AS pr INNER JOIN patients AS p ON p.record_id = pr.patient_record_id ' +
      'WHERE ' + where.join(' AND ') +
      ' ORDER BY p.ordinal ASC, pr.ordinal ASC LIMIT ? OFFSET ?'
    ).all(...params, limit, offset).map(row => ({
      patient: JSON.parse(row.patient_json),
      letter: JSON.parse(row.referral_json),
    }));
    if (!Number.isSafeInteger(total) || total < 0) {
      throw new Error('تعداد معرفی‌نامه‌های بیمه از محدوده عددی امن خارج شده است.');
    }
    return { rows, total, hasMore: offset + rows.length < total };
  }

  writeExpenseChanges(changes) {
    if (!changes || !Array.isArray(changes.upsert) || !changes.upsert.length || changes.upsert.length > 200) {
      throw new Error('فهرست تغییرات محدود هزینه‌ها معتبر نیست.');
    }
    const columns = this.db.pragma('table_info(expenses)').map(column => column.name);
    if (!columns.includes('record_id')) throw new Error('ساختار جدول هزینه‌ها برای ذخیره محدود معتبر نیست.');
    const insert = this.db.prepare(INSERT_SQL.expenses);
    let nextOrdinal = this.db.prepare('SELECT COALESCE(MAX(ordinal), -1) + 1 AS value FROM expenses').get().value;
    const findExisting = this.db.prepare('SELECT 1 FROM expenses WHERE record_id = ?');
    for (const expense of changes.upsert) {
      if (!expense || typeof expense !== 'object' || Array.isArray(expense) ||
          typeof expense.id !== 'string' || !expense.id.trim() || expense.id.length > 128 ||
          !Number.isSafeInteger(expense.amount) || expense.amount <= 0 ||
          typeof expense.dateJalali !== 'string' || !expense.dateJalali.trim()) {
        throw new Error('اطلاعات هزینه برای ذخیره محدود معتبر نیست.');
      }
      if (findExisting.get(expense.id)) {
        throw new Error('شناسه هزینه قبلاً ثبت شده است؛ هزینه‌های ثبت‌شده قابل بازنویسی نیستند.');
      }
      insert.run(expense.id, nextOrdinal++, ...COLLECTIONS.expenses.columns(expense), JSON.stringify(expense));
    }
    this.db.prepare("INSERT OR IGNORE INTO collection_state(collection) VALUES ('expenses')").run();
  }

  writeInsuranceReceiptChanges(changes) {
    if (!changes || !Array.isArray(changes.upsert) || !changes.upsert.length || changes.upsert.length > 200) {
      throw new Error('فهرست تغییرات محدود رسیدهای بیمه معتبر نیست.');
    }
    const columns = this.db.pragma('table_info(insurance_receipts)').map(column => column.name);
    const mutableColumns = columns.filter(column => column !== 'record_id');
    if (!columns.includes('record_id') || !mutableColumns.length) {
      throw new Error('ساختار جدول وصول بیمه برای ذخیره محدود معتبر نیست.');
    }
    const insert = this.db.prepare(INSERT_SQL.insurance_receipts);
    let nextOrdinal = this.db.prepare('SELECT COALESCE(MAX(ordinal), -1) + 1 AS value FROM insurance_receipts').get().value;
    const findExisting = this.db.prepare('SELECT payload_json FROM insurance_receipts WHERE record_id = ?');
    for (const receipt of changes.upsert) {
      if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) ||
          typeof receipt.id !== 'string' || !receipt.id.trim() ||
          typeof receipt.claimId !== 'string' || !receipt.claimId.trim() ||
          typeof receipt.treatmentId !== 'string' || !receipt.treatmentId.trim() ||
          typeof receipt.insurerId !== 'string' || !receipt.insurerId.trim() ||
          !Number.isSafeInteger(receipt.fileNumber) || receipt.fileNumber <= 0 ||
          !Number.isSafeInteger(receipt.amount) || receipt.amount <= 0) {
        throw new Error('اطلاعات رسید وصول بیمه برای ذخیره محدود معتبر نیست.');
      }
      if (findExisting.get(receipt.id)) {
        throw new Error('شناسه رسید وصول بیمه قبلاً ثبت شده است؛ رسیدهای ثبت‌شده قابل بازنویسی نیستند.');
      }
      insert.run(receipt.id, nextOrdinal++, ...COLLECTIONS.insurance_receipts.columns(receipt), JSON.stringify(receipt));
    }
    this.db.prepare("INSERT OR IGNORE INTO collection_state(collection) VALUES ('insurance_receipts')").run();
  }

  writePatientChanges(changes) {
    if (!changes || !Array.isArray(changes.upsert) || !changes.upsert.length || changes.upsert.length > 200) {
      throw new Error('فهرست تغییرات محدود پرونده‌های بیمار معتبر نیست.');
    }
    const columns = this.db.pragma('table_info(patients)').map(column => column.name);
    const mutableColumns = columns.filter(column => column !== 'record_id');
    const upsertSql = INSERT_SQL.patients + ' ON CONFLICT(record_id) DO UPDATE SET ' +
      mutableColumns.map(column => column + ' = excluded.' + column).join(', ');
    const upsert = this.db.prepare(upsertSql);
    let nextOrdinal = this.db.prepare('SELECT COALESCE(MAX(ordinal), -1) + 1 AS value FROM patients').get().value;
    const existingOrdinal = this.db.prepare('SELECT ordinal FROM patients WHERE record_id = ?');
    for (const record of changes.upsert) {
      if (!record || typeof record !== 'object' || Array.isArray(record) ||
          typeof record.id !== 'string' || !record.id.trim() ||
          !Number.isSafeInteger(record.fileNumber) || record.fileNumber <= 0) {
        throw new Error('رکورد پرونده بیمار برای ذخیره محدود معتبر نیست.');
      }
      const previous = existingOrdinal.get(record.id);
      const ordinal = previous ? previous.ordinal : nextOrdinal++;
      upsert.run(record.id, ordinal, ...COLLECTIONS.patients.columns(record), JSON.stringify(record));
      this.syncPatientReferralRows(record);
    }
    this.db.prepare("INSERT OR IGNORE INTO collection_state(collection) VALUES ('patients')").run();
  }

  writeCollection(key, data, options = {}) {
    if (SETTINGS.has(key)) {
      this.db.prepare('INSERT INTO clinic_settings(setting_key, payload_json) VALUES (?, ?) ON CONFLICT(setting_key) DO UPDATE SET payload_json = excluded.payload_json')
        .run(key, JSON.stringify(data));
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
    normalizedData.forEach((record, ordinal) => {
      upsert.run(record.id, ordinal, ...COLLECTIONS[key].columns(record), JSON.stringify(record));
      if (key === 'patients') this.syncPatientReferralRows(record);
    });
    this.db.prepare('INSERT OR IGNORE INTO collection_state(collection) VALUES (?)').run(key);
    if (!options.deferDeletes) this.deleteMissingRecords(key, normalizedData);
  }

  deleteMissingRecords(key, data) {
    const table = COLLECTIONS[key].table;
    const retainedIds = new Set(data.map((record) => record.id));
    const existingIds = this.db.prepare('SELECT record_id FROM ' + table).all();
    const remove = this.db.prepare('DELETE FROM ' + table + ' WHERE record_id = ?');
    for (const { record_id: id } of existingIds) {
      if (!retainedIds.has(id)) remove.run(id);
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
      this.db.prepare('DELETE FROM clinic_settings').run();
      this.db.prepare('DELETE FROM collection_state').run();
      for (const [key, data] of parsed) this.writeCollection(key, data);
      // A full restore replaces the append-only audit table as a whole. Keep the
      // persisted counter in the same transaction so paged history totals cannot
      // refer to the pre-restore database.
      this.db.prepare("UPDATE collection_counters SET record_count = (SELECT COUNT(*) FROM audit) WHERE collection = 'audit'").run();
      this.db.prepare("UPDATE collection_counters SET record_count = (SELECT COUNT(*) FROM inventory_tx) WHERE collection = 'inventory_tx'").run();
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

  isCollectionInitialized(key) {
    if (!Object.prototype.hasOwnProperty.call(COLLECTIONS, key)) {
      throw new Error('نام مجموعه برای بررسی مقداردهی اولیه معتبر نیست.');
    }
    const marker = this.db.prepare('SELECT 1 FROM collection_state WHERE collection = ?').get(key);
    if (marker) return true;
    const table = COLLECTIONS[key].table;
    return Boolean(this.db.prepare('SELECT 1 FROM ' + table + ' LIMIT 1').get());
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

module.exports = { ClinicSqliteStore, STORAGE_KEYS, COLLECTIONS, SCHEMA_VERSION, parseValue, parsePatientChanges };
