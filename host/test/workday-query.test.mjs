import test from 'node:test';
import assert from 'node:assert/strict';
import { registerWorkdayCurrentQuery } from '../src/queries/workdays.mjs';

const NOW = new Date('2026-03-21T06:00:00.000Z');
const clock = () => new Date(NOW);
const registry = () => registerWorkdayCurrentQuery(new Map(), { clock });

test('workday status is Manager-only and has a dedicated non-assignable permission', async () => {
  const query = registry().get('workday.current.view');
  assert.equal(query.permissionId, 'workday.current.view');
  assert.equal(await query.assertScope({ actor: { isManager: true } }), true);
  assert.equal(await query.assertScope({ actor: { isManager: false } }), false);
});

test('missing current workday is read-only and reports not_started', async () => {
  const calls = [];
  const result = await registry().get('workday.current.view').query({
    client: { query: async (sql, params) => {
      calls.push({ sql: String(sql), params });
      if (String(sql).includes('SELECT time_zone FROM dr.clinic_instance')) {
        return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      }
      if (String(sql).includes('FROM dr.work_days')) return { rowCount: 0, rows: [] };
      throw new Error('Unexpected SQL: ' + sql);
    } },
  });
  assert.equal(result.businessDateJalali, '1405-01-01');
  assert.equal(result.state, 'not_started');
  assert.deepEqual(result.totals, []);
  assert.equal(calls.some((call) => /INSERT|UPDATE|DELETE/i.test(call.sql)), false);
});

test('current workday exposes only latest typed snapshot and bounded event history', async () => {
  const calls = [];
  const result = await registry().get('workday.current.view').query({
    client: { query: async (sql, params) => {
      const statement = String(sql);
      calls.push({ statement, params });
      if (statement.includes('SELECT time_zone FROM dr.clinic_instance')) {
        return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      }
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
    } },
  });
  assert.equal(result.state, 'closed');
  assert.equal(result.latestSnapshotVersion, 3);
  assert.equal(result.totals[0].amountRial, '2500000');
  assert.equal(result.totals[1].quantity, '1.250');
  assert.equal(result.events[0].kind, 'closed');
  assert.ok(calls.some((call) => call.statement.includes('LIMIT 20')));
});
