'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createClinicStorageSetManyHandler, assertActivityCollectionUsesPatch } = require('./storage-write-handler.cjs');
const { getCurrentJalaliDateTehran } = require('./storage-authorization.cjs');

function createFakeStore(initial = {}, options = {}) {
  const values = new Map(Object.entries(initial).map(([key, value]) => [
    key, typeof value === 'string' ? value : JSON.stringify(value),
  ]));
  let writeCount = 0;
  const itemReads = new Map();
  return {
    getItem(key) {
      itemReads.set(key, (itemReads.get(key) || 0) + 1);
      return values.has(key) ? values.get(key) : '[]';
    },
    getActivityRecord(key, id) {
      return this.read(key).find(record => record.id === id) || null;
    },
    getClinicRecord(key, id) {
      return this.read(key).find(record => record.id === id) || null;
    },
    getPatientByFileNumber(fileNumber) {
      return this.read('patients').find(patient => patient.fileNumber === fileNumber) || null;
    },
    getTreatmentsForClaims(claimIds) {
      const ids = claimIds ? new Set(claimIds) : null;
      const claims = this.read('claims').filter(claim => !ids || ids.has(claim.id));
      const treatmentIds = new Set(claims.map(claim => claim.treatmentId));
      const billing = this.read('treatments').filter(treatment => treatmentIds.has(treatment.id));
      const parentIds = new Set(billing.map(treatment => treatment.parentTreatmentId).filter(Boolean));
      return this.read('treatments').filter(treatment => treatmentIds.has(treatment.id) || parentIds.has(treatment.id));
    },
    getTreatmentsForClaims(claimIds) {
      this.claimTreatmentFullReads = (this.claimTreatmentFullReads || 0) + 1;
      const ids = claimIds ? new Set(claimIds) : null;
      const claims = this.read('claims').filter(claim => !ids || ids.has(claim.id));
      const treatmentIds = new Set(claims.map(claim => claim.treatmentId));
      const linked = this.read('treatments').filter(row => treatmentIds.has(row.id));
      const parents = new Set(linked.map(row => row.parentTreatmentId).filter(Boolean));
      return this.read('treatments').filter(row => treatmentIds.has(row.id) || parents.has(row.id));
    },
    isTreatmentLinkedToClaim(id) {
      const claims = this.read('claims');
      const treatments = this.read('treatments');
      return claims.some(claim => {
        const billing = treatments.find(row => row.id === claim.treatmentId);
        return claim.treatmentId === id || billing?.parentTreatmentId === id;
      });
    },
    getReferralInsuranceCapContext() { return { claims: [], treatments: [] }; },
    getInsuranceClaimAccountingSummary() {
      const receipts = values.has('insurance_receipts') ? JSON.parse(values.get('insurance_receipts')) : [];
      const totals = new Map();
      for (const receipt of receipts) {
        const next = (totals.get(receipt.claimId) || 0) + receipt.amount;
        if (!Number.isSafeInteger(next) || next < 0) throw new Error('مجموع وصول بیمه از محدوده عددی امن خارج شده است.');
        totals.set(receipt.claimId, next);
      }
      return { receiptTotalsByClaim: [...totals].map(([claimId, received]) => ({ claimId, received })) };
    },
    setMany(nextValues) {
      const snapshot = new Map(values);
      try {
        for (const [key, value] of Object.entries(nextValues)) {
          if (key === 'inventory_tx_changes') {
            const patch = typeof value === 'string' ? JSON.parse(value) : value;
            const existing = this.read('inventory_tx');
            const existingIds = new Set(existing.map(entry => entry.id));
            values.set('inventory_tx', JSON.stringify([
              ...patch.upsert.filter(entry => !existingIds.has(entry.id)),
              ...existing,
            ]));
            continue;
          }
          if (key === 'audit_changes') {
            const patch = typeof value === 'string' ? JSON.parse(value) : value;
            const existing = this.read('audit');
            const existingIds = new Set(existing.map(entry => entry.id));
            values.set('audit', JSON.stringify([
              ...patch.upsert.filter(entry => !existingIds.has(entry.id)),
              ...existing,
            ]));
            continue;
          }
          if (key !== 'activity_changes') {
            values.set(key, typeof value === 'string' ? value : JSON.stringify(value));
            continue;
          }
          const patches = typeof value === 'string' ? JSON.parse(value) : value;
          for (const [collection, patch] of Object.entries(patches)) {
            const rows = this.read(collection);
            const byId = new Map(rows.map(record => [record.id, record]));
            for (const id of patch.deleteIds) byId.delete(id);
            for (const record of patch.upsert) byId.set(record.id, record);
            values.set(collection, JSON.stringify([...byId.values()]));
          }
        }
        if (options.failOnAudit && (Object.prototype.hasOwnProperty.call(nextValues, 'audit') || Object.prototype.hasOwnProperty.call(nextValues, 'audit_changes'))) {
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
    getItemReadCount(key) { return itemReads.get(key) || 0; },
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

function createHandler({ store, session, afterSuccessfulWrite = () => {} }) {
  return createClinicStorageSetManyHandler({
    requireStorage: () => ({ store, session }),
    restrictedInstallmentSelectionBySender: new Map(),
    preserveWorkDaySnapshot: (_store, incoming) => incoming,
    afterSuccessfulWrite,
  });
}

test('audit-only append writes do not load full audit history or unrelated clinic ledgers', () => {
  const store = createFakeStore({
    users: [{ id: 'audit-user', fullName: 'Authenticated Audit User', isActive: true }],
    audit: [{ id: 'old-log', module: 'patients', action: 'رویداد قبلی', outcome: 'success' }],
    claims: Array.from({ length: 100 }, (_, index) => ({ id: 'claim-' + index })),
    payments: Array.from({ length: 100 }, (_, index) => ({ id: 'payment-' + index })),
    treatments: Array.from({ length: 100 }, (_, index) => ({ id: 'treatment-' + index })),
  });
  const handler = createHandler({
    store,
    session: { userId: 'audit-user', role: 'manager', permissions: [] },
  });
  const result = handler({ sender: { id: 700 } }, {
    audit_changes: { upsert: [{
      id: 'new-log',
      module: 'patients',
      action: 'بازکردن پرونده',
      outcome: 'success',
      actorId: 'renderer-spoof',
    }] },
  });
  assert.equal(result.ok, true);
  assert.equal(store.getItemReadCount('audit'), 0);
  assert.equal(store.getItemReadCount('claims'), 0);
  assert.equal(store.getItemReadCount('payments'), 0);
  assert.equal(store.getItemReadCount('treatments'), 0);
  assert.deepEqual(store.read('audit').map(entry => entry.id), ['new-log', 'old-log']);
  assert.equal(store.read('audit')[0].actorId, 'audit-user');
});

test('inventory movement patch validates stock delta without reading the full transaction collection', () => {
  const today = getCurrentJalaliDateTehran();
  const item = {
    id: 'inv-scalable', name: 'ماسک', category: 'consumables', categoryLabel: 'مواد مصرفی',
    quantity: 10, alertThreshold: 3, unit: 'عدد', status: 'normal',
    lastRestockedJalali: today, isActive: true,
  };
  const store = createFakeStore({
    users: [{ id: 'inv-manager', fullName: 'مدیر انبار', isActive: true }],
    inventory: [item],
    inventory_tx: Array.from({ length: 500 }, (_, index) => ({
      id: 'old-tx-' + index, itemId: item.id, itemName: item.name, type: 'in',
      quantity: 1, dateJalali: today, description: 'قدیمی', createdBy: 'مدیر انبار',
    })),
  });
  const handler = createHandler({
    store,
    session: { userId: 'inv-manager', role: 'manager', permissions: [] },
  });
  const result = handler({ sender: { id: 701 } }, {
    inventory: [{ ...item, quantity: 12 }],
    inventory_tx_changes: { upsert: [{
      id: 'new-tx', itemId: item.id, itemName: item.name, type: 'in',
      quantity: 2, dateJalali: today, description: 'رسید جدید', createdBy: 'مدیر انبار',
    }] },
  });
  assert.equal(result.ok, true);
  assert.equal(store.getItemReadCount('inventory_tx'), 0);
  assert.equal(store.read('inventory')[0].quantity, 12);
  assert.equal(store.read('inventory_tx').length, 501);
  assert.equal(store.read('inventory_tx')[0].id, 'new-tx');
});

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
      permissions: ['create_installment_plans', 'pay_installments'],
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
      permissions: ['create_installment_plans'],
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


test('omitted rows in a restricted collection projection do not trigger unrelated delete permission checks', () => {
  const store = createFakeStore({
    insurers: [{ id: 'ins-1', name: 'A', isActive: true }],
    treatments: [],
    claims: [],
    users,
    audit: [],
  });
  const handler = createHandler({
    store,
    session: { userId: 'u-insurance', role: 'insurance_manager', permissions: ['create_treatments'] },
  });
  // This projection contains no insurer mutation. The store keeps the hidden
  // insurer record; collection-specific mergers still validate any real change.
  assert.doesNotThrow(() => handler({ sender: { id: 95 } }, { claims: [] }));
  assert.equal(store.read('insurers').length, 1);
});


test('payment action-only patient projection preserves unrelated rows while reconciling the payment ledger', () => {
  const today = getCurrentJalaliDateTehran();
  const existingPayment = {
    id: 'payment-edit-only', receiptNumber: 12, fileNumber: 1, patientName: 'A B',
    grossAmount: 100, discount: 0, netAmount: 100, cashAmount: 100, cardAmount: 0,
    paymentMethod: 'نقدی', trackingNumber: '', dateJalali: today,
    time: '10:00', notes: '', createdBy: 'Cashier',
  };
  const store = createFakeStore({
    patients: [
      { id: 'p1', fileNumber: 1, firstName: 'A', lastName: 'B', nationalId: '1234567890',
        balance: 100, installmentBalance: 0, isActive: true, lastVisitJalali: '' },
      { id: 'p2', fileNumber: 2, firstName: 'Inactive', lastName: 'Patient', nationalId: '9876543210',
        balance: 700, installmentBalance: 100, isActive: false, lastVisitJalali: '' },
    ],
    payments: [existingPayment],
    treatments: [], claims: [], installment_plans: [],
    users: [...users, { id: 'u-edit', fullName: 'Authenticated Accountant', role: 'accountant', isActive: true }],
    audit: [],
  });
  const handler = createHandler({
    store,
    session: { userId: 'u-edit', role: 'accountant', permissions: ['access_payments_page', 'edit_payments'] },
  });
  assert.doesNotThrow(() => handler({ sender: { id: 96 } }, {
    payments: [{ ...existingPayment, netAmount: 80, grossAmount: 80, cashAmount: 80 }],
    patients: [{ ...store.read('patients')[0], balance: 20 }],
  }));
  assert.equal(store.read('payments')[0].netAmount, 80);
  assert.equal(store.read('patients').length, 2);
  assert.equal(store.read('patients').find(patient => patient.id === 'p2').balance, 700);
  assert.equal(store.read('patients').find(patient => patient.id === 'p1').balance, 120);
});


test('activity row patches validate and update individual treatment/payment records without loading either full collection', () => {
  const today = getCurrentJalaliDateTehran();
  const existingTreatment = {
    id: 't-patch-1', fileNumber: 12, dateJalali: today,
    time: '10:00', serviceCode: 'S-1', serviceName: 'درمان قدیم',
    toothNumber: '11', doctorId: 'doctor-1', doctorName: 'دکتر',
    grossAmount: 1000, discount: 0, netPayable: 1000,
    patientShare: 1000, insuranceShare: 0, serviceRole: 'performed',
    createdBy: 'مدیر', createdAtJalali: today + ' - 10:00',
  };
  const existingPayment = {
    id: 'pay-patch-1', receiptNumber: 13001, fileNumber: 12, patientName: 'A B',
    grossAmount: 1000, discount: 0, netAmount: 1000, cashAmount: 1000, cardAmount: 0,
    paymentMethod: 'نقدی', trackingNumber: '', dateJalali: today, time: '10:00',
    notes: 'یادداشت قدیم', createdBy: 'مدیر',
  };
  const unrelatedTreatments = Array.from({ length: 40 }, (_, index) => ({
    ...existingTreatment, id: 'unrelated-t-' + index, fileNumber: 100 + index,
  }));
  const unrelatedPayments = Array.from({ length: 35 }, (_, index) => ({
    ...existingPayment, id: 'unrelated-pay-' + index, fileNumber: 200 + index, receiptNumber: 14000 + index,
  }));
  const store = createFakeStore({
    users: [{ id: 'u-manager', fullName: 'مدیر', role: 'manager', isActive: true }],
    treatments: [existingTreatment, ...unrelatedTreatments],
    payments: [existingPayment, ...unrelatedPayments],
    patients: [{ id: 'p-12', fileNumber: 12, firstName: 'A', lastName: 'B', balance: 0, isActive: true }],
    claims: [], insurance_receipts: [], installment_plans: [], audit: [],
  });
  const handler = createHandler({
    store,
    session: { userId: 'u-manager', role: 'manager', permissions: [] },
  });
  const result = handler({ sender: { id: 101 } }, {
    activity_changes: {
      treatments: {
        upsert: [{ ...existingTreatment, serviceName: 'درمان اصلاح‌شده' }],
        deleteIds: [],
      },
      payments: {
        upsert: [{ ...existingPayment, notes: 'یادداشت اصلاح‌شده' }],
        deleteIds: [],
      },
    },
  });
  assert.equal(result.ok, true);
  assert.equal(store.getItemReadCount('treatments'), 0);
  assert.equal(store.getItemReadCount('payments'), 0);
  assert.equal(store.read('treatments').length, 41);
  assert.equal(store.read('payments').length, 36);
  assert.equal(store.read('treatments').find(row => row.id === 't-patch-1').serviceName, 'درمان اصلاح‌شده');
  assert.equal(store.read('payments').find(row => row.id === 'pay-patch-1').notes, 'یادداشت اصلاح‌شده');
  assert.equal(store.read('treatments').find(row => row.id === 'unrelated-t-39').id, 'unrelated-t-39');
  assert.equal(store.read('payments').find(row => row.id === 'unrelated-pay-34').id, 'unrelated-pay-34');
});

test('activity row patch rejects an out-of-scope treatment edit without altering the ledger', () => {
  const today = getCurrentJalaliDateTehran();
  const protectedTreatment = {
    id: 't-protected', fileNumber: 12, dateJalali: '1405/01/01',
    time: '10:00', serviceCode: 'S-1', serviceName: 'قدیمی',
    toothNumber: '11', doctorId: 'doctor-1', doctorName: 'دکتر',
    grossAmount: 1000, discount: 0, netPayable: 1000, patientShare: 1000,
    insuranceShare: 0, serviceRole: 'performed', createdBy: 'مدیر',
  };
  const store = createFakeStore({
    users: [{ id: 'u-today', fullName: 'پذیرش', role: 'receptionist', isActive: true }],
    treatments: [protectedTreatment], payments: [], patients: [], claims: [],
    insurance_receipts: [], installment_plans: [], audit: [],
  });
  const handler = createHandler({
    store,
    session: { userId: 'u-today', role: 'receptionist', permissions: ['view_treatments', 'edit_treatments'] },
  });
  assert.throws(() => handler({ sender: { id: 102 } }, {
    activity_changes: {
      treatments: { upsert: [{ ...protectedTreatment, serviceName: 'نباید ثبت شود' }], deleteIds: [] },
    },
  }), /ویرایش این سابقه درمان خارج از محدوده مشاهده مجاز است/);
  assert.equal(store.read('treatments')[0].serviceName, 'قدیمی');
});


test('activity patch cannot delete a performed treatment that remains linked to an insurance claim', () => {
  const treatment = {
    id: 'performed-linked', fileNumber: 12, dateJalali: getCurrentJalaliDateTehran(),
    time: '10:00', serviceCode: 'S-1', serviceName: 'درمان بیمه‌ای',
    toothNumber: '11', doctorId: 'doctor-1', doctorName: 'دکتر',
    grossAmount: 1000, discount: 0, netPayable: 200, patientShare: 200,
    insuranceShare: 800, insurerId: 'insurer-1', insuranceName: 'بیمه',
    referralLetterId: 'ref-1', serviceRole: 'performed',
    createdBy: 'مدیر', createdAtJalali: getCurrentJalaliDateTehran() + ' - 10:00',
  };
  const billing = {
    ...treatment, id: 'billing-linked', serviceRole: 'insurance_claim',
    parentTreatmentId: treatment.id, grossAmount: 0, netPayable: 0, patientShare: 0, insuranceShare: 0,
  };
  const claim = {
    id: 'claim-linked', fileNumber: 12, treatmentId: billing.id,
    insurerId: 'insurer-1', referralLetterId: 'ref-1', claimedAmount: 800,
    expectedInsuranceAmount: 800, acceptedAmount: 0, rejectedAmount: 0,
    submissionStatus: 'unsubmitted', status: 'submitted',
  };
  const store = createFakeStore({
    users: [{ id: 'u-manager', fullName: 'مدیر', role: 'manager', isActive: true }],
    patients: [{ id: 'p-12', fileNumber: 12, firstName: 'A', lastName: 'B', balance: 0, isActive: true }],
    treatments: [treatment, billing],
    payments: [], claims: [claim], insurers: [{ id: 'insurer-1', name: 'بیمه' }],
    insurance_receipts: [], installment_plans: [], audit: [],
  });
  const handler = createHandler({
    store, session: { userId: 'u-manager', role: 'manager', permissions: [] },
  });
  assert.throws(() => handler({ sender: { id: 103 } }, {
    activity_changes: { treatments: { upsert: [], deleteIds: [treatment.id] } },
  }), /به سند مطالبه بیمه متصل است/);
  assert.equal(store.read('treatments').some(row => row.id === treatment.id), true);
});


test('payroll-only redacted payment projection can change only the employee salary deduction flag', () => {
  const today = getCurrentJalaliDateTehran();
  const originalPayment = {
    id: 'pay-payroll-projection', receiptNumber: 17001, fileNumber: 12,
    patientName: 'Sensitive Patient', grossAmount: 10000, discount: 1000, netAmount: 9000,
    cashAmount: 9000, cardAmount: 0, paymentMethod: 'نقدی', trackingNumber: '',
    dateJalali: today, time: '10:00', notes: 'جزئیات خصوصی', createdBy: 'مدیر',
    discountReason: 'تخفیف', discountCategory: 'employee',
    discountEmployeeId: 'staff-1', discountDeductFromSalary: false,
  };
  const store = createFakeStore({
    users: [{ id: 'u-payroll', fullName: 'مسئول حقوق', role: 'accountant', isActive: true }],
    patients: [{ id: 'p-12', fileNumber: 12, firstName: 'A', lastName: 'B', balance: 0, isActive: true }],
    treatments: [], payments: [originalPayment], claims: [], insurance_receipts: [],
    installment_plans: [], audit: [],
  });
  const handler = createHandler({
    store,
    session: { userId: 'u-payroll', role: 'accountant', permissions: ['approve_payroll'] },
  });
  const result = handler({ sender: { id: 104 } }, {
    activity_changes: {
      payments: {
        upsert: [{
          id: originalPayment.id,
          dateJalali: originalPayment.dateJalali,
          discount: originalPayment.discount,
          discountCategory: 'employee',
          discountEmployeeId: 'staff-1',
          discountDoctorId: undefined,
          discountDeductFromSalary: true,
        }],
        deleteIds: [],
      },
    },
  });
  assert.equal(result.ok, true);
  const saved = store.read('payments')[0];
  assert.equal(saved.discountDeductFromSalary, true);
  assert.equal(saved.grossAmount, originalPayment.grossAmount);
  assert.equal(saved.netAmount, originalPayment.netAmount);
  assert.equal(saved.patientName, originalPayment.patientName);
  assert.equal(saved.notes, originalPayment.notes);
});


test('new claim paired with an activity patch validates only the linked treatment rows', () => {
  const today = getCurrentJalaliDateTehran();
  const performed = {
    id: 'perf-new-claim', fileNumber: 12, dateJalali: today, time: '10:00',
    serviceCode: 'S-1', serviceName: 'درمان بیمه‌ای', toothNumber: '11',
    doctorId: 'doctor-1', doctorName: 'دکتر', grossAmount: 1000, discount: 0,
    netPayable: 200, patientShare: 200, insuranceShare: 800, serviceRole: 'performed',
    insurerId: 'insurer-1', insuranceName: 'بیمه', referralLetterId: 'ref-1',
    insuranceClaimServiceCode: 'S-1', insuranceClaimServiceName: 'درمان بیمه‌ای', insuranceClaimBaseAmount: 800,
    createdBy: 'مدیر', createdAtJalali: today + ' - 10:00',
  };
  const billing = {
    ...performed, id: 'billing-new-claim', serviceRole: 'insurance_claim',
    parentTreatmentId: performed.id, grossAmount: 0, discount: 0, netPayable: 0,
    patientShare: 0, insuranceShare: 0,
  };
  const claim = {
    id: 'claim-new-linked', fileNumber: 12, treatmentId: billing.id,
    insurerId: 'insurer-1', insurerName: 'بیمه', referralLetterId: 'ref-1',
    serviceName: billing.serviceName, claimedAmount: 800, expectedInsuranceAmount: 800,
    acceptedAmount: 0, rejectedAmount: 0, submissionStatus: 'unsubmitted', status: 'submitted',
  };
  const store = createFakeStore({
    users: [{ id: 'u-manager', fullName: 'مدیر', role: 'manager', isActive: true }],
    patients: [{ id: 'p-12', fileNumber: 12, firstName: 'A', lastName: 'B', balance: 0, isActive: true,
      referralLetters: [{ id: 'ref-1', insurerId: 'insurer-1', number: 'REF-1', dateJalali: today }] }],
    insurers: [{ id: 'insurer-1', name: 'بیمه' }],
    treatments: [], payments: [], claims: [], insurance_receipts: [], installment_plans: [], audit: [],
  });
  store.claimTreatmentFullReads = 0;
  const handler = createHandler({
    store, session: { userId: 'u-manager', role: 'manager', permissions: [] },
  });
  const result = handler({ sender: { id: 105 } }, {
    activity_changes: {
      treatments: { upsert: [billing, performed], deleteIds: [] },
    },
    claims: [claim],
    patients: [{ id: 'p-12', fileNumber: 12, firstName: 'A', lastName: 'B', balance: 200, isActive: true }],
  });
  assert.equal(result.ok, true);
  assert.equal(store.claimTreatmentFullReads, 0);
  assert.equal(store.read('claims').length, 1);
});


test('legacy full activity writes are blocked after initialization but allowed for one-time empty-table migration', () => {
  const initialized = key => key === 'treatments' || key === 'payments';
  const empty = () => false;
  assert.throws(() => assertActivityCollectionUsesPatch('treatments', { isCollectionInitialized: initialized }), /فقط تغییرات رکوردی/);
  assert.throws(() => assertActivityCollectionUsesPatch('payments', { isCollectionInitialized: initialized }), /فقط تغییرات رکوردی/);
  assert.doesNotThrow(() => assertActivityCollectionUsesPatch('treatments', { isCollectionInitialized: empty }));
  assert.doesNotThrow(() => assertActivityCollectionUsesPatch('payments', { isCollectionInitialized: empty }));
  assert.doesNotThrow(() => assertActivityCollectionUsesPatch('staff', { isCollectionInitialized: initialized }));
  assert.throws(() => assertActivityCollectionUsesPatch('treatments', {}), /وضعیت دیتابیس/);
});
