import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createCoreCommandRegistry } from '../src/commands/registry.mjs';
import { createCoreQueryRegistry } from '../src/queries/user-directory.mjs';

const matrixUrl = new URL('../../docs/architecture/postgresql-rewrite/42-canonical-host-query-command-access-matrix-v0.1.md', import.meta.url);

test('retired permission aliases are explicitly non-assignable after canonical remapping', async () => {
  const migrationUrl = new URL('../migrations/0058_retire_legacy_permission_aliases.sql', import.meta.url);
  const migration = (await readFile(migrationUrl, 'utf8')).replace(/\r\n/g, '\n');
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

test('canonical access matrix has 182 ordered, unique operation IDs with exact permission mapping', async () => {
  const source = await readFile(matrixUrl, 'utf8');
  const rows = source.split('\n').filter((line) => line.startsWith('|'))
    .map((line) => line.split('|').map((cell) => cell.trim()))
    .filter((cells) => /^\d+$/.test(cells[1] || ''))
    .map((cells) => ({
      ordinal: Number(cells[1]),
      operationId: (cells[2] || '').replaceAll('`', ''),
      permissionId: (cells[4] || '').replaceAll('`', ''),
    }));

  assert.equal(rows.length, 182, 'matrix count must match the live authorization checklist');
  assert.deepEqual(rows.map((row) => row.ordinal), Array.from({ length: 182 }, (_, index) => index + 1));
  assert.equal(new Set(rows.map((row) => row.operationId)).size, rows.length, 'operation IDs must be unique');
  for (const row of rows) {
    assert.equal(row.operationId, row.permissionId, 'each operation maps to exactly its own permission');
  }

  const canonicalIds = new Set(rows.map((row) => row.operationId));
  const commands = createCoreCommandRegistry();
  const queries = createCoreQueryRegistry();
  assert.equal(commands.get('appointment.schedule_policy.update')?.permissionId, 'appointment.schedule_policy.update');
  assert.equal(queries.get('workday.date.view')?.permissionId, 'workday.date.view');
  assert.equal(await queries.get('workday.date.view')?.assertScope({ actor: { isManager: false } }), false);
  assert.equal(commands.get('workday.close')?.permissionId, 'workday.close');
  assert.equal(await commands.get('workday.close')?.assertScope({ actor: { isManager: false } }), false);
  assert.equal(await commands.get('workday.close')?.assertScope({ actor: { isManager: true } }), true);
  assert.equal(commands.get('workday.reopen')?.permissionId, 'workday.reopen');
  assert.equal(await commands.get('workday.reopen')?.assertScope({ actor: { isManager: false } }), false);
  assert.equal(typeof commands.get('appointment.schedule_policy.update')?.assertScope, 'function');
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

test('patient form option settings are Manager-only and the read projection is registered', async () => {
  const commands = createCoreCommandRegistry();
  const queries = createCoreQueryRegistry();
  for (const id of ['clinic.options.add', 'clinic.options.edit']) {
    const entry = commands.get(id);
    assert.equal(entry?.permissionId, id);
    assert.equal(await entry.assertScope({ actor: { isManager: true } }), true);
    assert.equal(await entry.assertScope({ actor: { isManager: false } }), false);
  }
  assert.equal(queries.get('patient.form_options.view')?.permissionId, 'patient.form_options.view');
  const migration = (await readFile(new URL('../migrations/0070_patient_profile_form_options.sql', import.meta.url), 'utf8'))
    .replace(/\r\n/g, '\n');
  assert.match(migration, /'patient\.form_options\.view'[\s\S]*TRUE/);
  assert.match(migration, /WHERE permission_id IN \('clinic\.options\.add', 'clinic\.options\.edit'\)/);
  assert.match(migration, /CREATE TABLE dr\.patient_profile_options/);
  assert.match(migration, /GENERATED ALWAYS AS \(lower\(option_value\)\) STORED/);
  assert.match(migration, /GRANT SELECT ON TABLE dr\.patient_profile_options TO dr_host_runtime/);
  assert.match(migration, /GRANT UPDATE \(option_value, sort_order, is_active, updated_at_utc\)/);
  assert.doesNotMatch(migration, /GRANT DELETE|GRANT ALL PRIVILEGES ON TABLE dr\.patient_profile_options TO dr_host_runtime/);
});

test('HR profile-write grants remain non-assignable until per-staff resource scopes exist', async () => {
  const migrationUrl = new URL('../migrations/0059_hr_profile_writes_manager_only.sql', import.meta.url);
  const migration = (await readFile(migrationUrl, 'utf8')).replace(/\r\n/g, '\n');
  assert.match(migration, /SET assignable = FALSE/);
  for (const id of ['staff.profile.create', 'staff.profile.edit', 'staff.profile.deactivate']) {
    assert.ok(migration.includes("'" + id + "'"), 'HR write permission must remain Manager-only: ' + id);
  }
});

test('staff row-scope migration creates an immutable, versioned staff-grant relation', async () => {
  const migrationUrl = new URL('../migrations/0060_user_staff_resource_scopes.sql', import.meta.url);
  const migration = (await readFile(migrationUrl, 'utf8')).replace(/\r\n/g, '\n');
  assert.match(migration, /CREATE TABLE dr\.user_staff_scope_grants/);
  assert.match(migration, /REFERENCES dr\.staff_members\(id\)/);
  assert.match(migration, /dr\.validate_user_resource_scope_grant/);
  assert.match(migration, /dr\.prevent_user_resource_scope_update/);
  assert.match(migration, /dr\.bump_user_resource_scope_version/);
  assert.match(migration, /GRANT SELECT, INSERT, DELETE/);
});

test('staff edit/deactivate permissions are reopened only after staff row scopes exist', async () => {
  const migrationUrl = new URL('../migrations/0061_enable_scoped_staff_profile_writes.sql', import.meta.url);
  const migration = (await readFile(migrationUrl, 'utf8')).replace(/\r\n/g, '\n');
  assert.match(migration, /assignable = TRUE/);
  assert.match(migration, /staff\.profile\.edit/);
  assert.match(migration, /staff\.profile\.deactivate/);
  assert.match(migration, /staff\.profile\.create/);
  assert.match(migration, /assignable = FALSE/);
});

test('clinic-wide payroll period operations are present but non-assignable', async () => {
  const migrationUrl = new URL('../migrations/0062_payroll_period_operations_manager_only.sql', import.meta.url);
  const migration = (await readFile(migrationUrl, 'utf8')).replace(/\r\n/g, '\n');
  assert.match(migration, /payroll\.period\.create/);
  assert.match(migration, /payroll\.period\.manage/);
  assert.match(migration, /assignable = FALSE/);
});

test('inventory migration creates append-only movements and separates quantity projection privileges', async () => {
  const migrationUrl = new URL('../migrations/0063_inventory_ledger_and_balance_projection.sql', import.meta.url);
  const migration = (await readFile(migrationUrl, 'utf8')).replace(/\r\n/g, '\n');
  assert.match(migration, /CREATE TABLE dr\.inventory_items/);
  assert.match(migration, /CREATE TABLE dr\.inventory_movements/);
  assert.match(migration, /CREATE TABLE dr\.inventory_balance_projections/);
  assert.match(migration, /CREATE TRIGGER inventory_movements_append_only/);
  assert.match(migration, /current_quantity >= 0/);
  assert.match(migration, /GRANT UPDATE \([\s\S]*current_quantity, source_movement_version, updated_at_utc/);
  assert.match(migration, /source_idempotency_key UUID NOT NULL UNIQUE/);
});

test('inventory operations are independently registered in their dedicated command/query families', () => {
  const commands = createCoreCommandRegistry();
  const queries = createCoreQueryRegistry();
  for (const id of [
    'inventory.item.create',
    'inventory.item.edit',
    'inventory.item.deactivate',
    'inventory.stock.movement.record',
    'inventory.catalog.export',
    'inventory.movement.export',
  ]) assert.equal(commands.get(id)?.permissionId, id);
  for (const id of ['inventory.catalog.view', 'inventory.movement.view']) {
    assert.equal(queries.get(id)?.permissionId, id);
  }
});

test('inventory migration preserves an append-only ledger and a separate stock projection', async () => {
  const migrationUrl = new URL('../migrations/0063_inventory_ledger_and_balance_projection.sql', import.meta.url);
  const migration = (await readFile(migrationUrl, 'utf8')).replace(/\r\n/g, '\n');
  assert.match(migration, /CREATE TABLE dr\.inventory_items/);
  assert.match(migration, /CREATE TABLE dr\.inventory_movements/);
  assert.match(migration, /CREATE TABLE dr\.inventory_balance_projections/);
  assert.match(migration, /CREATE TRIGGER inventory_movements_append_only/);
  assert.match(migration, /source_idempotency_key UUID NOT NULL UNIQUE/);
  assert.match(migration, /current_quantity NUMERIC\(18,3\) NOT NULL DEFAULT 0 CHECK \(current_quantity >= 0\)/);
  assert.match(migration, /GRANT UPDATE \([\s\S]*current_quantity, source_movement_version, updated_at_utc/);
});

test('dashboard aggregate widgets are individually registered with canonical operation IDs', () => {
  const queries = createCoreQueryRegistry();
  for (const id of [
    'dashboard.appointment_counts.view',
    'dashboard.treatment_counts.view',
    'dashboard.inventory_summary.view',
  ]) assert.equal(queries.get(id)?.permissionId, id);
});

test('insurance contract and tariff operation families are individually registered', () => {
  const commands=createCoreCommandRegistry();
  for(const id of [
    'insurance.contract.create','insurance.contract.edit','insurance.contract.activate','insurance.contract.deactivate',
    'insurance.tariff_version.create','insurance.tariff_line.create','insurance.tariff_line.edit',
    'insurance.tariff_version.activate','insurance.tariff_version.deactivate',
  ]) assert.equal(commands.get(id)?.permissionId,id);
  const queries=createCoreQueryRegistry();
  assert.equal(queries.get('insurance.tariff.view')?.permissionId,'insurance.tariff.view');
});

test('insurance contract terms are append-only and tariff edit SQL privileges are column-limited', async()=>{
  const migrationUrl=new URL('../migrations/0064_insurance_contract_and_tariff_edit_privileges.sql',import.meta.url);
  const migration=await readFile(migrationUrl,'utf8');
  assert.match(migration,/CREATE TRIGGER insurance_contract_term_versions_append_only/);
  assert.match(migration,/GRANT UPDATE \([\s\S]*contract_number[\s\S]*status[\s\S]*updated_at_utc/);
  assert.match(migration,/GRANT UPDATE \([\s\S]*tariff_type[\s\S]*service_code[\s\S]*line_metadata[\s\S]*updated_at_utc/);
  assert.match(migration,/CREATE TRIGGER tariff_lines_edit_only_unused_draft/);
  assert.match(migration,/FROM dr\.treatment_events WHERE tariff_line_id = OLD\.id/);
  assert.match(migration,/FOR UPDATE/);
});

test('insurance migration uses valid PL/pgSQL delimiters and labels legacy contract baselines', async () => {
  const migrationUrl = new URL('../migrations/0064_insurance_contract_and_tariff_edit_privileges.sql', import.meta.url);
  const migration = (await readFile(migrationUrl, 'utf8')).replace(/\r\n/g, '\n');
  assert.match(migration, /CREATE FUNCTION dr\.validate_draft_tariff_line_edit\(\)[\s\S]*?RETURNS TRIGGER LANGUAGE plpgsql AS \$\$[\s\S]*?END;\n\$\$;/);
  assert.doesNotMatch(migration, /RETURNS TRIGGER LANGUAGE plpgsql AS \$(?:\n|;)/);
  assert.match(migration, /baselineCapturedByMigration/);
  assert.match(migration, /Baseline snapshot captured by migration 0064/);
  assert.match(migration, /WHERE NOT EXISTS \([\s\S]*insurance_contract_term_versions/);
});


test('appointment workday policy is a fixed Manager-only, non-assignable command', async () => {
  const migrationUrl = new URL('../migrations/0066_appointment_workday_policy.sql', import.meta.url);
  const migration = (await readFile(migrationUrl, 'utf8')).replace(/\r\n/g, '\n');
  assert.match(migration, /'appointment\.schedule_policy\.update'[\s\S]*?FALSE/);
  const command = createCoreCommandRegistry().get('appointment.schedule_policy.update');
  assert.ok(command);
  assert.equal(await command.assertScope({ actor: { isManager: false } }), false);
  assert.equal(await command.assertScope({ actor: { isManager: true } }), true);
});

test('workday lifecycle permissions are fixed Manager-only and Runtime history is append-only', async () => {
  const migrationUrl = new URL('../migrations/0067_workday_lifecycle.sql', import.meta.url);
  const migration = (await readFile(migrationUrl, 'utf8')).replace(/\r\n/g, '\n');
  assert.match(migration, /'workday\.date\.view'[\s\S]*FALSE/);
  assert.match(migration, /'workday\.close'[\s\S]*FALSE/);
  assert.match(migration, /'workday\.reopen'[\s\S]*FALSE/);
  assert.match(migration, /CREATE TABLE dr\.work_days/);
  assert.match(migration, /CREATE TABLE dr\.workday_events/);
  assert.match(migration, /CREATE TABLE dr\.workday_close_totals/);
  assert.match(migration, /CREATE FUNCTION dr\.validate_workday_transition\(\)[\s\S]*?AS \$\$/);
  assert.match(migration, /CREATE FUNCTION dr\.prevent_workday_history_mutation\(\)[\s\S]*?AS \$\$/);
  assert.match(migration, /workday_lifecycle_transition_guard/);
  assert.match(migration, /workday_events_append_only/);
  assert.match(migration, /workday_close_totals_append_only/);
  assert.match(migration, /GRANT UPDATE \([\s\S]*closed_by_label_snapshot/);
  assert.match(migration, /GRANT INSERT \(id, business_date_jalali, state, opened_local_time, opened_at_utc\)/);
});

test('workday status query source is read-only and includes bounded history', async () => {
  const queryUrl = new URL('../src/queries/workdays.mjs', import.meta.url);
  const source = (await readFile(queryUrl, 'utf8')).replace(/\r\n/g, '\n');
  assert.match(source, /assertScope: async \(\{ actor \}\) => actor\?\.isManager === true/);
  assert.match(source, /ORDER BY occurred_at_utc DESC, id DESC LIMIT 20/);
  assert.doesNotMatch(source, /INSERT INTO dr\.work_days|UPDATE dr\.work_days|DELETE FROM dr\.work_days/);
  const snapshotUrl = new URL('../src/workday/snapshot.mjs', import.meta.url);
  const snapshotSource = (await readFile(snapshotUrl, 'utf8')).replace(/\r\n/g, '\n');
  assert.match(snapshotSource, /WITH insurer_settlement_business_dates/);
  assert.doesNotMatch(snapshotSource, /INSERT\s+INTO|UPDATE\s+dr\.|DELETE\s+FROM/i);
});

test('expense reversal is a fixed Manager-only command and its database permission is non-assignable', async () => {
  const commands = createCoreCommandRegistry();
  const reversal = commands.get('expense.reverse');
  assert.equal(reversal?.permissionId, 'expense.reverse');
  assert.equal(await reversal?.assertScope({ actor: { isManager: false } }), false);
  assert.equal(await reversal?.assertScope({ actor: { isManager: true } }), true);
  const migrationUrl = new URL('../migrations/0068_clinic_expense_reversals.sql', import.meta.url);
  const migration = (await readFile(migrationUrl, 'utf8')).replace(/\r\n/g, '\n');
  assert.match(migration, /assignable, catalogue_version[\s\S]*FALSE/);
  assert.match(migration, /pg_advisory_xact_lock/);
  assert.match(migration, /Only an active Manager may reverse an expense/);
  assert.match(migration, /Expense reversals cannot exceed the original amount/);
  assert.match(migration, /CREATE TRIGGER expense_reversals_append_only/);
});


test('installment commands and queries are registered under their exact canonical permissions', () => {
  const commands = createCoreCommandRegistry();
  const queries = createCoreQueryRegistry();
  for (const id of [
    'installment.plan.create',
    'installment.plan.edit',
    'installment.plan.void',
    'installment.payment.record',
    'installment.payment.reverse',
  ]) {
    const command = commands.get(id);
    assert.equal(command?.permissionId, id);
    assert.equal(typeof command?.assertScope, 'function');
    assert.equal(typeof command?.operation, 'function');
  }
  for (const id of [
    'installment.patient.view',
    'installment.register.view_all',
    'installment.payment.record',
  ]) {
    const query = queries.get(id);
    assert.equal(query?.permissionId, id);
    assert.equal(typeof query?.assertScope, 'function');
    assert.equal(typeof query?.query, 'function');
  }
});
