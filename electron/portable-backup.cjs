'use strict';
const crypto = require('node:crypto');
const { normalizeLegacyRialData } = require('./rial-currency-migration.cjs');
const MAX_BACKUP_BYTES = 90 * 1024 * 1024;
const ITERATIONS = 600000;
const REQUIRED_ARRAYS = ['patients','appointments','treatments','payments','installmentPlans','insurers','tariffs','claims','expenses','staffList','shifts','inventory','inventoryTransactions','configurableOptions','featureFlags','auditLogs'];
function isRecord(value) { return Boolean(value) && typeof value === 'object' && !Array.isArray(value); }
function decodeBase64(value) {
  if (typeof value !== 'string' || !value || value.length % 4 !== 0 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) throw new Error('ساختار رمزنگاری فایل پشتیبان معتبر نیست.');
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value) throw new Error('کدگذاری فایل پشتیبان معتبر نیست.');
  return bytes;
}
function validateData(data) {
  if (!isRecord(data) || !REQUIRED_ARRAYS.every(key => Array.isArray(data[key]) &&
      data[key].every(item => isRecord(item) && typeof item.id === 'string' && item.id.trim()))) {
    throw new Error('ساختار مجموعه‌های فایل پشتیبان کامل یا معتبر نیست.');
  }
  if (!isRecord(data.workDay) || typeof data.workDay.dateJalali !== 'string' ||
      typeof data.workDay.isOpen !== 'boolean' || typeof data.workDay.openedAtJalali !== 'string') {
    throw new Error('اطلاعات روز کاری در فایل پشتیبان معتبر نیست.');
  }
  if (data.currencyUnit !== undefined && data.currencyUnit !== 'IRR') {
    throw new Error('واحد پول فایل پشتیبان ناشناخته است؛ بازیابی متوقف شد.');
  }
  if (data.users !== undefined && (!Array.isArray(data.users) ||
      !data.users.every(user => isRecord(user) && typeof user.id === 'string'))) throw new Error('فهرست حساب‌های کاربری فایل پشتیبان معتبر نیست.');
  if (data.doctorCommissionPayments !== undefined && (!Array.isArray(data.doctorCommissionPayments) ||
      !data.doctorCommissionPayments.every(item => isRecord(item) && typeof item.id === 'string'))) throw new Error('سوابق کارانه فایل پشتیبان معتبر نیست.');
  if (data.doctorPayrollPayments !== undefined && (!Array.isArray(data.doctorPayrollPayments) ||
      !data.doctorPayrollPayments.every(item => isRecord(item) && typeof item.id === 'string'))) throw new Error('سوابق تسویه کارانه فایل پشتیبان معتبر نیست.');
  if (data.insuranceReceipts !== undefined && (!Array.isArray(data.insuranceReceipts) ||
      !data.insuranceReceipts.every(item => isRecord(item) && typeof item.id === 'string'))) throw new Error('رسیدهای بیمه فایل پشتیبان معتبر نیست.');
  const users = data.users || [];
  if (!users.some(user => user.role === 'manager' && user.isActive !== false &&
      typeof user.passwordHash === 'string' && user.passwordHash.length > 0)) throw new Error('ساختار فایل پشتیبان فاقد حساب مدیر فعال یا هش رمز معتبر است.');
  return data;
}
function decryptBackup(raw, password) {
  if (typeof raw !== 'string' || Buffer.byteLength(raw, 'utf8') > 140 * 1024 * 1024) throw new Error('حجم فایل پشتیبان معتبر نیست.');
  let root;
  try { root = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw); }
  catch { throw new Error('فایل پشتیبان JSON معتبر نیست.'); }
  if (!isRecord(root)) throw new Error('ساختار فایل پشتیبان معتبر نیست.');
  let plaintext;
  if (root.schemaVersion === 3) {
    if (root.application !== 'saadat-clinic-desktop' || root.encryption !== 'AES-256-GCM' ||
        root.kdf !== 'PBKDF2-SHA-256' || root.iterations !== ITERATIONS ||
        typeof password !== 'string' || password.length < 12 || password.length > 128) {
      throw new Error('رمز یا مشخصات رمزنگاری فایل پشتیبان معتبر نیست.');
    }
    const salt = decodeBase64(root.salt), iv = decodeBase64(root.iv), ciphertext = decodeBase64(root.ciphertext);
    if (salt.length !== 16 || iv.length !== 12 || ciphertext.length < 16 || ciphertext.length > MAX_BACKUP_BYTES + 32) {
      throw new Error('اندازه داده رمزنگاری‌شده معتبر نیست.');
    }
    const key = crypto.pbkdf2Sync(Buffer.from(password, 'utf8'), salt, ITERATIONS, 32, 'sha256');
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
      plaintext = Buffer.concat([decipher.update(ciphertext.subarray(0, -16)), decipher.final()]).toString('utf8');
    } catch {
      throw new Error('رمز فایل پشتیبان صحیح نیست یا داده رمزنگاری‌شده آسیب دیده است.');
    }
  } else {
    plaintext = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  }
  if (Buffer.byteLength(plaintext, 'utf8') > MAX_BACKUP_BYTES) throw new Error('حجم اطلاعات بازیابی بیش از حد مجاز است.');
  let parsed;
  try { parsed = JSON.parse(plaintext); } catch { throw new Error('محتوای رمزگشایی‌شده فایل پشتیبان معتبر نیست.'); }
  if (!isRecord(parsed)) throw new Error('ساختار اطلاعات بازیابی معتبر نیست.');
  let sourceData = parsed;
  if (parsed.schemaVersion !== undefined || parsed.application !== undefined || parsed.data !== undefined) {
    if (parsed.schemaVersion !== 2 || parsed.application !== 'saadat-clinic-desktop' || !isRecord(parsed.data)) {
      throw new Error('نسخه یا شناسه برنامه در فایل پشتیبان معتبر نیست.');
    }
    sourceData = parsed.data;
  }
  // Only explicitly Rial-marked backups are accepted; no historical amount is scaled or inferred.
  if (sourceData.currencyUnit !== 'IRR' && Array.isArray(sourceData.tariffs) && sourceData.tariffs.length > 0) {
    const error = new Error('واحد پول تعرفه‌های فایل پشتیبان صریحاً ریال (IRR) نیست؛ فایل بدون تغییر حفظ شد و بازیابی متوقف شد.');
    error.code = 'ERR_RIAL_CURRENCY_MIGRATION';
    throw error;
  }
  return validateData(normalizeLegacyRialData(sourceData));
}
function createEncryptedBackup(raw, password, trustedUsers) {
  if (typeof raw !== 'string' || Buffer.byteLength(raw, 'utf8') > MAX_BACKUP_BYTES) throw new Error('حجم اطلاعات پشتیبان معتبر نیست.');
  if (typeof password !== 'string' || password.length < 12 || password.length > 128) throw new Error('رمز پشتیبان باید بین ۱۲ تا ۱۲۸ نویسه باشد.');
  let root;
  try { root = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw); }
  catch { throw new Error('ساختار اطلاعات پشتیبان معتبر نیست.'); }
  if (!isRecord(root) || root.schemaVersion !== 2 || root.application !== 'saadat-clinic-desktop' || !isRecord(root.data)) {
    throw new Error('نسخه یا شناسه اطلاعات پشتیبان معتبر نیست.');
  }
  if (!Array.isArray(trustedUsers)) throw new Error('فهرست امن حساب‌های کاربری در دسترس نیست.');
  if (root.data.currencyUnit !== 'IRR') {
    throw new Error('تهیه فایل پشتیبان جدید فقط از داده‌ای با واحد پول صریح ریال مجاز است.');
  }
  const data = { ...root.data, users: trustedUsers };
  validateData(data);
  const plaintext = JSON.stringify({ ...root, data });
  if (Buffer.byteLength(plaintext, 'utf8') > MAX_BACKUP_BYTES) throw new Error('حجم اطلاعات پشتیبان بیش از حد مجاز است.');
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(Buffer.from(password, 'utf8'), salt, ITERATIONS, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final(), cipher.getAuthTag()]);
  return JSON.stringify({
    schemaVersion: 3,
    application: 'saadat-clinic-desktop',
    encryption: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA-256',
    iterations: ITERATIONS,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  });
}

async function createStorageSnapshot(raw, password, credentials, verifyPassword, requireCredentials = true) {
  if (requireCredentials) {
    let envelope;
    try { envelope = JSON.parse(typeof raw === 'string' && raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw); } catch { throw new Error('فایل پشتیبان معتبر نیست.'); }
    if (!isRecord(envelope) || envelope.schemaVersion !== 3) throw new Error('برای بازیابی در حالت خرابی، فایل پشتیبان رمزنگاری‌شده نسخه جدید لازم است.');
  }
  const data = decryptBackup(raw, password);
  const users = data.users || [];
  if (requireCredentials) {
    const username = typeof credentials?.username === 'string' ? credentials.username.trim().toLowerCase() : '';
    const managerPassword = credentials?.password;
    const manager = users.find(user => user.role === 'manager' && user.isActive !== false &&
      user.username?.trim().toLowerCase() === username);
    if (!manager) throw new Error('نام کاربری مدیر واردشده در فایل پشتیبان پیدا نشد.');
    if (typeof managerPassword !== 'string' || !await verifyPassword(managerPassword, manager.passwordHash)) {
      throw new Error('نام کاربری یا رمز مدیر در نسخه پشتیبان صحیح نیست.');
    }
  }
  return {
    users: users.map(user => ({ ...user, mustChangePassword: user.mustChangePassword ?? false })),
    identity: data.clinicIdentity ?? data.identity ?? {},
    patients: data.patients,
    appointments: data.appointments,
    treatments: data.treatments,
    payments: data.payments,
    installment_plans: data.installmentPlans,
    insurers: data.insurers,
    tariffs: data.tariffs,
    claims: data.claims,
    insurance_receipts: data.insuranceReceipts || [],
    expenses: data.expenses,
    staff: data.staffList,
    shifts: data.shifts,
    doctor_commission_payments: data.doctorCommissionPayments || [],
    doctor_payroll_payments: data.doctorPayrollPayments || [],
    inventory: data.inventory,
    inventory_tx: data.inventoryTransactions,
    options: data.configurableOptions,
    features: data.featureFlags,
    audit: data.auditLogs,
    workday: data.workDay,
  };
}
module.exports = { decryptBackup, createEncryptedBackup, createStorageSnapshot };
