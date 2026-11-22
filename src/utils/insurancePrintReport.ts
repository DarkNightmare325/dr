import type { InsuranceClaim, Patient, TreatmentRecord } from '../types';
import { toEnglishDigits } from './jalali';

export interface InsuranceReferralPrintRow {
  key: string;
  claims: InsuranceClaim[];
  insurerId: string;
  insurerName: string;
  patientName: string;
  doctorName: string;
  referralNumber: string;
  admissionDate: string;
  grossAmount: number;
  franchiseLabel: string;
  insuranceAmount: number;
  submittedBy: string;
  fileNumber: number;
}

const isValidAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const normalizeReferralNumber = (value: unknown): string =>
  toEnglishDigits(String(value ?? '')).trim();

/**
 * Creates one print row per insurance + referral-letter number.
 * Claim snapshots are the authoritative financial source; linked treatment
 * rows can be redacted or be zero-valued insurance billing children.
 */
export function buildInsuranceReferralPrintRows(
  claims: readonly InsuranceClaim[],
  patients: readonly Patient[],
  treatments: readonly TreatmentRecord[],
): InsuranceReferralPrintRow[] {
  const groups = new Map<string, InsuranceClaim[]>();
  for (const claim of claims) {
    const referralNumber = normalizeReferralNumber(claim.letterOfIntroNumber);
    const referralIdentity = referralNumber
      ? `number:${referralNumber}`
      : `file:${claim.fileNumber}:${claim.referralLetterId || 'no-referral'}`;
    const key = `${claim.insurerId}:${referralIdentity}`;
    const group = groups.get(key) || [];
    group.push(claim);
    groups.set(key, group);
  }

  const patientsByFileNumber = new Map<number, Patient>(patients.map((patient) => [patient.fileNumber, patient] as const));
  const treatmentsById = new Map<string, TreatmentRecord>(treatments.map((treatment) => [treatment.id, treatment] as const));

  return [...groups.entries()].map(([key, groupClaims]) => {
    const first = groupClaims[0];
    const related = groupClaims.map((claim) => {
      const patient = patientsByFileNumber.get(claim.fileNumber);
      const billingTreatment = treatmentsById.get(claim.treatmentId);
      const performedTreatment = billingTreatment?.serviceRole === 'insurance_claim' && billingTreatment.parentTreatmentId
        ? treatmentsById.get(billingTreatment.parentTreatmentId) || billingTreatment
        : billingTreatment;
      const referralNumber = String(claim.letterOfIntroNumber || '').trim();
      const normalizedNumber = normalizeReferralNumber(referralNumber);
      const referral = patient?.referralLetters?.find((letter) =>
        (claim.referralLetterId && letter.id === claim.referralLetterId) ||
        (normalizedNumber && normalizeReferralNumber(letter.number) === normalizedNumber)
      );
      const legacyTreatmentGross = performedTreatment?.grossAmount;
      const grossAmount = isValidAmount(claim.grossTreatmentAmount)
        ? claim.grossTreatmentAmount
        : isValidAmount(legacyTreatmentGross) && legacyTreatmentGross > 0
          ? legacyTreatmentGross
          : (isValidAmount(claim.claimedAmount) ? claim.claimedAmount : 0);
      const legacyInsuranceShare = performedTreatment?.insuranceShare;
      const insuranceAmount = isValidAmount(claim.expectedInsuranceAmount)
        ? claim.expectedInsuranceAmount
        : isValidAmount(legacyInsuranceShare) && legacyInsuranceShare > 0
          ? legacyInsuranceShare
          : (isValidAmount(claim.claimedAmount) ? claim.claimedAmount : 0);
      return { claim, patient, performedTreatment, referral, grossAmount, insuranceAmount };
    });

    const uniqueText = (values: Array<string | undefined>) =>
      [...new Set(values.map((value) => String(value || '').trim()).filter(Boolean))];
    const franchiseValues = [...new Set(related
      .map((item) => item.performedTreatment?.franchisePercent ?? item.referral?.franchisePercent)
      .filter((value): value is number => typeof value === 'number' && Number.isFinite(value)))];
    const franchiseLabel = franchiseValues.length === 1
      ? `${franchiseValues[0]}٪`
      : franchiseValues.length > 1 ? 'متغیر' : '—';
    const patientNames = uniqueText(related.map((item) =>
      item.claim.patientName || (item.patient ? `${item.patient.firstName} ${item.patient.lastName}` : undefined)
    ));
    const doctorNames = uniqueText(related.map((item) => item.performedTreatment?.doctorName));
    const referralNumber = uniqueText([
      ...related.map((item) => item.claim.letterOfIntroNumber),
      ...related.map((item) => item.referral?.number),
    ])[0] || '—';
    const admissionDate = uniqueText([
      ...related.map((item) => item.claim.letterOfIntroDateJalali),
      ...related.map((item) => item.referral?.dateJalali),
    ])[0] || '—';

    return {
      key,
      claims: groupClaims,
      insurerId: first.insurerId,
      insurerName: first.insurerName || '—',
      patientName: patientNames.join('، ') || '—',
      doctorName: doctorNames.join('، ') || '—',
      referralNumber,
      admissionDate,
      grossAmount: related.reduce((sum, item) => sum + item.grossAmount, 0),
      franchiseLabel,
      insuranceAmount: related.reduce((sum, item) => sum + item.insuranceAmount, 0),
      submittedBy: uniqueText(groupClaims.map((claim) => claim.submittedBy)).join('، ') || '—',
      fileNumber: Math.min(...groupClaims.map((claim) => claim.fileNumber)),
    };
  }).sort((left, right) =>
    left.fileNumber - right.fileNumber ||
    normalizeReferralNumber(left.referralNumber).localeCompare(normalizeReferralNumber(right.referralNumber))
  );
}
