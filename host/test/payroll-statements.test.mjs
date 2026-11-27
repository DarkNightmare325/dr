import test from 'node:test';
import assert from 'node:assert/strict';
import { registerPayrollStatementQuery } from '../src/queries/payroll-statements.mjs';

test('payroll statement query is manager-only and returns a registered query', async () => {
  const registry = new Map();
  registerPayrollStatementQuery(registry);
  const entry = registry.get('payroll.statement.view');
  assert.ok(entry);
  assert.equal(entry.permissionId, 'payroll.statement.view');
  assert.equal(await entry.assertScope({ actor: { isManager: true } }), true);
  assert.equal(await entry.assertScope({ actor: { isManager: false } }), false);
});

test('payroll statement query rejects invalid period and staff filters before SQL', async () => {
  const registry = new Map();
  registerPayrollStatementQuery(registry);
  const entry = registry.get('payroll.statement.view');
  const client = { query: async () => { throw new Error('unexpected SQL'); } };
  await assert.rejects(entry.query({ client, criteria: { periodKey: '1405-13' }, page: { cursor: null, limit: 20 } }),
    (error) => error.code === 'INVALID_PAYROLL_PERIOD_KEY');
  await assert.rejects(entry.query({ client, criteria: { staffId: 'bad' }, page: { cursor: null, limit: 20 } }),
    (error) => error.code === 'INVALID_PAYROLL_STAFF_ID');
});
