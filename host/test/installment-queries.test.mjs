import test from 'node:test';
import assert from 'node:assert/strict';
import { registerInstallmentQueries } from '../src/queries/installments.mjs';

const patientId = '123e4567-e89b-12d3-a456-426614174000';
const planId = '223e4567-e89b-12d3-a456-426614174000';
const installmentId = '323e4567-e89b-12d3-a456-426614174000';
const receiptId = '523e4567-e89b-12d3-a456-426614174000';

function makeRegistry() {
  return registerInstallmentQueries(new Map());
}

test('installment query registry exposes complete, register and payment-only projections under separate permissions', () => {
  const registry = makeRegistry();
  assert.equal(registry.get('installment.patient.view').permissionId, 'installment.patient.view');
  assert.equal(registry.get('installment.register.view_all').permissionId, 'installment.register.view_all');
  assert.equal(registry.get('installment.payment.record').permissionId, 'installment.payment.record');
});

test('payment-only projection returns only opaque IDs and the amount that can be collected', async () => {
  const registry = makeRegistry();
  const client = {
    query: async (sql) => {
      if (sql.includes('SELECT EXISTS')) return { rowCount: 1, rows: [{ allowed: true }] };
      return { rowCount: 1, rows: [{ plan_id: planId, installment_id: installmentId, remaining_amount_rial: '7500' }] };
    },
  };
  const result = await registry.get('installment.payment.record').query({
    client, actor: { userId: '423e4567-e89b-12d3-a456-426614174000', isManager: false },
    criteria: { patientId }, page: { limit: 50, cursor: null },
  });
  assert.deepEqual(result.items, [{
    planId, installmentId, remainingAmountRial: '7500',
  }]);
  assert.deepEqual(Object.keys(result.items[0]).sort(), ['installmentId','planId','remainingAmountRial']);
  assert.equal(result.items[0].status, undefined);
  assert.equal(result.items[0].dueDateJalali, undefined);
});

test('payment-only query denies a patient outside the actor resource scope before reading any plan detail', async () => {
  const registry = makeRegistry();
  let planReads = 0;
  const client = {
    query: async (sql) => {
      if (sql.includes('SELECT EXISTS')) return { rowCount: 1, rows: [{ allowed: false }] };
      if (sql.includes('FROM dr.patient_installment_plans')) planReads += 1;
      return { rowCount: 0, rows: [] };
    },
  };
  await assert.rejects(registry.get('installment.payment.record').query({
    client, actor: { userId: '423e4567-e89b-12d3-a456-426614174000', isManager: false },
    criteria: { patientId }, page: { limit: 50, cursor: null },
  }), { code: 'RESOURCE_SCOPE_DENIED', status: 403 });
  assert.equal(planReads, 0);
});

test('full plan query requires an explicit patient identifier', async () => {
  const registry = makeRegistry();
  await assert.rejects(registry.get('installment.patient.view').query({
    client: { query: async () => ({ rowCount: 0, rows: [] }) },
    actor: { isManager: true },
    criteria: {}, page: { limit: 50, cursor: null },
  }), { code: 'INVALID_PATIENT_ID' });
});

test('explicit patient-detail permission can read a selected patient without a patient/doctor row scope', async () => {
  const registry = makeRegistry();
  assert.equal(await registry.get('installment.patient.view').assertScope({
    actor: { userId: '423e4567-e89b-12d3-a456-426614174000', isManager: false },
  }), true);
  let params = [];
  const result = await registry.get('installment.patient.view').query({
    client: { query: async (_sql, values) => {
      params = values;
      return { rowCount: 0, rows: [] };
    } },
    actor: { userId: '423e4567-e89b-12d3-a456-426614174000', isManager: false },
    criteria: { patientId },
    page: { limit: 25, cursor: null },
  });
  assert.deepEqual(result.items, []);
  assert.equal(params[0], patientId);
  assert.equal(params[2], true);
});

test('full patient plan query contains installment schedule details', async () => {
  const registry = makeRegistry();
  let sql = '';
  const client = { query: async (query) => {
    sql = String(query);
    return { rowCount: 1, rows: [{
      id: planId, plan_number: '201', patient_id: patientId,
      total_amount_rial: '5000', downpayment_amount_rial: '1000',
      installment_count: 2, first_due_date_jalali: '1405-02-20',
      status: 'active', notes: null, creator_label_snapshot: 'مدیر',
      created_date_jalali: '1405-02-10', created_at_utc: new Date().toISOString(),
      file_number: '1', first_name: 'آزمایشی', last_name: 'بیمار',
      scheduled_amount_rial: '4000', paid_amount_rial: '1000',
      installments: [{ installmentId, installmentIndex: 1, amountRial: '2000', paidAmountRial: '1000' }],
      receipts: [{ receiptId, receiptNumber: '1', receiptKind: 'downpayment', amountRial: '1000', paymentMethod: 'cash', reversed: false }],
      events: [{ eventId: '723e4567-e89b-12d3-a456-426614174000', eventKind: 'plan_created', amountRial: '5000' }],
    }] };
  } };
  const result = await registry.get('installment.patient.view').query({
    client, actor: { isManager: true }, criteria: { patientId },
    page: { limit: 50, cursor: null },
  });
  assert.equal(result.items[0].planNumber, '201');
  assert.equal(result.items[0].remainingAmountRial, '3000');
  assert.equal(result.items[0].installments[0].installmentId, installmentId);
  assert.equal(result.items[0].receipts[0].receiptId, receiptId);
  assert.equal(result.items[0].receipts[0].receiptKind, 'downpayment');
  assert.equal(result.items[0].receipts[0].paymentMethod, 'cash');
  assert.equal(result.items[0].events[0].eventKind, 'plan_created');
  assert.ok(sql.includes('dueDateJalali'));
});

test('payment-only query paginates without exposing cursor sort fields', async () => {
  const registry = makeRegistry();
  const client = {
    query: async (sql) => {
      if (sql.includes('SELECT EXISTS')) return { rowCount: 1, rows: [{ allowed: true }] };
      return { rowCount: 2, rows: [
        { plan_id: planId, installment_id: installmentId, remaining_amount_rial: '7500',
          },
        { plan_id: '523e4567-e89b-12d3-a456-426614174000',
          installment_id: '623e4567-e89b-12d3-a456-426614174000',
          remaining_amount_rial: '5000' },
      ] };
    },
  };
  const result = await registry.get('installment.payment.record').query({
    client, actor: { userId: '423e4567-e89b-12d3-a456-426614174000', isManager: false },
    criteria: { patientId }, page: { limit: 1, cursor: null },
  });
  assert.equal(result.items.length, 1);
  assert.ok(result.nextCursor);
  assert.deepEqual(Object.keys(result.items[0]).sort(), ['installmentId','planId','remainingAmountRial']);
  const cursor = JSON.parse(Buffer.from(result.nextCursor, 'base64url').toString('utf8'));
  assert.deepEqual(Object.keys(cursor), ['id']);
  assert.equal(cursor.id, installmentId);
});


test('full plan cursor rejects a value above PostgreSQL BIGINT before querying', async () => {
  const registry = makeRegistry();
  const invalid = Buffer.from(JSON.stringify({
    planNumber: '9223372036854775808', id: planId,
  }), 'utf8').toString('base64url');
  let calls = 0;
  await assert.rejects(registry.get('installment.patient.view').query({
    client: { query: async () => { calls += 1; return { rowCount: 0, rows: [] }; } },
    actor: { isManager: true }, criteria: { patientId },
    page: { limit: 50, cursor: invalid },
  }), { code: 'INVALID_QUERY_CURSOR' });
  assert.equal(calls, 0);
});

test('full plan projection includes receipt and reversal history, while payment-only projection stays minimal', async () => {
  const registry = makeRegistry();
  let sql = '';
  const client = {
    query: async (statement) => {
      sql = String(statement);
      return { rowCount: 1, rows: [{
        id: planId, plan_number: '1', patient_id: patientId,
        total_amount_rial: '5000', downpayment_amount_rial: '1000',
        installment_count: 2, first_due_date_jalali: '1405-02-20',
        status: 'active', notes: null, creator_label_snapshot: 'مدیر',
        created_date_jalali: '1405-02-10', created_at_utc: new Date().toISOString(),
        file_number: '1', first_name: 'آزمایشی', last_name: 'بیمار',
        scheduled_amount_rial: '4000', paid_amount_rial: '1000',
        installments: [], events: [{ eventId: receiptId, eventKind: 'plan_created', amountRial: '5000' }], receipts: [{
          receiptId, receiptNumber: '1', receiptKind: 'downpayment',
          amountRial: '1000', reversed: true, reversalReason: 'اصلاح',
        }],
      }] };
    },
  };
  const full = await registry.get('installment.patient.view').query({
    client, actor: { isManager: true }, criteria: { patientId },
    page: { limit: 20, cursor: null },
  });
  assert.equal(full.items[0].receipts[0].reversed, true);
  assert.equal(full.items[0].events[0].eventKind, 'plan_created');
  assert.ok(sql.includes('patient_installment_payment_reversals'));
  assert.ok(sql.includes('reversalReason'));

  const paymentResult = await registry.get('installment.payment.record').query({
    client: {
      query: async (statement) => {
        if (String(statement).includes('SELECT EXISTS')) return { rowCount: 1, rows: [{ allowed: true }] };
        return { rowCount: 1, rows: [{
          plan_id: planId, installment_id: installmentId, remaining_amount_rial: '1000',
        }] };
      },
    },
    actor: { isManager: true }, criteria: { patientId },
    page: { limit: 20, cursor: null },
  });
  assert.deepEqual(Object.keys(paymentResult.items[0]).sort(), [
    'installmentId','planId','remainingAmountRial',
  ]);
});


test('explicit full-register permission returns clinic-wide rows without inferring an account role', async () => {
  const registry = makeRegistry();
  assert.equal(await registry.get('installment.register.view_all').assertScope({
    actor: { isManager: false, displayName: 'حسابدار' },
  }), true);
  let sql = '';
  let params = [];
  const result = await registry.get('installment.register.view_all').query({
    client: { query: async (statement, values) => {
      sql = String(statement);
      params = values;
      return { rowCount: 1, rows: [{
        id: planId, plan_number: '1', patient_id: patientId,
        total_amount_rial: '5000', downpayment_amount_rial: '0',
        installment_count: 2, first_due_date_jalali: '1405-02-20',
        status: 'active', notes: null, creator_label_snapshot: 'مدیر',
        created_date_jalali: '1405-02-10', created_at_utc: new Date().toISOString(),
        file_number: '1', first_name: 'آزمایشی', last_name: 'بیمار',
        scheduled_amount_rial: '5000', paid_amount_rial: '0', installments: [], receipts: [], events: [],
      }] };
    } },
    actor: { userId: '423e4567-e89b-12d3-a456-426614174000', isManager: false },
    criteria: {}, page: { limit: 50, cursor: null },
  });
  assert.equal(result.items.length, 1);
  assert.equal(params[2], true);
  assert.ok(sql.includes('WHERE ($3::boolean OR EXISTS'));
});
