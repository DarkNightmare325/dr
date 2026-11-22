import test from 'node:test';
import assert from 'node:assert/strict';
import type { InsuranceClaim, Patient, TreatmentRecord } from '../types';
import { buildInsuranceReferralPrintRows } from './insurancePrintReport';

const makeClaim = (overrides: Partial<InsuranceClaim> = {}): InsuranceClaim => ({
  id: 'claim-1',
  fileNumber: 10,
  patientName: 'مراجع آزمایشی',
  insurerId: 'insurer-1',
  insurerName: 'بیمه آزمایشی',
  referralLetterId: 'ref-1',
  letterOfIntroNumber: '۱۲۳۴',
  letterOfIntroDateJalali: '۱۴۰۵/۰۸/۰۱',
  treatmentId: 'billing-1',
  serviceName: 'خدمت بیمه‌ای',
  postOpPhotoReceived: false,
  submissionStatus: 'submitted',
  claimedAmount: 1000,
  expectedInsuranceAmount: 600,
  acceptedAmount: 0,
  rejectedAmount: 0,
  status: 'submitted',
  ...overrides,
});

test('insurance print report creates one row per referral number and sums both amount columns', () => {
  const claims = [
    makeClaim({ id: 'claim-1', treatmentId: 'billing-1', grossTreatmentAmount: 1500 }),
    makeClaim({ id: 'claim-2', treatmentId: 'billing-2', letterOfIntroNumber: '1234', grossTreatmentAmount: 2000,
      claimedAmount: 1200, expectedInsuranceAmount: 800 }),
    makeClaim({ id: 'claim-3', treatmentId: 'billing-3', letterOfIntroNumber: '۹۹۹۹',
      claimedAmount: 500, expectedInsuranceAmount: 300 }),
  ];
  const treatments = [
    { id: 'billing-1', serviceRole: 'insurance_claim', parentTreatmentId: 'performed-1', doctorName: 'پزشک الف', franchisePercent: undefined } as TreatmentRecord,
    { id: 'performed-1', grossAmount: 1500, insuranceShare: 600, doctorName: 'پزشک الف', franchisePercent: 40 } as TreatmentRecord,
    { id: 'billing-2', serviceRole: 'insurance_claim', parentTreatmentId: 'performed-2', doctorName: 'پزشک الف' } as TreatmentRecord,
    { id: 'performed-2', grossAmount: 2000, insuranceShare: 800, doctorName: 'پزشک الف', franchisePercent: 40 } as TreatmentRecord,
    { id: 'billing-3', serviceRole: 'insurance_claim', parentTreatmentId: 'performed-3', doctorName: 'پزشک ب' } as TreatmentRecord,
    { id: 'performed-3', grossAmount: 700, insuranceShare: 300, doctorName: 'پزشک ب', franchisePercent: 40 } as TreatmentRecord,
  ];
  const rows = buildInsuranceReferralPrintRows(claims, [] as Patient[], treatments);

  assert.equal(rows.length, 2);
  assert.equal(rows[0].referralNumber, '۱۲۳۴');
  assert.equal(rows[0].claims.length, 2);
  assert.equal(rows[0].grossAmount, 3500);
  assert.equal(rows[0].insuranceAmount, 1400);
  assert.equal(rows[0].doctorName, 'پزشک الف');
  assert.equal(rows[1].grossAmount, 700);
  assert.equal(rows[1].insuranceAmount, 300);
});

test('claim snapshots keep amounts populated when linked treatment amounts are redacted as zero', () => {
  const claim = makeClaim({
    grossTreatmentAmount: 2400,
    expectedInsuranceAmount: 1500,
  });
  const billing = {
    id: 'billing-1', serviceRole: 'insurance_claim', parentTreatmentId: 'performed-1',
    grossAmount: 0, insuranceShare: 0,
  } as TreatmentRecord;
  const performed = {
    id: 'performed-1', grossAmount: 0, insuranceShare: 0,
  } as TreatmentRecord;

  const [row] = buildInsuranceReferralPrintRows([claim], [] as Patient[], [billing, performed]);
  assert.equal(row.grossAmount, 2400);
  assert.equal(row.insuranceAmount, 1500);
});


test('legacy claims read gross amount from the performed treatment linked to the insurance billing child', () => {
  const legacyClaim = makeClaim({
    grossTreatmentAmount: undefined,
    claimedAmount: 1700,
    expectedInsuranceAmount: undefined,
  });
  const billing = {
    id: 'billing-1', serviceRole: 'insurance_claim', parentTreatmentId: 'performed-1',
    grossAmount: 0, insuranceShare: 0,
  } as TreatmentRecord;
  const performed = {
    id: 'performed-1', grossAmount: 2300, insuranceShare: 1200,
  } as TreatmentRecord;

  const [row] = buildInsuranceReferralPrintRows([legacyClaim], [] as Patient[], [billing, performed]);
  assert.equal(row.grossAmount, 2300);
  assert.equal(row.insuranceAmount, 1200);
});
