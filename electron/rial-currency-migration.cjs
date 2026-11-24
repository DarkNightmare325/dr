'use strict';

/**
 * Rial-only compatibility gate.
 *
 * Monetary values are already stored as integer Rials. This module must never
 * scale, infer, rebuild, or recalculate historical financial values.
 * Unmarked legacy snapshots are rejected without modifying their source.
 */
function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function currencyError(source) {
  const collectionKeys = [
    'patients', 'appointments', 'treatments', 'payments',
    'installmentPlans', 'installment_plans', 'insurers', 'claims',
    'insurance_receipts', 'expenses', 'staff', 'staffList', 'shifts',
    'doctor_commission_payments', 'doctorCommissionPayments',
    'doctor_payroll_payments', 'doctorPayrollPayments',
    'inventory', 'inventory_tx', 'inventoryTransactions',
    'configurableOptions', 'featureFlags', 'auditLogs',
  ];
  const hasOtherRecords = collectionKeys.some(key =>
    Array.isArray(source?.[key]) && source[key].length > 0);
  const tariffOnly = Array.isArray(source?.tariffs) &&
    source.tariffs.length > 0 && !hasOtherRecords;
  const message = tariffOnly
    ? 'واحد پول تعرفه‌های اطلاعات قدیمی صریحاً ریال (IRR) نیست؛ برای جلوگیری از تغییر مبلغ‌ها، فایل بدون تغییر حفظ شد و بازیابی متوقف شد.'
    : 'واحد پول اطلاعات قدیمی صریحاً ریال (IRR) نیست؛ برای جلوگیری از تغییر مبلغ‌ها، فایل بدون تغییر حفظ شد و بازیابی خودکار انجام نشد.';
  const error = new Error(message);
  error.code = 'ERR_RIAL_CURRENCY_MIGRATION';
  return error;
}

function normalizeLegacyRialData(source) {
  if (!isRecord(source)) throw new Error('ساختار داده برای بازیابی معتبر نیست.');
  if (source.currencyUnit !== 'IRR') throw currencyError(source);
  return source;
}

function normalizeLegacyStorageSnapshot(source) {
  if (!isRecord(source)) throw new Error('ساختار فایل ذخیره‌سازی قدیمی معتبر نیست.');
  if (source.currencyUnit !== 'IRR') throw currencyError(source);

  const read = (key) => {
    if (!Object.prototype.hasOwnProperty.call(source, key)) return undefined;
    let value = source[key];
    if (typeof value === 'string') {
      try { value = JSON.parse(value); }
      catch { throw new Error('مقدار قدیمی «' + key + '» قابل خواندن نیست؛ فایل اصلی بدون تغییر حفظ شد.'); }
    }
    return value;
  };
  const readArray = (key) => {
    const value = read(key);
    if (value === undefined) return [];
    if (!Array.isArray(value)) throw new Error('مجموعه قدیمی «' + key + '» آرایه معتبر نیست؛ فایل اصلی بدون تغییر حفظ شد.');
    return value;
  };

  const result = { ...source };
  delete result.currencyUnit;
  const mappings = [
    ['patients', 'patients'],
    ['appointments', 'appointments'],
    ['treatments', 'treatments'],
    ['payments', 'payments'],
    ['installment_plans', 'installment_plans'],
    ['insurers', 'insurers'],
    ['tariffs', 'tariffs'],
    ['claims', 'claims'],
    ['insurance_receipts', 'insurance_receipts'],
    ['expenses', 'expenses'],
    ['staff', 'staff'],
    ['shifts', 'shifts'],
    ['doctor_commission_payments', 'doctor_commission_payments'],
    ['doctor_payroll_payments', 'doctor_payroll_payments'],
    ['inventory', 'inventory'],
    ['inventory_tx', 'inventory_tx'],
    ['options', 'options'],
    ['features', 'features'],
    ['audit', 'audit'],
  ];
  for (const [storageKey] of mappings) {
    if (Object.prototype.hasOwnProperty.call(source, storageKey)) {
      result[storageKey] = readArray(storageKey);
    }
  }
  if (Object.prototype.hasOwnProperty.call(source, 'workday')) {
    result.workday = read('workday');
    if (result.workday !== undefined && !isRecord(result.workday)) {
      throw new Error('ساختار روز کاری در فایل ذخیره‌سازی قدیمی معتبر نیست؛ فایل اصلی بدون تغییر حفظ شد.');
    }
  }
  return result;
}

module.exports = { normalizeLegacyRialData, normalizeLegacyStorageSnapshot };
