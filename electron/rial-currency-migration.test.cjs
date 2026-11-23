'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeLegacyRialData, normalizeLegacyStorageSnapshot } = require('./rial-currency-migration.cjs');

function legacyData(overrides = {}) {
  return {
    patients: [{
      id: 'patient-1', fileNumber: 1, balance: 0, installmentBalance: 0,
      referralLetters: [],
    }],
    appointments: [],
    treatments: [],
    payments: [],
    installmentPlans: [],
    insurers: [],
    tariffs: [],
    claims: [],
    insuranceReceipts: [],
    expenses: [],
    staffList: [],
    shifts: [],
    doctorCommissionPayments: [],
    doctorPayrollPayments: [],
    inventory: [],
    inventoryTransactions: [],
    configurableOptions: [],
    featureFlags: [],
    auditLogs: [],
    workDay: {
      dateJalali: '1405/01/01',
      isOpen: false,
      openedAtJalali: '1405/01/01 - 08:00',
      snapshot: {
        appointmentsCount: 0, treatmentsCount: 0, grossRevenue: 0,
        insuranceCollected: 0, cashCollected: 0, posCollected: 0,
        expensesTotal: 0, inventoryChanges: 0,
      },
    },
    ...overrides,
  };
}

test('normalizes the pre-SQLite encrypted snapshot before first import into a new database', () => {
  const legacyStore = {
    patients: JSON.stringify([{
      id: 'patient-1', fileNumber: 1, balance: 0, installmentBalance: 0,
      referralLetters: [],
    }]),
    appointments: [{
      id: 'appointment-1', fileNumber: 1, amount: 12_500_000,
      dateJalali: '1405/08/20',
    }],
    treatments: [{
      id: 'treatment-1', fileNumber: 1, serviceRole: 'performed',
      serviceCode: 'MANUAL-1', serviceName: 'خدمت دستی',
      tariffVersion: 'ثبت دستی', grossAmount: 1_000, insuranceShare: 0,
      patientShare: 1_000, discount: 100, netPayable: 900,
      dateJalali: '1405/08/20', time: '09:00',
    }],
    payments: [{
      id: 'payment-1', fileNumber: 1, grossAmount: 900,
      discount: 0, netAmount: 900, cashAmount: 900, cardAmount: 0,
      dateJalali: '1405/08/20',
    }],
    expenses: [{
      id: 'expense-1', dateJalali: '1405/08/20', amount: 500,
    }],
    staff: [{
      id: 'assistant-1', role: 'assistant', baseRate: 80_000_000,
      overtimeRate: 2_500_000,
      payrollAdjustments: [{ id: 'adjustment-1', amount: 3_000_000 }],
      payrollPayments: [{ id: 'salary-1', amount: 4_000_000 }],
    }],
    insurers: [{ id: 'ins-1', name: 'بیمه نمونه', capAmount: 100 }],
    tariffs: [
      {
        id: 'iran-1405-v1-official', tariffType: 'free',
        serviceCode: 'OFF-1', serviceName: 'خدمت رسمی',
        freePrice: 12_700_000, contractPrice: 12_700_000,
        insuranceShare: 0, patientShare: 0,
        version: '1405-V1', validFromJalali: '1405/01/01',
      },
      {
        id: 'tar_legacy', tariffType: 'free',
        serviceCode: 'MAN-1', serviceName: 'خدمت دستی',
        freePrice: 2_000_000, contractPrice: 2_000_000,
        insuranceShare: 0, patientShare: 0,
        version: '1405-V1', validFromJalali: '1405/01/01',
      },
    ],
    workday: JSON.stringify({
      dateJalali: '1405/08/20', isOpen: false,
      openedAtJalali: '1405/08/20 - 08:00',
      snapshot: {
        appointmentsCount: 0, treatmentsCount: 0, grossRevenue: 0,
        insuranceCollected: 0, cashCollected: 0, posCollected: 0,
        expensesTotal: 0, inventoryChanges: 0,
      },
    }),
    users: [{ id: 'manager-1', role: 'manager' }],
    identity: { name: 'مطب قدیمی' },
  };

  const normalized = normalizeLegacyStorageSnapshot(legacyStore);
  assert.equal(normalized.currencyUnit, undefined, 'the private storage snapshot does not leak migration metadata into unrelated storage keys');
  assert.equal(normalized.appointments[0].amount, 12_500_000);
  assert.equal(normalized.treatments[0].grossAmount, 10_000);
  assert.equal(normalized.treatments[0].discount, 1_000);
  assert.equal(normalized.payments[0].netAmount, 9_000);
  assert.equal(normalized.expenses[0].amount, 5_000);
  assert.equal(normalized.staff[0].baseRate, 80_000_000);
  assert.equal(normalized.staff[0].overtimeRate, 2_500_000);
  assert.equal(normalized.staff[0].payrollAdjustments[0].amount, 3_000_000);
  assert.equal(normalized.staff[0].payrollPayments[0].amount, 40_000_000);
  assert.equal(normalized.tariffs[0].contractPrice, 12_700_000);
  assert.equal(normalized.tariffs[1].contractPrice, 20_000_000);
  assert.equal(normalized.workday.dateJalali, '1405/08/20');
  assert.equal(normalized.identity.name, 'مطب قدیمی');
  assert.equal(normalized.users[0].id, 'manager-1');
});

test('keeps the pre-SQLite encrypted snapshot untouched when an imported tariff unit is unknown', () => {
  const legacyStore = {
    patients: [],
    insurers: [],
    tariffs: [{
      id: 'external-import-1', tariffType: 'free',
      serviceCode: 'X-1', serviceName: 'تعرفه ناشناس',
      freePrice: 100, contractPrice: 100, insuranceShare: 0,
      patientShare: 0, version: '1',
    }],
  };
  const originalTariff = JSON.stringify(legacyStore.tariffs);
  assert.throws(
    () => normalizeLegacyStorageSnapshot(legacyStore),
    error => error.code === 'ERR_RIAL_CURRENCY_MIGRATION' && /واحد پول تعرفه/.test(error.message),
  );
  assert.equal(JSON.stringify(legacyStore.tariffs), originalTariff);
});

test('converts legacy manual tariffs and user-entered ledger amounts to Rial, without converting official tariffs twice', () => {
  const source = legacyData({
    tariffs: [
      {
        id: 'iran-1405-v1-d7140', insuranceId: 'ins-iran', tariffType: 'insurance',
        serviceCode: 'D7140', serviceName: 'کشیدن دندان', freePrice: 0,
        contractPrice: 15_000_000, insuranceShare: 0, patientShare: 0,
        version: '1405-V1', validFromJalali: '1405/02/01', isActive: true,
      },
      {
        id: 'tar_legacy-free', tariffType: 'free', serviceCode: 'FREE-1',
        serviceName: 'خدمت آزاد دستی', freePrice: 3_000_000,
        contractPrice: 3_000_000, insuranceShare: 0, patientShare: 0,
        version: '1405-V1', validFromJalali: '1405/02/01', isActive: true,
      },
    ],
    treatments: [
      {
        id: 't-official', fileNumber: 1, serviceRole: 'performed',
        serviceCode: 'D7140', serviceName: 'کشیدن دندان', tariffVersion: '1405-V1',
        performedTariffId: 'iran-1405-v1-d7140', grossAmount: 12_700_000,
        insuranceShare: 0, patientShare: 12_700_000, discount: 100_000,
        netPayable: 12_600_000, dateJalali: '1405/01/01', time: '09:00',
      },
      {
        id: 't-manual-tariff', fileNumber: 1, serviceRole: 'performed',
        serviceCode: 'FREE-1', serviceName: 'خدمت آزاد دستی', tariffVersion: '1405-V1',
        performedTariffId: 'tar_legacy-free', grossAmount: 2_000_000,
        insuranceShare: 0, patientShare: 2_000_000, discount: 0,
        netPayable: 2_000_000, dateJalali: '1405/01/01', time: '10:00',
      },
    ],
    payments: [{
      id: 'pay-1', fileNumber: 1, grossAmount: 2_000_000,
      discount: 0, netAmount: 2_000_000, cashAmount: 1_000_000,
      cardAmount: 1_000_000, dateJalali: '1405/01/01',
    }],
    expenses: [{ id: 'exp-1', amount: 500_000, dateJalali: '1405/01/01' }],
  });

  const migrated = normalizeLegacyRialData(source);
  assert.equal(migrated.currencyUnit, 'IRR');
  assert.equal(migrated.tariffs[0].contractPrice, 15_000_000);
  assert.equal(migrated.tariffs[1].contractPrice, 30_000_000);
  assert.equal(migrated.treatments.find(item => item.id === 't-official').grossAmount, 12_700_000);
  assert.equal(migrated.treatments.find(item => item.id === 't-official').discount, 1_000_000);
  assert.equal(migrated.treatments.find(item => item.id === 't-official').netPayable, 11_700_000);
  assert.equal(migrated.treatments.find(item => item.id === 't-manual-tariff').grossAmount, 20_000_000, 'the old treatment keeps its historical price even though its tariff row was later edited');
  assert.equal(migrated.payments[0].netAmount, 20_000_000);
  assert.equal(migrated.payments[0].cashAmount, 10_000_000);
  assert.equal(migrated.expenses[0].amount, 5_000_000);
  assert.equal(migrated.patients[0].balance, 11_700_000);
  assert.equal(migrated.workDay.snapshot.grossRevenue, 20_000_000);
  assert.equal(migrated.workDay.snapshot.expensesTotal, 5_000_000);
});

test('fails closed for manual-tariff treatments with audit history from the legacy raw-Rial edit path', () => {
  const source = legacyData({
    tariffs: [{
      id: 'tar_legacy-free', tariffType: 'free',
      serviceCode: 'MANUAL-EDIT', serviceName: 'درمان دستی',
      freePrice: 2_000_000, contractPrice: 2_000_000,
      insuranceShare: 0, patientShare: 0,
      version: '1405-V1', validFromJalali: '1405/01/01',
    }],
    treatments: [{
      id: 't-edited-direct-rial', fileNumber: 1, serviceRole: 'performed',
      serviceCode: 'MANUAL-EDIT', serviceName: 'درمان دستی',
      tariffVersion: '1405-V1', performedTariffId: 'tar_legacy-free',
      grossAmount: 2_000_000, insuranceShare: 0, patientShare: 2_000_000,
      discount: 0, netPayable: 2_000_000,
      dateJalali: '1405/01/01', time: '09:00',
    }],
    auditLogs: [{
      id: 'audit-treatment-edit', module: 'ثبت درمان',
      action: 'ویرایش درمان ثبت‌شده', target: 't-edited-direct-rial',
    }],
  });
  assert.throws(() => normalizeLegacyRialData(source), /واحد مبلغ قابل اثبات نیست/);
});

test('fails closed for manual-price treatments without a tariff ID when the legacy audit log shows an edit', () => {
  const source = legacyData({
    treatments: [{
      id: 't-manual-edited', fileNumber: 1, serviceRole: 'performed',
      serviceCode: 'MANUAL-ONLY', serviceName: 'قیمت دستی',
      tariffVersion: 'ثبت دستی', grossAmount: 2_000_000,
      insuranceShare: 0, patientShare: 2_000_000,
      discount: 0, netPayable: 2_000_000,
      dateJalali: '1405/01/01', time: '09:00',
    }],
    auditLogs: [{
      id: 'audit-manual-edit', module: 'ثبت درمان',
      action: 'ویرایش درمان ثبت‌شده', target: 't-manual-edited',
    }],
  });
  assert.throws(() => normalizeLegacyRialData(source), /واحد مبلغ قابل اثبات نیست/);
});

test('rebuilds insurance split and scales the historical referral-cap snapshot once', () => {
  const source = legacyData({
    insurers: [{ id: 'ins-iran', name: 'ایران', capAmount: 5_000_000 }],
    patients: [{
      id: 'patient-1', fileNumber: 1, balance: 0,
      referralLetters: [{
        id: 'ref-1', insurerId: 'ins-iran', insurerName: 'ایران',
        number: 'R-1', dateJalali: '1405/01/01',
        franchisePercent: 10, insuranceCapAmount: 5_000_000,
      }],
    }],
    tariffs: [{
      id: 'iran-1405-v1-d7140', insuranceId: 'ins-iran', tariffType: 'insurance',
      serviceCode: 'D7140', serviceName: 'کشیدن دندان', freePrice: 0,
      contractPrice: 12_700_000, insuranceShare: 0, patientShare: 0,
      version: '1405-V1', validFromJalali: '1405/02/01',
    }],
    treatments: [{
      id: 't-insured', fileNumber: 1, serviceRole: 'performed',
      serviceCode: 'D7140', serviceName: 'کشیدن دندان', tariffVersion: '1405-V1',
      performedTariffId: 'iran-1405-v1-d7140', grossAmount: 12_700_000,
      insuranceShare: 11_430_000, patientShare: 1_270_000, discount: 0,
      netPayable: 1_270_000, dateJalali: '1405/01/01', time: '09:00',
      insurerId: 'ins-iran', referralLetterId: 'ref-1',
      insuranceClaimBaseAmount: 12_700_000, insuranceClaimServiceCode: 'D7140',
      insuranceClaimTariffVersion: '1405-V1', franchisePercent: 10,
      franchiseAmount: 1_270_000,
      referralInsuranceCapAmount: 5_000_000,
      referralInsuranceUsedBefore: 0,
      referralInsuranceRemainingBefore: 5_000_000,
      insuranceShareBeforeCap: 11_430_000,
      referralCapExcessToPatient: 0,
    }],
  });

  const migrated = normalizeLegacyRialData(source);
  const treatment = migrated.treatments[0];
  assert.equal(migrated.insurers[0].capAmount, 50_000_000);
  assert.equal(migrated.patients[0].referralLetters[0].insuranceCapAmount, 50_000_000);
  assert.equal(treatment.grossAmount, 12_700_000);
  assert.equal(treatment.franchiseAmount, 1_270_000);
  assert.equal(treatment.insuranceShare, 11_430_000);
  assert.equal(treatment.patientShare, 1_270_000);
  assert.equal(treatment.referralInsuranceCapAmount, 50_000_000);
  assert.equal(treatment.netPayable, 1_270_000);
});

test('rebuilds zero-franchise treatment from the insurer tariff freePrice when no performed tariff ID was saved', () => {
  const source = legacyData({
    patients: [{
      id: 'patient-1', fileNumber: 1, balance: 0,
      referralLetters: [{
        id: 'ref-1', insurerId: 'ins-a', insurerName: 'بیمه نمونه',
        number: 'R-1', dateJalali: '1405/01/01',
        franchisePercent: 10, insuranceCapAmount: 5_000_000,
      }],
    }],
    tariffs: [{
      id: 'tar_insurer_free_price', tariffType: 'insurance', insuranceId: 'ins-a',
      serviceCode: 'ZERO-1', serviceName: 'خدمت با فرانشیز صفر',
      freePrice: 950_000, contractPrice: 900_000, insuranceShare: 0, patientShare: 0,
      version: '1405-V1', validFromJalali: '1405/02/01',
    }],
    treatments: [{
      id: 't-zero', fileNumber: 1, serviceRole: 'performed',
      serviceCode: 'ZERO-1', serviceName: 'خدمت با فرانشیز صفر',
      tariffVersion: 'تعرفه آزاد · 1405-V1',
      grossAmount: 700_000, insuranceShare: 0, patientShare: 700_000,
      discount: 0, netPayable: 700_000, dateJalali: '1405/01/01', time: '09:00',
      isFreeByZeroFranchise: true, referralLetterId: 'ref-1',
      franchisePercent: 0, franchiseAmount: 0,
    }],
  });

  const migrated = normalizeLegacyRialData(source);
  assert.equal(migrated.tariffs[0].freePrice, 9_500_000);
  assert.equal(migrated.treatments[0].grossAmount, 7_000_000);
  assert.equal(migrated.treatments[0].patientShare, 7_000_000);
  assert.equal(migrated.treatments[0].insuranceShare, 0);
  assert.equal(migrated.treatments[0].netPayable, 7_000_000);
});

test('rebuilds patient and installment balances without subtracting installment receipts twice', () => {
  const source = legacyData({
    treatments: [{
      id: 't-1', fileNumber: 1, serviceRole: 'performed', serviceCode: 'MANUAL',
      serviceName: 'درمان دستی', tariffVersion: 'ثبت دستی', grossAmount: 10_000_000,
      insuranceShare: 0, patientShare: 10_000_000, discount: 0, netPayable: 10_000_000,
      dateJalali: '1405/01/01', time: '09:00',
    }],
    installmentPlans: [{
      id: 'plan-1', fileNumber: 1, balanceTransferred: true, status: 'active',
      totalAmount: 4_000_000, downpayment: 1_000_000,
      installments: [{ id: 'inst-1', amount: 3_000_000, paidAmount: 1_000_000 }],
    }],
    payments: [
      { id: 'pay-down', fileNumber: 1, installmentPlanId: 'plan-1', netAmount: 1_000_000, grossAmount: 1_000_000, discount: 0, cashAmount: 1_000_000, cardAmount: 0, installmentPaymentKind: 'downpayment' },
      { id: 'pay-inst', fileNumber: 1, netAmount: 1_000_000, grossAmount: 1_000_000, discount: 0, cashAmount: 1_000_000, cardAmount: 0, installmentPaymentKind: 'installment', installmentPlanId: 'plan-1', installmentId: 'inst-1' },
    ],
  });

  const migrated = normalizeLegacyRialData(source);
  assert.equal(migrated.installmentPlans[0].totalAmount, 40_000_000);
  assert.equal(migrated.installmentPlans[0].installments[0].amount, 30_000_000);
  assert.equal(migrated.installmentPlans[0].installments[0].paidAmount, 10_000_000);
  assert.equal(migrated.patients[0].balance, 60_000_000);
  assert.equal(migrated.patients[0].installmentBalance, 20_000_000);
});

test('preserves the legacy rule that installment receipts do not change current balance', () => {
  const source = legacyData({
    patients: [
      { id: 'patient-1', fileNumber: 1, balance: 0, referralLetters: [] },
      { id: 'patient-2', fileNumber: 2, balance: 0, referralLetters: [] },
    ],
    treatments: [{
      id: 't-2', fileNumber: 2, serviceRole: 'performed',
      serviceCode: 'MANUAL-2', serviceName: 'درمان دوم', tariffVersion: 'ثبت دستی',
      grossAmount: 10_000_000, insuranceShare: 0, patientShare: 10_000_000,
      discount: 0, netPayable: 10_000_000, dateJalali: '1405/01/01',
    }],
    installmentPlans: [{
      id: 'plan-legacy', fileNumber: 2, planNumber: 7, balanceTransferred: false,
      status: 'active', totalAmount: 4_000_000, downpayment: 1_000_000,
      installments: [{ id: 'inst-legacy', amount: 3_000_000, paidAmount: 500_000 }],
    }],
    payments: [
      {
        id: 'pay-legacy-down', fileNumber: 2, installmentPlanId: 'plan-legacy',
        installmentPaymentKind: 'downpayment', grossAmount: 1_000_000,
        discount: 0, netAmount: 1_000_000, cashAmount: 1_000_000, cardAmount: 0,
        notes: 'پیش‌پرداخت طرح اقساط 7',
      },
      {
        id: 'pay-legacy-installment', fileNumber: 2, installmentPlanId: 'plan-legacy',
        installmentPaymentKind: 'installment', installmentId: 'inst-legacy',
        grossAmount: 500_000, discount: 0, netAmount: 500_000,
        cashAmount: 500_000, cardAmount: 0,
        notes: 'پرداخت قسط 1 از طرح شماره 7',
      },
    ],
  });

  const migrated = normalizeLegacyRialData(source);
  assert.equal(migrated.patients.find(item => item.fileNumber === 2).balance, 90_000_000, 'installment receipts are excluded from current balance, while downpayments are deducted normally');
  assert.equal(migrated.patients.find(item => item.fileNumber === 2).installmentBalance, 0);
});


test('rejects orphaned installment downpayment receipts', () => {
  const source = legacyData({
    payments: [{
      id: 'orphan-downpayment', fileNumber: 1,
      grossAmount: 100, discount: 0, netAmount: 100,
      cashAmount: 100, cardAmount: 0,
      installmentPaymentKind: 'downpayment',
      notes: 'پیش‌پرداخت طرح اقساط 99',
    }],
  });
  assert.throws(() => normalizeLegacyRialData(source), /رسید پیش‌پرداخت orphan-downpayment به طرح اقساط مشخصی متصل نیست/);
});

test('rejects downpayment receipts whose combined total exceeds the plan downpayment', () => {
  const source = legacyData({
    installmentPlans: [{
      id: 'plan-downpayment', planNumber: 9, fileNumber: 1,
      totalAmount: 1_000, downpayment: 100, installmentCount: 1,
      status: 'active', balanceTransferred: true,
      installments: [{ id: 'plan-down-i1', installmentIndex: 1, amount: 900, paidAmount: 0 }],
    }],
    payments: [{
      id: 'overpaid-downpayment', fileNumber: 1,
      grossAmount: 200, discount: 0, netAmount: 200,
      cashAmount: 200, cardAmount: 0,
      installmentPaymentKind: 'downpayment',
      notes: 'پیش‌پرداخت طرح اقساط 9',
    }],
  });
  assert.throws(() => normalizeLegacyRialData(source), /جمع رسیدهای پیش‌پرداخت طرح 9 از مبلغ پیش‌پرداخت ثبت‌شده در طرح بیشتر است/);
});

test('fails closed for installment receipts that cannot be linked to a plan', () => {
  const source = legacyData({
    payments: [{
      id: 'orphan-installment-receipt', fileNumber: 1,
      grossAmount: 100, discount: 0, netAmount: 100,
      cashAmount: 100, cardAmount: 0,
      notes: 'پرداخت قسط 1 از طرح شماره 55',
    }],
  });
  assert.throws(() => normalizeLegacyRialData(source), /به طرح اقساط مشخصی متصل نیست/);
});

test('rejects installment receipts that exceed the amount marked paid on their linked installment', () => {
  const source = legacyData({
    installmentPlans: [{
      id: 'plan-55', planNumber: 55, fileNumber: 1,
      totalAmount: 1_000, downpayment: 0, installmentCount: 1,
      status: 'active', balanceTransferred: true,
      installments: [{ id: 'installment-1', installmentIndex: 1, amount: 1_000, paidAmount: 100 }],
    }],
    payments: [{
      id: 'receipt-overpaid', fileNumber: 1,
      grossAmount: 200, discount: 0, netAmount: 200,
      cashAmount: 200, cardAmount: 0,
      installmentPaymentKind: 'installment',
      notes: 'پرداخت قسط 1 از طرح شماره 55',
    }],
  });
  assert.throws(() => normalizeLegacyRialData(source), /جمع رسیدهای ثبت‌شده برای قسط installment-1 از مبلغ پرداخت‌شده در طرح بیشتر است/);
});

test('rejects an installment plan whose schedule does not reconcile to its total and downpayment', () => {
  const source = legacyData({
    installmentPlans: [{
      id: 'bad-plan', fileNumber: 1, totalAmount: 1_000_000,
      downpayment: 100_000, installmentCount: 2, status: 'active',
      installments: [
        { id: 'bad-i1', amount: 400_000, paidAmount: 0 },
        { id: 'bad-i2', amount: 400_000, paidAmount: 0 },
      ],
    }],
  });
  assert.throws(() => normalizeLegacyRialData(source), /جمع اقساط طرح bad-plan/);
});

test('rejects an installment paid amount greater than its scheduled amount', () => {
  const source = legacyData({
    installmentPlans: [{
      id: 'overpaid-plan', fileNumber: 1, totalAmount: 1_000_000,
      downpayment: 100_000, installmentCount: 1, status: 'active',
      installments: [{
        id: 'overpaid-installment', amount: 900_000, paidAmount: 1_000_000,
      }],
    }],
  });
  assert.throws(() => normalizeLegacyRialData(source), /مبلغ یا پرداخت ثبت‌شده در قسط overpaid-installment معتبر نیست/);
});

test('rejects insurer decisions whose accepted and rejected sums exceed the recomputed insurer share', () => {
  const source = legacyData({
    patients: [{
      id: 'patient-1', fileNumber: 1,
      referralLetters: [{
        id: 'ref-1', insurerId: 'ins-1', number: 'R-1',
        dateJalali: '1405/01/01', franchisePercent: 10,
      }],
    }],
    tariffs: [{
      id: 'iran-1405-v1-ins', tariffType: 'insurance', insuranceId: 'ins-1',
      serviceCode: 'I-1', serviceName: 'خدمت بیمه',
      freePrice: 0, contractPrice: 8_000_000,
      insuranceShare: 0, patientShare: 0, version: '1405-V1',
      validFromJalali: '1405/01/01',
    }],
    treatments: [{
      id: 't-claim-limit', fileNumber: 1, serviceRole: 'performed',
      serviceCode: 'I-1', serviceName: 'خدمت بیمه', tariffVersion: '1405-V1',
      performedTariffId: 'iran-1405-v1-ins', grossAmount: 8_000_000,
      insurerId: 'ins-1', referralLetterId: 'ref-1',
      insuranceClaimServiceName: 'خدمت بیمه',
      insuranceClaimServiceCode: 'I-1', insuranceClaimTariffVersion: '1405-V1',
      insuranceClaimBaseAmount: 8_000_000, franchisePercent: 10,
      discount: 0, dateJalali: '1405/01/01', time: '09:00',
    }],
    claims: [{
      id: 'claim-over-limit', fileNumber: 1, treatmentId: 't-claim-limit',
      insurerId: 'ins-1', acceptedAmount: 6_000_000, rejectedAmount: 2_000_000,
    }],
  });
  assert.throws(() => normalizeLegacyRialData(source), /از سهم واقعی بیمه بیشتر است/);
});

test('is idempotent after recording the Rial currency marker', () => {
  const once = normalizeLegacyRialData(legacyData({
    payments: [{ id: 'pay-1', fileNumber: 1, grossAmount: 100, discount: 0, netAmount: 100, cashAmount: 100, cardAmount: 0 }],
  }));
  assert.strictEqual(normalizeLegacyRialData(once), once);
  assert.equal(once.payments[0].netAmount, 1_000);
});

test('preserves the official zero-priced D2950 tariff reference in Rial', () => {
  const source = legacyData({
    insurers: [{ id: 'ins_iran', name: 'ایران' }],
    tariffs: [{
      id: 'iran-1405-v1-d2950', insuranceId: 'ins_iran',
      tariffType: 'insurance', serviceCode: 'D2950',
      serviceName: 'فایبر پست مرجع معادل D2951',
      freePrice: 0, contractPrice: 0,
      insuranceShare: 0, patientShare: 0,
      version: '1405-V1', validFromJalali: '1405/02/01',
    }],
  });
  const migrated = normalizeLegacyRialData(source);
  assert.equal(migrated.tariffs[0].contractPrice, 0);
  assert.equal(migrated.tariffs[0].freePrice, 0);
  assert.equal(migrated.tariffs[0].id, 'iran-1405-v1-d2950');
});

test('rejects legacy free tariffs whose free and contract prices differ', () => {
  const source = legacyData({
    tariffs: [{
      id: 'tar_bad_free', tariffType: 'free',
      serviceCode: 'F-1', serviceName: 'تعرفه آزاد ناسازگار',
      freePrice: 100, contractPrice: 120,
      insuranceShare: 0, patientShare: 0,
      version: '1405-V1', validFromJalali: '1405/01/01',
    }],
  });
  assert.throws(() => normalizeLegacyRialData(source), /ساختار تعرفه آزاد tar_bad_free/);
});

test('rejects legacy insurance tariffs whose shares do not reconcile to contract price', () => {
  const source = legacyData({
    insurers: [{ id: 'ins-1', name: 'بیمه نمونه' }],
    tariffs: [{
      id: 'tar_bad_insurance', tariffType: 'insurance', insuranceId: 'ins-1',
      serviceCode: 'I-1', serviceName: 'تعرفه بیمه ناسازگار',
      freePrice: 0, contractPrice: 1_000,
      insuranceShare: 200, patientShare: 300,
      version: '1405-V1', validFromJalali: '1405/01/01',
    }],
  });
  assert.throws(() => normalizeLegacyRialData(source), /ساختار تعرفه بیمه tar_bad_insurance/);
});

test('fails closed for tariff IDs whose historical currency provenance is unknown', () => {
  const source = legacyData({
    tariffs: [{
      id: 'imported-unknown', tariffType: 'free', serviceCode: 'X-1',
      serviceName: 'تعرفه نامشخص', freePrice: 100, contractPrice: 100,
      insuranceShare: 0, patientShare: 0, version: '1',
    }],
  });
  assert.throws(() => normalizeLegacyRialData(source), /واحد پول تعرفه/);
  assert.equal(source.tariffs[0].contractPrice, 100);
});

test('rejects legacy payment receipts whose cash and card totals do not match net amount', () => {
  const source = legacyData({
    payments: [{
      id: 'payment-mismatch', grossAmount: 1_000,
      discount: 0, netAmount: 1_000, cashAmount: 700, cardAmount: 200,
    }],
  });
  assert.throws(() => normalizeLegacyRialData(source), /مبالغ کل، تخفیف، خالص، نقد و کارت/);
});

test('rejects legacy payment receipts whose gross amount does not equal net plus discount', () => {
  const source = legacyData({
    payments: [{
      id: 'payment-gross-mismatch', grossAmount: 1_000,
      discount: 100, netAmount: 800, cashAmount: 800, cardAmount: 0,
    }],
  });
  assert.throws(() => normalizeLegacyRialData(source), /مبالغ کل، تخفیف، خالص، نقد و کارت/);
});

test('rejects zero-value legacy expenses and payroll settlements', () => {
  assert.throws(() => normalizeLegacyRialData(legacyData({
    expenses: [{ id: 'zero-expense', amount: 0 }],
  })), /مبلغ هزینه zero-expense باید مثبت باشد/);
  assert.throws(() => normalizeLegacyRialData(legacyData({
    doctorCommissionPayments: [{ id: 'zero-commission', amount: 0 }],
  })), /مبلغ تسویه کارانه پزشک zero-commission باید مثبت باشد/);
});

test('rejects unsafe or fractional legacy amounts instead of truncating them', () => {
  const source = legacyData({
    payments: [{
      id: 'pay-bad', fileNumber: 1, grossAmount: 1.5, discount: 0,
      netAmount: 1.5, cashAmount: 1.5, cardAmount: 0,
    }],
  });
  assert.throws(() => normalizeLegacyRialData(source), /عدد صحیح و معتبر نیست/);
  assert.equal(source.payments[0].netAmount, 1.5);
});

test('keeps appointment amounts and non-doctor base pay rates in Rials without scaling', () => {
  const migrated = normalizeLegacyRialData(legacyData({
    appointments: [{ id: 'apt-1', amount: 12_500_000 }],
    staffList: [{
      id: 'assistant-1', role: 'assistant', baseRate: 80_000_000,
      overtimeRate: 2_500_000,
      payrollAdjustments: [{ id: 'adj-1', amount: 3_000_000 }],
      payrollPayments: [{ id: 'salary-1', amount: 4_000_000 }],
    }],
  }));
  assert.equal(migrated.appointments[0].amount, 12_500_000);
  assert.equal(migrated.staffList[0].baseRate, 80_000_000);
  assert.equal(migrated.staffList[0].overtimeRate, 2_500_000);
  assert.equal(migrated.staffList[0].payrollAdjustments[0].amount, 3_000_000);
  assert.equal(migrated.staffList[0].payrollPayments[0].amount, 40_000_000);
});

test('converts doctor-only legacy payroll adjustments and doctor settlement amounts', () => {
  const migrated = normalizeLegacyRialData(legacyData({
    staffList: [{
      id: 'doctor-1', role: 'doctor', baseRate: 0,
      payrollAdjustments: [{ id: 'doctor-fine', amount: 250_000 }],
    }],
    doctorCommissionPayments: [{ id: 'commission-1', amount: 1_500_000 }],
    doctorPayrollPayments: [{
      id: 'settlement-1',
      allocations: [
        { bucket: 'free', amount: 2_000_000 },
        { bucket: 'insurance', amount: 3_000_000 },
      ],
    }],
  }));
  assert.equal(migrated.staffList[0].payrollAdjustments[0].amount, 2_500_000);
  assert.equal(migrated.doctorCommissionPayments[0].amount, 15_000_000);
  assert.deepEqual(migrated.doctorPayrollPayments[0].allocations, [
    { bucket: 'free', amount: 20_000_000 },
    { bucket: 'insurance', amount: 30_000_000 },
  ]);
});

test('uses the historical referral-cap snapshot even after the current referral cap is removed', () => {
  const source = legacyData({
    patients: [{
      id: 'patient-1', fileNumber: 1,
      referralLetters: [{
        id: 'ref-1', insurerId: 'ins-1', number: 'R-1',
        dateJalali: '1405/01/01', franchisePercent: 10,
      }],
    }],
    tariffs: [{
      id: 'iran-1405-v1-ins', tariffType: 'insurance', insuranceId: 'ins-1',
      serviceCode: 'I-1', serviceName: 'خدمت بیمه',
      freePrice: 0, contractPrice: 8_000_000, insuranceShare: 0, patientShare: 0,
      version: '1405-V1', validFromJalali: '1405/01/01',
    }],
    treatments: [{
      id: 't-historical-cap', fileNumber: 1, serviceRole: 'performed',
      serviceCode: 'I-1', serviceName: 'خدمت بیمه', tariffVersion: '1405-V1',
      performedTariffId: 'iran-1405-v1-ins', grossAmount: 8_000_000,
      insurerId: 'ins-1', referralLetterId: 'ref-1',
      insuranceClaimServiceCode: 'I-1', insuranceClaimTariffVersion: '1405-V1',
      insuranceClaimBaseAmount: 8_000_000, franchisePercent: 10,
      referralInsuranceCapAmount: 5_000_000,
      discount: 0, dateJalali: '1405/01/01', time: '09:00',
    }],
  });
  const migrated = normalizeLegacyRialData(source);
  assert.equal(migrated.treatments[0].referralInsuranceCapAmount, 50_000_000);
  assert.equal(migrated.treatments[0].insuranceShare, 7_200_000);
  assert.equal(migrated.treatments[0].patientShare, 800_000);
});

test('does not invent a referral cap when neither the treatment snapshot nor the referral letter has a cap', () => {
  const source = legacyData({
    patients: [{
      id: 'patient-1', fileNumber: 1,
      referralLetters: [{
        id: 'ref-1', insurerId: 'ins-1', number: 'R-1',
        dateJalali: '1405/01/01', franchisePercent: 10,
      }],
    }],
    tariffs: [{
      id: 'iran-1405-v1-ins', tariffType: 'insurance', insuranceId: 'ins-1',
      serviceCode: 'I-1', serviceName: 'خدمت بیمه',
      freePrice: 0, contractPrice: 8_000_000, insuranceShare: 0, patientShare: 0,
      version: '1405-V1', validFromJalali: '1405/01/01',
    }],
    treatments: [{
      id: 't-no-cap-snapshot', fileNumber: 1, serviceRole: 'performed',
      serviceCode: 'I-1', serviceName: 'خدمت بیمه', tariffVersion: '1405-V1',
      performedTariffId: 'iran-1405-v1-ins', grossAmount: 8_000_000,
      insurerId: 'ins-1', referralLetterId: 'ref-1',
      insuranceClaimServiceCode: 'I-1', insuranceClaimTariffVersion: '1405-V1',
      insuranceClaimBaseAmount: 8_000_000, franchisePercent: 10,
      discount: 0, dateJalali: '1405/01/01', time: '09:00',
    }],
  });
  const migrated = normalizeLegacyRialData(source);
  assert.equal(migrated.treatments[0].referralInsuranceCapAmount, undefined);
  assert.equal(migrated.treatments[0].insuranceShare, 7_200_000);
  assert.equal(migrated.treatments[0].patientShare, 800_000);
});

test('rebuilds rejected insurer amounts on ordinary patients but never transfers them to insurance-only patients', () => {
  const referral = (id) => ({
    id, insurerId: 'ins-1', insurerName: 'بیمه نمونه',
    number: 'R-' + id, dateJalali: '1405/01/01',
    franchisePercent: 10,
  });
  const source = legacyData({
    patients: [
      { id: 'patient-1', fileNumber: 1, referralLetters: [referral('ref-1')] },
      { id: 'patient-2', fileNumber: 2, referralLetters: [referral('ref-2')] },
    ],
    tariffs: [{
      id: 'iran-1405-v1-ins', tariffType: 'insurance', insuranceId: 'ins-1',
      serviceCode: 'I-1', serviceName: 'خدمت بیمه',
      freePrice: 0, contractPrice: 8_000_000, insuranceShare: 0, patientShare: 0,
      version: '1405-V1', validFromJalali: '1405/01/01',
    }],
    treatments: [
      {
        id: 't-ordinary', fileNumber: 1, serviceRole: 'performed',
        serviceCode: 'I-1', serviceName: 'خدمت بیمه', tariffVersion: '1405-V1',
        performedTariffId: 'iran-1405-v1-ins', grossAmount: 8_000_000,
        insurerId: 'ins-1', referralLetterId: 'ref-1',
        insuranceClaimServiceCode: 'I-1', insuranceClaimTariffVersion: '1405-V1',
        insuranceClaimBaseAmount: 8_000_000, franchisePercent: 10, discount: 0,
        dateJalali: '1405/01/01', time: '09:00',
      },
      {
        id: 't-insurance-only', fileNumber: 2, serviceRole: 'performed',
        serviceCode: 'I-1', serviceName: 'خدمت بیمه', tariffVersion: '1405-V1',
        performedTariffId: 'iran-1405-v1-ins', grossAmount: 8_000_000,
        insurerId: 'ins-1', referralLetterId: 'ref-2',
        insuranceClaimServiceCode: 'I-1', insuranceClaimTariffVersion: '1405-V1',
        insuranceClaimBaseAmount: 8_000_000, franchisePercent: 10,
        isInsuranceOnly: true, discount: 0,
        dateJalali: '1405/01/01', time: '09:01',
      },
      {
        id: 'claim-line-1', fileNumber: 1, serviceRole: 'insurance_claim',
        parentTreatmentId: 't-ordinary', grossAmount: 0, insuranceShare: 0,
        patientShare: 0, discount: 0, netPayable: 0,
      },
      {
        id: 'claim-line-2', fileNumber: 2, serviceRole: 'insurance_claim',
        parentTreatmentId: 't-insurance-only', grossAmount: 0, insuranceShare: 0,
        patientShare: 0, discount: 0, netPayable: 0,
      },
    ],
    claims: [
      {
        id: 'claim-ordinary', fileNumber: 1, treatmentId: 'claim-line-1',
        insurerId: 'ins-1', acceptedAmount: 500_000, rejectedAmount: 100_000,
        decisionAppliedToPatient: true,
      },
      {
        id: 'claim-insurance-only', fileNumber: 2, treatmentId: 'claim-line-2',
        insurerId: 'ins-1', acceptedAmount: 500_000, rejectedAmount: 100_000,
        managerDecision: 'transfer_to_patient', decisionAppliedToPatient: true,
      },
    ],
    insuranceReceipts: [{
      id: 'receipt-insurance-only', claimId: 'claim-insurance-only',
      treatmentId: 'claim-line-2', fileNumber: 2, insurerId: 'ins-1',
      amount: 600_000, dateJalali: '1405/01/02', method: 'واریز',
    }],
  });
  const migrated = normalizeLegacyRialData(source);
  const ordinaryClaim = migrated.claims.find(item => item.id === 'claim-ordinary');
  assert.equal(ordinaryClaim.managerDecision, 'transfer_to_patient', 'legacy applied-to-patient flag recovers the missing decision enum');
  assert.equal(ordinaryClaim.decisionAppliedToPatient, true);
  assert.equal(migrated.patients.find(item => item.fileNumber === 1).balance, 1_800_000);
  assert.equal(migrated.patients.find(item => item.fileNumber === 2).balance, 0);
  const insuranceOnlyClaim = migrated.claims.find(item => item.id === 'claim-insurance-only');
  assert.equal(insuranceOnlyClaim.isInsuranceOnly, true);
  assert.equal(insuranceOnlyClaim.managerDecision, 'remain_receivable');
  assert.equal(insuranceOnlyClaim.decisionAppliedToPatient, false);
  assert.equal(migrated.insuranceReceipts[0].amount, 6_000_000);
});

test('accepts the optional no-equivalent path when the stored insurance base equals performed gross', () => {
  const source = legacyData({
    patients: [{
      id: 'patient-1', fileNumber: 1,
      referralLetters: [{
        id: 'ref-1', insurerId: 'ins-1', number: 'R-1',
        dateJalali: '1405/01/01', franchisePercent: 10,
      }],
    }],
    tariffs: [{
      id: 'iran-1405-v1-performed', tariffType: 'free',
      serviceCode: 'P-1', serviceName: 'خدمت واقعی',
      freePrice: 8_000_000, contractPrice: 8_000_000,
      insuranceShare: 0, patientShare: 0, version: '1405-V1',
      validFromJalali: '1405/01/01',
    }],
    treatments: [{
      id: 't-no-equivalent', fileNumber: 1, serviceRole: 'performed',
      serviceCode: 'P-1', serviceName: 'خدمت واقعی', tariffVersion: '1405-V1',
      performedTariffId: 'iran-1405-v1-performed', grossAmount: 8_000_000,
      insurerId: 'ins-1', referralLetterId: 'ref-1',
      insuranceClaimServiceCode: 'P-1', insuranceClaimTariffVersion: '1405-V1',
      insuranceClaimBaseAmount: 8_000_000, franchisePercent: 10,
      discount: 0, dateJalali: '1405/01/01', time: '09:00',
    }],
  });
  const migrated = normalizeLegacyRialData(source);
  assert.equal(migrated.treatments[0].grossAmount, 8_000_000);
  assert.equal(migrated.treatments[0].insuranceClaimBaseAmount, 8_000_000);
  assert.equal(migrated.treatments[0].insuranceShare, 7_200_000);
  assert.equal(migrated.treatments[0].patientShare, 800_000);
});

test('rejects a no-equivalent insurance snapshot when a same-code insurer tariff has a different unit provenance', () => {
  const source = legacyData({
    patients: [{
      id: 'patient-1', fileNumber: 1,
      referralLetters: [{
        id: 'ref-1', insurerId: 'ins-1', number: 'R-1',
        dateJalali: '1405/01/01', franchisePercent: 10,
      }],
    }],
    tariffs: [
      {
        id: 'iran-1405-v1-performed', tariffType: 'free',
        serviceCode: 'P-1', serviceName: 'خدمت واقعی',
        freePrice: 8_000_000, contractPrice: 8_000_000,
        insuranceShare: 0, patientShare: 0, version: '1405-V1',
        validFromJalali: '1405/01/01',
      },
      {
        id: 'tar_legacy_ins', tariffType: 'insurance', insuranceId: 'ins-1',
        serviceCode: 'P-1', serviceName: 'خدمت واقعی',
        freePrice: 0, contractPrice: 500_000,
        insuranceShare: 0, patientShare: 0, version: '1405-V1',
        validFromJalali: '1405/01/01',
      },
    ],
    treatments: [{
      id: 't-no-equivalent-with-catalogue-match', fileNumber: 1, serviceRole: 'performed',
      serviceCode: 'P-1', serviceName: 'خدمت واقعی', tariffVersion: '1405-V1',
      performedTariffId: 'iran-1405-v1-performed', grossAmount: 8_000_000,
      insurerId: 'ins-1', referralLetterId: 'ref-1',
      insuranceClaimServiceName: 'خدمت واقعی',
      insuranceClaimServiceCode: 'P-1', insuranceClaimTariffVersion: '1405-V1',
      insuranceClaimBaseAmount: 8_000_000, franchisePercent: 10,
      discount: 0, dateJalali: '1405/01/01', time: '09:00',
    }],
  });
  assert.throws(() => normalizeLegacyRialData(source), /از نظر منشأ واحد پول مبهم است/);
});

test('converts a historical manual insurance-tariff snapshot using its tariff ID provenance', () => {
  const source = legacyData({
    patients: [{
      id: 'patient-1', fileNumber: 1,
      referralLetters: [{
        id: 'ref-1', insurerId: 'ins-1', number: 'R-1',
        dateJalali: '1405/01/01', franchisePercent: 10,
      }],
    }],
    tariffs: [
      {
        id: 'iran-1405-v1-performed', tariffType: 'free',
        serviceCode: 'P-1', serviceName: 'خدمت واقعی',
        freePrice: 8_000_000, contractPrice: 8_000_000,
        insuranceShare: 0, patientShare: 0, version: '1405-V1',
        validFromJalali: '1405/01/01',
      },
      {
        id: 'tar_legacy_ins', tariffType: 'insurance', insuranceId: 'ins-1',
        serviceCode: 'I-1', serviceName: 'خدمت معادل بیمه',
        freePrice: 0, contractPrice: 500_000,
        insuranceShare: 0, patientShare: 0, version: '1405-V1',
        validFromJalali: '1405/01/01',
      },
    ],
    treatments: [{
      id: 't-selected-equivalent', fileNumber: 1, serviceRole: 'performed',
      serviceCode: 'P-1', serviceName: 'خدمت واقعی', tariffVersion: '1405-V1',
      performedTariffId: 'iran-1405-v1-performed', grossAmount: 8_000_000,
      insurerId: 'ins-1', referralLetterId: 'ref-1',
      insuranceClaimServiceName: 'خدمت معادل بیمه',
      insuranceClaimServiceCode: 'I-1', insuranceClaimTariffVersion: '1405-V1',
      insuranceClaimBaseAmount: 500_000, franchisePercent: 10,
      discount: 0, dateJalali: '1405/01/01', time: '09:00',
    }],
  });
  const migrated = normalizeLegacyRialData(source);
  assert.equal(migrated.treatments[0].insuranceClaimBaseAmount, 5_000_000);
  assert.equal(migrated.treatments[0].insuranceShare, 4_500_000);
  assert.equal(migrated.treatments[0].patientShare, 3_500_000);
});

test('uses stored treatment order to break equal-time referral cap ties chronologically', () => {
  const source = legacyData({
    patients: [{
      id: 'patient-1', fileNumber: 1,
      referralLetters: [{
        id: 'ref-1', insurerId: 'ins-1', number: 'R-1',
        dateJalali: '1405/01/01', franchisePercent: 10,
        insuranceCapAmount: 1_000_000,
      }],
    }],
    tariffs: [{
      id: 'iran-1405-v1-ins', tariffType: 'insurance', insuranceId: 'ins-1',
      serviceCode: 'I-1', serviceName: 'خدمت بیمه',
      freePrice: 0, contractPrice: 8_000_000,
      insuranceShare: 0, patientShare: 0, version: '1405-V1',
      validFromJalali: '1405/01/01',
    }],
    // The UI prepends new treatments. Both were entered in the same minute,
    // so the second array item is chronologically older and must consume the cap first.
    treatments: ['t-new', 't-old'].map((id) => ({
      id, fileNumber: 1, serviceRole: 'performed',
      serviceCode: 'I-1', serviceName: 'خدمت بیمه', tariffVersion: '1405-V1',
      performedTariffId: 'iran-1405-v1-ins', grossAmount: 8_000_000,
      insurerId: 'ins-1', referralLetterId: 'ref-1',
      insuranceClaimServiceName: 'خدمت بیمه',
      insuranceClaimServiceCode: 'I-1', insuranceClaimTariffVersion: '1405-V1',
      insuranceClaimBaseAmount: 8_000_000, franchisePercent: 10,
      referralInsuranceCapAmount: 1_000_000,
      discount: 0, dateJalali: '1405/01/01', time: '09:00',
    })),
  });

  const migrated = normalizeLegacyRialData(source);
  const treatments = new Map(migrated.treatments.map((item) => [item.id, item]));
  assert.equal(treatments.get('t-old').referralInsuranceUsedBefore, 0);
  assert.equal(treatments.get('t-old').insuranceShare, 7_200_000);
  assert.equal(treatments.get('t-new').referralInsuranceUsedBefore, 7_200_000);
  assert.equal(treatments.get('t-new').referralInsuranceRemainingBefore, 2_800_000);
  assert.equal(treatments.get('t-new').insuranceShare, 2_800_000);
  assert.equal(treatments.get('t-new').patientShare, 5_200_000);
});

test('reconstructs a missing insurer ID from the treatment referral when the old record retained the insurer name', () => {
  const source = legacyData({
    insurers: [{ id: 'ins-1', name: 'بیمه نمونه' }],
    patients: [{
      id: 'patient-1', fileNumber: 1,
      referralLetters: [{
        id: 'ref-1', insurerId: 'ins-1', insurerName: 'بیمه نمونه',
        number: 'R-1', dateJalali: '1405/01/01', franchisePercent: 10,
      }],
    }],
    tariffs: [{
      id: 'iran-1405-v1-ins', tariffType: 'insurance', insuranceId: 'ins-1',
      serviceCode: 'I-1', serviceName: 'خدمت بیمه',
      freePrice: 0, contractPrice: 8_000_000,
      insuranceShare: 0, patientShare: 0, version: '1405-V1',
      validFromJalali: '1405/01/01',
    }],
    treatments: [{
      id: 't-missing-insurer-id', fileNumber: 1, serviceRole: 'performed',
      serviceCode: 'I-1', serviceName: 'خدمت بیمه', tariffVersion: '1405-V1',
      performedTariffId: 'iran-1405-v1-ins', grossAmount: 8_000_000,
      insuranceName: 'بیمه نمونه', referralLetterId: 'ref-1',
      insuranceClaimServiceName: 'خدمت بیمه',
      insuranceClaimServiceCode: 'I-1', insuranceClaimTariffVersion: '1405-V1',
      insuranceClaimBaseAmount: 8_000_000, franchisePercent: 10,
      discount: 0, dateJalali: '1405/01/01', time: '09:00',
    }],
  });
  const migrated = normalizeLegacyRialData(source);
  assert.equal(migrated.treatments[0].insurerId, 'ins-1');
  assert.equal(migrated.treatments[0].insuranceName, 'بیمه نمونه');
  assert.equal(migrated.treatments[0].insuranceShare, 7_200_000);
  assert.equal(migrated.treatments[0].patientShare, 800_000);
});

test('rejects an insured treatment whose insurer name has no matching referral', () => {
  const source = legacyData({
    treatments: [{
      id: 't-insurer-name-only', fileNumber: 1, serviceRole: 'performed',
      serviceCode: 'I-1', serviceName: 'خدمت بیمه', tariffVersion: 'ثبت دستی',
      grossAmount: 800_000, insuranceName: 'بیمه نمونه',
      discount: 0, dateJalali: '1405/01/01', time: '09:00',
    }],
  });
  assert.throws(() => normalizeLegacyRialData(source), /معرفی‌نامه لازم برای درمان بیمه‌ای/);
});

test('fails closed when an insured treatment has no tariff ID and its original tariff row was removed', () => {
  const source = legacyData({
    patients: [{
      id: 'patient-1', fileNumber: 1,
      referralLetters: [{
        id: 'ref-1', insurerId: 'ins-1', number: 'R-1',
        dateJalali: '1405/01/01', franchisePercent: 10,
      }],
    }],
    treatments: [{
      id: 't-insured-no-tariff', fileNumber: 1, serviceRole: 'performed',
      serviceCode: 'DELETED-1', serviceName: 'خدمت بیمه‌ای قدیمی',
      tariffVersion: '1405-V1', grossAmount: 700_000,
      insurerId: 'ins-1', referralLetterId: 'ref-1',
      insuranceClaimServiceCode: 'INS-DELETED-1',
      insuranceClaimTariffVersion: '1405-V1',
      insuranceClaimBaseAmount: 800_000, franchisePercent: 10,
      discount: 0, dateJalali: '1405/01/01', time: '09:00',
    }],
  });
  assert.throws(() => normalizeLegacyRialData(source), /واحد مبلغ قابل اثبات نیست/);
});

test('fails closed when a legacy insured treatment has no performed tariff ID and both tariff types match', () => {
  const source = legacyData({
    insurers: [{ id: 'ins-1', name: 'بیمه نمونه' }],
    patients: [{
      id: 'patient-1', fileNumber: 1,
      referralLetters: [{
        id: 'ref-1', insurerId: 'ins-1', number: 'R-1',
        dateJalali: '1405/01/01', franchisePercent: 10,
      }],
    }],
    tariffs: [
      {
        id: 'iran-1405-v1-free', tariffType: 'free',
        serviceCode: 'SAME-1', serviceName: 'خدمت یکسان',
        freePrice: 7_000_000, contractPrice: 7_000_000,
        insuranceShare: 0, patientShare: 0, version: '1405-V1',
        validFromJalali: '1405/01/01',
      },
      {
        id: 'iran-1405-v1-ins', tariffType: 'insurance', insuranceId: 'ins-1',
        serviceCode: 'SAME-1', serviceName: 'خدمت یکسان',
        freePrice: 0, contractPrice: 8_000_000,
        insuranceShare: 0, patientShare: 0, version: '1405-V1',
        validFromJalali: '1405/01/01',
      },
    ],
    treatments: [{
      id: 't-ambiguous-performed', fileNumber: 1, serviceRole: 'performed',
      serviceCode: 'SAME-1', serviceName: 'خدمت یکسان', tariffVersion: '1405-V1',
      grossAmount: 7_000_000, insurerId: 'ins-1', referralLetterId: 'ref-1',
      insuranceClaimServiceName: 'خدمت بیمه',
      insuranceClaimServiceCode: 'INS-1', insuranceClaimTariffVersion: '1405-V1',
      insuranceClaimBaseAmount: 8_000_000, franchisePercent: 10,
      discount: 0, dateJalali: '1405/01/01', time: '09:00',
    }],
  });
  assert.throws(() => normalizeLegacyRialData(source), /شناسه تعرفهٔ واقعی ندارد و هم‌زمان تعرفه آزاد و بیمه‌ای/);
});

test('fails closed for zero-franchise services whose referral record is missing', () => {
  const source = legacyData({
    treatments: [{
      id: 't-zero-without-referral', fileNumber: 1, serviceRole: 'performed',
      serviceCode: 'FREE-1', serviceName: 'خدمت آزاد', tariffVersion: 'تعرفه آزاد · 1405-V1',
      grossAmount: 700_000, isFreeByZeroFranchise: true,
      discount: 0, dateJalali: '1405/01/01', time: '09:00',
    }],
  });
  assert.throws(() => normalizeLegacyRialData(source), /معرفی‌نامه لازم برای درمان بیمه‌ای/);
});

test('rejects unknown legacy insurer decision values instead of leaving the patient ledger ambiguous', () => {
  const source = legacyData({
    patients: [{
      id: 'patient-1', fileNumber: 1,
      referralLetters: [{
        id: 'ref-1', insurerId: 'ins-1', number: 'R-1',
        dateJalali: '1405/01/01', franchisePercent: 10,
      }],
    }],
    tariffs: [{
      id: 'iran-1405-v1-ins', tariffType: 'insurance', insuranceId: 'ins-1',
      serviceCode: 'I-1', serviceName: 'خدمت بیمه',
      freePrice: 0, contractPrice: 8_000_000,
      insuranceShare: 0, patientShare: 0, version: '1405-V1',
      validFromJalali: '1405/01/01',
    }],
    treatments: [{
      id: 't-invalid-decision', fileNumber: 1, serviceRole: 'performed',
      serviceCode: 'I-1', serviceName: 'خدمت بیمه', tariffVersion: '1405-V1',
      performedTariffId: 'iran-1405-v1-ins', grossAmount: 8_000_000,
      insurerId: 'ins-1', referralLetterId: 'ref-1',
      insuranceClaimServiceName: 'خدمت بیمه',
      insuranceClaimServiceCode: 'I-1', insuranceClaimTariffVersion: '1405-V1',
      insuranceClaimBaseAmount: 8_000_000, franchisePercent: 10,
      discount: 0, dateJalali: '1405/01/01', time: '09:00',
    }],
    claims: [{
      id: 'claim-invalid-decision', fileNumber: 1,
      treatmentId: 't-invalid-decision', insurerId: 'ins-1',
      acceptedAmount: 0, rejectedAmount: 0,
      managerDecision: 'unknown_decision',
    }],
  });
  assert.throws(() => normalizeLegacyRialData(source), /تصمیم ثبت‌شده برای مطالبه بیمه claim-invalid-decision معتبر نیست/);
});

test('rejects orphaned or mismatched insurer receipt records', () => {
  const base = {
    id: 'receipt-1', claimId: 'claim-1', treatmentId: 'treatment-1',
    doctorId: 'doctor-1', doctorName: 'پزشک', fileNumber: 1,
    patientName: 'بیمار', insurerId: 'ins-1', insurerName: 'بیمه',
    amount: 100, dateJalali: '1405/01/01', method: 'واریز',
    createdBy: 'کاربر',
  };
  assert.throws(() => normalizeLegacyRialData(legacyData({
    insuranceReceipts: [base],
  })), /به مطالبه، درمان، بیمار یا بیمه‌گر معتبر متصل نیست/);
});

test('rejects discounts on insurance-only treatments during historical migration', () => {
  const source = legacyData({
    patients: [{
      id: 'patient-1', fileNumber: 1,
      referralLetters: [{
        id: 'ref-1', insurerId: 'ins-1', number: 'R-1',
        dateJalali: '1405/01/01', franchisePercent: 10,
      }],
    }],
    tariffs: [{
      id: 'iran-1405-v1-ins', tariffType: 'insurance', insuranceId: 'ins-1',
      serviceCode: 'I-1', serviceName: 'خدمت بیمه',
      freePrice: 0, contractPrice: 8_000_000,
      insuranceShare: 0, patientShare: 0, version: '1405-V1',
      validFromJalali: '1405/01/01',
    }],
    treatments: [{
      id: 't-insurance-only-discount', fileNumber: 1, serviceRole: 'performed',
      serviceCode: 'I-1', serviceName: 'خدمت بیمه', tariffVersion: '1405-V1',
      performedTariffId: 'iran-1405-v1-ins', grossAmount: 8_000_000,
      insurerId: 'ins-1', referralLetterId: 'ref-1',
      insuranceClaimServiceName: 'خدمت بیمه',
      insuranceClaimServiceCode: 'I-1', insuranceClaimTariffVersion: '1405-V1',
      insuranceClaimBaseAmount: 8_000_000, franchisePercent: 10,
      isInsuranceOnly: true, discount: 10_000,
      dateJalali: '1405/01/01', time: '09:00',
    }],
  });
  assert.throws(() => normalizeLegacyRialData(source), /روی خدمت فقط‌وصول‌از‌بیمه ثبت شده/);
});

test('does not guess an insurance claim base when its tariff version is missing', () => {
  const source = legacyData({
    patients: [{
      id: 'patient-1', fileNumber: 1,
      referralLetters: [{
        id: 'ref-1', insurerId: 'ins-1', number: 'R-1',
        dateJalali: '1405/01/01', franchisePercent: 10,
      }],
    }],
    tariffs: [{
      id: 'iran-1405-v1-performed', tariffType: 'free',
      serviceCode: 'P-1', serviceName: 'خدمت اصلی',
      freePrice: 8_000_000, contractPrice: 8_000_000,
      insuranceShare: 0, patientShare: 0, version: '1405-V1',
      validFromJalali: '1405/01/01',
    }],
    treatments: [{
      id: 't-missing-insurance-base', fileNumber: 1, serviceRole: 'performed',
      serviceCode: 'P-1', serviceName: 'خدمت اصلی', tariffVersion: '1405-V1',
      performedTariffId: 'iran-1405-v1-performed', grossAmount: 8_000_000,
      insurerId: 'ins-1', referralLetterId: 'ref-1',
      insuranceClaimServiceCode: 'MISSING', insuranceClaimTariffVersion: '1405-V1',
      insuranceClaimBaseAmount: 6_000_000, franchisePercent: 10,
      discount: 0, dateJalali: '1405/01/01', time: '09:00',
    }],
  });
  assert.throws(() => normalizeLegacyRialData(source), /مبنای تاریخی بیمه در درمان.*قابل اثبات پیدا نشد/);
});
