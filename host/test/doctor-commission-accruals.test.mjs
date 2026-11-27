import test from 'node:test';
import assert from 'node:assert/strict';
import { registerDoctorCommissionAccrualCommand } from '../src/commands/doctor-commission-accruals.mjs';

const doctorId = '22222222-2222-4222-8222-222222222222';
function setup() {
  const registry = new Map();
  registerDoctorCommissionAccrualCommand(registry);
  return registry.get('payroll.doctor.commission.accrual.generate');
}
const candidates = [
  { doctor_staff_id: doctorId, bucket_code: 'free', period_key: '1405-02', basis_amount_rial: '100000', applied_rate: '10.00', rate_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', treatment_id: '11111111-1111-4111-8111-111111111111', source_ref: 'full-discount', payout_cadence: 'monthly' },
  { doctor_staff_id: doctorId, bucket_code: 'franchise', period_key: '1405-02', basis_amount_rial: '85000', applied_rate: '20.00', rate_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', treatment_id: '22222222-2222-4222-8222-222222222222', source_ref: 'patient-share', payout_cadence: 'monthly' },
  { doctor_staff_id: doctorId, bucket_code: 'insurance', period_key: '1405-02', basis_amount_rial: '50000', applied_rate: '15.75', rate_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', treatment_id: '33333333-3333-4333-8333-333333333333', source_ref: 'settlement:44444444-4444-4444-8444-444444444444', payout_cadence: 'quarterly' },
];

test('commission accrual generation uses its exact permission and row scope', async () => {
  const command = setup();
  assert.equal(command.permissionId, 'payroll.doctor.commission.accrual.generate');
  assert.equal(await command.assertScope({ actor: { isManager: true } }), true);
  assert.equal(await command.assertScope({ actor: { isManager: false } }), true);
});

test('commission accrual generation validates period before database access', async () => {
  const command = setup();
  const client = { query: async () => { throw new Error('unexpected SQL'); } };
  await assert.rejects(command.operation({ client, actor: { isManager: true }, payload: { periodKey: '1405-13' } }),
    (error) => error.code === 'INVALID_COMMISSION_ACCRUAL_PERIOD');
});

test('commission accruals are calculated independently per bucket with exact Rial rounding', async () => {
  const command = setup();
  const inserts = [];
  let candidateSql = '';
  const client = { query: async (sql, params) => {
    if (sql.includes('pg_advisory_xact_lock')) return { rowCount: 1, rows: [] };
    if (sql.includes('WITH candidates AS')) { candidateSql = sql; return { rowCount: candidates.length, rows: candidates }; }
    if (sql.includes('INSERT INTO dr.doctor_commission_accruals')) { inserts.push(params); return { rowCount: 1, rows: [] }; }
    throw new Error('unexpected SQL');
  } };
  const result = await command.operation({ client, actor: { isManager: true }, payload: { periodKey: '1405-02' } });
  assert.equal(result.candidateCount, 3);
  assert.match(candidateSql, /insurer_settlement_date_reconciliations/);
  assert.equal(result.insertedCount, 3);
  assert.equal(result.alreadyGeneratedCount, 0);
  assert.deepEqual(result.totalsRial, { free: '10000', franchise: '17000', insurance: '7875' });
  assert.equal(inserts[0][2], 'free');
  assert.equal(inserts[1][2], 'franchise');
  assert.equal(inserts[2][2], 'insurance');
  assert.match(inserts[2][7], /settlement:/);
  assert.equal(inserts[2][8], 'quarterly');
});

test('commission accrual generation is idempotent when source rows already exist', async () => {
  const command = setup();
  const client = { query: async (sql) => sql.includes('WITH candidates AS')
    ? { rowCount: candidates.length, rows: candidates }
    : { rowCount: 0, rows: [] } };
  const result = await command.operation({ client, actor: { isManager: true }, payload: { periodKey: '1405-02' } });
  assert.equal(result.insertedCount, 0);
  assert.equal(result.alreadyGeneratedCount, 3);
  assert.deepEqual(result.totalsRial, { free: '0', franchise: '0', insurance: '0' });
});

test('commission accrual generation rejects malformed persisted rates', async () => {
  const command = setup();
  const invalid = [{ ...candidates[0], applied_rate: '100.001' }];
  const client = { query: async (sql) => sql.includes('WITH candidates AS')
    ? { rowCount: 1, rows: invalid } : { rowCount: 1, rows: [] } };
  await assert.rejects(command.operation({ client, actor: { isManager: true }, payload: { periodKey: '1405-02' } }),
    (error) => error.code === 'INVALID_STORED_COMMISSION_RATE');
});

test('ordinary user accrual generation is restricted to assigned doctors before candidate aggregation', async () => {
  const command = setup();
  const calls = [];
  const client = { query: async (sql, params = []) => {
    const query = String(sql);
    calls.push({ query, params });
    if (query.includes('FROM dr.user_doctor_scope_grants')) {
      return { rowCount: 1, rows: [{ doctor_staff_id: doctorId }] };
    }
    if (query.includes('pg_advisory_xact_lock')) return { rowCount: 1, rows: [] };
    if (query.includes('WITH candidates AS')) return { rowCount: candidates.length, rows: candidates };
    if (query.includes('INSERT INTO dr.doctor_commission_accruals')) return { rowCount: 1, rows: [] };
    throw new Error('Unexpected SQL: ' + query);
  } };
  const result = await command.operation({
    client,
    actor: { userId: '11111111-1111-4111-8111-111111111111', isManager: false },
    payload: { periodKey: '1405-02' },
  });
  const candidateCall = calls.find((call) => call.query.includes('WITH candidates AS'));
  assert.ok(candidateCall.query.includes('t.doctor_staff_id = ANY($2::uuid[])'));
  assert.deepEqual(candidateCall.params, ['1405-02', [doctorId]]);
  assert.equal(result.candidateCount, 3);
});

test('ordinary user without an assigned doctor cannot generate clinic-wide accruals', async () => {
  const command = setup();
  const calls = [];
  const client = { query: async (sql) => {
    calls.push(String(sql));
    if (String(sql).includes('FROM dr.user_doctor_scope_grants')) return { rowCount: 0, rows: [] };
    throw new Error('No candidate or write SQL should run');
  } };
  await assert.rejects(command.operation({
    client,
    actor: { userId: '11111111-1111-4111-8111-111111111111', isManager: false },
    payload: { periodKey: '1405-02' },
  }), { code: 'RESOURCE_SCOPE_DENIED', status: 403 });
  assert.equal(calls.some((sql) => sql.includes('WITH candidates AS')), false);
});
