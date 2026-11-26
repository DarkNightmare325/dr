import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadConfig } from '../src/config.mjs';
import { runMigrations } from '../src/migrate.mjs';
import { createHostServer } from '../src/host-server.mjs';

const enabled = process.env.DR_RUN_POSTGRES_TESTS === '1';
const migrationsDirectory = fileURLToPath(new URL('../migrations/', import.meta.url));

test('PostgreSQL 18 disposable integration: migrations, constraints, manager guard, audit and numbers', { skip: !enabled }, async () => {
  const config = loadConfig();
  if (!/(?:_poc|_test)$/.test(config.postgres.database)) {
    throw new Error('Refusing integration tests: PGDATABASE must end in _poc or _test.');
  }
  const { createPostgresPool } = await import('../src/postgres.mjs');
  const pool = createPostgresPool(config.postgres);
  const migrationName = '0001_host_foundation.sql';
  const migrationSql = await readFile(path.join(migrationsDirectory, migrationName), 'utf8');
  const migrationOne = {
    version: 1,
    name: migrationName,
    sql: migrationSql,
    checksum: createHash('sha256').update(migrationSql, 'utf8').digest('hex'),
  };

  try {
    const firstRun = await runMigrations(pool, [migrationOne]);
    assert.deepEqual(firstRun.applied, [migrationName]);
    const secondRun = await runMigrations(pool, [migrationOne]);
    assert.deepEqual(secondRun.applied, []);

    const emptyCounts = await pool.query(`
      SELECT
        (SELECT count(*) FROM dr.clinic_instance) AS clinic_count,
        (SELECT count(*) FROM dr.users) AS user_count,
        (SELECT count(*) FROM dr.permission_catalogue) AS permission_count,
        (SELECT count(*) FROM dr.user_permission_grants) AS grant_count,
        (SELECT count(*) FROM dr.business_number_counters) AS counter_count
    `);
    assert.deepEqual(emptyCounts.rows[0], {
      clinic_count: '0', user_count: '0', permission_count: '0', grant_count: '0', counter_count: '0',
    });

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const managerOne = randomUUID();
      const managerTwo = randomUUID();
      const ordinaryUser = randomUUID();
      const permissionId = `poc.test.${randomUUID().replaceAll('-', '')}`;
      const requestId = randomUUID();
      const idempotencyKey = randomUUID();

      await client.query(
        `INSERT INTO dr.users (user_id, username, username_normalized, display_name, password_hash, is_manager)
         VALUES ($1, 'manager-one', 'manager-one', 'Manager One', 'poc-test-hash-long-enough-1', TRUE),
                ($2, 'manager-two', 'manager-two', 'Manager Two', 'poc-test-hash-long-enough-2', TRUE),
                ($3, 'operator-one', 'operator-one', 'Operator One', 'poc-test-hash-long-enough-3', FALSE)`,
        [managerOne, managerTwo, ordinaryUser],
      );
      await client.query(
        `INSERT INTO dr.permission_catalogue (permission_id, description, catalogue_version)
         VALUES ($1, 'POC-only permission', 'poc-test')`,
        [permissionId],
      );
      const managerCountAfterInsert = await client.query('SELECT active_manager_count FROM dr.security_guard WHERE singleton = TRUE');
      assert.equal(managerCountAfterInsert.rows[0].active_manager_count, '2');

      await client.query(
        `INSERT INTO dr.user_permission_grants (user_id, permission_id, granted_by_user_id)
         VALUES ($1, $2, $3)`,
        [ordinaryUser, permissionId, managerOne],
      );

      await client.query('UPDATE dr.users SET is_active = FALSE WHERE user_id = $1', [managerOne]);
      const managerCountAfterDisable = await client.query('SELECT active_manager_count FROM dr.security_guard WHERE singleton = TRUE');
      assert.equal(managerCountAfterDisable.rows[0].active_manager_count, '1');
      await client.query('SAVEPOINT last_manager_guard');
      await assert.rejects(
        () => client.query('UPDATE dr.users SET is_active = FALSE WHERE user_id = $1', [managerTwo]),
        (error) => error.code === '23514',
      );
      await client.query('ROLLBACK TO SAVEPOINT last_manager_guard');
      const activeManagers = await client.query(
        'SELECT count(*) AS count FROM dr.users WHERE is_manager = TRUE AND is_active = TRUE',
      );
      assert.equal(activeManagers.rows[0].count, '1');
      const storedManagerCount = await client.query('SELECT active_manager_count FROM dr.security_guard WHERE singleton = TRUE');
      assert.equal(storedManagerCount.rows[0].active_manager_count, '1');

      const auditId = randomUUID();
      await client.query(
        `INSERT INTO dr.audit_events (event_id, actor_user_id, command_id, entity_type, request_id, details)
         VALUES ($1, $2, 'poc.test.write', 'poc_test', $3, '{"rialAmount":"9007199254740993"}'::jsonb)`,
        [auditId, ordinaryUser, requestId],
      );
      await client.query('SAVEPOINT audit_append_only');
      await assert.rejects(
        () => client.query('UPDATE dr.audit_events SET command_id = \'poc.test.mutated\' WHERE event_id = $1', [auditId]),
        (error) => error.code === '55000',
      );
      await client.query('ROLLBACK TO SAVEPOINT audit_append_only');

      await client.query(
        `INSERT INTO dr.idempotency_records
          (idempotency_id, actor_user_id, command_id, idempotency_key, request_sha256, response_snapshot)
         VALUES ($1, $2, 'poc.test.write', $3, $4, '{"rialAmount":"9007199254740993"}'::jsonb)`,
        [randomUUID(), ordinaryUser, idempotencyKey, 'a'.repeat(64)],
      );
      await client.query('SAVEPOINT idempotency_unique');
      await assert.rejects(
        () => client.query(
          `INSERT INTO dr.idempotency_records
            (idempotency_id, actor_user_id, command_id, idempotency_key, request_sha256, response_snapshot)
           VALUES ($1, $2, 'poc.test.write', $3, $4, '{}'::jsonb)`,
          [randomUUID(), ordinaryUser, idempotencyKey, 'b'.repeat(64)],
        ),
        (error) => error.code === '23505',
      );
      await client.query('ROLLBACK TO SAVEPOINT idempotency_unique');
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }

    // Two independent transactions attempt to disable the last two active Managers.
    const concurrentManagerOne = randomUUID();
    const concurrentManagerTwo = randomUUID();
    await pool.query(
      `INSERT INTO dr.users (user_id, username, username_normalized, display_name, password_hash, is_manager)
       VALUES ($1, 'race-manager-one', 'race-manager-one', 'Race Manager One', 'poc-test-hash-race-one', TRUE),
              ($2, 'race-manager-two', 'race-manager-two', 'Race Manager Two', 'poc-test-hash-race-two', TRUE)`,
      [concurrentManagerOne, concurrentManagerTwo],
    );
    const firstClient = await pool.connect();
    const secondClient = await pool.connect();
    try {
      await firstClient.query('BEGIN');
      await secondClient.query('BEGIN');
      await firstClient.query('UPDATE dr.users SET is_active = FALSE WHERE user_id = $1', [concurrentManagerOne]);
      const competingDisable = secondClient.query(
        'UPDATE dr.users SET is_active = FALSE WHERE user_id = $1',
        [concurrentManagerTwo],
      );
      await new Promise((resolve) => setTimeout(resolve, 75));
      await firstClient.query('COMMIT');
      await assert.rejects(() => competingDisable, (error) => error.code === '23514');
      await secondClient.query('ROLLBACK');
      const activeAfterRace = await pool.query(
        `SELECT
           (SELECT count(*) FROM dr.users WHERE is_manager = TRUE AND is_active = TRUE AND username_normalized LIKE 'race-manager-%') AS user_count,
           (SELECT active_manager_count FROM dr.security_guard WHERE singleton = TRUE) AS guard_count`,
      );
      assert.equal(activeAfterRace.rows[0].user_count, '1');
      assert.equal(activeAfterRace.rows[0].guard_count, '1');
    } finally {
      try { await firstClient.query('ROLLBACK'); } catch { /* The transaction may already be committed. */ }
      try { await secondClient.query('ROLLBACK'); } catch { /* The transaction may already be rolled back. */ }
      firstClient.release();
      secondClient.release();
    }

    const counterKey = `poc-${randomUUID()}`;
    await pool.query(
      'INSERT INTO dr.business_number_counters (counter_key, next_value) VALUES ($1, 1)',
      [counterKey],
    );
    const allocations = await Promise.all([
      pool.query(
        'UPDATE dr.business_number_counters SET next_value = next_value + 1, updated_at = clock_timestamp() WHERE counter_key = $1 RETURNING next_value - 1 AS allocated',
        [counterKey],
      ),
      pool.query(
        'UPDATE dr.business_number_counters SET next_value = next_value + 1, updated_at = clock_timestamp() WHERE counter_key = $1 RETURNING next_value - 1 AS allocated',
        [counterKey],
      ),
    ]);
    const allocated = allocations.map((result) => result.rows[0].allocated).sort();
    assert.deepEqual(allocated, ['1', '2']);
    await pool.query('DELETE FROM dr.business_number_counters WHERE counter_key = $1', [counterKey]);

    const migrationTwoSql = 'CREATE TABLE dr.poc_should_rollback (id INTEGER); SELECT dr.poc_missing_function();';
    const migrationTwo = {
      version: 2,
      name: '0002_failure_injection_test.sql',
      sql: migrationTwoSql,
      checksum: createHash('sha256').update(migrationTwoSql, 'utf8').digest('hex'),
    };
    await assert.rejects(() => runMigrations(pool, [migrationOne, migrationTwo]));
    const rollbackCheck = await pool.query(`
      SELECT to_regclass('dr.poc_should_rollback') AS table_name,
             (SELECT count(*) FROM dr_meta.dr_schema_migrations WHERE version = 2) AS version_two_count
    `);
    assert.equal(rollbackCheck.rows[0].table_name, null);
    assert.equal(rollbackCheck.rows[0].version_two_count, '0');

    const runtimeConfig = loadConfig({
      ...process.env,
      PGUSER: 'dr_host_runtime',
      PGPASSWORD: process.env.DR_HOST_RUNTIME_PASSWORD,
    });
    const runtimePool = createPostgresPool(runtimeConfig.postgres);
    try {
      const runtimeProbe = await runtimePool.query('SELECT 1 AS alive');
      assert.equal(runtimeProbe.rows[0].alive, 1);
      const hostServer = createHostServer({ pool: runtimePool });
      await new Promise((resolve, reject) => {
        hostServer.once('error', reject);
        hostServer.listen(0, '127.0.0.1', resolve);
      });
      try {
        const address = hostServer.address();
        const readyResponse = await fetch(`http://127.0.0.1:${address.port}/health/ready`);
        assert.equal(readyResponse.status, 200);
        assert.deepEqual(await readyResponse.json(), { status: 'ready' });
      } finally {
        await new Promise((resolve, reject) => hostServer.close((error) => error ? reject(error) : resolve()));
      }
      await assert.rejects(
        () => runtimePool.query('CREATE TABLE dr.runtime_must_not_ddl (id INTEGER)'),
        (error) => error.code === '42501',
      );
      await assert.rejects(
        () => runtimePool.query('SELECT * FROM dr.users'),
        (error) => error.code === '42501',
      );
    } finally {
      await runtimePool.end();
    }
  } finally {
    await pool.end();
  }
});
