import test from 'node:test';
import assert from 'node:assert/strict';
import { registerWorkdayDateQuery } from '../src/queries/workdays.mjs';

const NOW = new Date('2026-03-21T06:00:00.000Z');
const clock = () => new Date(NOW);
const registry = () => registerWorkdayDateQuery(new Map(), { clock });
const previewRows = [
  { total_code: 'appointment_count', amount_rial: null, record_count: '4', quantity_value: null },
  { total_code: 'unassigned_legacy_insurer_settlement_count', amount_rial: null, record_count: '2', quantity_value: null },
  { total_code: 'performed_treatment_without_financial_snapshot_count', amount_rial: null, record_count: '1', quantity_value: null },
];

function previewClient({ dayRows = [], closed = false, calls = [] } = {}) {
  return {
    query: async (sql, params) => {
      const statement = String(sql);
      calls.push({ statement, params });
      if (statement.includes('SELECT time_zone FROM dr.clinic_instance')) {
        return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      }
      if (statement.includes('FROM dr.work_days')) return { rowCount: dayRows.length, rows: dayRows };
      if (statement.includes('FROM dr.workday_close_totals') && statement.includes('MAX(snapshot_version)')) {
        return { rowCount: 1, rows: [{ latest_version: closed ? 1 : 0 }] };
      }
      if (statement.includes('FROM dr.workday_close_totals') && statement.includes('snapshot_version =')) {
        return { rowCount: 1, rows: [{ total_code: 'patient_payment_amount_rial', amount_rial: '2500000', record_count: '2', quantity_value: null }] };
      }
      if (statement.includes('FROM dr.workday_events')) return { rowCount: 1, rows: [] };
      if (statement.includes('WITH insurer_settlement_business_dates')) return { rowCount: previewRows.length, rows: previewRows };
      throw new Error('Unexpected SQL: ' + statement);
    },
  };
}

test('workday date query is fixed Manager-only and non-assignable', async () => {
  const query = registry().get('workday.date.view');
  assert.equal(query.permissionId, 'workday.date.view');
  assert.equal(await query.assertScope({ actor: { isManager: true } }), true);
  assert.equal(await query.assertScope({ actor: { isManager: false } }), false);
});

test('missing selected historical workday is read-only and returns live preview totals', async () => {
  const calls = [];
  const result = await registry().get('workday.date.view').query({
    criteria: { dateJalali: '1404-12-29' },
    client: previewClient({ calls }),
  });
  assert.equal(result.businessDateJalali, '1404-12-29');
  assert.equal(result.isCurrentDate, false);
  assert.equal(result.state, 'not_started');
  assert.deepEqual(result.totals, []);
  assert.equal(result.previewTotals.length, 3);
  assert.equal(result.previewTotals[1].recordCount, '2');
  const snapshotQuery = calls.find((call) => call.statement.includes('WITH insurer_settlement_business_dates'));
  assert.equal(snapshotQuery.params[0], '1404-12-29');
  assert.equal(snapshotQuery.params[1], '2026-03-20');
  assert.equal(calls.some((call) => /INSERT|UPDATE|DELETE/i.test(call.statement)), false);
});

test('current date is used when no selected date is supplied', async () => {
  const calls = [];
  const result = await registry().get('workday.date.view').query({
    criteria: {},
    client: previewClient({ calls }),
  });
  assert.equal(result.businessDateJalali, '1405-01-01');
  assert.equal(result.state, 'not_started');
  assert.equal(result.isCurrentDate, true);
  assert.equal(result.previewTotals.length, 3);
  assert.equal(calls.find((call) => call.statement.includes('WITH insurer_settlement_business_dates')).params[0], '1405-01-01');
});

test('future dates and unknown criteria are rejected before workday reads', async () => {
  const query = registry().get('workday.date.view');
  let reads = 0;
  const client = {
    query: async (sql) => {
      if (String(sql).includes('SELECT time_zone FROM dr.clinic_instance')) {
        return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      }
      reads += 1;
      throw new Error('Workday data must not be read.');
    },
  };
  await assert.rejects(query.query({ client, criteria: { dateJalali: '1406-01-01' } }),
    { code: 'WORKDAY_DATE_IN_FUTURE', status: 409 });
  await assert.rejects(query.query({ client, criteria: { dateJalali: '1405-01-01', userId: 'ignored' } }),
    { code: 'INVALID_WORKDAY_QUERY' });
  assert.equal(reads, 0);
});

test('selected open workday returns both the latest snapshot and live preview', async () => {
  const client = previewClient({
    closed: true,
    dayRows: [{
      id: '22222222-2222-4222-8222-222222222222',
      business_date_jalali: '1405-01-01', state: 'open',
      opened_local_time: '09:30:00', closed_local_time: null,
      closed_by_label_snapshot: null, was_reopened: true, reopen_reason: 'اصلاح دریافت',
    }],
  });
  const result = await registry().get('workday.date.view').query({
    criteria: { dateJalali: '1405-01-01' }, client,
  });
  assert.equal(result.state, 'open');
  assert.equal(result.latestSnapshotVersion, 1);
  assert.equal(result.totals[0].amountRial, '2500000');
  assert.equal(result.previewTotals.length, 3);
  assert.equal(result.reopenReason, 'اصلاح دریافت');
});

test('selected closed workday exposes only latest typed snapshot and bounded event history', async () => {
  const calls = [];
  const result = await registry().get('workday.date.view').query({
    criteria: { dateJalali: '1405-01-01' },
    client: {
      query: async (sql, params) => {
        const statement = String(sql);
        calls.push({ statement, params });
        if (statement.includes('SELECT time_zone FROM dr.clinic_instance')) return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
        if (statement.includes('FROM dr.work_days')) return { rowCount: 1, rows: [{
          id: '22222222-2222-4222-8222-222222222222',
          business_date_jalali: '1405-01-01', state: 'closed',
          opened_local_time: '09:30:00', closed_local_time: '18:15:00',
          closed_by_label_snapshot: 'مدیر', was_reopened: false, reopen_reason: null,
        }] };
        if (statement.includes('MAX(snapshot_version)')) return { rowCount: 1, rows: [{ latest_version: 3 }] };
        if (statement.includes('FROM dr.workday_close_totals')) return { rowCount: 2, rows: [
          { total_code: 'patient_payment_amount_rial', amount_rial: '2500000', record_count: '2', quantity_value: null },
          { total_code: 'inventory_outbound_quantity', amount_rial: null, record_count: null, quantity_value: '1.250' },
        ] };
        if (statement.includes('FROM dr.workday_events')) return { rowCount: 1, rows: [{
          event_kind: 'closed', previous_state: 'open', new_state: 'closed',
          actor_label_snapshot: 'مدیر', business_date_jalali: '1405-01-01',
          local_time: '18:15:00', reason: null, snapshot_version: 3,
        }] };
        throw new Error('Unexpected SQL: ' + statement);
      },
    },
  });
  assert.equal(result.state, 'closed');
  assert.equal(result.latestSnapshotVersion, 3);
  assert.equal(result.previewTotals.length, 0);
  assert.equal(result.totals[0].amountRial, '2500000');
  assert.equal(result.totals[1].quantity, '1.250');
  assert.equal(result.events[0].kind, 'closed');
  assert.ok(calls.some((call) => call.statement.includes('LIMIT 20')));
});
