import { InsuranceClaim, InsuranceReceiptRecord, PatientReferralLetter, PaymentRecord, TreatmentRecord } from '../types';

function digits(value: string): string {
  return value.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
}
export function isJalaliMonth(dateValue: string, key: string): boolean {
  const date = digits(dateValue); const month = digits(key);
  return /^\d{4}\/\d{2}$/.test(month) && date.startsWith(month + '/');
}
export function isJalaliQuarter(dateValue: string, key: string): boolean {
  const date = digits(dateValue); const [year, qText] = digits(key).split('-Q');
  const month = Number(date.split('/')[1]); const q = Number(qText);
  return /^\d{4}$/.test(year || '') && Number.isInteger(month) && month >= 1 && month <= 12 &&
    Number.isInteger(q) && q >= 1 && q <= 4 && date.startsWith(year + '/') && Math.ceil(month / 3) === q;
}
/** Sum treatment discounts and discounts granted directly on payment receipts. */
export function sumAppliedDiscounts(
  treatments: readonly TreatmentRecord[],
  payments: readonly PaymentRecord[],
): number | null {
  return sumSafeIntegerAmounts([
    ...treatments.filter((treatment) => treatment.serviceRole !== 'insurance_claim').map((treatment) => treatment.discount),
    ...payments.map((payment) => payment.discount),
  ]);
}

/** Sum ledger amounts only when every entry and the final total are safe non-negative integers. */
export function sumSafeIntegerAmounts(values: readonly number[]): number | null {
  let total = 0;
  for (const value of values) {
    if (!Number.isSafeInteger(value) || value < 0) return null;
    total += value;
    if (!Number.isSafeInteger(total)) return null;
  }
  return total;
}

/**
 * Calculates the insurer share already consumed by a referral letter.
 * New claims use their stored expected amount; legacy claims recover the amount
 * from their linked performed treatment instead of counting the full document base.
 */
export function getReferralInsuranceUsage(
  claims: readonly InsuranceClaim[],
  treatments: readonly TreatmentRecord[],
  referral: Pick<PatientReferralLetter, 'id' | 'insurerId' | 'number' | 'dateJalali'>,
  fileNumber: number,
): number | null {
  const linkedClaims = claims.filter((claim) =>
    claim.fileNumber === fileNumber &&
    claim.insurerId === referral.insurerId &&
    (claim.referralLetterId
      ? claim.referralLetterId === referral.id
      : claim.letterOfIntroNumber === referral.number && claim.letterOfIntroDateJalali === referral.dateJalali)
  );
  return sumSafeIntegerAmounts(linkedClaims.map((claim) => {
    if (claim.expectedInsuranceAmount !== undefined) return claim.expectedInsuranceAmount;
    const linkedTreatment = treatments.find((treatment) => treatment.id === claim.treatmentId);
    const performedTreatment = linkedTreatment?.serviceRole === 'insurance_claim' && linkedTreatment.parentTreatmentId
      ? treatments.find((treatment) => treatment.id === linkedTreatment.parentTreatmentId)
      : linkedTreatment;
    return performedTreatment?.insuranceShare ?? claim.claimedAmount;
  }));
}

export function getPatientCommissionBase(rows: TreatmentRecord[], doctorId: string, month: string): number {
  const values = rows.filter((t) => t.serviceRole !== 'insurance_claim' && !t.isInsuranceOnly && t.doctorId === doctorId && isJalaliMonth(t.dateJalali, month))
    .map((t) => t.isFullDiscount ? t.grossAmount : Math.max(0, t.patientShare - t.discount));
  return sumSafeIntegerAmounts(values) ?? 0;
}
export interface InsuranceSettlement {
  franchiseAmount: number;
  insuranceShare: number;
  patientShare: number;
}

export interface ReferralInsuranceCapAdjustment {
  insuranceShareBeforeCap: number;
  insuranceShare: number;
  patientShareBeforeCap: number;
  patientShare: number;
  usedBefore: number;
  remainingBefore: number;
  excessToPatient: number;
}

/**
 * Applies the remaining cumulative referral-letter ceiling to this service.
 * Any part of the insurer's contractual share that exceeds the remaining cap
 * is transferred to the patient's payable share, without changing the
 * contractual franchise calculation.
 */
export function applyReferralInsuranceCap(
  grossAmount: number,
  insuranceShareBeforeCap: number,
  capAmount: number,
  usedBefore: number,
): ReferralInsuranceCapAdjustment | null {
  if (!Number.isSafeInteger(grossAmount) || grossAmount <= 0 ||
      !Number.isSafeInteger(insuranceShareBeforeCap) || insuranceShareBeforeCap < 0 ||
      insuranceShareBeforeCap > grossAmount ||
      !Number.isSafeInteger(capAmount) || capAmount < 0 || capAmount === Number.MAX_SAFE_INTEGER ||
      !Number.isSafeInteger(usedBefore) || usedBefore < 0) return null;

  const remainingBefore = Math.max(0, capAmount - usedBefore);
  const insuranceShare = Math.min(insuranceShareBeforeCap, remainingBefore);
  const patientShareBeforeCap = grossAmount - insuranceShareBeforeCap;
  const patientShare = grossAmount - insuranceShare;
  const excessToPatient = insuranceShareBeforeCap - insuranceShare;
  if (![remainingBefore, insuranceShare, patientShareBeforeCap, patientShare, excessToPatient]
    .every(Number.isSafeInteger) ||
      insuranceShare + patientShare !== grossAmount ||
      patientShareBeforeCap + insuranceShareBeforeCap !== grossAmount) return null;

  return {
    insuranceShareBeforeCap,
    insuranceShare,
    patientShareBeforeCap,
    patientShare,
    usedBefore,
    remainingBefore,
    excessToPatient,
  };
}

/**
 * Split a performed service against an insurer-equivalent tariff.
 * The insurer document keeps the full base; the franchise reduces only the
 * amount expected from the insurer, and the patient covers the remaining
 * balance between the performed price and that net insurer amount.
 * Percentages may have up to two decimal places; amounts use the clinic's stored currency unit
 * (the UI currently accepts and displays rials while the ledger stores tomans).
 */
export function calculateInsuranceSettlement(
  performedAmount: number,
  insuranceBaseAmount: number,
  franchisePercent: number,
): InsuranceSettlement | null {
  if (!Number.isSafeInteger(performedAmount) || performedAmount <= 0 ||
      !Number.isSafeInteger(insuranceBaseAmount) || insuranceBaseAmount <= 0 ||
      insuranceBaseAmount > performedAmount ||
      !Number.isFinite(franchisePercent) || franchisePercent < 0 || franchisePercent > 100) return null;
  const percentBasisPoints = Math.round(franchisePercent * 100);
  if (Math.abs(franchisePercent * 100 - percentBasisPoints) > 0.000001) return null;
  const franchiseAmount = Number(
    (BigInt(insuranceBaseAmount) * BigInt(percentBasisPoints) + 5000n) / 10000n
  );
  const insuranceShare = insuranceBaseAmount - franchiseAmount;
  const patientShare = performedAmount - insuranceShare;
  if (![franchiseAmount, insuranceShare, patientShare].every(Number.isSafeInteger) ||
      franchiseAmount < 0 || insuranceShare < 0 || patientShare < 0 ||
      insuranceShare + patientShare !== performedAmount) return null;
  return { franchiseAmount, insuranceShare, patientShare };
}

export function getInsuranceCommissionBase(rows: InsuranceReceiptRecord[], doctorId: string, quarter: string): number {
  const values = rows.filter((r) => r.doctorId === doctorId && isJalaliQuarter(r.dateJalali, quarter))
    .map((r) => r.amount);
  return sumSafeIntegerAmounts(values) ?? 0;
}
// Preserve the historic 50% behavior for existing doctors without an explicit rate.
export const DEFAULT_DOCTOR_COMMISSION_RATE = 50;

export function calculateCommissionAccrual(base: number, commissionRate = DEFAULT_DOCTOR_COMMISSION_RATE): number {
  if (!Number.isSafeInteger(base) || base < 0 || !Number.isSafeInteger(commissionRate) || commissionRate < 0 || commissionRate > 100) return 0;
  const accrued = Number((BigInt(base) * BigInt(commissionRate) + 50n) / 100n);
  return Number.isSafeInteger(accrued) ? accrued : 0;
}
export function getClaimInsuranceOutstanding(claim: InsuranceClaim, receipts: InsuranceReceiptRecord[]): number {
  if (claim.submissionStatus !== 'submitted') return 0;
  if (!Number.isSafeInteger(claim.acceptedAmount) || claim.acceptedAmount < 0 ||
      !Number.isSafeInteger(claim.rejectedAmount) || claim.rejectedAmount < 0) return 0;
  const received = sumSafeIntegerAmounts(receipts.filter((r) => r.claimId === claim.id).map((r) => r.amount));
  if (received === null) return 0;
  const rejectedReceivable = claim.managerDecision === 'transfer_to_patient' || claim.managerDecision === 'discount' ? 0 : claim.rejectedAmount;
  const insurerDue = claim.acceptedAmount + rejectedReceivable;
  if (!Number.isSafeInteger(insurerDue) || insurerDue < 0) return 0;
  return Math.max(0, insurerDue - received);
}
export function calculateFixedOvertimePayroll(base: number, hours: number, rate: number): number {
  if (![base, hours, rate].every(Number.isFinite) || base < 0 || hours < 0 || rate < 0) return 0;
  const total = Math.round(base + hours * rate);
  return Number.isSafeInteger(total) ? total : 0;
}
