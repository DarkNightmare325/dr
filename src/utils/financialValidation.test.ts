import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getNextPatientFileNumber,
  isDuplicateSubmission,
  matchesConfiguredPaymentMethod,
  isValidJalaliDate,
  normalizeJalaliDateKey,
  isValidTwentyFourHourTime,
  isValidFdiToothNumber,
  normalizeTariffServiceCode,
  parseInventoryCountInput,
  validateExpenseAmounts,
  validateInstallmentDownpayment,
  validateInstallmentPlanAmounts,
  calculateInstallmentAmounts,
  validatePaymentAmounts,
  validateTariffAmounts,
  validateTreatmentAmounts,
} from './financialValidation';

import { parseRialInput, formatRial, formatCurrencyWithCommas } from './jalali';

const treatment = {
  fileNumber: 1001, patientName: 'بیمار آزمایشی', doctorId: 'doc1', doctorName: 'پزشک',
  serviceCode: 'S1', serviceName: 'درمان', toothNumber: 16, dateJalali: '1405/08/18',
  time: '09:00', grossAmount: 1000, insuranceShare: 200, patientShare: 800,
  discount: 100, netPayable: 700, tariffVersion: '1',
};
const payment = {
  fileNumber: 1001, patientName: 'بیمار آزمایشی', grossAmount: 1000, discount: 100,
  isFullDiscountZeroReceipt: false, netAmount: 900, cashAmount: 500, cardAmount: 400,
  paymentMethod: 'ترکیبی', dateJalali: '1405/08/18', time: '09:00',
};
const plan = {
  fileNumber: 1001, patientName: 'بیمار آزمایشی', totalAmount: 1000, downpayment: 200,
  installmentCount: 2, firstDueDateJalali: '1405/09/01', status: 'active' as const,
  installments: [
    { id: 'i1', installmentIndex: 1, dueDateJalali: '1405/09/01', amount: 400, paidAmount: 0, status: 'unpaid' as const },
    { id: 'i2', installmentIndex: 2, dueDateJalali: '1405/10/01', amount: 400, paidAmount: 0, status: 'unpaid' as const },
  ],
};

test('installment rounding keeps the first installment adjustment small for modest amounts', () => {
  assert.deepEqual(calculateInstallmentAmounts(5000, 20), Array.from({ length: 20 }, () => 250));
  assert.deepEqual(calculateInstallmentAmounts(10000, 3), [3400, 3300, 3300]);
  assert.deepEqual(calculateInstallmentAmounts(12345, 20), [755, ...Array.from({ length: 19 }, () => 610)]);
});

test('normalizes full Jalali date keys without dropping the day', () => {
  assert.equal(normalizeJalaliDateKey('۱۴۰۵/۸/۲'), '1405/08/02');
  assert.equal(normalizeJalaliDateKey('1405/08/03'), '1405/08/03');
  assert.notEqual(normalizeJalaliDateKey('1405/08/02'), normalizeJalaliDateKey('1405/08/03'));
  assert.equal(normalizeJalaliDateKey(' ۱۴۰۵/۰۸/۰۲ '), '1405/08/02');
  assert.equal(normalizeJalaliDateKey('invalid'), 'invalid');
});

test('validates Jalali dates and 24-hour times including Persian digits', () => {
  assert.equal(isValidJalaliDate('۱۴۰۵/۰۸/۱۸'), true);
  assert.equal(isValidJalaliDate('1405/12/30'), false);
  assert.equal(isValidJalaliDate('1405/13/01'), false);
  assert.equal(isValidJalaliDate('1405-08-18'), false);
  assert.equal(isValidTwentyFourHourTime('۰۹:۳۰'), true);
  assert.equal(isValidTwentyFourHourTime('23:59'), true);
  assert.equal(isValidTwentyFourHourTime('24:00'), false);
  assert.equal(isValidTwentyFourHourTime('12:60'), false);
});

test('accepts internally consistent treatment amounts', () => {
  assert.equal(validateTreatmentAmounts(treatment), null);
  assert.equal(validateTreatmentAmounts({ ...treatment, surfaces: ['O', 'M', 'D'] }), null);
});

test('rejects invalid treatment dates, times, empty services and malformed tooth surfaces', () => {
  assert.ok(validateTreatmentAmounts({ ...treatment, dateJalali: '1405/12/30' }));
  assert.ok(validateTreatmentAmounts({ ...treatment, time: '25:00' }));
  assert.ok(validateTreatmentAmounts({ ...treatment, serviceName: '   ' }));
  assert.ok(validateTreatmentAmounts({ ...treatment, surfaces: ['O', 'O'] }));
  assert.ok(validateTreatmentAmounts({ ...treatment, surfaces: ['X'] }));
});

test('rejects inconsistent treatment shares, discounts and tooth numbers', () => {
  assert.ok(validateTreatmentAmounts({ ...treatment, netPayable: 800 }));
  assert.ok(validateTreatmentAmounts({ ...treatment, insuranceShare: 900 }));
  assert.ok(validateTreatmentAmounts({ ...treatment, toothNumber: 49 }));
});

test('insurance-only treatment calculates franchise and patient share but never bills the patient', () => {
  const insuranceOnly = {
    ...treatment, insurerId: 'ins_iran', isInsuranceOnly: true,
    insuranceShare: 720, patientShare: 280, discount: 0, netPayable: 0,
    insuranceClaimBaseAmount: 800, franchisePercent: 10, franchiseAmount: 80,
  };
  assert.equal(validateTreatmentAmounts(insuranceOnly), null);
  assert.ok(validateTreatmentAmounts({ ...insuranceOnly, patientShare: 0 }));
  assert.ok(validateTreatmentAmounts({ ...insuranceOnly, netPayable: 1 }));
  assert.ok(validateTreatmentAmounts({ ...insuranceOnly, franchiseAmount: 0 }));
  assert.ok(validateTreatmentAmounts({ ...insuranceOnly, insurerId: undefined }));
});

test('accepts a payment whose cash, card, discount and gross totals reconcile', () => {
  assert.equal(validatePaymentAmounts(payment, 1500), null);
});

test('rejects inconsistent payment totals, unsafe amounts and discounts beyond debt', () => {
  assert.ok(validatePaymentAmounts({ ...payment, cashAmount: 600 }, 1500));
  assert.ok(validatePaymentAmounts({ ...payment, grossAmount: Number.MAX_SAFE_INTEGER + 1 }, 1500));
  assert.ok(validatePaymentAmounts({ ...payment, discount: 1000, grossAmount: 1900 }, 999), 'discount cannot exceed the outstanding debt');
  assert.ok(validatePaymentAmounts(payment, -Number.MAX_SAFE_INTEGER), 'resulting balance must remain a safe integer');
});

test('accepts prepayments above the debt and records the excess as patient credit', () => {
  assert.equal(validatePaymentAmounts(payment, 999), null);
  assert.equal(validatePaymentAmounts({ ...payment, grossAmount: 900, discount: 0, netAmount: 900 }, 0), null);
});

test('accepts additional payments for a patient who already has credit', () => {
  assert.equal(validatePaymentAmounts({ ...payment, grossAmount: 500, discount: 0, netAmount: 500, cashAmount: 500, cardAmount: 0 }, -1200), null);
});

test('rejects a discount when the patient has no outstanding debt', () => {
  assert.ok(validatePaymentAmounts(payment, 0));
  assert.ok(validatePaymentAmounts(payment, -500));
});

test('accepts a zero-cash full-discount receipt', () => {
  assert.equal(validatePaymentAmounts({
    ...payment, grossAmount: 1000, discount: 1000, netAmount: 0,
    cashAmount: 0, cardAmount: 0, isFullDiscountZeroReceipt: true,
  }, 1000), null);
});


test('accepts zero installment downpayment for a patient who already has credit', () => {
  assert.equal(validateInstallmentDownpayment(null, 0, 1001, -500), null);
});

test('accepts installment downpayments above the outstanding debt and preserves credit', () => {
  const downpayment = { ...payment, grossAmount: 500, discount: 0, netAmount: 500, cashAmount: 500, cardAmount: 0 };
  assert.equal(validateInstallmentDownpayment(downpayment, 500, 1001, 200), null);
});

test('rejects installment downpayment receipts that do not exactly reconcile', () => {
  assert.ok(validateInstallmentDownpayment(payment, 500, 1001, 200));
  assert.ok(validateInstallmentDownpayment(null, 100, 1001, 200));
});

test('accepts an installment plan whose installments reconcile to the balance', () => {
  assert.equal(validateInstallmentPlanAmounts(plan), null);
});

test('rejects installment plans with a wrong sum, duplicate ids or paid starter installments', () => {
  assert.ok(validateInstallmentPlanAmounts({ ...plan, totalAmount: 1100 }));
  assert.ok(validateInstallmentPlanAmounts({ ...plan, installments: [plan.installments[0], { ...plan.installments[1], id: 'i1' }] }));
  assert.ok(validateInstallmentPlanAmounts({ ...plan, installments: [ { ...plan.installments[0], paidAmount: 50 }, plan.installments[1] ] }));
});

test('rejects invalid or non-chronological installment due dates', () => {
  assert.ok(validateInstallmentPlanAmounts({ ...plan, firstDueDateJalali: '1405/12/30' }));
  assert.ok(validateInstallmentPlanAmounts({
    ...plan,
    installments: [
      plan.installments[0],
      { ...plan.installments[1], dueDateJalali: '1405/08/30' },
    ],
  }));
  assert.ok(validateInstallmentPlanAmounts({
    ...plan,
    firstDueDateJalali: '1405/08/01',
  }));
});

test('rejects treatment records with unallocated portions of the gross amount', () => {
  assert.ok(validateTreatmentAmounts({ ...treatment, patientShare: 700 }));
  assert.ok(validateTreatmentAmounts({ ...treatment, insuranceShare: 100 }));
});

test('accepts valid expenses and rejects invalid or incomplete amounts', () => {
  assert.equal(validateExpenseAmounts({
    dateJalali: '1405/08/18', category: 'اجاره', amount: 2500000,
    method: 'کارتخوان', description: 'اجاره ماهانه',
  }), null);
  assert.ok(validateExpenseAmounts({
    dateJalali: '1405/08/18', category: 'اجاره', amount: -1,
    method: 'کارتخوان', description: '',
  }));
  assert.ok(validateExpenseAmounts({
    dateJalali: '1405/08/18', category: '', amount: 1000,
    method: 'کارتخوان', description: '',
  }));
  assert.ok(validateExpenseAmounts({
    dateJalali: '1405/12/30', category: 'اجاره', amount: 1000,
    method: 'کارتخوان', description: '',
  }));
});

test('rejects payments without a payment method', () => {
  assert.ok(validatePaymentAmounts({ ...payment, paymentMethod: '   ' }, 1500));
});

test('rejects payments with invalid Jalali dates or receipt times', () => {
  assert.ok(validatePaymentAmounts({ ...payment, dateJalali: '1405/12/30' }, 1500));
  assert.ok(validatePaymentAmounts({ ...payment, time: '24:00' }, 1500));
});


test('formats and parses Rial values without hidden unit conversion', () => {
  assert.equal(formatRial(12_700_000), '۱۲,۷۰۰,۰۰۰');
  assert.equal(parseRialInput('۱۲,۷۰۰,۰۰۰'), 12_700_000);
  assert.equal(parseRialInput('۱,۲۵۰,۰۰۰'), 1_250_000);
  assert.equal(parseRialInput('۹۰'), 90);
  assert.equal(parseRialInput(''), 0);
  assert.ok(Number.isNaN(parseRialInput('12.5')));
  assert.ok(Number.isNaN(parseRialInput('9007199254740992')));
});

test('pre-fills Rial edit inputs without changing the stored integer', () => {
  const storedRial = 12_700_000;
  const editableValue = formatCurrencyWithCommas(String(storedRial));
  assert.equal(editableValue, '12,700,000');
  assert.equal(parseRialInput(editableValue), storedRial);
  assert.equal(formatCurrencyWithCommas('0'), '0');
});


test('rejects duplicate installment indices even when installment totals reconcile', () => {
  const duplicateIndexPlan = {
    ...plan,
    installments: [
      plan.installments[0],
      { ...plan.installments[1], installmentIndex: 1 },
    ],
  };
  assert.ok(validateInstallmentPlanAmounts(duplicateIndexPlan));
});

test('insurance tariff shares must reconcile exactly to the contract price', () => {
  const validTariff = { freePrice: 1200, contractPrice: 1000, insuranceShare: 700, patientShare: 300 };
  assert.equal(validateTariffAmounts(validTariff), null);
  assert.ok(validateTariffAmounts({ ...validTariff, patientShare: 0 }));
  assert.ok(validateTariffAmounts({ ...validTariff, insuranceShare: -1 }));
  assert.ok(validateTariffAmounts({ ...validTariff, contractPrice: Number.MAX_SAFE_INTEGER + 1 }));
});

test('blocks repeated financial submissions inside the double-click protection window', () => {
  assert.equal(isDuplicateSubmission('payment:case-1', 1000), false);
  assert.equal(isDuplicateSubmission('payment:case-1', 1500), true);
  assert.equal(isDuplicateSubmission('payment:case-1', 2800), false);
  assert.equal(isDuplicateSubmission('', 3000), true);
});

test('generates distinct deterministic tariff service codes when the optional code is blank', () => {
  assert.equal(normalizeTariffServiceCode('', 'درمان ریشه دندان'), 'GEN-درمان-ریشه-دندان');
  assert.equal(normalizeTariffServiceCode(' RCT-03 ', 'درمان ریشه'), 'RCT-03');
  assert.equal(normalizeTariffServiceCode('', '   '), '');
});

test('accepts permanent and primary FDI teeth and rejects invalid quadrant positions', () => {
  const validAdultPermanentTeeth = [11, 12, 13, 14, 15, 16, 17, 18,
    21, 22, 23, 24, 25, 26, 27, 28,
    31, 32, 33, 34, 35, 36, 37, 38,
    41, 42, 43, 44, 45, 46, 47, 48];
  const validPrimaryTeeth = [51, 52, 53, 54, 55, 61, 62, 63, 64, 65,
    71, 72, 73, 74, 75, 81, 82, 83, 84, 85];
  for (const tooth of [...validAdultPermanentTeeth, ...validPrimaryTeeth]) {
    assert.equal(isValidFdiToothNumber(tooth), true, `FDI tooth ${tooth}`);
    assert.equal(validateTreatmentAmounts({ ...treatment, toothNumber: tooth }), null);
  }
  for (const tooth of [0, 10, 19, 20, 29, 30, 39, 40, 49, 50, 56, 60, 66, 70, 76, 80, 86, 90, 1]) {
    assert.equal(isValidFdiToothNumber(tooth), false, `invalid FDI tooth ${tooth}`);
    assert.ok(validateTreatmentAmounts({ ...treatment, toothNumber: tooth }));
  }
});

test('installment and standard card receipts must use an active configured payment channel', () => {
  const channels = ['کارتخوان بانک سامان', 'انتقال شبا / پایا / ساتنا'];
  assert.equal(matchesConfiguredPaymentMethod('کارتخوان بانک سامان', channels), true);
  assert.equal(matchesConfiguredPaymentMethod('کارتخوان بانک سامان - پرداخت قسط', channels), true);
  assert.equal(matchesConfiguredPaymentMethod('انتقال شبا / پایا / ساتنا - پیش‌پرداخت اقساط', channels), true);
  assert.equal(matchesConfiguredPaymentMethod('کارتخوان نامعتبر', channels), false);
  assert.equal(matchesConfiguredPaymentMethod('وجه نقد (صندوق مطب) - پرداخت قسط', ['وجه نقد (صندوق مطب)']), false);
  assert.equal(matchesConfiguredPaymentMethod('کارتخوان بانک سامان', []), false);
  assert.equal(matchesConfiguredPaymentMethod('   ', channels), false);
});

test('assigns patient file numbers from 1 and never reuses an issued number', () => {
  assert.equal(getNextPatientFileNumber([]), 1);
  assert.equal(getNextPatientFileNumber([1, 2, 3]), 4);
  assert.equal(getNextPatientFileNumber([1, 3]), 4);
  // Existing clinics with historical numbering keep their established sequence.
  assert.equal(getNextPatientFileNumber([1001, 1002]), 1003);
});

test('rejects invalid or exhausted patient file-number sequences', () => {
  assert.throws(() => getNextPatientFileNumber([0]), RangeError);
  assert.throws(() => getNextPatientFileNumber([1.5]), RangeError);
  assert.throws(() => getNextPatientFileNumber([Number.MAX_SAFE_INTEGER]), RangeError);
});


test('inventory quantity inputs preserve zero and reject fractional or unsafe values', () => {
  assert.equal(parseInventoryCountInput('۱۴'), 14);
  assert.equal(parseInventoryCountInput('0'), 0);
  assert.equal(parseInventoryCountInput('', { allowZero: true, emptyValue: 0 }), 0);
  assert.equal(parseInventoryCountInput('', { allowZero: true, emptyValue: 3 }), 3);
  assert.equal(parseInventoryCountInput('2.5'), null);
  assert.equal(parseInventoryCountInput('1,5'), null);
  assert.equal(parseInventoryCountInput('-1'), null);
  assert.equal(parseInventoryCountInput('1e2'), null);
  assert.equal(parseInventoryCountInput('9007199254740992'), null);
  assert.equal(parseInventoryCountInput('0', { allowZero: false }), null);
  assert.equal(parseInventoryCountInput('1', { allowZero: false }), 1);
});


test('free and insurance tariffs validate independently of static insurance splits', () => {
  const baseTariff = { freePrice: 1000, contractPrice: 800, insuranceShare: 0, patientShare: 0 };
  assert.equal(validateTariffAmounts({ ...baseTariff, tariffType: 'free', freePrice: 1000, contractPrice: 1000 }), null);
  assert.equal(validateTariffAmounts({ ...baseTariff, tariffType: 'insurance' }), null);
  assert.ok(validateTariffAmounts({ ...baseTariff, tariffType: 'free' }));
  assert.ok(validateTariffAmounts({ ...baseTariff, tariffType: 'free', contractPrice: 1000, insuranceShare: 1 }));
});

test('installment allocation rounds equal later installments and puts the difference in the first', () => {
  assert.deepEqual(calculateInstallmentAmounts(1000000, 3), [334000, 333000, 333000]);
  assert.deepEqual(calculateInstallmentAmounts(1000000, 4), [250000, 250000, 250000, 250000]);
  const amounts = calculateInstallmentAmounts(1000123, 7);
  assert.ok(amounts);
  assert.equal(amounts.reduce((sum, amount) => sum + amount, 0), 1000123);
  assert.ok(amounts[0] >= amounts[1]);
  assert.ok(amounts[0] - amounts[1] < 7000);
  assert.ok(amounts.slice(1).every((amount) => amount === amounts[1]));
  assert.equal(calculateInstallmentAmounts(1000, 1), null);
  assert.equal(calculateInstallmentAmounts(1000, 21), null);
});
