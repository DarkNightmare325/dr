import test from 'node:test';
import assert from 'node:assert/strict';
import { registerInstallmentCommands } from '../src/commands/installments.mjs';

const patientId = '123e4567-e89b-12d3-a456-426614174000';
const planId = '223e4567-e89b-12d3-a456-426614174000';
const installmentId = '323e4567-e89b-12d3-a456-426614174000';
const receiptId = '523e4567-e89b-12d3-a456-426614174000';
const actor = {
  userId: '423e4567-e89b-12d3-a456-426614174000',
  displayName: 'مدیر',
  isManager: true,
};
const fixedNow = () => new Date('2026-03-10T09:00:00.000Z');
const makeRegistry = (overrides = {}) => registerInstallmentCommands(new Map(), {
  assertWorkdayOpen: async () => {},
  clock: fixedNow,
  ...overrides,
});

test('installment commands register their own exact assignable permissions', () => {
  const registry = makeRegistry();
  for (const id of [
    'installment.plan.create',
    'installment.plan.edit',
    'installment.plan.void',
    'installment.payment.record',
    'installment.payment.reverse',
  ]) {
    assert.equal(registry.get(id).permissionId, id);
    assert.equal(registry.get(id).entityType, 'installment');
    assert.equal(typeof registry.get(id).operation, 'function');
  }
});

test('plan creation rejects malformed or unsafe financial terms before database access', async () => {
  const registry = makeRegistry();
  let calls = 0;
  const client = { query: async () => { calls += 1; return { rowCount: 0, rows: [] }; } };
  const command = registry.get('installment.plan.create');
  await assert.rejects(command.operation({
    client, actor, payload: {
      patientId, totalAmountRial: '10000', downpaymentAmountRial: '0',
      installmentCount: 1, firstDueDateJalali: '1405-02-01',
    },
  }), { code: 'INVALID_INSTALLMENT_PLAN_TERMS' });
  await assert.rejects(command.operation({
    client, actor, payload: {
      patientId, totalAmountRial: '9223372036854775808', downpaymentAmountRial: '0',
      installmentCount: 2, firstDueDateJalali: '1405-02-01',
    },
  }), { code: 'INVALID_INSTALLMENT_TOTAL' });
  assert.equal(calls, 0);
});

test('plan creation transfers the full debt once and credits its down-payment inside the installment account', async () => {
  const registry = makeRegistry();
  const calls = [];
  const allocations = [];
  const ledgerEntries = [];
  const schedule = [];
  const receipts = [];
  const client = {
    query: async (sql, params = []) => {
      const statement = String(sql);
      calls.push({ statement, params });
      if (statement.includes('FROM dr.patients WHERE id')) {
        return { rowCount: 1, rows: [{ patient_id: patientId }] };
      }
      if (statement.includes('sum(CASE WHEN direction')) {
        return { rowCount: 1, rows: [{ balance_rial: '8000' }] };
      }
      if (statement.includes('FROM dr.clinic_instance')) {
        return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      }
      if (statement.includes('patient_installment_plan_number_seq')) {
        return { rowCount: 1, rows: [{ plan_number: '1' }] };
      }
      if (statement.includes('patient_installment_receipt_number_seq')) {
        return { rowCount: 1, rows: [{ receipt_number: '1' }] };
      }
      if (statement.includes('INSERT INTO dr.finance_ledger_entries')) {
        ledgerEntries.push({ statement, params });
        return { rowCount: 1, rows: [] };
      }
      if (statement.includes('INSERT INTO dr.patient_installments')) {
        schedule.push({ statement, params });
        return { rowCount: 1, rows: [] };
      }
      if (statement.includes('INSERT INTO dr.patient_installment_receipts')) {
        receipts.push({ statement, params });
        return { rowCount: 1, rows: [] };
      }
      if (statement.includes('SELECT e.id::text AS id')) {
        return {
          rowCount: 1,
          rows: [{
            id: '623e4567-e89b-12d3-a456-426614174000',
            amount_rial: '8000',
            allocated: '0',
          }],
        };
      }
      if (statement.includes('INSERT INTO dr.finance_payment_allocations')) {
        allocations.push(params);
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 1, rows: [] };
    },
  };

  const result = await registry.get('installment.plan.create').operation({
    client, actor, payload: {
      patientId, totalAmountRial: '5000', downpaymentAmountRial: '1000',
      installmentCount: 2, firstDueDateJalali: '1405-02-20',
      downpaymentMethod: 'cash', notes: 'طرح آزمایشی',
    },
  });

  assert.equal(result.planNumber, '1');
  assert.equal(result.totalAmountRial, '5000');
  assert.equal(result.downpaymentAmountRial, '1000');
  assert.equal(result.installmentAmountRial, '4000');
  assert.equal(result.installmentCount, 2);
  assert.equal(result.status, 'active');
  assert.equal(schedule.length, 2);
  assert.deepEqual(schedule.map((x) => x.params[5]), ['2000','2000']);
  assert.equal(ledgerEntries.length, 3);

  const downpaymentEntry = ledgerEntries.find((x) => x.statement.includes("'installment_downpayment'"));
  assert.ok(downpaymentEntry);
  assert.equal(downpaymentEntry.params[2], '1000');
  assert.equal(downpaymentEntry.params[6], 'cash');

  const transferCredit = ledgerEntries.find((x) =>
    x.statement.includes("'patient_receivable'") && x.statement.includes("'installment_plan_transfer', 'credit'"));
  const transferDebit = ledgerEntries.find((x) =>
    x.statement.includes("'patient_installment_receivable'") && x.statement.includes("'installment_plan_transfer', 'debit'"));
  assert.equal(transferCredit.params[2], '5000');
  assert.equal(transferDebit.params[2], '5000');
  assert.equal(allocations.length, 1);
  assert.equal(allocations[0][3], '5000');
  assert.equal(receipts.length, 1);
  assert.ok(receipts[0].statement.includes("'downpayment'"));
  assert.equal(receipts[0].params[3], '1000');
  assert.equal(calls.filter((x) => x.statement.includes("'patient_payment'")).length, 0);
});

test('plan creation refuses to transfer more than the positive ordinary receivable balance', async () => {
  const registry = makeRegistry();
  let writes = 0;
  const client = {
    query: async (sql) => {
      const statement = String(sql);
      if (statement.includes('FROM dr.patients WHERE id')) return { rowCount: 1, rows: [{ patient_id: patientId }] };
      if (statement.includes('sum(CASE WHEN direction')) return { rowCount: 1, rows: [{ balance_rial: '1000' }] };
      if (/^(INSERT|UPDATE)/i.test(statement.trim())) writes += 1;
      return { rowCount: 1, rows: [] };
    },
  };
  await assert.rejects(registry.get('installment.plan.create').operation({
    client, actor, payload: {
      patientId, totalAmountRial: '1001', downpaymentAmountRial: '0',
      installmentCount: 2, firstDueDateJalali: '1405-02-20',
    },
  }), { code: 'INSTALLMENT_EXCEEDS_PATIENT_BALANCE', status: 409 });
  assert.equal(writes, 0);
});

test('plan creation rejects a first due date in the past before writing a plan', async () => {
  const registry = makeRegistry();
  let writes = 0;
  const client = {
    query: async (sql) => {
      const statement = String(sql);
      if (statement.includes('FROM dr.patients WHERE id')) return { rowCount: 1, rows: [{ patient_id: patientId }] };
      if (statement.includes('sum(CASE WHEN direction')) return { rowCount: 1, rows: [{ balance_rial: '3000' }] };
      if (statement.includes('FROM dr.clinic_instance')) return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      if (/^(INSERT|UPDATE)/i.test(statement.trim())) writes += 1;
      return { rowCount: 1, rows: [] };
    },
  };
  await assert.rejects(registry.get('installment.plan.create').operation({
    client, actor, payload: {
      patientId, totalAmountRial: '2000', downpaymentAmountRial: '0',
      installmentCount: 2, firstDueDateJalali: '1404-12-18',
    },
  }), { code: 'INSTALLMENT_FIRST_DUE_DATE_IN_PAST', status: 409 });
  assert.equal(writes, 0);
});

test('plan creation maps a duplicate down-payment card reference to a conflict', async () => {
  const registry = makeRegistry();
  let receiptWrites = 0;
  const client = {
    query: async (sql) => {
      const statement = String(sql);
      if (statement.includes('FROM dr.patients WHERE id')) return { rowCount: 1, rows: [{ patient_id: patientId }] };
      if (statement.includes('sum(CASE WHEN direction')) return { rowCount: 1, rows: [{ balance_rial: '5000' }] };
      if (statement.includes('FROM dr.clinic_instance')) return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      if (statement.includes('patient_installment_plan_number_seq')) return { rowCount: 1, rows: [{ plan_number: '1' }] };
      if (statement.includes('INSERT INTO dr.patient_installment_plans')
        || statement.includes('INSERT INTO dr.patient_installments')) return { rowCount: 1, rows: [] };
      if (statement.includes("'installment_downpayment'")) {
        throw Object.assign(new Error('duplicate reference'), {
          code: '23505', constraint: 'finance_payment_reference_unique_idx',
        });
      }
      if (statement.includes('INSERT INTO dr.patient_installment_receipts')) receiptWrites += 1;
      return { rowCount: 1, rows: [] };
    },
  };
  await assert.rejects(registry.get('installment.plan.create').operation({
    client, actor, payload: {
      patientId, totalAmountRial: '4000', downpaymentAmountRial: '1000',
      installmentCount: 2, firstDueDateJalali: '1405-02-20',
      downpaymentMethod: 'card', downpaymentReference: 'POS-1',
    },
  }), { code: 'DUPLICATE_INSTALLMENT_PAYMENT_REFERENCE', status: 409 });
  assert.equal(receiptWrites, 0);
});

test('plan creation fails before patient data access if the manager scope check is denied', async () => {
  const registry = makeRegistry();
  let writes = 0;
  const client = {
    query: async (sql) => {
      if (String(sql).includes('user_patient_scope_grants')) return { rowCount: 1, rows: [{ allowed: false }] };
      if (/^(INSERT|UPDATE)/i.test(String(sql).trim())) writes += 1;
      return { rowCount: 1, rows: [] };
    },
  };
  await assert.rejects(registry.get('installment.plan.create').operation({
    client,
    actor: { ...actor, isManager: false },
    payload: {
      patientId, totalAmountRial: '1000', downpaymentAmountRial: '0',
      installmentCount: 2, firstDueDateJalali: '1405-02-20',
    },
  }), { code: 'RESOURCE_SCOPE_DENIED', status: 403 });
  assert.equal(writes, 0);
});

test('workday closure blocks installment plan writes before opening the patient row', async () => {
  const registry = makeRegistry({
    assertWorkdayOpen: async () => { throw Object.assign(new Error('closed'), { code: 'WORKDAY_CLOSED' }); },
  });
  let calls = 0;
  const client = { query: async () => { calls += 1; return { rowCount: 0, rows: [] }; } };
  await assert.rejects(registry.get('installment.plan.create').operation({
    client, actor, payload: {
      patientId, totalAmountRial: '1000', downpaymentAmountRial: '0',
      installmentCount: 2, firstDueDateJalali: '1405-02-20',
    },
  }), { code: 'WORKDAY_CLOSED' });
  assert.equal(calls, 0);
});

test('partial installment payment records a receipt and keeps the plan active', async () => {
  const registry = makeRegistry();
  const calls = [];
  const client = {
    query: async (sql) => {
      const statement = String(sql);
      calls.push(statement);
      if (statement.includes('SELECT patient_id::text AS patient_id FROM dr.patient_installment_plans')) {
        return { rowCount: 1, rows: [{ patient_id: patientId }] };
      }
      if (statement.includes('FROM dr.patients WHERE id')) return { rowCount: 1, rows: [{ patient_id: patientId }] };
      if (statement.includes('FROM dr.patient_installment_plans p JOIN dr.patient_installments')) {
        return { rowCount: 1, rows: [{ plan_status: 'active', plan_number: '1', amount_rial: '2000', paid_amount_rial: '0', installment_status: 'unpaid' }] };
      }
      if (statement.includes('FROM dr.clinic_instance')) return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      if (statement.includes('patient_installment_receipt_number_seq')) return { rowCount: 1, rows: [{ receipt_number: '2' }] };
      if (statement.includes('SELECT EXISTS (SELECT 1 FROM dr.patient_installments')) return { rowCount: 1, rows: [{ has_remaining: true }] };
      return { rowCount: 1, rows: [] };
    },
  };
  const result = await registry.get('installment.payment.record').operation({
    client, actor, payload: { planId, installmentId, amountRial: '500', method: 'card', reference: 'POS-500' },
  });
  assert.equal(result.status, 'recorded');
  assert.equal(result.amountRial, '500');
  assert.equal(result.remainingAmountRial, '1500');
  assert.equal(result.installmentStatus, 'partial');
  assert.equal(result.planStatus, 'active');
  assert.ok(calls.some((sql) => sql.includes('INSERT INTO dr.patient_installment_receipts')));
});

test('installment payment rejects overpayment before appending any receipt', async () => {
  const registry = makeRegistry();
  let writes = 0;
  const client = {
    query: async (sql) => {
      const statement = String(sql);
      if (statement.includes('SELECT patient_id::text AS patient_id FROM dr.patient_installment_plans')) return { rowCount: 1, rows: [{ patient_id: patientId }] };
      if (statement.includes('FROM dr.patients WHERE id')) return { rowCount: 1, rows: [{ patient_id: patientId }] };
      if (statement.includes('FROM dr.patient_installment_plans p JOIN dr.patient_installments')) return { rowCount: 1, rows: [{ plan_status: 'active', plan_number: '1', amount_rial: '1000', paid_amount_rial: '200', installment_status: 'partial' }] };
      if (statement.includes('INSERT INTO dr.finance_ledger_entries') || statement.includes('INSERT INTO dr.patient_installment_receipts')) writes += 1;
      return { rowCount: 1, rows: [] };
    },
  };
  await assert.rejects(registry.get('installment.payment.record').operation({
    client, actor, payload: { planId, installmentId, amountRial: '801', method: 'cash' },
  }), { code: 'INSTALLMENT_PAYMENT_EXCEEDS_REMAINING', status: 409 });
  assert.equal(writes, 0);
});

test('duplicate installment payment references return a conflict without recording a receipt', async () => {
  const registry = makeRegistry();
  let receiptWrites = 0;
  const client = {
    query: async (sql) => {
      const statement = String(sql);
      if (statement.includes('SELECT patient_id::text AS patient_id FROM dr.patient_installment_plans')) return { rowCount: 1, rows: [{ patient_id: patientId }] };
      if (statement.includes('FROM dr.patients WHERE id')) return { rowCount: 1, rows: [{ patient_id: patientId }] };
      if (statement.includes('FROM dr.patient_installment_plans p JOIN dr.patient_installments')) return { rowCount: 1, rows: [{ plan_status: 'active', plan_number: '1', amount_rial: '2000', paid_amount_rial: '0', installment_status: 'unpaid' }] };
      if (statement.includes('FROM dr.clinic_instance')) return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      if (statement.includes("INSERT INTO dr.finance_ledger_entries") && statement.includes("'installment_payment'")) {
        throw Object.assign(new Error('duplicate reference'), {
          code: '23505', constraint: 'finance_payment_reference_unique_idx',
        });
      }
      if (statement.includes('INSERT INTO dr.patient_installment_receipts')) receiptWrites += 1;
      return { rowCount: 1, rows: [] };
    },
  };
  await assert.rejects(registry.get('installment.payment.record').operation({
    client, actor, payload: { planId, installmentId, amountRial: '500', method: 'card', reference: 'DUP-1' },
  }), { code: 'DUPLICATE_INSTALLMENT_PAYMENT_REFERENCE', status: 409 });
  assert.equal(receiptWrites, 0);
});

test('reversing a payment appends a debit correction and reopens a completed plan', async () => {
  const registry = makeRegistry();
  const calls = [];
  const client = {
    query: async (sql) => {
      const statement = String(sql);
      calls.push(statement);
      if (statement.includes('FROM dr.patient_installment_receipts r JOIN dr.patient_installment_plans')) {
        return { rowCount: 1, rows: [{ plan_id: planId, installment_id: installmentId, receipt_kind: 'installment', patient_id: patientId }] };
      }
      if (statement.includes('FROM dr.patients WHERE id')) return { rowCount: 1, rows: [{ patient_id: patientId }] };
      if (statement.includes('SELECT status, plan_number::text AS plan_number FROM dr.patient_installment_plans')) return { rowCount: 1, rows: [{ status: 'completed', plan_number: '1' }] };
      if (statement.includes('SELECT e.amount_rial::text AS amount_rial')) return { rowCount: 1, rows: [{ amount_rial: '1000', patient_id: patientId, entry_type: 'installment_payment' }] };
      if (statement.includes('FROM dr.patient_installment_payment_reversals')) return { rowCount: 0, rows: [] };
      if (statement.includes('FROM dr.clinic_instance')) return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      if (statement.includes('FROM dr.patient_installments WHERE id')) return { rowCount: 1, rows: [{ amount_rial: '1000', paid_amount_rial: '1000' }] };
      if (statement.includes('SELECT EXISTS (SELECT 1 FROM dr.patient_installments')) return { rowCount: 1, rows: [{ has_remaining: true }] };
      return { rowCount: 1, rows: [] };
    },
  };
  const result = await registry.get('installment.payment.reverse').operation({
    client, actor, payload: { receiptId, reason: 'ثبت اشتباه رسید' },
  });
  assert.equal(result.status, 'reversed');
  assert.ok(calls.some((sql) => sql.includes("'installment_payment_reversal'")));
  assert.ok(calls.some((sql) => sql.includes("SET status = $2")));
});

test('reversing a down-payment voids the schedule and restores only remaining plus reversed down-payment debt', async () => {
  const registry = makeRegistry();
  const calls = [];
  const client = {
    query: async (sql, params) => {
      const statement = String(sql);
      calls.push({ statement, params });
      if (statement.includes('FROM dr.patient_installment_receipts r JOIN dr.patient_installment_plans')) {
        return { rowCount: 1, rows: [{ plan_id: planId, installment_id: null, receipt_kind: 'downpayment', patient_id: patientId }] };
      }
      if (statement.includes('FROM dr.patients WHERE id')) return { rowCount: 1, rows: [{ patient_id: patientId }] };
      if (statement.includes('SELECT status, plan_number::text AS plan_number FROM dr.patient_installment_plans')) return { rowCount: 1, rows: [{ status: 'active', plan_number: '1' }] };
      if (statement.includes('SELECT e.amount_rial::text AS amount_rial')) return { rowCount: 1, rows: [{ amount_rial: '1000', patient_id: patientId, entry_type: 'installment_downpayment' }] };
      if (statement.includes('FROM dr.patient_installment_payment_reversals')) return { rowCount: 0, rows: [] };
      if (statement.includes('FROM dr.clinic_instance')) return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      if (statement.includes('FROM dr.patient_installments WHERE plan_id')) return { rowCount: 2, rows: [
        { amount_rial: '2000', paid_amount_rial: '1000' },
        { amount_rial: '2000', paid_amount_rial: '0' },
      ] };
      return { rowCount: 1, rows: [] };
    },
  };
  const result = await registry.get('installment.payment.reverse').operation({
    client, actor, payload: { receiptId, reason: 'برگشت پیش پرداخت' },
  });
  assert.equal(result.status, 'downpayment_reversed_and_plan_voided');
  assert.equal(result.restoredPatientDebtRial, '4000');
  assert.ok(calls.some((x) => x.statement.includes("'installment_plan_void_restore'")
    && x.params[2] === '4000'));
  assert.ok(calls.some((x) => x.statement.includes("'installment_plan_void'")
    && x.params[2] === '4000'));
  assert.ok(calls.some((x) => x.statement.includes("SET status = 'voided'")));
});

test('voiding a partially paid plan restores only the unpaid schedule balance', async () => {
  const registry = makeRegistry();
  const calls = [];
  const client = {
    query: async (sql, params) => {
      const statement = String(sql);
      calls.push({ statement, params });
      if (statement.includes('SELECT patient_id::text AS patient_id FROM dr.patient_installment_plans')) return { rowCount: 1, rows: [{ patient_id: patientId }] };
      if (statement.includes('FROM dr.patients WHERE id')) return { rowCount: 1, rows: [{ patient_id: patientId }] };
      if (statement.includes('SELECT status, plan_number::text AS plan_number FROM dr.patient_installment_plans')) return { rowCount: 1, rows: [{ status: 'active', plan_number: '1' }] };
      if (statement.includes('FROM dr.patient_installments WHERE plan_id')) return { rowCount: 2, rows: [
        { amount_rial: '2000', paid_amount_rial: '1000' },
        { amount_rial: '2000', paid_amount_rial: '0' },
      ] };
      return { rowCount: 1, rows: [] };
    },
  };
  const result = await registry.get('installment.plan.void').operation({
    client, actor, payload: { planId, reason: 'لغو با درخواست بیمار' },
  });
  assert.equal(result.restoredPatientDebtRial, '3000');
  assert.equal(result.status, 'voided');
  assert.ok(calls.some((x) => x.statement.includes("'installment_plan_void_restore'") && x.params[2] === '3000'));
  assert.ok(calls.some((x) => x.statement.includes("'installment_plan_void'") && x.params[2] === '3000'));
});

test('a later reversal of a voided installment restores only that reversed receipt amount', async () => {
  const registry = makeRegistry();
  const calls = [];
  const client = {
    query: async (sql, params) => {
      const statement = String(sql);
      calls.push({ statement, params });
      if (statement.includes('FROM dr.patient_installment_receipts r JOIN dr.patient_installment_plans')) {
        return { rowCount: 1, rows: [{ plan_id: planId, installment_id: installmentId, receipt_kind: 'installment', patient_id: patientId }] };
      }
      if (statement.includes('FROM dr.patients WHERE id')) return { rowCount: 1, rows: [{ patient_id: patientId }] };
      if (statement.includes('SELECT status, plan_number::text AS plan_number FROM dr.patient_installment_plans')) return { rowCount: 1, rows: [{ status: 'voided', plan_number: '1' }] };
      if (statement.includes('SELECT e.amount_rial::text AS amount_rial')) return { rowCount: 1, rows: [{ amount_rial: '500', patient_id: patientId, entry_type: 'installment_payment' }] };
      if (statement.includes('FROM dr.patient_installment_payment_reversals')) return { rowCount: 0, rows: [] };
      if (statement.includes('FROM dr.clinic_instance')) return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      if (statement.includes('FROM dr.patient_installments WHERE id')) return { rowCount: 1, rows: [{ amount_rial: '1000', paid_amount_rial: '500' }] };
      return { rowCount: 1, rows: [] };
    },
  };
  const result = await registry.get('installment.payment.reverse').operation({
    client, actor, payload: { receiptId, reason: 'برگشت بعد از لغو طرح' },
  });
  assert.equal(result.status, 'reversed');
  assert.ok(calls.some((x) => x.statement.includes("'installment_plan_void_restore'") && x.params[2] === '500'));
  assert.ok(calls.some((x) => x.statement.includes("'installment_plan_void'") && x.params[2] === '500'));
  assert.equal(calls.some((x) => x.statement.includes('UPDATE dr.patient_installment_plans')), false);
});

test('plan edits can change notes only and are bounded by the workday lifecycle', async () => {
  const registry = makeRegistry();
  const calls = [];
  const client = {
    query: async (sql) => {
      const statement = String(sql);
      calls.push(statement);
      if (statement.includes('SELECT patient_id::text AS patient_id FROM dr.patient_installment_plans')) return { rowCount: 1, rows: [{ patient_id: patientId }] };
      if (statement.includes('FROM dr.patients WHERE id')) return { rowCount: 1, rows: [{ patient_id: patientId }] };
      if (statement.includes('SELECT status FROM dr.patient_installment_plans')) return { rowCount: 1, rows: [{ status: 'active' }] };
      return { rowCount: 1, rows: [] };
    },
  };
  const result = await registry.get('installment.plan.edit').operation({
    client, actor, payload: { planId, notes: 'اصلاح توضیحات' },
  });
  assert.equal(result.status, 'updated');
  assert.ok(calls.some((sql) => sql.includes('SET notes = $2')));
  assert.equal(calls.some((sql) => sql.includes('SET total_amount_rial')), false);
});

test('reversal requires a reason and a receipt identifier before database access', async () => {
  const registry = makeRegistry();
  let calls = 0;
  const client = { query: async () => { calls += 1; return { rowCount: 0, rows: [] }; } };
  await assert.rejects(registry.get('installment.payment.reverse').operation({
    client, actor, payload: { receiptId, reason: '  ' },
  }), { code: 'INVALID_INSTALLMENT_REVERSAL_REASON' });
  assert.equal(calls, 0);
});


test('installment plan creation can reallocate a voided-plan restoration balance', async () => {
  const registry = makeRegistry();
  const restoredReceivableId = '823e4567-e89b-12d3-a456-426614174000';
  const allocations = [];
  const client = {
    query: async (sql, params = []) => {
      const statement = String(sql);
      if (statement.includes('FROM dr.patients WHERE id')) return { rowCount: 1, rows: [{ patient_id: patientId }] };
      if (statement.includes('sum(CASE WHEN direction')) return { rowCount: 1, rows: [{ balance_rial: '2000' }] };
      if (statement.includes('FROM dr.clinic_instance')) return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      if (statement.includes('patient_installment_plan_number_seq')) return { rowCount: 1, rows: [{ plan_number: '2' }] };
      if (statement.includes('SELECT e.id::text AS id')) return {
        rowCount: 1, rows: [{ id: restoredReceivableId, amount_rial: '2000', allocated: '0' }],
      };
      if (statement.includes('INSERT INTO dr.finance_payment_allocations')) {
        allocations.push(params);
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 1, rows: [] };
    },
  };
  const result = await registry.get('installment.plan.create').operation({
    client, actor, payload: {
      patientId, totalAmountRial: '2000', downpaymentAmountRial: '0',
      installmentCount: 2, firstDueDateJalali: '1405-02-20',
    },
  });
  assert.equal(result.status, 'active');
  assert.equal(allocations.length, 1);
  assert.equal(allocations[0][2], restoredReceivableId);
  assert.equal(allocations[0][3], '2000');
});


test('installment command scopes resolve the patient from the validated create, plan and receipt payloads', async () => {
  const registry = makeRegistry();
  const calls = [];
  const client = {
    query: async (sql, params = []) => {
      const statement = String(sql);
      calls.push({ statement, params });
      if (statement.includes('FROM dr.patient_installment_plans WHERE id')) {
        return { rowCount: 1, rows: [{ patient_id: patientId }] };
      }
      if (statement.includes('FROM dr.patient_installment_receipts r')) {
        return { rowCount: 1, rows: [{ patient_id: patientId }] };
      }
      if (statement.includes('SELECT EXISTS')) return { rowCount: 1, rows: [{ allowed: true }] };
      throw new Error('Unexpected scope SQL: ' + statement);
    },
  };
  const ordinaryActor = { ...actor, isManager: false };
  assert.equal(await registry.get('installment.plan.create').assertScope({
    client, actor: ordinaryActor, payload: { patientId },
  }), true);
  assert.equal(await registry.get('installment.plan.edit').assertScope({
    client, actor: ordinaryActor, payload: { planId },
  }), true);
  assert.equal(await registry.get('installment.plan.void').assertScope({
    client, actor: ordinaryActor, payload: { planId },
  }), true);
  assert.equal(await registry.get('installment.payment.record').assertScope({
    client, actor: ordinaryActor, payload: { planId },
  }), true);
  assert.equal(await registry.get('installment.payment.reverse').assertScope({
    client, actor: ordinaryActor, payload: { receiptId },
  }), true);
  assert.ok(calls.some((call) => call.params.includes(patientId)));
  assert.ok(calls.some((call) => call.params.includes(planId)));
  assert.ok(calls.some((call) => call.params.includes(receiptId)));
});
