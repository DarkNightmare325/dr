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
};

test('provisions separate migration/runtime roles and restricts runtime database privileges', async () => {
  const fake = fakeAdminPool();
  const result = await provisionDisposableRoles(fake.pool, 'dr_host_poc', passwords);
  assert.deepEqual(result, { roles: ['dr_host_migrator', 'dr_host_runtime'], migrationMetadataSchema: 'dr_meta' });
  assert.equal(fake.statements.filter((item) => item.sql.startsWith('CREATE ROLE')).length, 2);
  assert.equal(fake.statements.some((item) => item.sql.includes('REVOKE CONNECT, TEMPORARY ON DATABASE "dr_host_poc" FROM PUBLIC')), true);
  assert.equal(fake.statements.some((item) => item.sql.includes('GRANT CREATE ON DATABASE "dr_host_poc" TO dr_host_migrator')), true);
  assert.equal(fake.statements.some((item) => item.sql.includes('REVOKE CREATE ON DATABASE "dr_host_poc" FROM dr_host_runtime')), true);
  assert.equal(fake.statements.some((item) => item.sql.includes('GRANT CREATE ON DATABASE "dr_host_poc" TO dr_host_runtime')), false);
  assert.equal(fake.statements.some((item) => item.sql.includes('CREATE SCHEMA IF NOT EXISTS dr_meta AUTHORIZATION dr_host_migrator')), true);
  assert.equal(fake.statements.some((item) => item.sql.includes('CREATE SCHEMA IF NOT EXISTS dr AUTHORIZATION dr_host_migrator')), true);
});

test('updates existing disposable roles without ever elevating their privileges', async () => {
  const fake = fakeAdminPool(new Set(['dr_host_migrator', 'dr_host_runtime']));
  await provisionDisposableRoles(fake.pool, 'dr_host_test', passwords);
  assert.equal(fake.statements.filter((item) => item.sql.startsWith('ALTER ROLE')).length, 2);
  assert.equal(fake.statements.some((item) => /SUPERUSER|CREATEDB|CREATEROLE/.test(item.sql) && !item.sql.includes('NOSUPERUSER NOCREATEDB NOCREATEROLE')), false);
});

test('quotes passwords as literals and rejects unsafe provisioning inputs', async () => {
  const fake = fakeAdminPool();
  await provisionDisposableRoles(fake.pool, 'dr_host_poc', {
    migrator: "it's-a-long-migrator-password-with-quote",
    runtime: 'different-runtime-password-for-poc-only',
  });
  assert.equal(fake.statements.some((item) => item.sql.includes("it''s-a-long-migrator-password-with-quote")), true);
  await assert.rejects(() => provisionDisposableRoles(fake.pool, 'clinic_live', passwords), /must end in _poc or _test/);
  await assert.rejects(() => provisionDisposableRoles(fake.pool, 'dr_host_poc', { migrator: 'weak', runtime: passwords.runtime }), /24 to 256 characters/);
  await assert.rejects(() => provisionDisposableRoles(fake.pool, 'dr_host_poc', { migrator: passwords.runtime, runtime: passwords.runtime }), /must be different/);
});
