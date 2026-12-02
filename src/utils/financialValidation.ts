import { ExpenseRecord, InstallmentPlan, PaymentRecord, TariffItem, TreatmentRecord } from '../types';
import { jalaliToGregorian, toEnglishDigits } from './jalali';

type NewTreatment = Omit<TreatmentRecord, 'id' | 'createdAtJalali' | 'createdBy'>;
type NewPayment = Omit<PaymentRecord, 'id' | 'receiptNumber' | 'createdBy'>;
type NewInstallmentPlan = Omit<InstallmentPlan, 'id' | 'planNumber' | 'createdAtJalali' | 'createdBy'>;
type NewExpense = Omit<ExpenseRecord, 'id' | 'createdBy'>;

const isSafeNonNegativeInteger = (value: number): boolean =>
  Number.isSafeInteger(value) && value >= 0;

/** Parse inventory counts without silently truncating fractions or replacing zero with a default. */
export function parseInventoryCountInput(
  raw: string,
  options: { allowZero?: boolean; emptyValue?: number } = {},
): number | null {
  if (typeof raw !== 'string') return null;
  const normalized = toEnglishDigits(raw).trim();
  const minimum = options.allowZero === false ? 1 : 0;
  if (!normalized) {
    const fallback = options.emptyValue;
    return fallback !== undefined && Number.isSafeInteger(fallback) && fallback >= minimum ? fallback : null;
  }
  if (!/^\d+$/.test(normalized)) return null;
  const value = Number(normalized);
  return Number.isSafeInteger(value) && value >= minimum ? value : null;
}

export function normalizeJalaliDateKey(value: string): string {
  const normalized = toEnglishDigits(String(value || '').trim());
  const match = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(normalized);
  return match
    ? `${match[1]}/${match[2].padStart(2, '0')}/${match[3].padStart(2, '0')}`
    : normalized;
}

export function isValidJalaliDate(value: string): boolean {
  if (typeof value !== 'string') return false;
  const normalized = toEnglishDigits(value).trim();
  if (!/^\d{4}\/(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01])$/.test(normalized)) return false;
  const [year, month, day] = normalized.split('/').map(Number);
  try { jalaliToGregorian(year, month, day); return true; }
  catch { return false; }
}

export function isValidTwentyFourHourTime(value: string): boolean {
  if (typeof value !== 'string') return false;
  return /^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(toEnglishDigits(value).trim());
}

/** FDI permanent quadrants 1–4 (positions 1–8) and primary quadrants 5–8 (positions 1–5). */
export function isValidFdiToothNumber(value: number): boolean {
  if (!Number.isInteger(value)) return false;
  const quadrant = Math.floor(value / 10);
  const position = value % 10;
  if (quadrant >= 1 && quadrant <= 4) return position >= 1 && position <= 8;
  if (quadrant >= 5 && quadrant <= 8) return position >= 1 && position <= 5;
  return false;
}

export function validateTreatmentAmounts(data: NewTreatment): string | null {
  const amounts = [data.grossAmount, data.insuranceShare, data.patientShare, data.discount, data.netPayable];
  const claimBaseAmount = data.insuranceClaimBaseAmount;
  const franchisePercent = data.franchisePercent;
  const franchiseAmount = data.franchiseAmount;
  if (!amounts.every(isSafeNonNegativeInteger) || data.grossAmount <= 0) {
    return 'مبالغ درمان باید اعداد صحیح و غیرمنفی و مبلغ کل بزرگ‌تر از صفر باشد.';
  }
  const split = data.insuranceShare + data.patientShare;
  if (!Number.isSafeInteger(split) || split !== data.grossAmount) {
    return 'مجموع سهم بیمه و بیمار باید دقیقاً برابر مبلغ کل درمان باشد.';
  }
  if (data.isInsuranceOnly && (
      !data.insurerId ||
      typeof claimBaseAmount !== 'number' || !Number.isSafeInteger(claimBaseAmount) ||
      claimBaseAmount <= 0 ||
      data.insuranceShare > claimBaseAmount ||
      typeof franchisePercent !== 'number' || !Number.isFinite(franchisePercent) || franchisePercent < 0 || franchisePercent > 100 ||
      typeof franchiseAmount !== 'number' || !Number.isSafeInteger(franchiseAmount) ||
      franchiseAmount + data.insuranceShare !== claimBaseAmount ||
      data.discount !== 0 || data.netPayable !== 0
    )) {
    return 'خدمت بیمه‌ای خاص باید با فرانشیز معرفی‌نامه محاسبه شود، اما سهم بیمار نباید به بدهی تبدیل شود.';
  }
  if (data.discount > data.patientShare || (!data.isInsuranceOnly && data.netPayable !== data.patientShare - data.discount)) {
    return 'تخفیف یا مبلغ نهایی قابل پرداخت با سهم بیمار سازگار نیست.';
  }
  if (!isValidFdiToothNumber(data.toothNumber)) {
    return 'شماره دندان برای ثبت درمان معتبر نیست.';
  }
  if (!data.serviceCode?.trim() || !data.serviceName?.trim() || !data.doctorId?.trim() || !data.doctorName?.trim()) {
    return 'کد و عنوان خدمت و پزشک انجام‌دهنده الزامی هستند.';
  }
  if (!isValidJalaliDate(data.dateJalali)) return 'تاریخ شمسی درمان معتبر نیست.';
  if (!isValidTwentyFourHourTime(data.time)) {
    return 'ساعت ثبت درمان معتبر نیست.';
  }
  if (data.surfaces !== undefined) {
    const allowedSurfaces = new Set(['O', 'M', 'D', 'B', 'L']);
    if (!Array.isArray(data.surfaces) ||
        data.surfaces.some((surface) => !allowedSurfaces.has(surface)) ||
        new Set(data.surfaces).size !== data.surfaces.length) {
      return 'سطوح انتخاب‌شده دندان معتبر نیستند.';
    }
  }
  return null;
}

export function validatePaymentAmounts(data: NewPayment, patientBalance: number): string | null {
  const amounts = [data.grossAmount, data.discount, data.netAmount, data.cashAmount, data.cardAmount];
  if (!amounts.every(isSafeNonNegativeInteger) || data.grossAmount <= 0) {
    return 'مبالغ پرداخت باید اعداد صحیح و غیرمنفی باشند.';
  }
  const paid = data.cashAmount + data.cardAmount;
  const gross = data.netAmount + data.discount;
  if (!Number.isSafeInteger(paid) || paid !== data.netAmount || !Number.isSafeInteger(gross) || gross !== data.grossAmount) {
    return 'جمع نقد و کارتخوان، مبلغ خالص و تخفیف با مبلغ کل رسید مطابقت ندارد.';
  }
  if (data.isFullDiscountZeroReceipt) {
    if (data.netAmount !== 0 || data.cashAmount !== 0 || data.cardAmount !== 0 || data.discount <= 0) {
      return 'رسید تخفیف کامل باید بدون دریافت وجه و با تخفیف مثبت باشد.';
    }
  } else if (data.netAmount <= 0) {
    return 'رسید عادی باید شامل دریافت وجه مثبت باشد.';
  }
  if (!Number.isSafeInteger(patientBalance) || !Number.isSafeInteger(patientBalance - gross)) {
    return 'مانده حساب بیمار خارج از محدوده عددی مجاز است.';
  }
  if (data.discount > Math.max(patientBalance, 0)) {
    return 'مبلغ تخفیف نمی‌تواند از بدهی فعلی بیمار بیشتر باشد.';
  }
  if (typeof data.paymentMethod !== 'string' || !data.paymentMethod.trim()) {
    return 'روش پرداخت الزامی است.';
  }
  if (!isValidJalaliDate(data.dateJalali) || !isValidTwentyFourHourTime(data.time)) {
    return 'تاریخ یا ساعت رسید پرداخت معتبر نیست.';
  }
  return null;
}


export function validateInstallmentDownpayment(
  payment: NewPayment | null,
  expectedDownpayment: number,
  fileNumber: number,
  patientBalance: number
): string | null {
  if (!isSafeNonNegativeInteger(expectedDownpayment)) return 'مبلغ پیش‌پرداخت باید عدد صحیح و غیرمنفی باشد.';
  if (expectedDownpayment === 0) return payment === null ? null : 'برای پیش‌پرداخت صفر نباید رسید دریافت وجه ثبت شود.';
  if (!payment) return 'رسید پیش‌پرداخت برای مبلغ مثبت الزامی است.';
  const paymentError = validatePaymentAmounts(payment, patientBalance);
  if (paymentError) return paymentError;
  if (payment.fileNumber !== fileNumber || payment.grossAmount !== expectedDownpayment ||
      payment.netAmount !== expectedDownpayment || payment.discount !== 0 || payment.isFullDiscountZeroReceipt) {
    return 'رسید پیش‌پرداخت با مبلغ و پرونده طرح مطابقت ندارد.';
  }
  return null;
}

/**
 * Split a plan into one slightly larger first installment and equal later installments.
 * Later installments are rounded down to 1,000 Rial when their average is at least 10,000,
 * 100 Rial when at least 1,000, and 10 Rial when at least 10; the first installment absorbs
 * the exact remainder so the sum always equals the plan balance.
 */
export function calculateInstallmentAmounts(totalAmount: number, installmentCount: number): number[] | null {
  if (!Number.isSafeInteger(totalAmount) || totalAmount <= 0 ||
      !Number.isSafeInteger(installmentCount) || installmentCount < 2 ||
      installmentCount > 20 || installmentCount > totalAmount) return null;

  const average = Math.floor(totalAmount / installmentCount);
  // Keep every regular installment rounded to a practical thousand (or hundred for small plans);
  // the exact remainder is carried by the first installment, minimizing its premium.
  const roundingUnit = average >= 10000 ? 1000 : average >= 1000 ? 100 : average >= 10 ? 10 : 1;
  const regularAmount = Math.floor(average / roundingUnit) * roundingUnit;
  if (!Number.isSafeInteger(regularAmount) || regularAmount <= 0) return null;

  const firstAmount = totalAmount - regularAmount * (installmentCount - 1);
  if (!Number.isSafeInteger(firstAmount) || firstAmount < regularAmount) return null;
  return [firstAmount, ...Array.from({ length: installmentCount - 1 }, () => regularAmount)];
}

export function validateInstallmentPlanAmounts(data: NewInstallmentPlan): string | null {
  if (
    !isSafeNonNegativeInteger(data.totalAmount) ||
    !isSafeNonNegativeInteger(data.downpayment) ||
    !Number.isSafeInteger(data.installmentCount) ||
    data.totalAmount <= 0 ||
    data.downpayment >= data.totalAmount ||
    data.installmentCount < 2 ||
    data.installmentCount > 20 ||
    !isValidJalaliDate(data.firstDueDateJalali) ||
    !Array.isArray(data.installments) ||
    data.installments.length !== data.installmentCount
  ) return 'مبلغ کل، پیش‌پرداخت یا تعداد اقساط معتبر نیست.';

  const ids = new Set<string>();
  const installmentIndexes = new Set<number>();
  let sum = 0;
  for (const installment of data.installments) {
    if (
      !installment.id ||
      ids.has(installment.id) ||
      !Number.isSafeInteger(installment.amount) ||
      installment.amount <= 0 ||
      installment.paidAmount !== 0 ||
      installment.status !== 'unpaid' ||
      !Number.isSafeInteger(installment.installmentIndex) ||
      installment.installmentIndex < 1 ||
      installment.installmentIndex > data.installmentCount ||
      installmentIndexes.has(installment.installmentIndex) ||
      !isValidJalaliDate(installment.dueDateJalali)
    ) return 'اطلاعات یکی از اقساط معتبر نیست.';
    ids.add(installment.id);
    installmentIndexes.add(installment.installmentIndex);
    sum += installment.amount;
    if (!Number.isSafeInteger(sum)) return 'مجموع اقساط از محدوده عددی مجاز بیشتر است.';
  }
  const orderedInstallments = [...data.installments].sort((a, b) => a.installmentIndex - b.installmentIndex);
  const normalizedFirstDueDate = toEnglishDigits(data.firstDueDateJalali).trim();
  if (toEnglishDigits(orderedInstallments[0].dueDateJalali).trim() !== normalizedFirstDueDate ||
      orderedInstallments.some((item, index) => index > 0 &&
        toEnglishDigits(item.dueDateJalali).trim() <= toEnglishDigits(orderedInstallments[index - 1].dueDateJalali).trim())) {
    return 'تاریخ سررسید اقساط باید معتبر، صعودی و مطابق تاریخ اولین قسط باشد.';
  }
  if (sum !== data.totalAmount - data.downpayment) {
    return 'جمع اقساط باید دقیقاً برابر مانده مبلغ پس از پیش‌پرداخت باشد.';
  }
  return null;
}


/** Creates a stable unique service code from the service name when the operator leaves it blank. */
export function normalizeTariffServiceCode(serviceCode: string, serviceName: string): string {
  const explicit = typeof serviceCode === 'string' ? serviceCode.trim() : '';
  if (explicit) return explicit;
  const slug = (typeof serviceName === 'string' ? serviceName : '')
    .normalize('NFKC')
    .trim()
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return slug ? `GEN-${slug}` : '';
}

export function validateTariffAmounts(data: Pick<TariffItem, 'freePrice' | 'contractPrice' | 'insuranceShare' | 'patientShare' | 'tariffType'>): string | null {
  const amounts = [data.freePrice, data.contractPrice, data.insuranceShare, data.patientShare];
  if (!amounts.every(isSafeNonNegativeInteger)) {
    return 'مبالغ تعرفه باید اعداد صحیح و غیرمنفی باشند.';
  }
  if (data.tariffType === 'free') {
    if (data.freePrice <= 0 || data.contractPrice !== data.freePrice ||
        data.insuranceShare !== 0 || data.patientShare !== 0) {
      return 'تعرفه آزاد باید مبلغ مثبت داشته باشد و هیچ سهم بیمه‌ای برای آن تعریف نشود.';
    }
    return null;
  }
  if (data.contractPrice <= 0) return 'مبنای تعرفه بیمه باید بزرگ‌تر از صفر باشد.';
  const allocated = data.insuranceShare + data.patientShare;
  // New insurance tariffs calculate both shares at treatment time from the entered franchise.
  // Existing tariff versions with a configured historical split remain valid.
  if (!Number.isSafeInteger(allocated) || (allocated !== 0 && allocated !== data.contractPrice)) {
    return 'تقسیم سهم قدیمی تعرفه باید صفر یا دقیقاً برابر مبلغ قرارداد باشد.';
  }
  return null;
}

const recentSubmissionTimestamps = new Map<string, number>();

/** Rejects exact duplicate submissions inside a short window (for example, a double-click). */
export function isDuplicateSubmission(key: string, now = Date.now(), windowMs = 1800): boolean {
  if (!key || !Number.isFinite(now) || !Number.isFinite(windowMs) || windowMs <= 0) return true;
  const previous = recentSubmissionTimestamps.get(key);
  if (previous !== undefined && now >= previous && now - previous < windowMs) return true;
  recentSubmissionTimestamps.set(key, now);
  for (const [candidate, timestamp] of recentSubmissionTimestamps) {
    if (now < timestamp || now - timestamp >= windowMs) recentSubmissionTimestamps.delete(candidate);
  }
  if (recentSubmissionTimestamps.size > 500) {
    const oldest = recentSubmissionTimestamps.keys().next().value;
    if (oldest !== undefined) recentSubmissionTimestamps.delete(oldest);
  }
  return false;
}

export function validateExpenseAmounts(data: NewExpense): string | null {
  if (!Number.isSafeInteger(data.amount) || data.amount <= 0) {
    return 'مبلغ هزینه باید عدد صحیح و بزرگ‌تر از صفر باشد.';
  }
  if (!isValidJalaliDate(data.dateJalali) ||
      typeof data.category !== 'string' || !data.category.trim() ||
      typeof data.method !== 'string' || !data.method.trim()) {
    return 'تاریخ معتبر، سرفصل و روش پرداخت هزینه الزامی است.';
  }
  return null;
}


/** A card/non-cash receipt must identify one currently configured payment channel. */
export function matchesConfiguredPaymentMethod(paymentMethod: string, configuredMethods: readonly string[]): boolean {
  if (typeof paymentMethod !== 'string') return false;
  const candidate = paymentMethod.trim();
  if (!candidate) return false;
  return configuredMethods.some((configured) => {
    const label = typeof configured === 'string' ? configured.trim() : '';
    if (!label || /نقد|cash/i.test(label)) return false;
    return candidate === label || candidate.startsWith(`${label} - `);
  });
}

/** Return the next positive patient file number without recycling previously issued numbers. */
export function getNextPatientFileNumber(fileNumbers: readonly number[]): number {
  let highestIssued = 0;
  for (const fileNumber of fileNumbers) {
    if (!Number.isSafeInteger(fileNumber) || fileNumber < 1) {
      throw new RangeError('شماره پرونده موجود معتبر نیست.');
    }
    if (fileNumber > highestIssued) highestIssued = fileNumber;
  }
  const nextNumber = highestIssued + 1;
  if (!Number.isSafeInteger(nextNumber)) {
    throw new RangeError('ظرفیت شماره‌گذاری پرونده‌ها تمام شده است.');
  }
  return nextNumber;
}
