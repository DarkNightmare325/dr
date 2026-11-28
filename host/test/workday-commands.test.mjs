import test from 'node:test';
import assert from 'node:assert/strict';
import { registerWorkdayCommands, assertCurrentWorkdayOpen } from '../src/commands/workdays.mjs';

const USER = '11111111-1111-4111-8111-111111111111';
const DAY = '22222222-2222-4222-8222-222222222222';
const actor = { userId: USER, displayName: 'مدیر', isManager: true };
const NOW = new Date('2026-03-21T06:00:00.000Z'); // 09:30 Asia/Tehran, 1405-01-01
const clock = () => new Date(NOW);
const fixedRegistry = () => registerWorkdayCommands(new Map(), { clock });

test('workday commands are fixed Manager-only operations', async () => {
  const commands = fixedRegistry();
  for (const id of ['workday.close', 'workday.reopen']) {
    assert.equal(commands.get(id)?.permissionId, id);
    assert.equal(await commands.get(id).assertScope({ actor }), true);
    assert.equal(await commands.get(id).assertScope({ actor: { isManager: false } }), false);
  }
});

test('first use creates the clinic-local date and records a system rollover event', async () => {
  const calls = [];
  const client = {
    async query(sql, params) {
      const statement = String(sql);
      calls.push({ statement, params });
      if (statement.includes('SELECT time_zone FROM dr.clinic_instance')) {
        return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      }
      if (statement.includes('INSERT INTO dr.work_days')) return { rowCount: 1, rows: [{ id: DAY }] };
      if (statement.includes('INSERT INTO dr.workday_events')) return { rowCount: 1, rows: [] };
      if (statement.includes('FROM dr.work_days') && statement.includes('FOR SHARE')) {
        return { rowCount: 1, rows: [{ id: DAY, business_date_jalali: '1405-01-01', state: 'open' }] };
      }
      throw new Error('Unexpected SQL: ' + statement);
    },
  };
  const result = await assertCurrentWorkdayOpen(client, { clock });
  assert.equal(result.workdayId, DAY);
  assert.equal(result.businessDateJalali, '1405-01-01');
  assert.equal(result.localTime, '09:30:00');
  const insert = calls.find((call) => call.statement.includes('INSERT INTO dr.work_days'));
  assert.equal(insert.params[1], '1405-01-01');
  assert.equal(insert.params[2], '09:30:00');
  const event = calls.find((call) => call.statement.includes('INSERT INTO dr.workday_events'));
  assert.equal(event.params[2], 'system_opened');
  assert.equal(event.params[5], null);
  assert.equal(calls.some((call) => call.statement.includes('FOR SHARE')), true);
});

test('closed day refuses operational writes while retaining the shared lock contract', async () => {
  let lockSql = '';
  const client = {
    async query(sql) {
      const statement = String(sql);
      if (statement.includes('SELECT time_zone FROM dr.clinic_instance')) return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      if (statement.includes('INSERT INTO dr.work_days')) return { rowCount: 0, rows: [] };
      if (statement.includes('FROM dr.work_days')) {
        lockSql = statement;
        return { rowCount: 1, rows: [{ id: DAY, business_date_jalali: '1405-01-01', state: 'closed' }] };
      }
      throw new Error('Unexpected SQL: ' + statement);
    },
  };
  await assert.rejects(assertCurrentWorkdayOpen(client, { clock }), { code: 'WORKDAY_CLOSED', status: 409 });
  assert.match(lockSql, /FOR SHARE$/);
});

test('closing creates a versioned database-derived snapshot and changes the state', async () => {
  const calls = [];
  const snapshotRows = [
    { total_code: 'appointment_count', amount_rial: null, record_count: '4', quantity_value: null },
    { total_code: 'patient_payment_amount_rial', amount_rial: '2500000', record_count: '2', quantity_value: null },
    { total_code: 'inventory_outbound_quantity', amount_rial: null, record_count: null, quantity_value: '1.250' },
    { total_code: 'performed_treatment_without_financial_snapshot_count', amount_rial: null, record_count: '0', quantity_value: null },
    { total_code: 'expense_reversal_count', amount_rial: null, record_count: '1', quantity_value: null },
    { total_code: 'expense_reversal_amount_rial', amount_rial: '250000', record_count: '1', quantity_value: null },
  ];
  const client = {
    async query(sql, params) {
      const statement = String(sql);
      calls.push({ statement, params });
      if (statement.includes('SELECT time_zone FROM dr.clinic_instance')) return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      if (statement.includes('INSERT INTO dr.work_days')) return { rowCount: 1, rows: [{ id: DAY }] };
      if (statement.includes('INSERT INTO dr.workday_events')) return { rowCount: 1, rows: [] };
      if (statement.includes('FROM dr.work_days') && statement.includes('FOR UPDATE')) return { rowCount: 1, rows: [{ id: DAY, state: 'open' }] };
      if (statement.includes('MAX(snapshot_version)')) return { rowCount: 1, rows: [{ latest_version: '0' }] };
      if (statement.includes('FROM dr.appointments') && statement.includes('inventory_correction_out_quantity')) {
        return { rowCount: snapshotRows.length, rows: snapshotRows };
      }
      if (statement.includes('INSERT INTO dr.workday_close_totals')) return { rowCount: snapshotRows.length, rows: [] };
      if (statement.includes('UPDATE dr.work_days SET state')) return { rowCount: 1, rows: [] };
      throw new Error('Unexpected SQL: ' + statement);
    },
  };
  const close = fixedRegistry().get('workday.close');
  const result = await close.operation({ client, actor, payload: { dateJalali: '1405-01-01' } });
  assert.equal(result.businessDateJalali, '1405-01-01');
  assert.equal(result.state, 'closed');
  assert.equal(result.snapshotVersion, 1);
  assert.equal(result.totals[1].amountRial, '2500000');
  assert.equal(result.totals[2].quantity, '1.250');
  const snapshotQuery = calls.find((call) => call.statement.includes('FROM dr.appointments') && call.statement.includes('inventory_correction_out_quantity'));
  for (const statusTotal of ['appointment_scheduled_count','appointment_confirmed_count','appointment_arrived_count','appointment_completed_count','appointment_cancelled_count','appointment_no_show_count']) {
    assert.ok(snapshotQuery.statement.includes(statusTotal), statusTotal + ' must be part of the daily snapshot');
  }
  assert.match(snapshotQuery.statement, /dr\.finance_ledger_entries/);
  assert.match(snapshotQuery.statement, /dr\.insurer_settlements/);
  assert.match(snapshotQuery.statement, /dr\.insurer_settlement_date_reconciliations/);
  assert.match(snapshotQuery.statement, /COALESCE\(reconciled\.payment_date_jalali, st\.payment_date_jalali\)/);
  assert.match(snapshotQuery.statement, /unassigned_legacy_insurer_settlement_count/);
  assert.match(snapshotQuery.statement, /performed_treatment_without_financial_snapshot_count/);
  assert.match(snapshotQuery.statement, /dr\.expenses/);
  assert.match(snapshotQuery.statement, /dr\.expense_reversals/);
  assert.match(snapshotQuery.statement, /expense_reversal_count/);
  assert.match(snapshotQuery.statement, /expense_reversal_amount_rial/);
  assert.match(snapshotQuery.statement, /dr\.inventory_movements/);
  const write = calls.find((call) => call.statement.includes('INSERT INTO dr.workday_close_totals'));
  assert.equal(write.params[1], 1);
  assert.match(calls.find((call) => call.statement.includes('UPDATE dr.work_days SET state')).statement, /state = 'closed'/);
});

test('reopening requires a reason and retains the prior snapshot version', async () => {
  const calls = [];
  const client = {
    async query(sql, params) {
      const statement = String(sql);
      calls.push({ statement, params });
      if (statement.includes('SELECT time_zone FROM dr.clinic_instance')) return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      if (statement.includes('FROM dr.work_days') && statement.includes('FOR UPDATE')) return { rowCount: 1, rows: [{ id: DAY, state: 'closed' }] };
      if (statement.includes('MAX(snapshot_version)')) return { rowCount: 1, rows: [{ latest_version: '2' }] };
      if (statement.includes('UPDATE dr.work_days SET state')) return { rowCount: 1, rows: [] };
      if (statement.includes('INSERT INTO dr.workday_events')) return { rowCount: 1, rows: [] };
      throw new Error('Unexpected SQL: ' + statement);
    },
  };
  const reopen = fixedRegistry().get('workday.reopen');
  await assert.rejects(reopen.operation({ client, actor, payload: { dateJalali: '1405-01-01', reason: '  x  ' } }), { code: 'INVALID_WORKDAY_REOPEN_REASON' });
  const result = await reopen.operation({ client, actor, payload: { dateJalali: '1405-01-01', reason: 'اصلاح ثبت دریافت وجه' } });
  assert.equal(result.state, 'open');
  assert.equal(result.snapshotVersion, 2);
  assert.equal(result.reason, 'اصلاح ثبت دریافت وجه');
  const event = calls.find((call) => call.statement.includes('INSERT INTO dr.workday_events'));
  assert.equal(event.params[2], 'reopened');
  assert.equal(event.params[9], 'اصلاح ثبت دریافت وجه');
  assert.equal(event.params[10], 2);
  assert.equal(calls.some((call) => call.statement.includes('DELETE FROM dr.workday_close_totals')), false);
  assert.equal(calls.some((call) => call.statement.includes('INSERT INTO dr.work_days')), false);
});

test('workday handlers reject a caller that bypasses the Manager scope guard', async () => {
  const close = fixedRegistry().get('workday.close');
  await assert.rejects(
    close.operation({ client: { query: async () => { throw new Error('No SQL expected'); } }, actor: { isManager: false }, payload: { dateJalali: '1405-01-01' } }),
    { code: 'MANAGER_REQUIRED', status: 403 },
  );
});

test('workday date guard locks historical business dates and rejects future dates', async () => {
  const { assertCurrentWorkdayOpen } = await import('../src/commands/workdays.mjs');
  const seen = [];
  const client = {
    async query(sql, params) {
      const statement = String(sql);
      if (statement.includes('SELECT time_zone FROM dr.clinic_instance')) {
        return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      }
      if (statement.includes('INSERT INTO dr.work_days')) {
        seen.push(params[1]);
        return { rowCount: 0, rows: [] };
      }
      if (statement.includes('FROM dr.work_days') && statement.includes('FOR SHARE')) {
        return { rowCount: 1, rows: [{ id: DAY, state: 'open' }] };
      }
      throw new Error('Unexpected SQL: ' + statement);
    },
  };
  const result = await assertCurrentWorkdayOpen(client, { clock, dateJalali: '1404-12-29' });
  assert.equal(result.businessDateJalali, '1404-12-29');
  assert.deepEqual(seen, ['1404-12-29']);
  await assert.rejects(
    assertCurrentWorkdayOpen(client, { clock, dateJalali: '1406-01-01' }),
    { code: 'WORKDAY_DATE_IN_FUTURE', status: 409 },
  );
});

test('multiple-date workday locks are acquired in canonical ascending order', async () => {
  const { assertWorkdaysOpen } = await import('../src/commands/workdays.mjs');
  const seen = [];
  const client = {
    async query(sql, params) {
      const statement = String(sql);
      if (statement.includes('SELECT time_zone FROM dr.clinic_instance')) return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      if (statement.includes('INSERT INTO dr.work_days')) { seen.push(params[1]); return { rowCount: 0, rows: [] }; }
      if (statement.includes('FROM dr.work_days') && statement.includes('FOR SHARE')) return { rowCount: 1, rows: [{ id: DAY, state: 'open' }] };
      throw new Error('Unexpected SQL: ' + statement);
    },
  };
  const dates = await assertWorkdaysOpen(client, { clock, datesJalali: ['1405-01-02', '1405-01-01', '1405-01-02'] });
  assert.deepEqual(dates, ['1405-01-01', '1405-01-02']);
  assert.deepEqual(seen, ['1405-01-01', '1405-01-02']);
});


test('future appointment dates are not eagerly materialized or locked as workdays', async () => {
  const { assertWorkdaysOpenOrFuture } = await import('../src/commands/workdays.mjs');
  const calls = [];
  const client = {
    async query(sql, params) {
      const statement = String(sql);
      calls.push({ statement, params });
      if (statement.includes('SELECT time_zone FROM dr.clinic_instance')) {
        return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      }
      throw new Error('Future date must not create/read a workday row: ' + statement);
    },
  };
  const result = await assertWorkdaysOpenOrFuture(client, { clock, datesJalali: ['1405-01-02'] });
  assert.deepEqual(result, ['1405-01-02']);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].statement.includes('SELECT time_zone'), true);
});

test('reopening a date without a workday record does not initialize or mutate it', async () => {
  const calls = [];
  const client = {
    async query(sql) {
      const statement = String(sql);
      calls.push(statement);
      if (statement.includes('SELECT time_zone FROM dr.clinic_instance')) {
        return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      }
      if (statement.includes('FROM dr.work_days') && statement.includes('FOR UPDATE')) {
        return { rowCount: 0, rows: [] };
      }
      throw new Error('Unexpected SQL: ' + statement);
    },
  };
  const reopen = fixedRegistry().get('workday.reopen');
  await assert.rejects(reopen.operation({
    client, actor, payload: { dateJalali: '1405-01-02', reason: 'درخواست اصلاح' },
  }), { code: 'WORKDAY_NOT_CLOSED', status: 409 });
  assert.equal(calls.some((statement) => statement.includes('INSERT INTO dr.work_days')), false);
  assert.equal(calls.some((statement) => statement.includes('INSERT INTO dr.workday_events')), false);
});


test('workday close refuses performed treatments without a financial snapshot', async () => {
  const calls = [];
  const capturedRows = [
    { total_code: 'performed_treatment_without_financial_snapshot_count', amount_rial: null, record_count: '1', quantity_value: null },
  ];
  const client = {
    async query(sql) {
      const statement = String(sql);
      calls.push(statement);
      if (statement.includes('SELECT time_zone FROM dr.clinic_instance')) return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      if (statement.includes('INSERT INTO dr.work_days')) return { rowCount: 1, rows: [{ id: DAY }] };
      if (statement.includes('INSERT INTO dr.workday_events')) return { rowCount: 1, rows: [] };
      if (statement.includes('FROM dr.work_days') && statement.includes('FOR UPDATE')) return { rowCount: 1, rows: [{ id: DAY, state: 'open' }] };
      if (statement.includes('MAX(snapshot_version)')) return { rowCount: 1, rows: [{ latest_version: '0' }] };
      if (statement.includes('WITH insurer_settlement_business_dates')) return { rowCount: 1, rows: capturedRows };
      throw new Error('Unexpected SQL after close completeness gate: ' + statement);
    },
  };
  const close = fixedRegistry().get('workday.close');
  await assert.rejects(close.operation({
    client, actor, payload: { dateJalali: '1405-01-01' },
  }), { code: 'WORKDAY_UNPOSTED_TREATMENTS', status: 409 });
  assert.equal(calls.some((statement) => statement.includes('INSERT INTO dr.workday_close_totals')), false);
  assert.equal(calls.some((statement) => statement.includes("SET state = 'closed'")), false);
});
