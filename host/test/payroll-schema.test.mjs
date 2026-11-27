import test from 'node:test';
import assert from 'node:assert/strict';

test('payroll schema migration uses append-only history and Rial integer amounts', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { dirname, resolve } = await import('node:path');
  const here = dirname(fileURLToPath(import.meta.url));
  const sql = await readFile(resolve(here, '../migrations/0039_staff_payroll_foundation.sql'), 'utf8');
  assert.match(sql, /amount_rial BIGINT/);
  assert.match(sql, /CREATE TABLE dr\.payroll_statements/);
  assert.match(sql, /CREATE TRIGGER payroll_statements_append_only/);
  assert.match(sql, /CREATE TRIGGER payroll_adjustments_append_only/);
  assert.match(sql, /GRANT INSERT, UPDATE \(status, issued_by_user_id, issued_at_utc\) ON TABLE dr\.payroll_periods/);
  assert.doesNotMatch(sql, /amount_rial NUMERIC|amount_rial DOUBLE PRECISION|amount_rial REAL/);
  const commissions = await readFile(resolve(here, '../migrations/0040_doctor_commission_ledger.sql'), 'utf8');
  assert.match(commissions, /CREATE TABLE dr\\.doctor_commission_accruals/);
  assert.match(commissions, /CREATE TABLE dr\\.doctor_commission_payment_allocations/);
  assert.match(commissions, /COMMISSION_HISTORY_IS_APPEND_ONLY/);
});
