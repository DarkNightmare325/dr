'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createClinicStorageSetManyHandler, isParentCollectionWrite } = require('./storage-write-handler.cjs');

function createFakeStore(initial = {}, options = {}) {
  const values = new Map(Object.entries(initial).map(([key, value]) => [
    key, typeof value === 'string' ? value : JSON.stringify(value),
  ]));
  let writeCount = 0;
  return {
    getItem(key) { return values.has(key) ? values.get(key) : '[]'; },
    setMany(nextValues) {
      const snapshot = new Map(values);
      try {
        for (const [key, value] of Object.entries(nextValues)) values.set(key, value);
        if (options.failOnAudit && Object.prototype.hasOwnProperty.call(nextValues, 'audit')) {
          throw new Error('injected audit write failure');
        }
        writeCount += 1;
      } catch (error) {
        values.clear();
        for (const [key, value] of snapshot) values.set(key, value);
        throw error;
      }
    },
    hasStoredData() { return true; },
    read(key) {
      const raw = values.has(key) ? values.get(key) : '[]';
      return typeof raw === 'string' ? JSON.parse(raw) : raw;
    },
    get writeCount() { return writeCount; },
  };
}

function makeClaim(overrides = {}) {
  return {
    id: 'claim-ipc-1',
    fileNumber: 12,
    patientName: 'Test Patient',
    insurerId: 'insurer-1',
    insurerName: 'Test Insurer',
    treatmentId: 'billing-treatment-1',
    serviceName: 'Insurance service',
    claimedAmount: 1000,
    expectedInsuranceAmount: 1000,
    acceptedAmount: 0,
    rejectedAmount: 0,
    submissionStatus: 'unsubmitted',
    status: 'submitted',
    postOpPhotoReceived: false,
    ...overrides,
  };
}

function createHandler({ store, session, afterSuccessfulWrite = () => {}, restrictedInstallmentSelectionBySender = new Map() }) {
  return createClinicStorageSetManyHandler({
    requireStorage: () => ({ store, session }),
    restrictedInstallmentSelectionBySender,
    preserveWorkDaySnapshot: (_store, incoming) => incoming,
    afterSuccessfulWrite,
  });
}

const users = [{
  id: 'u-insurance',
  fullName: 'Authenticated Insurance Operator',
  role: 'insurance_manager',
  isActive: true,
}];


function makeInstallmentPlan(overrides = {}) {
  return {
    id: 'plan-main',
    planNumber: 201,
    fileNumber: 12,
    patientName: 'Renderer Patient',
    totalAmount: 1000,
    downpayment: 200,
    installmentCount: 2,
    firstDueDateJalali: '1405/09/01',
    status: 'active',
    balanceTransferred: true,
    createdBy: 'Renderer Spoof',
    createdAtJalali: '1300/01/01',
    installments: [
      { id: 'inst-main-1', installmentIndex: 1, dueDateJalali: '1405/09/01', amount: 400, paidAmount: 0, status: 'unpaid' },
      { id: 'inst-main-2', installmentIndex: 2, dueDateJalali: '1405/10/01', amount: 400, paidAmount: 0, status: 'unpaid' },
    ],
    ...overrides,
  };
}

function makeInstallmentStore(options = {}, existingPlans = []) {
  return createFakeStore({
    patients: [{
      id: 'patient-installment', fileNumber: 12, firstName: 'A', lastName: 'B',
      balance: 1000, installmentBalance: 0, isActive: true,
    }],
    installment_plans: existingPlans,
    payments: [],
    treatments: [],
    claims: [],
    insurance_receipts: [],
    users: [{ id: 'u-plan', fullName: 'Authenticated Plan Manager', isActive: true }],
    audit: [],
  }, options);
}

function makeDownpaymentReceipt(overrides = {}) {
  return {
    id: 'pay-main-down',
    receiptNumber: 5001,
    fileNumber: 12,
    patientName: 'Renderer Patient',
    grossAmount: 200,
    discount: 0,
    netAmount: 200,
    cashAmount: 200,
    cardAmount: 0,
    paymentMethod: 'نقدی',
    dateJalali: '1405/08/29',
    time: '10:00',
    notes: 'پیش‌پرداخت طرح اقساط 201',
    installmentPlanId: 'plan-main',
    installmentPaymentKind: 'downpayment',
    createdBy: 'Renderer Spoof',
    ...overrides,
  };
}

test('derived reference collections bypass only the top-level write gate and remain subject to their own merger', () => {
  assert.equal(isParentCollectionWrite('patients', { patients: [], appointments: [] }), true);
  assert.equal(isParentCollectionWrite('patients', { patients: [], treatments: [] }), true);
  assert.equal(isParentCollectionWrite('staff', { staff: [], shifts: [] }), true);
  assert.equal(isParentCollectionWrite('staff', { staff: [], doctor_payroll_payments: [] }), true);
  assert.equal(isParentCollectionWrite('insurers', { insurers: [], tariffs: [] }), true);
  assert.equal(isParentCollectionWrite('treatments', { treatments: [], claims: [] }), true);
  assert.equal(isParentCollectionWrite('claims', { claims: [], insurance_receipts: [] }), true);
  assert.equal(isParentCollectionWrite('inventory', { inventory: [], inventory_tx: [] }), true);
  assert.equal(isParentCollectionWrite('staff', { staff: [] }), false);
  assert.equal(isParentCollectionWrite('patients', { patients: [], users: [] }), false);
});

test('shift-only permission can persist shifts with an unchanged staff reference snapshot', () => {
  const staff = [
    {
      id: 'assistant-shift-1', fullName: 'Assistant Shift', nationalId: '1234567890',
      phone: '09120000000', role: 'assistant', payModel: 'shift', baseRate: 1000,
      status: 'active', startDateJalali: '1405/01/01',
    },
    {
      id: 'doctor-shift-1', fullName: 'Doctor Shift', nationalId: '1234567891',
      phone: '09120000001', role: 'doctor', payModel: 'percentage', baseRate: 0,
      status: 'active', startDateJalali: '1405/01/01',
    },
  ];
  const users = [{ id: 'u-shift-only', fullName: 'Shift Operator', isActive: true }];
  const store = createFakeStore({ staff, shifts: [], users, audit: [] });
  const handler = createHandler({
    store,
    session: { userId: 'u-shift-only', role: 'receptionist', permissions: ['create_shifts'] },
  });
  const shift = {
    id: 'shift-created-by-main', staffId: 'assistant-shift-1', staffName: 'Assistant Shift',
    dateJalali: '1405/08/20', startTime: '08:00', endTime: '16:00',
    doctorIds: ['doctor-shift-1'], doctorNames: ['Doctor Shift'], shiftUnits: 1,
    presence: 'present', overtimeHours: 0, createdBy: 'Renderer Spoof',
  };

  const result = handler({ sender: { id: 85 } }, { shifts: [shift], staff });
  assert.equal(result.ok, true);
  assert.equal(store.writeCount, 1);
  assert.equal(store.read('shifts')[0].createdBy, 'Shift Operator');
  assert.equal(store.read('staff').length, 2);
});

test('Main commits a new installment plan, its downpayment receipt, both patient balances and audit in one atomic write', () => {
  const store = makeInstallmentStore();
  let completed = 0;
  const handler = createHandler({
    store,
    session: {
      userId: 'u-plan',
      role: 'accountant',
      permissions: ['create_installment_plans', 'create_payments'],
    },
    afterSuccessfulWrite: () => { completed += 1; },
  });
  const result = handler({ sender: { id: 81 } }, {
    installment_plans: [makeInstallmentPlan()],
    payments: [makeDownpaymentReceipt()],
    patients: [{
      id: 'patient-installment', fileNumber: 12, firstName: 'A', lastName: 'B',
      balance: 0, installmentBalance: 800, isActive: true,
    }],
  });

  assert.equal(result.ok, true);
  assert.equal(store.writeCount, 1);
  assert.equal(completed, 1);
  const [savedPatient] = store.read('patients');
  const [savedPlan] = store.read('installment_plans');
  const [savedReceipt] = store.read('payments');
  assert.equal(savedPatient.balance, 0);
  assert.equal(savedPatient.installmentBalance, 800);
  assert.equal(savedPlan.patientName, 'A B');
  assert.equal(savedPlan.createdBy, 'Authenticated Plan Manager');
  assert.notEqual(savedPlan.createdAtJalali, '1300/01/01');
  assert.equal(savedReceipt.installmentPaymentKind, 'downpayment');
  assert.equal(savedReceipt.installmentPlanId, savedPlan.id);
  assert.equal(savedReceipt.createdBy, 'Authenticated Plan Manager');
  const audit = store.read('audit');
  assert.ok(audit.some(event => event.action === 'ایجاد طرح اقساط' && event.actorId === 'u-plan'));
  assert.ok(audit.some(event => event.action === 'ثبت رسید دریافت وجه' && event.actorId === 'u-plan'));
});


test('restricted receptionists can create a new installment plan with its downpayment without an existing plan selection', () => {
  const store = makeInstallmentStore();
  const handler = createHandler({
    store,
    session: {
      userId: 'u-plan',
      role: 'receptionist',
      permissions: ['create_installment_plans', 'create_payments', 'pay_installments'],
    },
  });
  const result = handler({ sender: { id: 83 } }, {
    installment_plans: [makeInstallmentPlan()],
    payments: [makeDownpaymentReceipt()],
    patients: [{
      id: 'patient-installment', fileNumber: 12, firstName: 'A', lastName: 'B',
      balance: 0, installmentBalance: 800, isActive: true,
    }],
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.installmentPlanNumbers, [{ id: 'plan-main', planNumber: 201 }]);
  assert.equal(store.read('installment_plans').length, 1);
  assert.equal(store.read('payments')[0].installmentPaymentKind, 'downpayment');
  assert.equal(store.read('payments')[0].notes, 'پیش‌پرداخت طرح اقساط 201');
});

test('pay_installments alone can persist one patient-scoped installment receipt atomically', () => {
  const plan = makeInstallmentPlan();
  const patient = {
    id: 'patient-installment', fileNumber: 12, firstName: 'A', lastName: 'B',
    balance: 0, installmentBalance: 800, isActive: true,
  };
  const store = createFakeStore({
    patients: [patient],
    installment_plans: [plan],
    payments: [],
    treatments: [],
    claims: [],
    insurance_receipts: [],
    users: [{ id: 'u-plan', fullName: 'Installment Operator', isActive: true }],
    audit: [],
  });
  const senderId = 84;
  const handler = createHandler({
    store,
    session: {
      userId: 'u-plan',
      role: 'receptionist',
      permissions: ['pay_installments'],
    },
    restrictedInstallmentSelectionBySender: new Map([[senderId, 12]]),
  });
  const updatedPlan = {
    ...plan,
    installments: plan.installments.map(item => item.id === 'inst-main-1'
      ? { ...item, paidAmount: 100, status: 'partial', paidDateJalali: '1405/09/01' }
      : item),
  };
  const receipt = {
    id: 'pay-installment-only',
    receiptNumber: 5002,
    fileNumber: 12,
    patientName: 'Renderer Patient',
    grossAmount: 100,
    discount: 0,
    netAmount: 100,
    cashAmount: 100,
    cardAmount: 0,
    paymentMethod: 'نقدی - پرداخت قسط',
    trackingNumber: '',
    dateJalali: '1405/09/01',
    time: '10:00',
    notes: 'پرداخت قسط 1 از طرح شماره 201',
    installmentPlanId: 'plan-main',
    installmentId: 'inst-main-1',
    installmentPaymentKind: 'installment',
    createdBy: 'Renderer Spoof',
  };

  const result = handler({ sender: { id: senderId } }, {
    payments: [receipt],
    installment_plans: [updatedPlan],
    patients: [{ ...patient, installmentBalance: 700 }],
  });

  assert.equal(result.ok, true);
  assert.equal(store.writeCount, 1);
  assert.equal(store.read('payments').length, 1);
  assert.equal(store.read('payments')[0].createdBy, 'Installment Operator');
  assert.equal(store.read('installment_plans')[0].installments[0].paidAmount, 100);
  assert.equal(store.read('patients')[0].installmentBalance, 700);
});

test('create-only installment users keep hidden plans and receive only the Main-assigned new plan number', () => {
  const hiddenExistingPlan = {
    id: 'another-patient-plan', planNumber: 900, fileNumber: 99,
    totalAmount: 500, downpayment: 0, installmentCount: 0,
    firstDueDateJalali: '1405/09/01', status: 'completed',
    balanceTransferred: false, installments: [],
  };
  const store = makeInstallmentStore({}, [hiddenExistingPlan]);
  const handler = createHandler({
    store,
    session: {
      userId: 'u-plan',
      role: 'accountant',
      permissions: ['create_installment_plans', 'create_payments'],
    },
  });
  const result = handler({ sender: { id: 84 } }, {
    installment_plans: [makeInstallmentPlan({ planNumber: 201 })],
    payments: [makeDownpaymentReceipt()],
    patients: [{
      id: 'patient-installment', fileNumber: 12, firstName: 'A', lastName: 'B',
      balance: 0, installmentBalance: 800, isActive: true,
    }],
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.installmentPlanNumbers, [{ id: 'plan-main', planNumber: 901 }]);
  const storedPlans = store.read('installment_plans');
  assert.equal(storedPlans.length, 2);
  assert.equal(storedPlans.find(plan => plan.id === 'another-patient-plan').planNumber, 900);
  assert.equal(storedPlans.find(plan => plan.id === 'plan-main').planNumber, 901);
  const [receipt] = store.read('payments');
  assert.equal(receipt.notes, 'پیش‌پرداخت طرح اقساط 901');
});


test('Main rejects multiple new installment plans whose combined principal exceeds one patient debt', () => {
  const store = makeInstallmentStore();
  const handler = createHandler({
    store,
    session: {
      userId: 'u-plan',
      role: 'accountant',
      permissions: ['create_installment_plans'],
    },
  });
  const makePlan = (id, planNumber, installmentId) => makeInstallmentPlan({
    id,
    planNumber,
    totalAmount: 600,
    downpayment: 0,
    installmentCount: 2,
    installments: [
      { id: installmentId, installmentIndex: 1, dueDateJalali: '1405/09/01', amount: 300, paidAmount: 0, status: 'unpaid' },
      { id: installmentId + '-2', installmentIndex: 2, dueDateJalali: '1405/10/01', amount: 300, paidAmount: 0, status: 'unpaid' },
    ],
  });
  assert.throws(() => handler({ sender: { id: 85 } }, {
    installment_plans: [
      makePlan('plan-over-1', 201, 'inst-over-1'),
      makePlan('plan-over-2', 202, 'inst-over-2'),
    ],
    patients: [{
      id: 'patient-installment', fileNumber: 12, firstName: 'A', lastName: 'B',
      balance: 1000, installmentBalance: 0, isActive: true,
    }],
  }), /مجموع طرح‌های جدید/);
  assert.equal(store.writeCount, 0);
  assert.deepEqual(store.read('installment_plans'), []);
});

test('Main rejects a transferred installment plan with no downpayment receipt or a receipt linked to another plan', () => {
  const session = {
    userId: 'u-plan',
    role: 'accountant',
    permissions: ['create_installment_plans', 'create_payments'],
  };
  const candidatePatient = {
    id: 'patient-installment', fileNumber: 12, firstName: 'A', lastName: 'B',
    balance: 0, installmentBalance: 800, isActive: true,
  };
  const storeMissing = makeInstallmentStore();
  const missingHandler = createHandler({ store: storeMissing, session });
  assert.throws(() => missingHandler({ sender: { id: 82 } }, {
    installment_plans: [makeInstallmentPlan()],
    patients: [candidatePatient],
  }), /پیش‌پرداخت/);
  assert.equal(storeMissing.writeCount, 0);

  const storeMismatched = makeInstallmentStore();
  const mismatchedHandler = createHandler({ store: storeMismatched, session });
  assert.throws(() => mismatchedHandler({ sender: { id: 83 } }, {
    installment_plans: [makeInstallmentPlan()],
    payments: [makeDownpaymentReceipt({ installmentPlanId: 'another-plan' })],
    patients: [candidatePatient],
  }), /طرح جدید/);
  assert.equal(storeMismatched.writeCount, 0);
});


test('doctor payroll payment records are append-only and Main rejects renderer edits', () => {
  const existing = {
    id: 'doctor-payroll-1', doctorId: 'doctor-1', doctorName: 'Doctor One',
    periodKey: '1405/08', paidAtJalali: '1405/09/01', paidBy: 'Manager',
    method: 'نقدی', purpose: 'تسویه ماهانه',
    allocations: [{ bucket: 'free', amount: 1000 }],
  };
  const staff = [{ id: 'doctor-1', fullName: 'Doctor One', role: 'doctor', status: 'active' }];
  const store = createFakeStore({
    doctor_payroll_payments: [existing],
    doctor_commission_payments: [],
    staff,
    users: [{ id: 'u-doctor-payroll', fullName: 'Payroll Operator', isActive: true }],
    options: [],
    workday: { isOpen: true },
    audit: [],
  });
  const handler = createHandler({
    store,
    session: { userId: 'u-doctor-payroll', role: 'accountant', permissions: ['settle_doctors'] },
  });
  assert.throws(() => handler({ sender: { id: 84 } }, {
    doctor_payroll_payments: [{ ...existing, purpose: 'Renderer changed history' }],
    staff,
  }), /ویرایش پرداخت حقوق پزشک ثبت‌شده مجاز نیست/);
  assert.equal(store.writeCount, 0);
  assert.equal(store.read('doctor_payroll_payments')[0].purpose, 'تسویه ماهانه');
});

test('registered Main IPC handler denies direct writes without the domain permission before touching SQLite', () => {
  const store = createFakeStore({
    claims: [makeClaim()],
    users,
    treatments: [],
    payments: [],
    insurance_receipts: [],
    audit: [],
  });
  const payload = [makeClaim({ submissionStatus: 'submitted', submissionBatchNo: 'BATCH-1' })];
  const handler = createHandler({
    store,
    session: { userId: 'u-assistant', role: 'assistant', permissions: ['edit_treatments'] },
  });
  assert.throws(() => handler({ sender: { id: 41 } }, { claims: payload }), /مجوز لازم برای تغییر بخش/);
  assert.equal(store.writeCount, 0);
  assert.equal(store.read('claims')[0].submissionStatus, 'unsubmitted');
});

test('registered Main IPC handler rejects treatment-only grants for insurance submission', () => {
  const store = createFakeStore({
    claims: [makeClaim()],
    users,
    treatments: [],
    payments: [],
    insurance_receipts: [],
    audit: [],
  });
  const handler = createHandler({
    store,
    session: { userId: 'u-assistant', role: 'assistant', permissions: ['create_treatments'] },
  });
  assert.throws(() => handler({ sender: { id: 42 } }, {
    claims: [makeClaim({ submissionStatus: 'submitted', submissionBatchNo: 'BATCH-2' })],
  }), /مجوز مستقل لازم است/);
  assert.equal(store.writeCount, 0);
  assert.equal(store.read('claims')[0].submissionStatus, 'unsubmitted');
});

test('registered Main IPC handler stamps insurance submission and audit from the authenticated Main session', () => {
  const store = createFakeStore({
    claims: [makeClaim()],
    users,
    treatments: [],
    payments: [],
    insurance_receipts: [],
    audit: [],
    patients: [],
    installment_plans: [],
  });
  let successfulWrites = 0;
  const handler = createHandler({
    store,
    session: { userId: 'u-insurance', role: 'insurance_manager', permissions: ['submit_insurance_claims'] },
    afterSuccessfulWrite: () => { successfulWrites += 1; },
  });
  const result = handler({ sender: { id: 43 } }, {
    claims: [makeClaim({ submissionStatus: 'submitted', submissionBatchNo: 'BATCH-3', submittedBy: 'Renderer Spoof' })],
    audit: [{
      id: 'renderer-event',
      module: 'test',
      action: 'renderer event',
      outcome: 'success',
      actorId: 'spoofed-actor',
      actorName: 'Spoofed',
      timestampJalali: '1300/01/01',
    }],
  });
  assert.equal(result.ok, true);
  assert.equal(successfulWrites, 1);
  const [savedClaim] = store.read('claims');
  assert.equal(savedClaim.submittedBy, 'Authenticated Insurance Operator');
  assert.equal(savedClaim.submissionStatus, 'submitted');
  const audit = store.read('audit');
  assert.ok(audit.some(event => event.action === 'ارسال مطالبه بیمه' &&
    event.actorId === 'u-insurance' &&
    event.actorName === 'Authenticated Insurance Operator' &&
    typeof event.occurredAtUtc === 'string'));
  assert.ok(audit.some(event => event.id === 'renderer-event' &&
    event.actorId === 'u-insurance' &&
    event.actorName === 'Authenticated Insurance Operator'));
  assert.ok(audit.every(event => event.actorId === 'u-insurance'));
});

test('registered Main IPC handler rolls back the financial mutation when atomic audit persistence fails', () => {
  const store = createFakeStore({
    claims: [makeClaim()],
    users,
    treatments: [],
    payments: [],
    insurance_receipts: [],
    audit: [],
    patients: [],
    installment_plans: [],
  }, { failOnAudit: true });
  let successfulWrites = 0;
  const handler = createHandler({
    store,
    session: { userId: 'u-insurance', role: 'insurance_manager', permissions: ['submit_insurance_claims'] },
    afterSuccessfulWrite: () => { successfulWrites += 1; },
  });
  assert.throws(() => handler({ sender: { id: 44 } }, {
    claims: [makeClaim({ submissionStatus: 'submitted', submissionBatchNo: 'BATCH-4' })],
  }), /injected audit write failure/);
  assert.equal(store.writeCount, 0);
  assert.equal(successfulWrites, 0);
  assert.equal(store.read('claims')[0].submissionStatus, 'unsubmitted');
  assert.deepEqual(store.read('audit'), []);
});


function makeInventoryFixtureStore() {
  return createFakeStore({
    inventory: [{
      id: 'inv-1', name: 'ماسک', category: 'consumables', categoryLabel: 'مواد مصرفی',
      quantity: 10, alertThreshold: 3, unit: 'عدد', status: 'normal',
      lastRestockedJalali: '1405/08/01', isActive: true,
    }],
    inventory_tx: [],
    users: [{ id: 'u-inventory', fullName: 'مسئول انبار', isActive: true }],
    audit: [],
    patients: [],
    treatments: [],
    payments: [],
    claims: [],
    installment_plans: [],
  });
}

test('inventory item creation through the storage IPC requires its dedicated permission', () => {
  const store = makeInventoryFixtureStore();
  const handler = createHandler({
    store,
    session: { userId: 'u-inventory', role: 'assistant', permissions: ['create_inventory_items'] },
  });
  const newItem = {
    id: 'inv-2', name: 'دستکش', category: 'consumables', categoryLabel: 'مواد مصرفی',
    quantity: 25, alertThreshold: 5, unit: 'جفت', status: 'normal',
    lastRestockedJalali: '1405/09/01', isActive: true,
  };
  const result = handler({ sender: { id: 61 } }, {
    inventory: [...store.read('inventory'), newItem],
  });
  assert.equal(result.ok, true);
  assert.equal(store.read('inventory').find(item => item.id === 'inv-2').quantity, 25);
  assert.deepEqual(store.read('inventory_tx'), []);
  assert.equal(store.writeCount, 1);
});

test('inventory quantity change through the storage IPC is rejected without a matching stock movement', () => {
  const store = makeInventoryFixtureStore();
  const handler = createHandler({
    store,
    session: { userId: 'u-inventory', role: 'assistant', permissions: ['adjust_inventory'] },
  });
  const changed = { ...store.read('inventory')[0], quantity: 8 };
  assert.throws(
    () => handler({ sender: { id: 62 } }, { inventory: [changed] }),
    /گردش ورود یا خروج متناظر/,
  );
  assert.equal(store.read('inventory')[0].quantity, 10);
  assert.equal(store.writeCount, 0);
});

test('inventory movement through the storage IPC atomically records the actor and exact stock balance', () => {
  const store = makeInventoryFixtureStore();
  const handler = createHandler({
    store,
    session: { userId: 'u-inventory', role: 'assistant', permissions: ['adjust_inventory'] },
  });
  const item = { ...store.read('inventory')[0], quantity: 8 };
  const movement = {
    id: 'tx-1', itemId: 'inv-1', itemName: 'ماسک', type: 'out', quantity: 2,
    dateJalali: '1405/09/01', description: 'مصرف درمان', createdBy: 'مسئول انبار',
  };
  const result = handler({ sender: { id: 63 } }, {
    inventory: [item],
    inventory_tx: [movement],
  });
  assert.equal(result.ok, true);
  assert.equal(store.read('inventory')[0].quantity, 8);
  assert.equal(store.read('inventory_tx').length, 1);
  assert.equal(store.read('inventory_tx')[0].createdBy, 'مسئول انبار');
  assert.equal(store.writeCount, 1);
});

test('inventory IPC rejects a caller without any inventory write grant and leaves data untouched', () => {
  const store = makeInventoryFixtureStore();
  const handler = createHandler({
    store,
    session: { userId: 'u-inventory', role: 'assistant', permissions: ['view_inventory'] },
  });
  const newItem = {
    id: 'inv-2', name: 'دستکش', category: 'consumables', categoryLabel: 'مواد مصرفی',
    quantity: 1, alertThreshold: 1, unit: 'جفت', status: 'low',
    lastRestockedJalali: '1405/09/01', isActive: true,
  };
  assert.throws(() => handler({ sender: { id: 64 } }, {
    inventory: [...store.read('inventory'), newItem],
  }), /مجوز لازم/);
  assert.equal(store.read('inventory').length, 1);
  assert.equal(store.writeCount, 0);
});


test('receptionist can persist a complete insured treatment with only create_treatments despite an unrelated legacy claim overage', () => {
  const oldClaim = {
    id: 'claim-old-overpaid', fileNumber: 21, patientName: 'Old Patient',
    insurerId: 'ins-old', insurerName: 'Old Insurer', treatmentId: 'billing-old',
    referralLetterId: 'ref-old', serviceName: 'Old insured service',
    claimedAmount: 1000, expectedInsuranceAmount: 800,
    acceptedAmount: 100, rejectedAmount: 0, managerDecision: 'discount',
    submissionStatus: 'submitted', status: 'submitted',
  };
  const oldReceipt = {
    id: 'receipt-old-overpaid', claimId: oldClaim.id, treatmentId: 'billing-old',
    fileNumber: 21, patientName: 'Old Patient', insurerId: 'ins-old',
    insurerName: 'Old Insurer', doctorId: 'doctor-old', doctorName: 'Old Doctor',
    amount: 150, dateJalali: '1405/08/29', method: 'انتقال بانکی',
    createdBy: 'کاربر نسخه قدیمی',
  };
  const oldParent = {
    id: 'parent-old', fileNumber: 21, patientName: 'Old Patient',
    serviceRole: 'performed', insurerId: 'ins-old', referralLetterId: 'ref-old',
    insuranceClaimServiceCode: 'INS-OLD', insuranceClaimServiceName: 'Old insured service',
    insuranceClaimBaseAmount: 1000, insuranceShare: 800,
    grossAmount: 1000, patientShare: 200, discount: 0, netPayable: 200,
    doctorId: 'doctor-old', doctorName: 'Old Doctor',
    dateJalali: '1405/08/20', time: '10:00', serviceCode: 'S-OLD', serviceName: 'Old treatment',
    isInsuranceOnly: false, isHiddenFromReception: false,
  };
  const oldBilling = {
    id: 'billing-old', fileNumber: 21, patientName: 'Old Patient',
    serviceRole: 'insurance_claim', parentTreatmentId: oldParent.id,
    insurerId: 'ins-old', referralLetterId: 'ref-old',
    serviceCode: 'INS-OLD', serviceName: 'Old insured service',
    insuranceClaimBaseAmount: 1000,
    grossAmount: 0, insuranceShare: 0, patientShare: 0, discount: 0, netPayable: 0,
    doctorId: 'doctor-old', doctorName: 'Old Doctor',
    dateJalali: '1405/08/20', time: '10:00',
  };
  const newParent = {
    id: 'treatment-parent-new', fileNumber: 22, patientName: 'New Patient',
    serviceRole: 'performed', insurerId: 'ins-new', referralLetterId: 'ref-new',
    insuranceClaimServiceCode: 'INS-500',
    insuranceClaimServiceName: 'New insured service',
    insuranceClaimBaseAmount: 500, insuranceShare: 400,
    grossAmount: 500, patientShare: 100, discount: 0, netPayable: 100,
    doctorId: 'doctor-new', doctorName: 'New Doctor',
    dateJalali: '1405/08/29', time: '11:00', serviceCode: 'S-NEW', serviceName: 'New treatment',
    franchisePercent: 20, franchiseAmount: 100,
    isInsuranceOnly: false, isHiddenFromReception: false,
  };
  const newBilling = {
    id: 'treatment-billing-new', fileNumber: 22, patientName: 'New Patient',
    serviceRole: 'insurance_claim', parentTreatmentId: newParent.id,
    insurerId: 'ins-new', referralLetterId: 'ref-new',
    serviceCode: 'INS-500', serviceName: 'New insured service',
    insuranceClaimBaseAmount: 500,
    grossAmount: 0, insuranceShare: 0, patientShare: 0, discount: 0, netPayable: 0,
    doctorId: 'doctor-new', doctorName: 'New Doctor',
    dateJalali: '1405/08/29', time: '11:00',
  };
  const newClaim = {
    id: 'claim-new-treatment', fileNumber: 22, patientName: 'New Patient',
    insurerId: 'ins-new', insurerName: 'New Insurer', referralLetterId: 'ref-new',
    letterOfIntroNumber: 'R-NEW', letterOfIntroDateJalali: '1405/08/29',
    treatmentId: newBilling.id, serviceName: newBilling.serviceName,
    claimedAmount: 500, expectedInsuranceAmount: 400,
    acceptedAmount: 0, rejectedAmount: 0,
    submissionStatus: 'unsubmitted', status: 'submitted',
    isInsuranceOnly: false,
  };
  const oldPatient = {
    id: 'patient-old', fileNumber: 21, firstName: 'Old', lastName: 'Patient',
    nationalId: '1234567890', balance: 0, installmentBalance: 0,
    lastVisitJalali: '', isActive: true,
    referralLetters: [{
      id: 'ref-old', insurerId: 'ins-old', insurerName: 'Old Insurer',
      number: 'R-OLD', dateJalali: '1405/08/01', franchisePercent: 20,
    }],
  };
  const newPatient = {
    id: 'patient-new', fileNumber: 22, firstName: 'New', lastName: 'Patient',
    nationalId: '9876543210', primaryDoctorId: 'doctor-new',
    primaryDoctorName: 'New Doctor', balance: 0, installmentBalance: 0,
    lastVisitJalali: '', isActive: true,
    referralLetters: [{
      id: 'ref-new', insurerId: 'ins-new', insurerName: 'New Insurer',
      number: 'R-NEW', dateJalali: '1405/08/29', franchisePercent: 20,
    }],
  };
  const users = [{
    id: 'u-reception', fullName: 'Reception User', isActive: true,
    role: 'receptionist',
  }];
  const store = createFakeStore({
    patients: [oldPatient, newPatient],
    staff: [{
      id: 'doctor-new', fullName: 'New Doctor', role: 'doctor', status: 'active',
    }],
    insurers: [
      { id: 'ins-old', name: 'Old Insurer', isActive: true },
      { id: 'ins-new', name: 'New Insurer', isActive: true },
    ],
    treatments: [oldParent, oldBilling],
    claims: [oldClaim],
    insurance_receipts: [oldReceipt],
    users,
    audit: [],
  });
  const handler = createHandler({
    store,
    session: {
      userId: 'u-reception',
      role: 'receptionist',
      permissions: ['create_treatments'],
    },
  });
  const oldClaimProjection = {
    id: oldClaim.id,
    fileNumber: oldClaim.fileNumber,
    insurerId: oldClaim.insurerId,
    referralLetterId: oldClaim.referralLetterId,
    letterOfIntroNumber: oldClaim.letterOfIntroNumber,
    letterOfIntroDateJalali: oldClaim.letterOfIntroDateJalali,
    treatmentId: oldClaim.treatmentId,
    claimedAmount: oldClaim.claimedAmount,
    expectedInsuranceAmount: oldClaim.expectedInsuranceAmount,
  };

  assert.doesNotThrow(() => handler({ sender: { id: 91 } }, {
    treatments: [newParent, newBilling],
    claims: [newClaim, oldClaimProjection],
    patients: [
      oldPatient,
      { ...newPatient, balance: 100, lastVisitJalali: '1405/08/29' },
    ],
  }));
  assert.equal(store.writeCount, 1);
  const persistedClaims = store.read('claims');
  assert.equal(persistedClaims.length, 2);
  assert.equal(persistedClaims.find(claim => claim.id === oldClaim.id).acceptedAmount, 100);
  assert.equal(persistedClaims.find(claim => claim.id === newClaim.id).expectedInsuranceAmount, 400);
  assert.equal(store.read('insurance_receipts')[0].amount, 150);
  assert.equal(store.read('treatments').some(treatment => treatment.id === newParent.id), true);
  assert.equal(store.read('treatments').some(treatment => treatment.id === newBilling.id), true);
  assert.equal(store.read('patients').find(patient => patient.fileNumber === 22).balance, 100);
});
