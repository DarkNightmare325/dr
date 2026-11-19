'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createClinicStorageSetManyHandler } = require('./storage-write-handler.cjs');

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

function createHandler({ store, session, afterSuccessfulWrite = () => {} }) {
  return createClinicStorageSetManyHandler({
    requireStorage: () => ({ store, session }),
    restrictedInstallmentSelectionBySender: new Map(),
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
