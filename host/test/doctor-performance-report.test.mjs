import test from 'node:test';
import assert from 'node:assert/strict';
import { registerDoctorPerformanceReportQuery } from '../src/queries/doctor-performance-report.mjs';

test('doctor performance report is registered under both canonical and legacy permission IDs', async () => {
  const registry = new Map();
  registerDoctorPerformanceReportQuery(registry);
  const entry = registry.get('report.doctor.performance.view');
  assert.ok(entry);
  assert.equal(entry.permissionId, 'report.doctor.performance.view');
  assert.equal(await entry.assertScope({ actor: { isManager: true } }), true);
  assert.equal(await entry.assertScope({ actor: { isManager: false } }), true);
  const canonical = registry.get('report.doctor_performance.view');
  assert.ok(canonical);
  assert.equal(canonical.permissionId, 'report.doctor_performance.view');
  assert.equal(await canonical.assertScope({ actor: { isManager: false } }), true);
});

test('doctor report rejects reversed Jalali date range before database access', async () => {
  const registry = new Map();
  registerDoctorPerformanceReportQuery(registry);
  await assert.rejects(registry.get('report.doctor.performance.view').query({
    client: { query: async () => { throw new Error('unexpected database access'); } },
    criteria: { startDateJalali: '1405-02-01', endDateJalali: '1405-01-01' },
    page: { cursor: null, limit: 20 },
  }), (error) => error.code === 'DOCTOR_REPORT_RANGE_MUST_BE_WITHIN_367_DAYS');
});

test('doctor report validates optional doctor filter', async () => {
  const registry = new Map();
  registerDoctorPerformanceReportQuery(registry);
  await assert.rejects(registry.get('report.doctor.performance.view').query({
    client: { query: async () => { throw new Error('unexpected database access'); } },
    criteria: { startDateJalali: '1405-01-01', endDateJalali: '1405-01-02', doctorStaffId: 'bad' },
    page: { cursor: null, limit: 20 },
  }), (error) => error.code === 'INVALID_DOCTOR_STAFF_ID');
});
