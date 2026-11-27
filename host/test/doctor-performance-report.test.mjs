import test from 'node:test';
import assert from 'node:assert/strict';
import { registerDoctorPerformanceReportQuery } from '../src/queries/doctor-performance-report.mjs';

test('doctor performance report uses its one canonical permission and doctor-scope check', async () => {
  const registry = new Map();
  registerDoctorPerformanceReportQuery(registry);
  const entry = registry.get('report.doctor_performance.view');
  assert.ok(entry);
  assert.equal(entry.permissionId, 'report.doctor_performance.view');
  assert.equal(await entry.assertScope({ actor: { isManager: true } }), true);
  assert.equal(await entry.assertScope({ client: { query: async () => ({ rows: [{ allowed: true }] }) }, actor: { userId: '11111111-1111-4111-8111-111111111111', isManager: false }, criteria: { startDateJalali: '1405-01-01', endDateJalali: '1405-01-02', doctorStaffId: '22222222-2222-4222-8222-222222222222' } }), true);
  assert.equal(await entry.assertScope({ client: { query: async () => ({ rows: [{ allowed: false }] }) }, actor: { userId: '11111111-1111-4111-8111-111111111111', isManager: false }, criteria: { startDateJalali: '1405-01-01', endDateJalali: '1405-01-02', doctorStaffId: '22222222-2222-4222-8222-222222222222' } }), false);
});

test('doctor report rejects reversed Jalali date range before database access', async () => {
  const registry = new Map();
  registerDoctorPerformanceReportQuery(registry);
  await assert.rejects(registry.get('report.doctor_performance.view').query({
    client: { query: async () => { throw new Error('unexpected database access'); } },
    criteria: { startDateJalali: '1405-02-01', endDateJalali: '1405-01-01' },
    page: { cursor: null, limit: 20 },
  }), (error) => error.code === 'DOCTOR_REPORT_RANGE_MUST_BE_WITHIN_367_DAYS');
});

test('doctor report validates optional doctor filter', async () => {
  const registry = new Map();
  registerDoctorPerformanceReportQuery(registry);
  await assert.rejects(registry.get('report.doctor_performance.view').query({
    client: { query: async () => { throw new Error('unexpected database access'); } },
    criteria: { startDateJalali: '1405-01-01', endDateJalali: '1405-01-02', doctorStaffId: 'bad' },
    page: { cursor: null, limit: 20 },
  }), (error) => error.code === 'INVALID_DOCTOR_STAFF_ID');
});

test('doctor performance report SQL filters both aggregate and detail projections to doctor scope', async () => {
  const entry = registerDoctorPerformanceReportQuery(new Map()).get('report.doctor_performance.view');
  const calls = [];
  const client = { query: async (sql, params) => {
    calls.push({ sql: String(sql), params });
    if (calls.length === 1) return { rows: [{ treatment_count: '0', patient_charged: '0', patient_received: '0', insurer_charged: '0', insurer_received: '0', service_breakdown: [] }] };
    return { rows: [] };
  } };
  await entry.query({
    client,
    actor: { userId: '11111111-1111-4111-8111-111111111111', isManager: false },
    criteria: { startDateJalali: '1405-01-01', endDateJalali: '1405-01-02' },
    page: { cursor: null, limit: 20 },
  });
  assert.equal(calls.length, 2);
  for (const call of calls) assert.match(call.sql, /user_doctor_scope_grants/);
  assert.deepEqual(calls[0].params.slice(3), [false, '11111111-1111-4111-8111-111111111111']);
});
