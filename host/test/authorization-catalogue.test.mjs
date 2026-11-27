import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createCoreCommandRegistry } from '../src/commands/registry.mjs';
import { createCoreQueryRegistry } from '../src/queries/user-directory.mjs';

const matrixUrl = new URL('../../docs/architecture/postgresql-rewrite/42-canonical-host-query-command-access-matrix-v0.1.md', import.meta.url);

test('retired permission aliases are explicitly non-assignable after canonical remapping', async () => {
  const migrationUrl = new URL('../migrations/0058_retire_legacy_permission_aliases.sql', import.meta.url);
  const migration = await readFile(migrationUrl, 'utf8');
  assert.match(migration, /SET assignable = FALSE/);
  for (const id of [
    'insurance.referral.directory.view',
    'report.doctor.performance.view',
    'staff.directory.manage',
    'payroll.statement.view',
    'payroll.payment.record',
    'payroll.compensation.manage',
    'payroll.adjustment.manage',
    'staff.shift.manage',
    'staff.shift.correct',
    'payroll.doctor.commission.view',
    'payroll.doctor.commission.manage',
    'payroll.doctor.commission.pay',
  ]) assert.ok(migration.includes("'" + id + "'"), 'legacy alias must be retired: ' + id);
});

test('canonical access matrix has 178 ordered, unique operation IDs with exact permission mapping', async () => {
  const source = await readFile(matrixUrl, 'utf8');
  const rows = source.split('\n').filter((line) => line.startsWith('|'))
    .map((line) => line.split('|').map((cell) => cell.trim()))
    .filter((cells) => /^\d+$/.test(cells[1] || ''))
    .map((cells) => ({
      ordinal: Number(cells[1]),
      operationId: (cells[2] || '').replaceAll('`', ''),
      permissionId: (cells[4] || '').replaceAll('`', ''),
    }));

  assert.equal(rows.length, 178, 'matrix count must match the live authorization checklist');
  assert.deepEqual(rows.map((row) => row.ordinal), Array.from({ length: 178 }, (_, index) => index + 1));
  assert.equal(new Set(rows.map((row) => row.operationId)).size, rows.length, 'operation IDs must be unique');
  for (const row of rows) {
    assert.equal(row.operationId, row.permissionId, 'each operation maps to exactly its own permission');
  }

  const canonicalIds = new Set(rows.map((row) => row.operationId));
  const commands = createCoreCommandRegistry();
  const queries = createCoreQueryRegistry();
  for (const [operationId, definition] of commands) {
    assert.ok(canonicalIds.has(operationId), 'command must exist in the canonical matrix: ' + operationId);
    assert.equal(definition.permissionId, operationId);
    assert.equal(typeof definition.assertScope, 'function');
    assert.equal(typeof definition.operation, 'function');
  }
  for (const [operationId, definition] of queries) {
    assert.ok(canonicalIds.has(operationId), 'query must exist in the canonical matrix: ' + operationId);
    assert.equal(definition.permissionId, operationId);
    assert.equal(typeof definition.assertScope, 'function');
    assert.equal(typeof definition.query, 'function');
  }
});

test('HR profile-write grants remain non-assignable until per-staff resource scopes exist', async () => {
  const migrationUrl = new URL('../migrations/0059_hr_profile_writes_manager_only.sql', import.meta.url);
  const migration = await readFile(migrationUrl, 'utf8');
  assert.match(migration, /SET assignable = FALSE/);
  for (const id of ['staff.profile.create', 'staff.profile.edit', 'staff.profile.deactivate']) {
    assert.ok(migration.includes("'" + id + "'"), 'HR write permission must remain Manager-only: ' + id);
  }
});
