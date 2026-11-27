import test from 'node:test';
import assert from 'node:assert/strict';
import { registerPayrollStatementQuery } from '../src/queries/payroll-statements.mjs';

test('payroll employee view uses a single canonical permission and assigned-staff scope', async () => {
  const registry = new Map();
  registerPayrollStatementQuery(registry);
  const entry = registry.get('payroll.employee.view');
  assert.ok(entry);
  assert.equal(entry.permissionId, 'payroll.employee.view');
  assert.equal(await entry.assertScope({ actor: { isManager: true } }), true);
  assert.equal(await entry.assertScope({ client: { query: async () => ({ rows: [{ allowed: true }] }) }, actor: { userId: '11111111-1111-4111-8111-111111111111', isManager: false } }), true);
  assert.equal(await entry.assertScope({ client: { query: async () => ({ rows: [{ allowed: false }] }) }, actor: { userId: '11111111-1111-4111-8111-111111111111', isManager: false } }), false);
  const canonical = registry.get('payroll.employee.view');
  assert.ok(canonical);
  assert.equal(canonical.permissionId, 'payroll.employee.view');
  assert.equal(await canonical.assertScope({ client: { query: async () => ({ rows: [{ allowed: true }] }) }, actor: { userId: '11111111-1111-4111-8111-111111111111', isManager: false } }), true);
});

test('payroll statement query rejects invalid period and staff filters before SQL', async () => {
  const registry = new Map();
  registerPayrollStatementQuery(registry);
  const entry = registry.get('payroll.employee.view');
  const client = { query: async () => { throw new Error('unexpected SQL'); } };
  await assert.rejects(entry.query({ client, actor: { isManager: true }, criteria: { periodKey: '1405-13' }, page: { cursor: null, limit: 20 } }),
    (error) => error.code === 'INVALID_PAYROLL_PERIOD_KEY');
  await assert.rejects(entry.query({ client, actor: { isManager: true }, criteria: { staffId: 'bad' }, page: { cursor: null, limit: 20 } }),
    (error) => error.code === 'INVALID_PAYROLL_STAFF_ID');
});

test('payroll statement SQL applies explicit staff scope even when no staff filter is supplied', async () => {
  const entry = registerPayrollStatementQuery(new Map()).get('payroll.employee.view');
  let sql;
  let params;
  const client = { query: async (statement, values) => {
    sql = String(statement); params = values;
    return { rows: [] };
  } };
  await entry.query({
    client, actor: { userId: '11111111-1111-4111-8111-111111111111', isManager: false },
    criteria: {}, page: { cursor: null, limit: 20 },
  });
  assert.match(sql, /user_staff_scope_grants/);
  assert.deepEqual(params.slice(0, 4), [null, null, false, '11111111-1111-4111-8111-111111111111']);
});
