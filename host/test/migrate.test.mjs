import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMigrations, runMigrations } from '../src/migrate.mjs';

function fakePool({ initialRows = [], failOnSql = '' } = {}) {
  const statements = [];
  const storedRows = [...initialRows];
  let released = false;
  const client = {
    async query(sql, params = []) {
      const normalized = String(sql).trim();
      statements.push({ sql: normalized, params });
      if (failOnSql && normalized.includes(failOnSql)) throw new Error('simulated migration failure');
      if (normalized.startsWith('SELECT version, name, checksum')) return { rows: [...storedRows] };
      if (normalized.startsWith('INSERT INTO dr_meta.dr_schema_migrations')) {
        storedRows.push({ version: params[0], name: params[1], checksum: params[2] });
      }
      return { rows: [] };
    },
    release() { released = true; },
  };
  return {
    pool: { connect: async () => client },
    statements,
    storedRows,
    isReleased: () => released,
  };
}

const migrations = [
  { version: 1, name: '0001_first.sql', checksum: 'a'.repeat(64), sql: 'CREATE TABLE dr.first_table(id INT);' },
  { version: 2, name: '0002_second.sql', checksum: 'b'.repeat(64), sql: 'CREATE TABLE dr.second_table(id INT);' },
];

test('applies ordered migrations in one transaction and records their checksums', async () => {
  const fake = fakePool();
  const result = await runMigrations(fake.pool, migrations);
  assert.deepEqual(result, { applied: ['0001_first.sql', '0002_second.sql'] });
  assert.deepEqual(fake.storedRows.map((row) => row.version), [1, 2]);
  assert.equal(fake.statements[0].sql, 'BEGIN');
  assert.equal(fake.statements.at(-1).sql, 'COMMIT');
  assert.equal(fake.isReleased(), true);
});

test('does not re-run an already-applied migration with the same checksum', async () => {
  const fake = fakePool({ initialRows: [{ version: 1, name: migrations[0].name, checksum: migrations[0].checksum }] });
  const result = await runMigrations(fake.pool, [migrations[0]]);
  assert.deepEqual(result, { applied: [] });
  assert.equal(fake.statements.some((item) => item.sql === migrations[0].sql), false);
  assert.equal(fake.statements.at(-1).sql, 'COMMIT');
});

test('refuses to rewrite an applied migration and rolls back', async () => {
  const fake = fakePool({ initialRows: [{ version: 1, name: migrations[0].name, checksum: 'c'.repeat(64) }] });
  await assert.rejects(() => runMigrations(fake.pool, [migrations[0]]), /missing or has changed locally/);
  assert.equal(fake.statements.at(-1).sql, 'ROLLBACK');
  assert.equal(fake.isReleased(), true);
});

test('refuses gaps in the local migration sequence', async () => {
  const fake = fakePool();
  await assert.rejects(() => runMigrations(fake.pool, [migrations[1]]), /contiguous and start at version 1/);
  assert.equal(fake.statements.at(-1).sql, 'ROLLBACK');
});

test('rolls back failed SQL and preserves the original error', async () => {
  const fake = fakePool({ failOnSql: 'CREATE TABLE dr.first_table' });
  await assert.rejects(() => runMigrations(fake.pool, [migrations[0]]), /simulated migration failure/);
  assert.equal(fake.statements.at(-1).sql, 'ROLLBACK');
  assert.equal(fake.storedRows.length, 0);
  assert.equal(fake.isReleased(), true);
});


test('refuses non-contiguous already-applied migration history', async () => {
  const fake = fakePool({ initialRows: [{
    version: 2, name: migrations[1].name, checksum: migrations[1].checksum,
  }] });
  await assert.rejects(() => runMigrations(fake.pool, migrations), /Applied migration history is not contiguous/);
  assert.equal(fake.statements.at(-1).sql, 'ROLLBACK');
});


test('loads the complete numbered migration directory in contiguous version order', async () => {
  const loaded = await loadMigrations();
  assert.ok(loaded.length >= 9, 'the patient directory schema migration must be included');
  assert.deepEqual(
    loaded.map((migration) => migration.version),
    loaded.map((_migration, index) => index + 1),
  );
  assert.equal(loaded.find((migration) => migration.version === 8)?.name,
    '0008_runtime_query_authorization_read.sql');
  assert.equal(loaded.find((migration) => migration.version === 9)?.name,
    '0009_patient_directory_foundation.sql');
  assert.equal(loaded.find((migration) => migration.version === 10)?.name,
    '0010_patient_profile_create_privileges.sql');
  const patientDirectoryMigration = loaded.find((migration) => migration.version === 9);
  assert.ok(patientDirectoryMigration);
  assert.equal(
    patientDirectoryMigration.sql.split('CONSTRAINT patients_national_id_unique').length - 1,
    1,
    'the patient national-ID uniqueness constraint must be declared exactly once',
  );
  assert.ok(
    patientDirectoryMigration.sql.trimEnd().endsWith('ON CONFLICT (counter_key) DO NOTHING;'),
    'patient file-number seed must be the final complete statement',
  );
  const runtimeTimezoneMigration = loaded.at(-1);
  assert.equal(runtimeTimezoneMigration?.version, 72);
  assert.equal(runtimeTimezoneMigration?.name, '0072_runtime_clinic_timezone_read.sql');
  assert.ok(runtimeTimezoneMigration.sql.includes(
    'GRANT SELECT (singleton, time_zone) ON TABLE dr.clinic_instance TO dr_host_runtime;',
  ));
  assert.equal(
    runtimeTimezoneMigration.sql.includes('GRANT SELECT ON TABLE dr.clinic_instance TO dr_host_runtime;'),
    false,
  );

  const installmentMigration = loaded.find((migration) => migration.version === 71);
  assert.ok(installmentMigration);
  assert.equal(installmentMigration.name, '0071_patient_installment_ledger.sql');
  assert.ok(installmentMigration.sql.includes('SECURITY DEFINER'));
  assert.ok(installmentMigration.sql.includes('SET search_path = pg_catalog, dr'));
  assert.ok(installmentMigration.sql.includes('REVOKE ALL ON FUNCTION dr.validate_finance_payment_allocation() FROM PUBLIC;'));
  assert.ok(installmentMigration.sql.includes('REVOKE ALL ON FUNCTION dr.validate_insurer_settlement_allocation() FROM PUBLIC;'));
  assert.ok(installmentMigration.sql.includes('patient_installment_one_downpayment_idx'));
  assert.ok(installmentMigration.sql.includes('patient_installment_receipt_validate'));
  assert.ok(installmentMigration.sql.includes('patient_installment_payment_reversal_validate'));
  assert.ok(installmentMigration.sql.includes('INSTALLMENT_RECEIPT_EXCEEDS_SCHEDULE_BALANCE'));
  assert.ok(installmentMigration.sql.includes('INSTALLMENT_REVERSAL_LEDGER_MISMATCH'));
  assert.ok(installmentMigration.sql.includes("charge_row.entry_type NOT IN ('treatment_charge','installment_plan_void_restore')"));
  assert.equal((installmentMigration.sql.match(/SECURITY DEFINER/g) || []).length, 6);
  assert.ok(installmentMigration.sql.includes('patient_installment_plan_schedule_check'));
  assert.ok(installmentMigration.sql.includes('patient_installment_schedule_rows_check'));
  assert.ok(installmentMigration.sql.includes('INSTALLMENT_PLAN_SCHEDULE_TOTAL_MISMATCH'));
  assert.ok(installmentMigration.sql.includes('actual_min_index IS DISTINCT FROM 1'));
  assert.ok(installmentMigration.sql.includes('actual_max_index IS DISTINCT FROM expected_count'));
  assert.ok(installmentMigration.sql.includes('finance_ledger_installment_links'));
  assert.ok(installmentMigration.sql.includes('INSTALLMENT_PAYMENT_LEDGER_REQUIRES_RECEIPT'));
  assert.ok(installmentMigration.sql.includes('INSTALLMENT_TRANSFER_REQUIRES_MATCHING_LEDGER_ENTRY'));
  assert.ok(installmentMigration.sql.includes('FOR UPDATE;'));
  assert.ok(installmentMigration.sql.includes("'installment_downpayment'"));
  assert.ok(installmentMigration.sql.includes('AS BIGINT START WITH 1 MINVALUE 1'));
  for (const migration of loaded) {
    assert.match(migration.checksum, /^[0-9a-f]{64}$/);
    assert.ok(migration.sql.trim().length > 0);
  }
});
