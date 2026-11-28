import test from 'node:test';
import assert from 'node:assert/strict';
import { provisionDisposableRoles } from '../src/provision-poc-roles.mjs';

function fakeAdminPool(existingRoles = new Set()) {
  const statements = [];
  return {
    statements,
    pool: {
      async query(sql, params = []) {
        const normalized = String(sql).trim();
        statements.push({ sql: normalized, params });
        if (normalized.startsWith('SELECT 1 FROM pg_roles')) {
          return { rowCount: existingRoles.has(params[0]) ? 1 : 0, rows: [] };
        }
        return { rowCount: 0, rows: [] };
      },
    },
  };
}

const passwords = {
  migrator: 'long-migrator-password-for-poc-only',
  runtime: 'different-runtime-password-for-poc-only',
  backup: 'a-third-independent-backup-password-for-poc-only',
};

test('provisions separate migrator, runtime and read-only backup roles', async () => {
  const fake = fakeAdminPool();
  const result = await provisionDisposableRoles(fake.pool, 'dr_host_poc', passwords);
  assert.deepEqual(result.roles, ['dr_host_migrator', 'dr_host_runtime', 'dr_host_backup']);
  assert.equal(result.backupRole.name, 'dr_host_backup');
  assert.equal(fake.statements.filter((item) => item.sql.startsWith('CREATE ROLE')).length, 3);
  assert.equal(fake.statements.some((item) => item.sql.includes('REVOKE CONNECT, TEMPORARY ON DATABASE "dr_host_poc" FROM PUBLIC')), true);
  assert.equal(fake.statements.some((item) => item.sql.includes('GRANT CONNECT ON DATABASE "dr_host_poc" TO dr_host_migrator, dr_host_runtime, dr_host_backup')), true);
  assert.equal(fake.statements.some((item) => item.sql.includes('GRANT CREATE ON DATABASE "dr_host_poc" TO dr_host_migrator')), true);
  assert.equal(fake.statements.some((item) => item.sql.includes('REVOKE CREATE ON DATABASE "dr_host_poc" FROM dr_host_runtime, dr_host_backup')), true);
  assert.equal(fake.statements.some((item) => item.sql.includes('GRANT CREATE ON DATABASE "dr_host_poc" TO dr_host_runtime')), false);
  assert.equal(fake.statements.some((item) => item.sql.includes('BYPASSRLS')), true);
  assert.equal(fake.statements.some((item) => item.sql.includes('GRANT SELECT ON ALL TABLES IN SCHEMA "dr" TO dr_host_backup')), true);
  assert.equal(fake.statements.some((item) => item.sql.includes('GRANT SELECT ON ALL SEQUENCES IN SCHEMA "dr" TO dr_host_backup')), true);
  assert.equal(fake.statements.some((item) => item.sql.includes('REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA "dr" FROM dr_host_backup')), true);
  assert.equal(fake.statements.some((item) => item.sql.includes('ALTER ROLE dr_host_backup SET default_transaction_read_only = on')), true);
  assert.equal(fake.statements.some((item) => item.sql.includes('ALTER DEFAULT PRIVILEGES FOR ROLE dr_host_migrator IN SCHEMA "dr" GRANT SELECT ON TABLES TO dr_host_backup')), true);
  assert.equal(fake.statements.some((item) => item.sql.includes('CREATE SCHEMA IF NOT EXISTS dr_meta AUTHORIZATION dr_host_migrator')), true);
  assert.equal(fake.statements.some((item) => item.sql.includes('CREATE SCHEMA IF NOT EXISTS dr AUTHORIZATION dr_host_migrator')), true);
});

test('updates existing roles without elevating Runtime or granting backup role membership', async () => {
  const fake = fakeAdminPool(new Set(['dr_host_migrator', 'dr_host_runtime', 'dr_host_backup']));
  await provisionDisposableRoles(fake.pool, 'dr_host_test', passwords);
  assert.equal(fake.statements.filter((item) => /^ALTER ROLE dr_host_(?:migrator|runtime|backup) WITH LOGIN PASSWORD/.test(item.sql)).length, 3);
  assert.equal(fake.statements.some((item) => item.sql.startsWith('REVOKE ') && item.sql.includes(' FROM dr_host_backup')), true);
  assert.equal(fake.statements.some((item) => /SUPERUSER|CREATEDB|CREATEROLE/.test(item.sql) && !item.sql.includes('NOSUPERUSER NOCREATEDB NOCREATEROLE')), false);
});

test('quotes role passwords and rejects unsafe or reused provisioning inputs', async () => {
  const fake = fakeAdminPool();
  await provisionDisposableRoles(fake.pool, 'dr_host_poc', {
    migrator: "it's-a-long-migrator-password-for-poc",
    runtime: 'different-runtime-password-for-poc-only',
    backup: 'a-third-independent-backup-password-for-poc-only',
  });
  assert.equal(fake.statements.some((item) => item.sql.includes("it''s-a-long-migrator-password-for-poc")), true);
  await assert.rejects(() => provisionDisposableRoles(fake.pool, 'clinic_live', passwords), /must end in _poc or _test/);
  await assert.rejects(() => provisionDisposableRoles(fake.pool, 'dr_host_poc', {
    migrator: 'weak', runtime: passwords.runtime, backup: passwords.backup,
  }), /24 to 256 characters/);
  await assert.rejects(() => provisionDisposableRoles(fake.pool, 'dr_host_poc', {
    migrator: passwords.runtime, runtime: passwords.runtime, backup: passwords.backup,
  }), /all be different/);
  await assert.rejects(() => provisionDisposableRoles(fake.pool, 'dr_host_poc', {
    migrator: passwords.migrator, runtime: passwords.runtime, backup: passwords.runtime,
  }), /all be different/);
});
