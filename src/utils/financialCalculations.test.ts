import test from 'node:test';
import assert from 'node:assert/strict';
import { applyReferralInsuranceCap, calculateCommissionAccrual, calculateFixedOvertimePayroll, calculateInsuranceSettlement, getClaimInsuranceOutstanding, getInsuranceCommissionBase, getPatientCommissionBase, getReferralInsuranceUsage, sumAppliedDiscounts, sumSafeIntegerAmounts } from './financialCalculations';
import { InsuranceClaim, InsuranceReceiptRecord, PaymentRecord, TreatmentRecord } from '../types';

const treatment = (patch: Partial<TreatmentRecord> = {}): TreatmentRecord => ({
  id: 't1', fileNumber: 1001, patientName: 'بیمار', doctorId: 'doc1', doctorName: 'پزشک',
  serviceCode: 'S1', serviceName: 'درمان', toothNumber: 16, dateJalali: '1405/08/10',
  time: '09:00', grossAmount: 1000, insuranceShare: 200, patientShare: 800, discount: 100,
  netPayable: 700, tariffVersion: '1', createdBy: 'ثبت‌کننده', createdAtJalali: '1405/08/10 - 09:00', ...patch,
});
const receipt = (patch: Partial<InsuranceReceiptRecord> = {}): InsuranceReceiptRecord => ({
  id: 'r1', claimId: 'c1', treatmentId: 't1', doctorId: 'doc1', doctorName: 'پزشک',
  fileNumber: 1001, patientName: 'بیمار', insurerId: 'ins1', insurerName: 'بیمه',
  amount: 300, dateJalali: '1405/08/10', method: 'انتقال بانکی', createdBy: 'مدیر', ...patch,
});
const claim = (patch: Partial<InsuranceClaim> = {}): InsuranceClaim => ({
  id: 'c1', fileNumber: 1001, patientName: 'بیمار', insurerId: 'ins1', insurerName: 'بیمه',
  treatmentId: 't1', serviceName: 'درمان', postOpPhotoReceived: false, submissionStatus: 'submitted',
  claimedAmount: 1000, acceptedAmount: 700, rejectedAmount: 300, status: 'rejected', ...patch,
});
const paymentRecord = (patch: Partial<PaymentRecord> = {}): PaymentRecord => ({
  id: 'p1', receiptNumber: 5001, fileNumber: 1001, patientName: 'بیمار',
  grossAmount: 800, discount: 50, isFullDiscountZeroReceipt: false, netAmount: 750,
  cashAmount: 750, cardAmount: 0, paymentMethod: 'نقدی', dateJalali: '1405/08/10',
  time: '09:00', createdBy: 'صندوق‌دار', ...patch,
});
test('monthly commission uses net patient share plus gross value of free services', () => {
  const rows = [treatment(), treatment({id:'t2',dateJalali:'1405/08/11',isFullDiscount:true,grossAmount:500}),
    treatment({id:'t3',dateJalali:'1405/07/30'}), treatment({id:'t4',doctorId:'doc2'})];
  assert.equal(getPatientCommissionBase(rows,'doc1','1405/08'),1200);
  assert.equal(calculateCommissionAccrual(1200,40),480);
  assert.equal(calculateCommissionAccrual(1200,50),600);
});
test('quarterly commission uses actual insurer receipts in that quarter', () => {
  const rows = [receipt({amount:300}),receipt({id:'r2',claimId:'c2',amount:200,dateJalali:'1405/09/30'}),
    receipt({id:'r3',amount:900,dateJalali:'1405/10/01'}),receipt({id:'r4',amount:700,doctorId:'doc2'})];
  assert.equal(getInsuranceCommissionBase(rows,'doc1','1405-Q3'),500);
  assert.equal(calculateCommissionAccrual(500,40),200);
});
test('insurance outstanding subtracts receipts and excludes patient-transferred or discounted deductions', () => {
  assert.equal(getClaimInsuranceOutstanding(claim(),[receipt({amount:200})]),800);
  assert.equal(getClaimInsuranceOutstanding(claim({managerDecision:'transfer_to_patient'}),[receipt({amount:200})]),500);
  assert.equal(getClaimInsuranceOutstanding(claim({managerDecision:'discount'}),[]),700);
  assert.equal(getClaimInsuranceOutstanding(claim({managerDecision:'remain_receivable'}),[receipt({amount:1000})]),0);
  assert.equal(getClaimInsuranceOutstanding(claim({submissionStatus:'unsubmitted'}),[]),0);
});
test('referral cap limits insurer share and transfers the overrun to the patient', () => {
  const result = applyReferralInsuranceCap(1200, 900, 1000, 800);
  assert.deepEqual(result, {
    insuranceShareBeforeCap: 900,
    insuranceShare: 200,
    patientShareBeforeCap: 300,
    patientShare: 1000,
    usedBefore: 800,
    remainingBefore: 200,
    excessToPatient: 700,
  });
});

test('referral cap calculation supports a fully exhausted cap and an unexceeded cap', () => {
  assert.equal(applyReferralInsuranceCap(1000, 800, 500, 500)?.insuranceShare, 0);
  assert.equal(applyReferralInsuranceCap(1000, 800, 2000, 500)?.insuranceShare, 800);
  assert.equal(applyReferralInsuranceCap(1000, 800, 2000, 500)?.excessToPatient, 0);
});

test('referral cap calculation fails closed for invalid or unsafe amounts', () => {
  assert.equal(applyReferralInsuranceCap(1000, 900, 1000, -1), null);
  assert.equal(applyReferralInsuranceCap(1000, 1001, 1000, 0), null);
  assert.equal(applyReferralInsuranceCap(1000, 900, Number.MAX_SAFE_INTEGER, 1), null);
  assert.equal(applyReferralInsuranceCap(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, 10, 0)?.insuranceShare, 10);
});

test('fixed overtime payroll uses a separate hourly overtime rate', () => {
  assert.equal(calculateFixedOvertimePayroll(30000000,6,150000),30900000);
  assert.equal(calculateFixedOvertimePayroll(30000000,0,150000),30000000);
  assert.equal(calculateFixedOvertimePayroll(-1,3,100),0);
  assert.equal(calculateFixedOvertimePayroll(Number.MAX_SAFE_INTEGER, 1, Number.MAX_SAFE_INTEGER), 0);
});

test('commission accrual honors zero and maximum valid doctor rates and rejects invalid rates', () => {
  assert.equal(calculateCommissionAccrual(1000), 500, 'legacy default remains 50%');
  assert.equal(calculateCommissionAccrual(1000, 0), 0);
  assert.equal(calculateCommissionAccrual(1000, 100), 1000);
  assert.equal(calculateCommissionAccrual(1000, 101), 0);
  assert.equal(calculateCommissionAccrual(1000, -1), 0);
  assert.equal(calculateCommissionAccrual(Number.MAX_SAFE_INTEGER, 100), Number.MAX_SAFE_INTEGER);
});

test('insurance and commission ledgers fail closed when amounts are malformed or overflow', () => {
  assert.equal(sumSafeIntegerAmounts([100, 200, 300]), 600);
  assert.equal(sumSafeIntegerAmounts([100, -1]), null);
  assert.equal(sumSafeIntegerAmounts([100, 1.5]), null);
  assert.equal(sumSafeIntegerAmounts([Number.MAX_SAFE_INTEGER, 1]), null);
  assert.equal(getClaimInsuranceOutstanding(claim(), [receipt({ amount: -1 })]), 0);
  assert.equal(getClaimInsuranceOutstanding(claim(), [receipt({ amount: Number.MAX_SAFE_INTEGER }), receipt({ id: 'r2', amount: 1 })]), 0);
});


test('daily discount totals include treatment, partial-payment and zero-receipt discounts', () => {
  const treatments = [
    treatment({ discount: 100 }),
    treatment({ id: 't2', discount: 25, netPayable: 775 }),
  ];
  const payments = [
    paymentRecord({ discount: 50 }),
    paymentRecord({
      id: 'p2', receiptNumber: 5002, grossAmount: 500, discount: 500,
      netAmount: 0, cashAmount: 0, cardAmount: 0, isFullDiscountZeroReceipt: true,
    }),
  ];
  assert.equal(sumAppliedDiscounts(treatments, payments), 675);
});

test('daily discount totals reject negative and overflowing ledger values', () => {
  assert.equal(sumAppliedDiscounts([], [paymentRecord({ discount: -1 })]), null);
  assert.equal(sumAppliedDiscounts(
    [treatment({ discount: Number.MAX_SAFE_INTEGER })],
    [paymentRecord({ discount: 1 })],
  ), null);
});


test('insurance settlement splits actual price, insurer document base, and franchise independently', () => {
  assert.deepEqual(calculateInsuranceSettlement(10000, 8000, 10), {
    franchiseAmount: 800,
    insuranceShare: 7200,
    patientShare: 2800,
  });
  // Without an equivalent tariff, the actual performed service is the insurance basis.
  assert.deepEqual(calculateInsuranceSettlement(10000, 10000, 10), {
    franchiseAmount: 1000,
    insuranceShare: 9000,
    patientShare: 1000,
  });
  assert.deepEqual(calculateInsuranceSettlement(10000, 8000, 0), {
    franchiseAmount: 0,
    insuranceShare: 8000,
    patientShare: 2000,
  });
  assert.deepEqual(calculateInsuranceSettlement(10000, 8000, 10), {
    franchiseAmount: 800,
    insuranceShare: 7200,
    patientShare: 2800,
  });
  assert.deepEqual(calculateInsuranceSettlement(10000, 8000, 100), {
    franchiseAmount: 8000,
    insuranceShare: 0,
    patientShare: 10000,
  });
  assert.equal(calculateInsuranceSettlement(10000, 10001, 10), null);
  assert.equal(calculateInsuranceSettlement(10000, 8000, 100.001), null);
});

test('insurance-only services do not create patient commission from their ignored share', () => {
  const special = treatment({ isInsuranceOnly: true, patientShare: 2800, insuranceShare: 7200, netPayable: 0, discount: 0 });
  assert.equal(getPatientCommissionBase([special], 'doc1', '1405/08'), 0);
});

test('referral insurance usage recovers legacy shares from the performed treatment', () => {
  const billingLine = treatment({
    id: 'claim-line',
    serviceRole: 'insurance_claim',
    parentTreatmentId: 't1',
    insuranceShare: 0,
    patientShare: 0,
    grossAmount: 0,
    netPayable: 0,
    discount: 0,
  });
  const legacyClaim = claim({ treatmentId: 'claim-line', referralLetterId: 'ref-1', expectedInsuranceAmount: undefined, claimedAmount: 800 });
  const referral = { id: 'ref-1', insurerId: 'ins1', number: 'R-1', dateJalali: '1405/08/10' };
  assert.equal(getReferralInsuranceUsage([legacyClaim], [treatment({ insuranceShare: 720 }), billingLine], referral, 1001), 720);
  assert.equal(getReferralInsuranceUsage([claim({ referralLetterId: 'ref-1', expectedInsuranceAmount: 650 })], [treatment({ insuranceShare: 720 })], referral, 1001), 650);
});

test('insurance-only billing lines do not affect patient commission or discount totals', () => {
  const billingLine = treatment({
    id: 'claim-line', serviceRole: 'insurance_claim', grossAmount: 0,
    insuranceShare: 0, patientShare: 0, discount: 0, netPayable: 0,
  });
  assert.equal(getPatientCommissionBase([treatment(), billingLine], 'doc1', '1405/08'), 700);
  assert.equal(sumAppliedDiscounts([treatment(), billingLine], []), 100);
});


test('equivalent insurance tariff settlement applies the referral cap to the insurer share only', () => {
  const settlement = calculateInsuranceSettlement(10000, 8000, 10);
  assert.deepEqual(settlement, {
    franchiseAmount: 800,
    insuranceShare: 7200,
    patientShare: 2800,
  });
  assert.ok(settlement);
  const capped = applyReferralInsuranceCap(10000, settlement.insuranceShare, 7000, 0);
  assert.deepEqual(capped, {
    insuranceShareBeforeCap: 7200,
    insuranceShare: 7000,
    patientShareBeforeCap: 2800,
    patientShare: 3000,
    usedBefore: 0,
    remainingBefore: 7000,
    excessToPatient: 200,
  });
  assert.equal(capped!.insuranceShare + capped!.patientShare, 10000);
});
