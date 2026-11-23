'use strict';

/**
 * One-way migration from the historical mixed-unit ledger to integer Iranian Rials.
 *
 * Before this migration, parseCurrencyNumber divided user-entered Rials by ten,
 * while the official Iran 1405-V1 tariff seed was already stored as Rials.
 * Tariff IDs are the provenance key: tar_* are app-created legacy Toman values;
 * iran-1405-v1-* values came from the official Rial tariff source.
 */
function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function toEnglishDigits(value) {
  return String(value ?? '')
    .replace(/[۰-۹]/g, digit => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
}

function safeAmount(value, label, allowNegative = false) {
  if (value === undefined || value === null) return value;
  if (!Number.isSafeInteger(value) || (!allowNegative && value < 0)) {
    throw new Error('مبلغ قدیمی در ' + label + ' عدد صحیح و معتبر نیست؛ مهاجرت بدون تغییر داده متوقف شد.');
  }
  return value;
}

function rialFromLegacyToman(value, label, allowNegative = false) {
  if (value === undefined || value === null) return value;
  const amount = safeAmount(value, label, allowNegative);
  const converted = amount * 10;
  if (!Number.isSafeInteger(converted)) {
    throw new Error('مبلغ ' + label + ' پس از تبدیل از محدوده عددی امن خارج می‌شود؛ مهاجرت متوقف شد.');
  }
  return converted;
}

function addSafe(left, right, label) {
  const total = left + right;
  if (!Number.isSafeInteger(total)) throw new Error('جمع مبالغ ' + label + ' از محدوده عددی امن خارج شد.');
  return total;
}

function tariffType(tariff) {
  return tariff.tariffType ?? (tariff.insuranceId ? 'insurance' : 'free');
}

function classifyTariff(tariff) {
  if (typeof tariff.id !== 'string') throw new Error('تعرفه‌ای بدون شناسه معتبر در داده قدیمی وجود دارد.');
  if (tariff.id.startsWith('iran-1405-v1-')) return 'IRR';
  if (tariff.id.startsWith('tar_')) return 'TOMAN';
  throw new Error(
    'واحد پول تعرفه «' + (tariff.serviceCode || tariff.serviceName || tariff.id) +
    '» از روی شناسه قابل تشخیص نیست. برای جلوگیری از تغییر اشتباه سوابق، مهاجرت متوقف شد.'
  );
}

function normalizeVersion(value) {
  return String(value ?? '').replace(/^تعرفه آزاد\s*·\s*/, '').trim();
}

function matchTariff(tariffs, code, version, insurerId, expectedType) {
  const normalizedCode = String(code ?? '').trim().toLocaleLowerCase('en');
  const normalizedTariffVersion = normalizeVersion(version).toLocaleLowerCase('en');
  if (!normalizedCode || !normalizedTariffVersion) return null;
  const matches = tariffs.filter(item =>
    String(item.serviceCode ?? '').trim().toLocaleLowerCase('en') === normalizedCode &&
    normalizeVersion(item.version).toLocaleLowerCase('en') === normalizedTariffVersion &&
    (expectedType === 'insurance'
      ? tariffType(item) === 'insurance' && item.insuranceId === insurerId
      : tariffType(item) === 'free')
  );
  if (matches.length > 1) {
    throw new Error('برای خدمت «' + code + '» و نسخه «' + version + '» بیش از یک تعرفه پیدا شد؛ مهاجرت مبالغ درمان مبهم است.');
  }
  return matches[0] || null;
}

function findReferralLetter(patient, treatment) {
  const letters = Array.isArray(patient?.referralLetters) ? patient.referralLetters : [];
  if (treatment.referralLetterId) {
    return letters.find(letter => letter.id === treatment.referralLetterId) || null;
  }
  return letters.find(letter =>
    letter.insurerId === treatment.insurerId &&
    letter.number === treatment.letterOfIntroNumber &&
    toEnglishDigits(letter.dateJalali) === toEnglishDigits(treatment.letterOfIntroDateJalali)
  ) || null;
}

function splitInsurance(performedAmount, insuranceBaseAmount, franchisePercent, label) {
  if (!Number.isSafeInteger(performedAmount) || performedAmount <= 0 ||
      !Number.isSafeInteger(insuranceBaseAmount) || insuranceBaseAmount <= 0 ||
      insuranceBaseAmount > performedAmount ||
      !Number.isFinite(franchisePercent) || franchisePercent < 0 || franchisePercent > 100) {
    throw new Error('مبنای تعرفه یا درصد فرانشیز درمان «' + label + '» برای بازسازی ریالی معتبر نیست.');
  }
  const basisPoints = Math.round(franchisePercent * 100);
  if (Math.abs(franchisePercent * 100 - basisPoints) > 0.000001) {
    throw new Error('درصد فرانشیز درمان «' + label + '» بیش از دو رقم اعشار دارد و قابل بازسازی نیست.');
  }
  const franchiseAmount = Number(
    (BigInt(insuranceBaseAmount) * BigInt(basisPoints) + 5000n) / 10000n
  );
  const insuranceShare = insuranceBaseAmount - franchiseAmount;
  const patientShare = performedAmount - insuranceShare;
  if (![franchiseAmount, insuranceShare, patientShare].every(Number.isSafeInteger) ||
      franchiseAmount < 0 || insuranceShare < 0 || patientShare < 0 ||
      insuranceShare + patientShare !== performedAmount) {
    throw new Error('تقسیم سهم بیمار و بیمه در درمان «' + label + '» معتبر نیست.');
  }
  return { franchiseAmount, insuranceShare, patientShare };
}

function snapshotForWorkDay(data) {
  const workDay = data.workDay;
  if (!isRecord(workDay) || !isRecord(workDay.snapshot)) return;
  const date = toEnglishDigits(workDay.dateJalali);
  const payments = (data.payments || []).filter(item => toEnglishDigits(item.dateJalali) === date);
  const receipts = (data.insuranceReceipts || []).filter(item => toEnglishDigits(item.dateJalali) === date);
  const expenses = (data.expenses || []).filter(item => toEnglishDigits(item.dateJalali) === date);
  const appointments = (data.appointments || []).filter(item => toEnglishDigits(item.dateJalali) === date);
  const treatments = (data.treatments || []).filter(item =>
    item.serviceRole !== 'insurance_claim' && toEnglishDigits(item.dateJalali) === date
  );
  const inventoryChanges = (data.inventoryTransactions || []).filter(item => toEnglishDigits(item.dateJalali) === date);
  const sum = (items, field, label) => items.reduce(
    (total, item) => addSafe(total, safeAmount(item[field] ?? 0, label), label),
    0
  );
  const cashCollected = sum(payments, 'cashAmount', 'دریافت نقد روز کاری');
  const posCollected = sum(payments, 'cardAmount', 'دریافت کارت روز کاری');
  const paymentRevenue = sum(payments, 'netAmount', 'درآمد پرداخت روز کاری');
  const insuranceCollected = sum(receipts, 'amount', 'وصول بیمه روز کاری');
  const expensesTotal = sum(expenses, 'amount', 'هزینه روز کاری');
  workDay.snapshot = {
    ...workDay.snapshot,
    appointmentsCount: appointments.length,
    treatmentsCount: treatments.length,
    grossRevenue: addSafe(paymentRevenue, insuranceCollected, 'درآمد ناخالص روز کاری'),
    insuranceCollected,
    cashCollected,
    posCollected,
    expensesTotal,
    inventoryChanges: inventoryChanges.length,
  };
}

function normalizeLegacyRialData(source) {
  if (!isRecord(source)) throw new Error('ساختار داده برای مهاجرت ریالی معتبر نیست.');
  if (source.currencyUnit === 'IRR') return source;
  if (source.currencyUnit !== undefined && source.currencyUnit !== null) {
    throw new Error('واحد پول فایل قدیمی ناشناخته است؛ مهاجرت خودکار انجام نشد.');
  }

  const data = JSON.parse(JSON.stringify(source));
  const array = key => Array.isArray(data[key]) ? data[key] : [];
  const tariffs = array('tariffs');

  for (const tariff of tariffs) {
    if (!isRecord(tariff)) throw new Error('ساختار تعرفه قدیمی معتبر نیست.');
    const unit = classifyTariff(tariff);
    if (unit === 'TOMAN') {
      for (const field of ['freePrice', 'contractPrice', 'insuranceShare', 'patientShare']) {
        tariff[field] = rialFromLegacyToman(tariff[field] ?? 0, 'تعرفه ' + tariff.id + ' / ' + field);
      }
    } else {
      for (const field of ['freePrice', 'contractPrice', 'insuranceShare', 'patientShare']) {
        safeAmount(tariff[field] ?? 0, 'تعرفه رسمی ' + tariff.id + ' / ' + field);
      }
    }
    const type = tariffType(tariff);
    const freePrice = tariff.freePrice ?? 0;
    const contractPrice = tariff.contractPrice ?? 0;
    const insuranceShare = tariff.insuranceShare ?? 0;
    const patientShare = tariff.patientShare ?? 0;
    const allocatedShares = addSafe(insuranceShare, patientShare, 'سهم‌های تعرفه ' + tariff.id);
    if (type === 'free') {
      if (freePrice <= 0 || contractPrice !== freePrice || insuranceShare !== 0 || patientShare !== 0) {
        throw new Error('ساختار تعرفه آزاد ' + tariff.id + ' با قیمت و سهم‌های ذخیره‌شده سازگار نیست؛ مهاجرت متوقف شد.');
      }
    } else if (contractPrice <= 0 ||
        (allocatedShares !== 0 && allocatedShares !== contractPrice)) {
      throw new Error('ساختار تعرفه بیمه ' + tariff.id + ' با مبلغ قرارداد و سهم‌های ذخیره‌شده سازگار نیست؛ مهاجرت متوقف شد.');
    }
  }

  // Every pre-migration cap entered through parseCurrencyNumber and was held as Toman.
  for (const insurer of array('insurers')) {
    if (insurer.capAmount !== undefined && insurer.capAmount !== null) {
      insurer.capAmount = rialFromLegacyToman(insurer.capAmount, 'سقف بیمه‌گر ' + insurer.name);
    }
  }
  const patients = array('patients');
  const patientsByFile = new Map(patients.map(patient => [patient.fileNumber, patient]));
  for (const patient of patients) {
    if (Array.isArray(patient.referralLetters)) {
      for (const letter of patient.referralLetters) {
        if (letter.insuranceCapAmount !== undefined && letter.insuranceCapAmount !== null) {
          letter.insuranceCapAmount = rialFromLegacyToman(
            letter.insuranceCapAmount,
            'سقف معرفی‌نامه بیمار ' + patient.fileNumber
          );
        }
      }
    }
  }

  // These monetary fields already used direct numeric Rial input; validate but never scale them.
  for (const appointment of array('appointments')) {
    safeAmount(appointment.amount, 'مبلغ نوبت ' + appointment.id);
  }
  for (const staff of array('staffList')) {
    safeAmount(staff.baseRate, 'نرخ پایه حقوق ' + staff.id);
    safeAmount(staff.overtimeRate, 'نرخ اضافه‌کاری ' + staff.id);
  }

  // These fields were collected by the old Rial-labelled forms through parseCurrencyNumber.
  for (const payment of array('payments')) {
    for (const field of ['grossAmount', 'discount', 'netAmount', 'cashAmount', 'cardAmount']) {
      payment[field] = rialFromLegacyToman(payment[field] ?? 0, 'رسید ' + payment.id + ' / ' + field);
    }
    const grossTotal = addSafe(payment.netAmount, payment.discount, 'خالص و تخفیف رسید ' + payment.id);
    const paidTotal = addSafe(payment.cashAmount, payment.cardAmount, 'جمع نقد و کارت رسید ' + payment.id);
    if (payment.grossAmount <= 0 || grossTotal !== payment.grossAmount ||
        paidTotal !== payment.netAmount ||
        (payment.isFullDiscountZeroReceipt
          ? payment.netAmount !== 0 || payment.cashAmount !== 0 || payment.cardAmount !== 0 || payment.discount <= 0
          : payment.netAmount <= 0)) {
      throw new Error('مبالغ کل، تخفیف، خالص، نقد و کارت در رسید ' + payment.id + ' با هم سازگار نیستند؛ مهاجرت متوقف شد.');
    }
  }
  for (const expense of array('expenses')) {
    expense.amount = rialFromLegacyToman(expense.amount ?? 0, 'هزینه ' + expense.id);
    if (expense.amount <= 0) throw new Error('مبلغ هزینه ' + expense.id + ' باید مثبت باشد؛ مهاجرت متوقف شد.');
  }
  for (const receipt of array('insuranceReceipts')) {
    receipt.amount = rialFromLegacyToman(receipt.amount ?? 0, 'وصول بیمه ' + receipt.id);
  }
  for (const plan of array('installmentPlans')) {
    for (const field of ['totalAmount', 'downpayment']) {
      plan[field] = rialFromLegacyToman(plan[field] ?? 0, 'طرح اقساط ' + plan.id + ' / ' + field);
    }
    if (!Array.isArray(plan.installments) || plan.totalAmount <= 0 ||
        plan.downpayment < 0 || plan.downpayment >= plan.totalAmount) {
      throw new Error('ساختار مبلغ یا جدول اقساط طرح ' + plan.id + ' معتبر نیست؛ مهاجرت متوقف شد.');
    }
    if (plan.installmentCount === undefined) plan.installmentCount = plan.installments.length;
    if (!Number.isSafeInteger(plan.installmentCount) ||
        plan.installmentCount !== plan.installments.length ||
        !['active', 'completed', 'voided'].includes(plan.status ?? 'active') ||
        (plan.balanceTransferred !== undefined && typeof plan.balanceTransferred !== 'boolean')) {
      throw new Error('تعداد، وضعیت یا پرچم انتقال مانده در طرح اقساط ' + plan.id + ' معتبر نیست؛ مهاجرت متوقف شد.');
    }
    plan.status = plan.status ?? 'active';
    let scheduledTotal = 0;
    let allPaid = true;
    for (const installment of plan.installments) {
      installment.amount = rialFromLegacyToman(installment.amount ?? 0, 'قسط ' + installment.id);
      installment.paidAmount = rialFromLegacyToman(installment.paidAmount ?? 0, 'پرداخت قسط ' + installment.id);
      if (installment.amount <= 0 || installment.paidAmount > installment.amount) {
        throw new Error('مبلغ یا پرداخت ثبت‌شده در قسط ' + installment.id + ' معتبر نیست؛ مهاجرت متوقف شد.');
      }
      scheduledTotal = addSafe(scheduledTotal, installment.amount, 'جمع اقساط طرح ' + plan.id);
      if (installment.paidAmount < installment.amount) allPaid = false;
      installment.status = installment.paidAmount === installment.amount
        ? 'paid'
        : installment.paidAmount > 0 ? 'partial' : 'unpaid';
    }
    if (scheduledTotal !== plan.totalAmount - plan.downpayment) {
      throw new Error('جمع اقساط طرح ' + plan.id + ' با مبلغ کل پس از پیش‌پرداخت برابر نیست؛ مهاجرت متوقف شد.');
    }
    if (plan.status !== 'voided') plan.status = allPaid ? 'completed' : 'active';
  }

  for (const staff of array('staffList')) {
    // StaffPage excludes doctors from its payroll form and parses staff adjustments directly as Rials.
    // The old AccountingPage adjustment form was exclusively for doctors and used parseCurrencyNumber.
    if (staff.role === 'doctor') {
      for (const adjustment of staff.payrollAdjustments || []) {
        adjustment.amount = rialFromLegacyToman(adjustment.amount ?? 0, 'قلم حقوق پزشک ' + adjustment.id);
        if (adjustment.amount <= 0) throw new Error('مبلغ قلم حقوق پزشک ' + adjustment.id + ' باید مثبت باشد.');
      }
    } else {
      for (const adjustment of staff.payrollAdjustments || []) {
        safeAmount(adjustment.amount ?? 0, 'قلم حقوق پرسنل ' + adjustment.id);
        if (adjustment.amount <= 0) throw new Error('مبلغ قلم حقوق پرسنل ' + adjustment.id + ' باید مثبت باشد.');
      }
    }
    for (const payment of staff.payrollPayments || []) {
      payment.amount = rialFromLegacyToman(payment.amount ?? 0, 'پرداخت حقوق ' + payment.id);
      if (payment.amount <= 0) throw new Error('مبلغ واریز حقوق ' + payment.id + ' باید مثبت باشد.');
    }
  }
  for (const payment of array('doctorCommissionPayments')) {
    payment.amount = rialFromLegacyToman(payment.amount ?? 0, 'کارانه پزشک ' + payment.id);
    if (payment.amount <= 0) throw new Error('مبلغ تسویه کارانه پزشک ' + payment.id + ' باید مثبت باشد.');
  }
  for (const payment of array('doctorPayrollPayments')) {
    if (!Array.isArray(payment.allocations) || payment.allocations.length === 0) {
      throw new Error('تفکیک مبالغ تسویه کارانه پزشک ' + payment.id + ' خالی یا نامعتبر است؛ مهاجرت متوقف شد.');
    }
    let allocationTotal = 0;
    for (const allocation of payment.allocations) {
      if (!['free', 'franchise', 'insurance'].includes(allocation.bucket)) {
        throw new Error('نوع سهم در تسویه کارانه پزشک ' + payment.id + ' معتبر نیست.');
      }
      allocation.amount = rialFromLegacyToman(allocation.amount ?? 0, 'تسویه کارانه پزشک ' + payment.id);
      if (allocation.amount <= 0) throw new Error('مبلغ هر سهم در تسویه کارانه پزشک ' + payment.id + ' باید مثبت باشد.');
      allocationTotal = addSafe(allocationTotal, allocation.amount, 'مجموع تسویه کارانه پزشک ' + payment.id);
    }
  }

  const originalTreatments = array('treatments');
  const orderedParents = originalTreatments
    .map((treatment, index) => ({ treatment, index }))
    .filter(({ treatment }) => treatment.serviceRole !== 'insurance_claim' && !treatment.parentTreatmentId)
    .sort((left, right) => {
      const leftKey = toEnglishDigits(left.treatment.dateJalali) + ' ' + toEnglishDigits(left.treatment.time || '');
      const rightKey = toEnglishDigits(right.treatment.dateJalali) + ' ' + toEnglishDigits(right.treatment.time || '');
      // Treatments are prepended when recorded, so for equal timestamps the
      // later source-array entry was recorded first and must consume the cap first.
      return leftKey.localeCompare(rightKey) || right.index - left.index;
    })
    .map(({ treatment }) => treatment);
  const normalizedParents = new Map();
  const referralUsage = new Map();
  const editedTreatmentIds = new Set(array('auditLogs')
    .filter(log => log && log.module === 'ثبت درمان' &&
      log.action === 'ویرایش درمان ثبت‌شده' && typeof log.target === 'string' && log.target.trim())
    .map(log => log.target.trim()));

  for (const original of orderedParents) {
    const treatment = { ...original };
    const patient = patientsByFile.get(treatment.fileNumber);
    const referral = findReferralLetter(patient, treatment);
    const referralInsurerId = referral?.insurerId;
    const hasNamedInsurer = typeof treatment.insuranceName === 'string' &&
      treatment.insuranceName.trim() !== '' && treatment.insuranceName.trim() !== 'آزاد';
    const hasInsuranceBillingData = Boolean(
      treatment.insurerId || treatment.isInsuranceOnly || treatment.isFreeByZeroFranchise ||
      hasNamedInsurer ||
      (Number.isSafeInteger(treatment.insuranceClaimBaseAmount) && treatment.insuranceClaimBaseAmount > 0) ||
      (Number.isSafeInteger(treatment.insuranceShare) && treatment.insuranceShare > 0) ||
      (Number.isSafeInteger(treatment.franchiseAmount) && treatment.franchiseAmount > 0) ||
      (typeof treatment.insuranceClaimServiceCode === 'string' && treatment.insuranceClaimServiceCode.trim()) ||
      (typeof treatment.insuranceClaimTariffVersion === 'string' && treatment.insuranceClaimTariffVersion.trim())
    );
    if (hasInsuranceBillingData && !referral) {
      throw new Error('معرفی‌نامه لازم برای درمان بیمه‌ای ' + treatment.id + ' پیدا نشد؛ مهاجرت متوقف شد.');
    }
    const treatmentInsurerId = treatment.insurerId || (hasInsuranceBillingData ? referralInsurerId : undefined);
    const version = normalizeVersion(treatment.tariffVersion);
    let performedTariff = null;
    let missingTariffUnit = null;

    if (treatment.performedTariffId) {
      performedTariff = tariffs.find(item => item.id === treatment.performedTariffId) || null;
      if (!performedTariff) {
        if (treatment.performedTariffId.startsWith('iran-1405-v1-')) missingTariffUnit = 'IRR';
        else if (treatment.performedTariffId.startsWith('tar_')) missingTariffUnit = 'TOMAN';
        else throw new Error('واحد پول تعرفه حذف‌شده در درمان ' + treatment.id + ' قابل تشخیص نیست؛ مهاجرت متوقف شد.');
      }
    } else if (treatmentInsurerId) {
      const insurerPerformedTariff = matchTariff(
        tariffs, treatment.serviceCode, version, treatmentInsurerId, 'insurance'
      );
      const freePerformedTariff = matchTariff(
        tariffs, treatment.serviceCode, version, null, 'free'
      );
      if (treatment.isFreeByZeroFranchise) {
        // Zero-franchise registration deliberately omits performedTariffId
        // only when the selected source was an insurer tariff; its freePrice
        // is then used as the performed-service price.
        performedTariff = insurerPerformedTariff || freePerformedTariff;
      } else {
        if (insurerPerformedTariff && freePerformedTariff) {
          throw new Error('درمان قدیمی ' + treatment.id + ' شناسه تعرفهٔ واقعی ندارد و هم‌زمان تعرفه آزاد و بیمه‌ای با همان کد و نسخه وجود دارند؛ مبلغ واقعی قابل تشخیص نیست.');
        }
        performedTariff = insurerPerformedTariff || freePerformedTariff;
      }
    } else {
      performedTariff = matchTariff(tariffs, treatment.serviceCode, version, null, 'free');
    }

    if (hasInsuranceBillingData && !performedTariff && !missingTariffUnit) {
      throw new Error('درمان بیمه‌ای ' + treatment.id + ' شناسه تعرفه واقعی ندارد و تعرفه قابل تطبیق نیز در سوابق نیست؛ واحد مبلغ قابل اثبات نیست و مهاجرت متوقف شد.');
    }

    const hasLegacyDirectEditPath = editedTreatmentIds.has(treatment.id) &&
      (performedTariff ? classifyTariff(performedTariff) === 'TOMAN' : missingTariffUnit !== 'IRR');
    if (hasLegacyDirectEditPath) {
      // One historical editor saved treatment prices as raw Rials, while the
      // other editor and the original tariff picker saved Toman-scaled values.
      // Existing audit rows identify an edit but do not record changed fields,
      // so the stored treatment unit cannot be proven for this record.
      throw new Error('درمان قدیمی ' + treatment.id + ' سابقه ویرایش دارد اما نسخه قدیمی تغییر مبلغ را از تغییرات غیرمالی جدا ثبت نکرده؛ واحد مبلغ قابل اثبات نیست و مهاجرت متوقف شد.');
    }

    let grossAmount;
    if (performedTariff) {
      // The treatment row is the immutable price snapshot. Tariff catalogue
      // values may have been edited later without changing the old treatment.
      // Use only the referenced tariff ID to determine the stored unit.
      const performedUnit = classifyTariff(performedTariff);
      grossAmount = performedUnit === 'TOMAN'
        ? rialFromLegacyToman(treatment.grossAmount, 'مبلغ تاریخی درمان ' + treatment.id)
        : safeAmount(treatment.grossAmount, 'مبلغ تاریخی درمان ' + treatment.id);
    } else if (missingTariffUnit === 'IRR') {
      grossAmount = safeAmount(treatment.grossAmount, 'مبلغ درمان با تعرفه رسمی حذف‌شده ' + treatment.id);
    } else if (missingTariffUnit === 'TOMAN') {
      grossAmount = rialFromLegacyToman(treatment.grossAmount, 'مبلغ درمان با تعرفه دستی حذف‌شده ' + treatment.id);
    } else {
      // Manual entries were saved after parseCurrencyNumber divided the
      // Rial input by ten. There is no tariff snapshot to reference here.
      grossAmount = rialFromLegacyToman(treatment.grossAmount, 'مبلغ دستی درمان ' + treatment.id);
    }
    if (!Number.isSafeInteger(grossAmount) || grossAmount <= 0) {
      throw new Error('مبلغ تعرفه نهایی درمان ' + treatment.id + ' پس از مهاجرت صفر یا نامعتبر است.');
    }

    const discount = rialFromLegacyToman(treatment.discount ?? 0, 'تخفیف درمان ' + treatment.id);
    let insuranceShare = 0;
    let patientShare = grossAmount;
    let insuranceClaimBaseAmount;
    let franchiseAmount = 0;
    let capSnapshot = {
      referralInsuranceCapAmount: undefined,
      referralInsuranceUsedBefore: undefined,
      referralInsuranceRemainingBefore: undefined,
      insuranceShareBeforeCap: undefined,
      referralCapExcessToPatient: undefined,
      referralCapOverrunConfirmed: undefined,
    };

    if (treatmentInsurerId && !treatment.isFreeByZeroFranchise) {
      if (!referral || referral.insurerId !== treatmentInsurerId) {
        throw new Error('معرفی‌نامه متصل به درمان بیمه‌ای ' + treatment.id + ' پیدا نشد؛ مهاجرت متوقف شد.');
      }
      const insuranceCode = treatment.insuranceClaimServiceCode || treatment.serviceCode;
      const insuranceVersion = treatment.insuranceClaimTariffVersion || treatment.tariffVersion;
      const insuranceTariff = matchTariff(tariffs, insuranceCode, insuranceVersion, treatmentInsurerId, 'insurance');
      const insuranceBaseEqualsPerformed = original.insuranceClaimBaseAmount !== undefined &&
        original.insuranceClaimBaseAmount !== null &&
        original.insuranceClaimBaseAmount === original.grossAmount &&
        String(treatment.insuranceClaimServiceName || '') === String(treatment.serviceName || '') &&
        String(insuranceCode || '') === String(treatment.serviceCode || '') &&
        normalizeVersion(insuranceVersion) === normalizeVersion(treatment.tariffVersion);
      const performedTariffUnit = performedTariff
        ? classifyTariff(performedTariff)
        : (missingTariffUnit || 'TOMAN');
      if (insuranceBaseEqualsPerformed) {
        // Without an equivalent tariff selection, the page copies the performed
        // service into the insurance snapshot. If an identical insurer tariff is
        // also present but has a different known currency provenance, the old
        // record cannot distinguish that path from a selected equivalent tariff.
        if (insuranceTariff && classifyTariff(insuranceTariff) !== performedTariffUnit) {
          throw new Error('مبنای بیمه و خدمت واقعی در درمان ' + treatment.id + ' از نظر منشأ واحد پول مبهم است؛ مهاجرت متوقف شد.');
        }
        insuranceClaimBaseAmount = grossAmount;
      } else if (original.insuranceClaimBaseAmount !== undefined &&
          original.insuranceClaimBaseAmount !== null && insuranceTariff) {
        // The matching equivalent-tariff ID proves the historical unit.
        // Preserve the stored snapshot even if the tariff row was edited later.
        const insuranceTariffUnit = classifyTariff(insuranceTariff);
        insuranceClaimBaseAmount = insuranceTariffUnit === 'TOMAN'
          ? rialFromLegacyToman(original.insuranceClaimBaseAmount, 'مبنای تاریخی بیمه درمان ' + treatment.id)
          : safeAmount(original.insuranceClaimBaseAmount, 'مبنای تاریخی بیمه درمان ' + treatment.id);
      } else {
        throw new Error('مبنای تاریخی بیمه در درمان ' + treatment.id + ' یا تعرفه معادل قابل اثبات پیدا نشد؛ مهاجرت مبلغ پایه را حدس نمی‌زند.');
      }
      const franchisePercent = treatment.franchisePercent ?? referral.franchisePercent;
      const split = splitInsurance(grossAmount, insuranceClaimBaseAmount, franchisePercent, treatment.id);
      franchiseAmount = split.franchiseAmount;
      const usageKey = treatment.fileNumber + ':' + referral.id;
      const usedBefore = referralUsage.get(usageKey) || 0;
      let finalInsuranceShare = split.insuranceShare;
      const hasHistoricalCapSnapshot = original.referralInsuranceCapAmount !== undefined &&
        original.referralInsuranceCapAmount !== null;
      const hasCurrentReferralCap = referral.insuranceCapAmount !== undefined &&
        referral.insuranceCapAmount !== null;
      if (hasHistoricalCapSnapshot || hasCurrentReferralCap) {
        // The mutable referral-letter value cannot prove what the cap was when
        // this treatment was recorded. If the current letter has a cap but the
        // treatment snapshot is missing, do not apply or ignore it by guessing.
        if (!hasHistoricalCapSnapshot) {
          throw new Error('سقف فعلی معرفی‌نامه برای درمان قدیمی ' + treatment.id + ' وجود دارد اما تصویر ثابت زمان ثبت درمان ذخیره نشده؛ مهاجرت متوقف شد.');
        }
        const cap = rialFromLegacyToman(original.referralInsuranceCapAmount, 'سقف ذخیره‌شده درمان ' + treatment.id);
        const remainingBefore = Math.max(0, cap - usedBefore);
        finalInsuranceShare = Math.min(split.insuranceShare, remainingBefore);
        const excessToPatient = split.insuranceShare - finalInsuranceShare;
        if (treatment.isInsuranceOnly && excessToPatient > 0) {
          throw new Error('درمان بیمه‌ای کامل ' + treatment.id + ' از سقف معرفی‌نامه عبور کرده است؛ مهاجرت بدون تغییر سوابق متوقف شد.');
        }
        capSnapshot = {
          referralInsuranceCapAmount: cap,
          referralInsuranceUsedBefore: usedBefore,
          referralInsuranceRemainingBefore: remainingBefore,
          insuranceShareBeforeCap: split.insuranceShare,
          referralCapExcessToPatient: excessToPatient,
          referralCapOverrunConfirmed: excessToPatient > 0 ? true : undefined,
        };
      }
      insuranceShare = finalInsuranceShare;
      patientShare = grossAmount - insuranceShare;
      referralUsage.set(usageKey, addSafe(usedBefore, insuranceShare, 'مصرف تجمعی سقف معرفی‌نامه'));
      treatment.insurerId = treatmentInsurerId;
      if (!treatment.insuranceName || treatment.insuranceName === 'آزاد') {
        treatment.insuranceName = referral.insurerName;
      }
      treatment.franchisePercent = franchisePercent;
      treatment.franchiseAmount = franchiseAmount;
      treatment.insuranceClaimBaseAmount = insuranceClaimBaseAmount;
      treatment.insuranceClaimServiceCode = insuranceCode;
      treatment.insuranceClaimTariffVersion = insuranceVersion;
    } else {
      treatment.insuranceClaimBaseAmount = treatment.isFreeByZeroFranchise ? undefined : treatment.insuranceClaimBaseAmount;
      treatment.franchiseAmount = treatment.isFreeByZeroFranchise ? 0 : treatment.franchiseAmount;
    }

    if (discount > patientShare || (treatment.isInsuranceOnly && discount !== 0)) {
      throw new Error('تخفیف درمان ' + treatment.id + ' از سهم بیمار بیشتر است یا روی خدمت فقط‌وصول‌از‌بیمه ثبت شده؛ مهاجرت بدون اصلاح دستی سوابق متوقف شد.');
    }
    treatment.grossAmount = grossAmount;
    treatment.insuranceShare = insuranceShare;
    treatment.patientShare = patientShare;
    treatment.discount = discount;
    treatment.netPayable = treatment.isInsuranceOnly ? 0 : patientShare - discount;
    treatment.isFullDiscount = patientShare > 0 && discount === patientShare;
    Object.assign(treatment, capSnapshot);
    normalizedParents.set(treatment.id, treatment);
  }

  const normalizedTreatments = originalTreatments.map(original => {
    if (original.serviceRole !== 'insurance_claim' && !original.parentTreatmentId) {
      const normalized = normalizedParents.get(original.id);
      return normalized || { ...original };
    }
    if (original.serviceRole === 'insurance_claim' || original.parentTreatmentId) {
      const parent = normalizedParents.get(original.parentTreatmentId) || normalizedParents.get(original.id);
      if (!parent) throw new Error('درمان معادل بیمه ' + original.id + ' فاقد درمان اصلی معتبر است.');
      return {
        ...original,
        grossAmount: 0,
        insuranceShare: 0,
        patientShare: 0,
        discount: 0,
        netPayable: 0,
        insuranceClaimBaseAmount: parent.insuranceClaimBaseAmount ?? 0,
      };
    }
    return { ...original };
  });

  const normalizedTreatmentsById = new Map(normalizedTreatments.map(treatment => [treatment.id, treatment]));
  const normalizedClaims = array('claims').map(original => {
    const claim = { ...original };
    const linked = normalizedTreatmentsById.get(claim.treatmentId);
    const parent = linked?.parentTreatmentId
      ? normalizedTreatmentsById.get(linked.parentTreatmentId)
      : linked;
    if (!parent) throw new Error('درمان متصل به مطالبه بیمه ' + claim.id + ' پیدا نشد.');
    claim.isInsuranceOnly = Boolean(claim.isInsuranceOnly || parent.isInsuranceOnly);
    const storedDecision = claim.managerDecision ?? undefined;
    if (storedDecision !== undefined &&
        !['transfer_to_patient', 'discount', 'remain_receivable'].includes(storedDecision)) {
      throw new Error('تصمیم ثبت‌شده برای مطالبه بیمه ' + claim.id + ' معتبر نیست؛ مهاجرت متوقف شد.');
    }
    if (claim.isInsuranceOnly) {
      // The live workflow forces insurance-only claims to remain insurer receivables;
      // legacy claim rows may predate the duplicated flag on InsuranceClaim.
      claim.managerDecision = 'remain_receivable';
      claim.decisionAppliedToPatient = false;
    } else if (storedDecision === 'transfer_to_patient') {
      claim.decisionAppliedToPatient = true;
    } else if (storedDecision === 'discount' || storedDecision === 'remain_receivable') {
      claim.decisionAppliedToPatient = false;
    } else if (claim.decisionAppliedToPatient === true) {
      // Older releases persisted only the applied-to-patient flag.
      claim.managerDecision = 'transfer_to_patient';
    }
    claim.acceptedAmount = rialFromLegacyToman(claim.acceptedAmount ?? 0, 'مبلغ تأیید مطالبه ' + claim.id);
    claim.rejectedAmount = rialFromLegacyToman(claim.rejectedAmount ?? 0, 'مبلغ رد مطالبه ' + claim.id);
    const acceptedAndRejected = addSafe(claim.acceptedAmount, claim.rejectedAmount, 'مجموع تأیید و رد مطالبه ' + claim.id);
    if (acceptedAndRejected > parent.insuranceShare) {
      throw new Error('مجموع مبالغ رسیدگی مطالبه ' + claim.id + ' از سهم واقعی بیمه بیشتر است؛ مهاجرت متوقف شد.');
    }
    const receivedForClaim = array('insuranceReceipts')
      .filter(receipt => receipt.claimId === claim.id)
      .reduce((sum, receipt) =>
        addSafe(sum, safeAmount(receipt.amount, 'وصول بیمه متصل به مطالبه ' + claim.id), 'جمع وصول بیمه'), 0
      );
    const insurerDue = claim.acceptedAmount +
      (claim.managerDecision === 'transfer_to_patient' || claim.managerDecision === 'discount' ? 0 : claim.rejectedAmount);
    if (!Number.isSafeInteger(insurerDue) || receivedForClaim > insurerDue) {
      throw new Error('وصول ثبت‌شده برای مطالبه ' + claim.id + ' از مبلغ قابل وصول بیمه بیشتر است؛ مهاجرت متوقف شد.');
    }
    claim.claimedAmount = parent.insuranceClaimBaseAmount ?? linked?.insuranceClaimBaseAmount ?? parent.grossAmount;
    claim.expectedInsuranceAmount = parent.insuranceShare;
    claim.grossTreatmentAmount = parent.grossAmount;
    return claim;
  });
  const normalizedClaimsById = new Map(normalizedClaims.map(claim => [claim.id, claim]));
  for (const receipt of array('insuranceReceipts')) {
    const claim = normalizedClaimsById.get(receipt.claimId);
    if (!claim || receipt.treatmentId !== claim.treatmentId ||
        receipt.fileNumber !== claim.fileNumber || receipt.insurerId !== claim.insurerId ||
        !Number.isSafeInteger(receipt.amount) || receipt.amount <= 0) {
      throw new Error('رسید وصول بیمه ' + receipt.id + ' به مطالبه، درمان، بیمار یا بیمه‌گر معتبر متصل نیست؛ مهاجرت متوقف شد.');
    }
  }
  data.treatments = normalizedTreatments;
  data.claims = normalizedClaims;
  data.insuranceReceipts = array('insuranceReceipts');

  // Payment records tagged as installment/downpayment are already represented in the plan;
  // subtracting them again would double-count the same principal in the patient balance.
  const normalizedPlans = array('installmentPlans');
  const normalizedPayments = array('payments');
  const installmentReceiptTotals = new Map();
  const downpaymentReceiptTotals = new Map();
  for (const payment of normalizedPayments) {
    const note = toEnglishDigits(String(payment.notes || payment.note || ''));
    const installmentNote = note.match(/پرداخت قسط\s*(\d+)\s*از طرح شماره\s*(\d+)/);
    const planNumber = installmentNote?.[2] ||
      note.match(/(?:پیش‌پرداخت طرح اقساط|طرح اقساط)\s*(\d+)/)?.[1];
    const plan = normalizedPlans.find(item =>
      item.fileNumber === payment.fileNumber &&
      ((payment.installmentPlanId && item.id === payment.installmentPlanId) ||
        (planNumber && String(item.planNumber) === planNumber))
    );
    const isInstallmentReceipt = payment.installmentPaymentKind === 'installment' ||
      Boolean(payment.installmentId) || /پرداخت قسط/.test(note);
    const isDownpaymentReceipt = payment.installmentPaymentKind === 'downpayment' ||
      /پیش‌پرداخت طرح اقساط/.test(note);
    if (!isInstallmentReceipt && !isDownpaymentReceipt) continue;
    if (!plan) {
      throw new Error('رسید ' + (isInstallmentReceipt ? 'قسط ' : 'پیش‌پرداخت ') + payment.id + ' به طرح اقساط مشخصی متصل نیست؛ مهاجرت متوقف شد.');
    }
    if (isDownpaymentReceipt) {
      const downpaymentTotal = addSafe(downpaymentReceiptTotals.get(plan.id) || 0,
        addSafe(payment.netAmount, payment.discount, 'مبلغ پیش‌پرداخت ' + payment.id),
        'جمع پیش‌پرداخت‌های طرح ' + plan.planNumber);
      if (downpaymentTotal > plan.downpayment) {
        throw new Error('جمع رسیدهای پیش‌پرداخت طرح ' + plan.planNumber + ' از مبلغ پیش‌پرداخت ثبت‌شده در طرح بیشتر است؛ مهاجرت متوقف شد.');
      }
      downpaymentReceiptTotals.set(plan.id, downpaymentTotal);
    }
    if (!isInstallmentReceipt) continue;
    const installmentIndex = installmentNote ? Number(installmentNote[1]) : null;
    const installment = plan.installments.find(item =>
      (payment.installmentId && item.id === payment.installmentId) ||
      (!payment.installmentId && installmentIndex !== null && item.installmentIndex === installmentIndex)
    );
    if (!installment) {
      throw new Error('رسید قسط ' + payment.id + ' به ردیف قسط معتبری در طرح ' + plan.planNumber + ' متصل نیست؛ مهاجرت متوقف شد.');
    }
    const key = plan.id + ':' + installment.id;
    const receiptTotal = addSafe(installmentReceiptTotals.get(key) || 0,
      addSafe(payment.netAmount, payment.discount, 'مبلغ رسید قسط ' + payment.id),
      'جمع رسیدهای قسط ' + installment.id);
    if (receiptTotal > installment.paidAmount) {
      throw new Error('جمع رسیدهای ثبت‌شده برای قسط ' + installment.id + ' از مبلغ پرداخت‌شده در طرح بیشتر است؛ مهاجرت متوقف شد.');
    }
    installmentReceiptTotals.set(key, receiptTotal);
  }
  for (const patient of patients) {
    let balance = 0;
    const patientTreatments = normalizedTreatments.filter(item =>
      item.fileNumber === patient.fileNumber && item.serviceRole !== 'insurance_claim'
    );
    for (const treatment of patientTreatments) {
      balance = addSafe(balance, safeAmount(treatment.netPayable, 'مانده درمان ' + treatment.id), 'مانده بیمار');
    }
    for (const claim of normalizedClaims) {
      if (claim.fileNumber === patient.fileNumber && !claim.isInsuranceOnly &&
          claim.decisionAppliedToPatient === true) {
        balance = addSafe(balance, safeAmount(claim.rejectedAmount ?? 0, 'کسورات بیمه ' + claim.id), 'مانده بیمار');
      }
    }
    for (const payment of normalizedPayments) {
      if (payment.fileNumber !== patient.fileNumber) continue;
      const note = String(payment.notes || payment.note || '');
      const installmentNote = toEnglishDigits(note).match(/پرداخت قسط\s*(\d+)\s*از طرح شماره\s*(\d+)/);
      const planNumber = installmentNote?.[2] ||
        toEnglishDigits(note).match(/(?:پیش‌پرداخت طرح اقساط|طرح اقساط)\s*(\d+)/)?.[1];
      const linkedPlan = normalizedPlans.find(plan =>
        plan.fileNumber === patient.fileNumber &&
        ((payment.installmentPlanId && plan.id === payment.installmentPlanId) ||
          (planNumber && String(plan.planNumber) === planNumber))
      );
      const isInstallmentReceipt = payment.installmentPaymentKind === 'installment' ||
        Boolean(payment.installmentId) || /پرداخت قسط/.test(note);
      const isDownpaymentReceipt = payment.installmentPaymentKind === 'downpayment' ||
        /پیش‌پرداخت طرح اقساط/.test(note);
      if (isInstallmentReceipt) {
        if (!linkedPlan) {
          throw new Error('رسید قسط ' + payment.id + ' به طرح اقساط مشخصی متصل نیست؛ برای جلوگیری از محاسبه دوباره بدهی، مهاجرت متوقف شد.');
        }
        // The historical addPayment path excluded every installment receipt
        // from the current patient balance; payInstallment updates the plan
        // schedule separately. Preserve that behavior for transferred and
        // untransferred legacy plans alike.
        continue;
      }
      // A downpayment is excluded only when its plan transferred the whole
      // principal out of the current balance; otherwise it remains an ordinary
      // patient-ledger receipt.
      if (linkedPlan?.balanceTransferred === true && isDownpaymentReceipt) continue;
      const deduction = payment.isFullDiscountZeroReceipt
        ? payment.discount
        : addSafe(payment.netAmount, payment.discount, 'کسر رسید از مانده بیمار');
      balance = addSafe(balance, -deduction, 'مانده بیمار');
    }
    let installmentBalance = 0;
    for (const plan of normalizedPlans) {
      if (plan.fileNumber !== patient.fileNumber || plan.balanceTransferred !== true) continue;
      const outstanding = (plan.installments || []).reduce((sum, item) => {
        const remaining = Math.max(0, safeAmount(item.amount, 'مبلغ قسط ' + item.id) - safeAmount(item.paidAmount, 'پرداخت قسط ' + item.id));
        return addSafe(sum, remaining, 'مانده اقساط');
      }, 0);
      installmentBalance = addSafe(installmentBalance, plan.status === 'voided' ? 0 : outstanding, 'مانده اقساط بیمار');
      const principalReduction = plan.status === 'voided'
        ? plan.totalAmount - outstanding
        : plan.totalAmount;
      balance = addSafe(balance, -principalReduction, 'مانده بیمار پس از انتقال اقساط');
    }
    patient.balance = balance;
    patient.installmentBalance = installmentBalance;
  }

  data.currencyUnit = 'IRR';
  data.currencyMigrationVersion = 1;
  snapshotForWorkDay(data);
  return data;
}


/**
 * The pre-SQLite encrypted snapshot stores the same collections under the
 * historical snake_case keys. Normalize that snapshot before its first write
 * into a new v4 database; otherwise the database schema migration would have
 * seen an empty database and the old values would bypass currency conversion.
 */
function normalizeLegacyStorageSnapshot(source) {
  if (!isRecord(source)) throw new Error('ساختار فایل ذخیره‌سازی قدیمی معتبر نیست.');
  const read = (key) => {
    if (!Object.prototype.hasOwnProperty.call(source, key)) return undefined;
    let value = source[key];
    if (typeof value === 'string') {
      try { value = JSON.parse(value); }
      catch { throw new Error('مقدار قدیمی «' + key + '» قابل خواندن نیست؛ مهاجرت بدون تغییر فایل اصلی متوقف شد.'); }
    }
    return value;
  };
  const readArray = (key) => {
    const value = read(key);
    if (value === undefined) return [];
    if (!Array.isArray(value)) throw new Error('مجموعه قدیمی «' + key + '» آرایه معتبر نیست؛ مهاجرت متوقف شد.');
    return value;
  };
  const legacyData = {
    patients: readArray('patients'),
    appointments: readArray('appointments'),
    treatments: readArray('treatments'),
    payments: readArray('payments'),
    installmentPlans: readArray('installment_plans'),
    insurers: readArray('insurers'),
    tariffs: readArray('tariffs'),
    claims: readArray('claims'),
    insuranceReceipts: readArray('insurance_receipts'),
    expenses: readArray('expenses'),
    staffList: readArray('staff'),
    shifts: readArray('shifts'),
    doctorCommissionPayments: readArray('doctor_commission_payments'),
    doctorPayrollPayments: readArray('doctor_payroll_payments'),
    inventory: readArray('inventory'),
    inventoryTransactions: readArray('inventory_tx'),
    configurableOptions: readArray('options'),
    featureFlags: readArray('features'),
    auditLogs: readArray('audit'),
    workDay: read('workday'),
  };
  if (legacyData.workDay !== undefined &&
      (!isRecord(legacyData.workDay) || Array.isArray(legacyData.workDay))) {
    throw new Error('ساختار روز کاری در فایل ذخیره‌سازی قدیمی معتبر نیست؛ مهاجرت متوقف شد.');
  }
  let normalized;
  try {
    normalized = normalizeLegacyRialData(legacyData);
  } catch (error) {
    // Mark semantic currency failures so startup never silently falls back to
    // an older encrypted snapshot after the primary file was readable.
    if (error && typeof error === 'object') error.code = 'ERR_RIAL_CURRENCY_MIGRATION';
    throw error;
  }
  const result = { ...source };
  const mappings = [
    ['patients', 'patients'],
    ['appointments', 'appointments'],
    ['treatments', 'treatments'],
    ['payments', 'payments'],
    ['installment_plans', 'installmentPlans'],
    ['insurers', 'insurers'],
    ['tariffs', 'tariffs'],
    ['claims', 'claims'],
    ['insurance_receipts', 'insuranceReceipts'],
    ['expenses', 'expenses'],
    ['staff', 'staffList'],
    ['shifts', 'shifts'],
    ['doctor_commission_payments', 'doctorCommissionPayments'],
    ['doctor_payroll_payments', 'doctorPayrollPayments'],
    ['inventory', 'inventory'],
    ['inventory_tx', 'inventoryTransactions'],
    ['options', 'configurableOptions'],
    ['features', 'featureFlags'],
    ['audit', 'auditLogs'],
  ];
  for (const [storageKey, dataKey] of mappings) {
    if (Object.prototype.hasOwnProperty.call(source, storageKey)) {
      result[storageKey] = normalized[dataKey];
    }
  }
  if (Object.prototype.hasOwnProperty.call(source, 'workday')) {
    result.workday = normalized.workDay;
  }
  return result;
}

module.exports = { normalizeLegacyRialData, rialFromLegacyToman, classifyTariff  , normalizeLegacyStorageSnapshot };