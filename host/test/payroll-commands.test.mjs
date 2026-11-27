import test from 'node:test';
import assert from 'node:assert/strict';
import { registerPayrollCommands } from '../src/commands/payroll.mjs';

const actor = { userId: '11111111-1111-4111-8111-111111111111', displayName: 'مدیر' };
const statementId = '22222222-2222-4222-8222-222222222222';

function registry() {
  const map = new Map();
  registerPayrollCommands(map);
  return map;
}

test('payroll period creation normalizes Persian Jalali dates and stores Gregorian equivalents', async () => {
  const calls = [];
  const client = { query: async (sql, params) => { calls.push({ sql, params }); return { rowCount: 1, rows: [] }; } };
  const command = registry().get('payroll.period.create');
  const result = await command.operation({
    client, actor,
    payload: { periodKey: '1405-01', startDateJalali: '۱۴۰۵/۰۱/۰۱', endDateJalali: '1405-01-31' },
  });
  assert.equal(result.periodKey, '1405-01');
  assert.equal(result.status, 'draft');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].params[2], '1405-01-01');
  assert.equal(calls[0].params[3], '1405-01-31');
  assert.equal(calls[0].params[4], '2026-03-21');
  assert.equal(calls[0].params[5], '2026-04-20');
});

test('payroll period creation rejects mismatched month and invalid Jalali date', async () => {
  const command = registry().get('payroll.period.create');
  const client = { query: async () => ({ rowCount: 1, rows: [] }) };
  await assert.rejects(command.operation({
    client, actor,
    payload: { periodKey: '1405-02', startDateJalali: '1405-01-01', endDateJalali: '1405-01-31' },
  }), { code: 'PAYROLL_PERIOD_DATE_MISMATCH' });
  await assert.rejects(command.operation({
    client, actor,
    payload: { periodKey: '1405-12', startDateJalali: '1405-12-30', endDateJalali: '1405-12-30' },
  }), { code: 'INVALID_PAYROLL_PERIOD_START' });
});

test('employee payroll payment records a partial payment and returns the remaining Rial balance', async () => {
  const calls = [];
  const client = {
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (sql.includes('FROM dr.payroll_statements s')) return {
        rowCount: 1, rows: [{
          id: statementId, staff_id: actor.userId, staff_name_snapshot: 'کارمند',
          period_key: '1405-01', net_amount_rial: '1000000', period_status: 'issued',
        }],
      };
      if (sql.includes('sum(amount_rial)')) return { rowCount: 1, rows: [{ amount_rial: '250000' }] };
      return { rowCount: 1, rows: [] };
    },
  };
  const command = registry().get('payroll.payment.record');
  const result = await command.operation({
    client, actor,
    payload: {
      statementId, amountRial: '300000', paymentMethod: 'transfer',
      trackingReference: 'TR-001', paymentDateJalali: '1405-01-15',
    },
  });
  assert.equal(result.amountRial, '300000');
  assert.equal(result.outstandingAmountRial, '450000');
  assert.equal(calls.at(-1).params[8], '1405-01-15');
  assert.equal(calls.at(-1).params[9], '2026-04-04');
});

test('employee payroll payment prevents overpayment and rejects unexpected fields', async () => {
  const client = {
    query: async (sql) => {
      if (sql.includes('FROM dr.payroll_statements s')) return {
        rowCount: 1, rows: [{
          id: statementId, staff_id: actor.userId, staff_name_snapshot: 'کارمند',
          period_key: '1405-01', net_amount_rial: '1000', period_status: 'issued',
        }],
      };
      if (sql.includes('sum(amount_rial)')) return { rowCount: 1, rows: [{ amount_rial: '900' }] };
      throw new Error('Payment must not be inserted.');
    },
  };
  const command = registry().get('payroll.payment.record');
  await assert.rejects(command.operation({
    client, actor,
    payload: { statementId, amountRial: '101', paymentMethod: 'cash', paymentDateJalali: '1405-01-15' },
  }), { code: 'PAYROLL_PAYMENT_EXCEEDS_OUTSTANDING' });
  await assert.rejects(command.operation({
    client, actor,
    payload: { statementId, amountRial: '1', paymentMethod: 'cash', paymentDateJalali: '1405-01-15', isManager: true },
  }), { code: 'UNEXPECTED_PAYROLL_PAYMENT_FIELD' });
});
