import test from 'node:test';
import { daysInJalaliMonth } from '../src/calendar/jalali-date.mjs';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createServer as createTcpServer } from 'node:net';
import https from 'node:https';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import path from 'node:path';
import { loadConfig } from '../src/config.mjs';
import { loadMigrations, runMigrations } from '../src/migrate.mjs';
import { createHostServer } from '../src/host-server.mjs';
import { executeAuthorizedCommand } from '../src/security/command-authorization.mjs';
import { registerInstallmentCommands } from '../src/commands/installments.mjs';
import { registerFinanceCommands } from '../src/commands/finance-ledger.mjs';
import { createHostTrustBundle, createPinnedHttpsAgent } from '../src/security/host-trust.mjs';
import { provisionHostTlsIdentity } from '../src/security/host-tls-identity.mjs';
import {
  completeDeviceEnrollment as completeClientDeviceEnrollment,
  HostIdentityClient,
} from '../src/client/identity-client.mjs';
import { saveDeviceKeyPair } from '../src/security/device-key-store.mjs';
import { createDeviceKeyPair, createDeviceRequestNonce, signDeviceChallenge, signDeviceRequest, hashOpaqueToken, hashPassword } from '../src/security/identity-crypto.mjs';
import {
  authenticateUserSession,
  bootstrapFirstManager,
  completeDeviceEnrollment,
  issueDeviceAuthenticationChallenge,
  issueDeviceEnrollmentChallenge,
  loginWithPassword,
  revokeDevice,
} from '../src/security/identity-store.mjs';

const require = createRequire(import.meta.url);
const { registerHostPocIdentityBridge } = require('../../electron/host-poc-bridge.cjs');

const enabled = process.env.DR_RUN_POSTGRES_TESTS === '1';

const migrationsDirectory = fileURLToPath(new URL('../migrations/', import.meta.url));
const hostTestCertificatePem = await readFile(new URL('./fixtures/host-test-cert.pem', import.meta.url), 'utf8');
const hostTestPrivateKeyPem = await readFile(new URL('./fixtures/host-test-key.pem', import.meta.url), 'utf8');

function signedDeviceRequestOptions({
  deviceId,
  keyPair,
  method = 'GET',
  url,
  headers = {},
  body,
  timestamp = String(Date.now()),
  nonce = createDeviceRequestNonce(),
}) {
  const bodyBytes = body === undefined ? Buffer.alloc(0) : Buffer.from(body, 'utf8');
  const pathname = new URL(url).pathname;
  const signature = signDeviceRequest(keyPair.privateKeyPem, {
    deviceId,
    method,
    path: pathname,
    timestamp,
    nonce,
    body: bodyBytes,
  });
  return {
    method,
    headers: {
      ...headers,
      'x-dr-device-id': deviceId,
      'x-dr-device-timestamp': timestamp,
      'x-dr-device-nonce': nonce,
      'x-dr-device-signature': signature,
    },
    ...(body === undefined ? {} : { body }),
  };
}

function fetchSignedDeviceRequest(url, options) {
  return fetch(url, signedDeviceRequestOptions({ ...options, url }));
}


async function reserveLoopbackPort() {
  const server = createTcpServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

function getPinnedHealth(url, agent) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, { agent }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.once('error', reject);
      response.once('end', () => {
        try {
          resolve({
            statusCode: response.statusCode,
            body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
          });
        } catch {
          reject(new Error('Separate Host process returned invalid health JSON.'));
        }
      });
    });
    request.once('error', reject);
    request.setTimeout(2_000, () => request.destroy(new Error('Separate Host health request timed out.')));
  });
}

async function waitForPinnedHostProcess({ child, url, agent, getOutput = () => '', getSpawnError = () => null, timeoutMs = 15_000 }) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      const spawnError = getSpawnError();
      const output = String(getOutput() || '').trim().slice(-3_000);
      const status = 'exitCode=' + child.exitCode + ', signal=' + child.signalCode;
      throw new Error('Separate Host process exited before HTTPS health became available (' + status + ').'
        + (spawnError ? ' Spawn error: ' + spawnError : '')
        + (output ? ' Host startup output: ' + output : ' No Host startup output was captured.'));
    }
    try {
      const health = await getPinnedHealth(url, agent);
      if (health.statusCode === 200
        && health.body?.status === 'ok'
        && health.body?.service === 'dr-clinic-host-poc') return health;
      lastError = new Error('Host health endpoint did not return the expected status.');
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Separate Host process did not become ready through pinned HTTPS: '
    + (lastError?.message || 'timeout'));
}

async function stopHostChildProcess(child, closedPromise) {
  if (!closedPromise || typeof closedPromise.then !== 'function') {
    throw new TypeError('A Host child close promise is required for complete shutdown diagnostics.');
  }
  const exited = closedPromise;
  if (child.exitCode !== null || child.signalCode !== null) {
    const result = await exited;
    return {
      graceful: false,
      alreadyExited: true,
      exitCode: result.exitCode,
      signalCode: result.signalCode,
    };
  }
  let stopCommandWritten = false;
  let stdinError = null;
  try {
    if (!child.stdin || child.stdin.destroyed || child.stdin.writableEnded) {
      throw new Error('Host stdin pipe is not writable.');
    }
    stopCommandWritten = child.stdin.write('DR_HOST_STOP\n');
  } catch (error) {
    stdinError = error?.message || 'Could not write the Host stop command.';
  }
  let termination = 'stdin';
  let result = await Promise.race([
    exited,
    new Promise((resolve) => setTimeout(() => resolve(null), 20_000)),
  ]);
  if (!result && child.exitCode === null && child.signalCode === null) {
    termination = 'SIGTERM';
    child.kill('SIGTERM');
    result = await Promise.race([
      exited,
      new Promise((resolve) => setTimeout(() => resolve(null), 5_000)),
    ]);
  }
  if (!result && child.exitCode === null && child.signalCode === null) {
    termination = 'forced';
    child.kill();
    result = await Promise.race([
      exited,
      new Promise((resolve) => setTimeout(() => resolve(null), 2_000)),
    ]);
  }
  return {
    graceful: Boolean(termination === 'stdin' && result && result.exitCode === 0 && result.signalCode === null),
    alreadyExited: false,
    termination,
    stopCommandWritten,
    stdinError,
    exitCode: result?.exitCode ?? child.exitCode,
    signalCode: result?.signalCode ?? child.signalCode,
  };
}

test('PostgreSQL 18 disposable integration: migrations, constraints, manager guard, audit and numbers', { skip: !enabled }, async (t) => {
  const config = loadConfig();
  if (process.env.DR_PG_DISPOSABLE_CONFIRM !== 'YES') {
    throw new Error('Refusing integration tests without DR_PG_DISPOSABLE_CONFIRM=YES.');
  }
  if (config.postgres.database !== 'dr_host_integration_poc') {
    throw new Error('Refusing integration tests: use the dedicated dr_host_integration_poc database only.');
  }
  const { createPostgresPool } = await import('../src/postgres.mjs');
  const pool = createPostgresPool(config.postgres);
  try {
    // Prove the exact disposable database and migration identity before any destructive reset.
    const target = await pool.query(
      'SELECT current_database() AS database, current_user AS role, ' +
      'inet_server_addr()::text AS server_address, inet_server_port() AS server_port',
    );
    assert.equal(target.rows[0].database, 'dr_host_integration_poc');
    assert.equal(target.rows[0].role, 'dr_host_migrator');
    process.stdout.write(
      `[postgres integration] database=${target.rows[0].database} role=${target.rows[0].role} ` +
      `server=${target.rows[0].server_address}:${target.rows[0].server_port}\n`,
    );

    // The integration database is disposable. Reset only its dedicated application
    // schemas so repeated runs cannot inherit migration history from an earlier run.
    const resetClient = await pool.connect();
    try {
      await resetClient.query('BEGIN');
      await resetClient.query('DROP SCHEMA IF EXISTS dr CASCADE');
      await resetClient.query('DROP SCHEMA IF EXISTS dr_meta CASCADE');
      await resetClient.query('CREATE SCHEMA dr AUTHORIZATION CURRENT_USER');
      await resetClient.query('CREATE SCHEMA dr_meta AUTHORIZATION CURRENT_USER');
      await resetClient.query('GRANT USAGE ON SCHEMA dr, dr_meta TO dr_host_backup');
      await resetClient.query(
        'ALTER DEFAULT PRIVILEGES FOR ROLE dr_host_migrator IN SCHEMA dr GRANT SELECT ON TABLES TO dr_host_backup',
      );
      await resetClient.query(
        'ALTER DEFAULT PRIVILEGES FOR ROLE dr_host_migrator IN SCHEMA dr_meta GRANT SELECT ON TABLES TO dr_host_backup',
      );
      await resetClient.query(
        'ALTER DEFAULT PRIVILEGES FOR ROLE dr_host_migrator IN SCHEMA dr GRANT SELECT ON SEQUENCES TO dr_host_backup',
      );
      await resetClient.query(
        'ALTER DEFAULT PRIVILEGES FOR ROLE dr_host_migrator IN SCHEMA dr_meta GRANT SELECT ON SEQUENCES TO dr_host_backup',
      );
      await resetClient.query('REVOKE ALL ON SCHEMA dr FROM PUBLIC');
      await resetClient.query('REVOKE ALL ON SCHEMA dr_meta FROM PUBLIC');
      await resetClient.query('COMMIT');
    } catch (error) {
      try { await resetClient.query('ROLLBACK'); } catch { /* Preserve the reset failure. */ }
      throw error;
    } finally {
      resetClient.release();
    }
  } catch (error) {
    await pool.end();
    throw error;
  }
  const migrationName = '0001_host_foundation.sql';
  const migrationSql = await readFile(path.join(migrationsDirectory, migrationName), 'utf8');
  const migrationOne = {
    version: 1,
    name: migrationName,
    sql: migrationSql,
    checksum: createHash('sha256').update(migrationSql, 'utf8').digest('hex'),
  };

  try {
    const initialMigrationRun = await runMigrations(pool, [migrationOne]);
    assert.ok(initialMigrationRun.applied.length === 0 || (initialMigrationRun.applied.length === 1 && initialMigrationRun.applied[0] === migrationName));
    const secondRun = await runMigrations(pool, [migrationOne]);
    assert.deepEqual(secondRun.applied, []);

    const identityMigrationName = '0002_device_enrollment_and_sessions.sql';
    const identityMigrationSql = await readFile(path.join(migrationsDirectory, identityMigrationName), 'utf8');
    const identityMigration = {
      version: 2,
      name: identityMigrationName,
      sql: identityMigrationSql,
      checksum: createHash('sha256').update(identityMigrationSql, 'utf8').digest('hex'),
    };
    const identityMigrationRun = await runMigrations(pool, [migrationOne, identityMigration]);
    assert.ok(identityMigrationRun.applied.length === 0 || (identityMigrationRun.applied.length === 1 && identityMigrationRun.applied[0] === identityMigrationName));
    const identityMigrationRepeat = await runMigrations(pool, [migrationOne, identityMigration]);
    assert.deepEqual(identityMigrationRepeat.applied, []);
    const authMigrationName = '0003_device_authentication_and_login_limits.sql';
    const authMigrationSql = await readFile(path.join(migrationsDirectory, authMigrationName), 'utf8');
    const authMigration = {
      version: 3,
      name: authMigrationName,
      sql: authMigrationSql,
      checksum: createHash('sha256').update(authMigrationSql, 'utf8').digest('hex'),
    };
    const authMigrationRun = await runMigrations(pool, [migrationOne, identityMigration, authMigration]);
    assert.ok(authMigrationRun.applied.length === 0 || (authMigrationRun.applied.length === 1 && authMigrationRun.applied[0] === authMigrationName));
    const authMigrationRepeat = await runMigrations(pool, [migrationOne, identityMigration, authMigration]);
    assert.deepEqual(authMigrationRepeat.applied, []);

    const runtimePrivilegesMigrationName = '0004_runtime_identity_privileges.sql';
    const runtimePrivilegesMigrationSql = await readFile(path.join(migrationsDirectory, runtimePrivilegesMigrationName), 'utf8');
    const runtimePrivilegesMigration = {
      version: 4,
      name: runtimePrivilegesMigrationName,
      sql: runtimePrivilegesMigrationSql,
      checksum: createHash('sha256').update(runtimePrivilegesMigrationSql, 'utf8').digest('hex'),
    };
    const runtimePrivilegesRun = await runMigrations(pool, [
      migrationOne, identityMigration, authMigration, runtimePrivilegesMigration,
    ]);
    assert.ok(runtimePrivilegesRun.applied.length === 0
      || (runtimePrivilegesRun.applied.length === 1 && runtimePrivilegesRun.applied[0] === runtimePrivilegesMigrationName));
    const runtimePrivilegesRepeat = await runMigrations(pool, [
      migrationOne, identityMigration, authMigration, runtimePrivilegesMigration,
    ]);
    assert.deepEqual(runtimePrivilegesRepeat.applied, []);
    const requestProofMigrationName = '0005_device_request_proof.sql';
    const requestProofMigrationSql = await readFile(path.join(migrationsDirectory, requestProofMigrationName), 'utf8');
    const requestProofMigration = {
      version: 5,
      name: requestProofMigrationName,
      sql: requestProofMigrationSql,
      checksum: createHash('sha256').update(requestProofMigrationSql, 'utf8').digest('hex'),
    };
    const requestProofMigrationRun = await runMigrations(pool, [
      migrationOne, identityMigration, authMigration, runtimePrivilegesMigration, requestProofMigration,
    ]);
    assert.ok(requestProofMigrationRun.applied.length === 0
      || (requestProofMigrationRun.applied.length === 1 && requestProofMigrationRun.applied[0] === requestProofMigrationName));
    const requestProofMigrationRepeat = await runMigrations(pool, [
      migrationOne, identityMigration, authMigration, runtimePrivilegesMigration, requestProofMigration,
    ]);
    assert.deepEqual(requestProofMigrationRepeat.applied, []);

    const commandAuthorizationMigrationName = '0006_command_authorization_catalogue.sql';
    const commandAuthorizationMigrationSql = await readFile(path.join(migrationsDirectory, commandAuthorizationMigrationName), 'utf8');
    const commandAuthorizationMigration = {
      version: 6,
      name: commandAuthorizationMigrationName,
      sql: commandAuthorizationMigrationSql,
      checksum: createHash('sha256').update(commandAuthorizationMigrationSql, 'utf8').digest('hex'),
    };
    const migrationsThroughCommandAuthorization = [
      migrationOne, identityMigration, authMigration, runtimePrivilegesMigration,
      requestProofMigration, commandAuthorizationMigration,
    ];
    const commandAuthorizationMigrationRun = await runMigrations(pool, migrationsThroughCommandAuthorization);
    assert.ok(commandAuthorizationMigrationRun.applied.length === 0
      || (commandAuthorizationMigrationRun.applied.length === 1
        && commandAuthorizationMigrationRun.applied[0] === commandAuthorizationMigrationName));
    const commandAuthorizationMigrationRepeat = await runMigrations(pool, migrationsThroughCommandAuthorization);
    assert.deepEqual(commandAuthorizationMigrationRepeat.applied, []);

    const jalaliDateMigrationName = '0007_jalali_date_domain.sql';
    const jalaliDateMigrationSql = await readFile(path.join(migrationsDirectory, jalaliDateMigrationName), 'utf8');
    const jalaliDateMigration = {
      version: 7,
      name: jalaliDateMigrationName,
      sql: jalaliDateMigrationSql,
      checksum: createHash('sha256').update(jalaliDateMigrationSql, 'utf8').digest('hex'),
    };
    const migrationsThroughJalaliDate = [...migrationsThroughCommandAuthorization, jalaliDateMigration];
    const jalaliDateMigrationRun = await runMigrations(pool, migrationsThroughJalaliDate);
    assert.ok(jalaliDateMigrationRun.applied.length === 0
      || (jalaliDateMigrationRun.applied.length === 1
        && jalaliDateMigrationRun.applied[0] === jalaliDateMigrationName));
    const jalaliDateMigrationRepeat = await runMigrations(pool, migrationsThroughJalaliDate);
    assert.deepEqual(jalaliDateMigrationRepeat.applied, []);

    // Continue with every real migration from disk, rather than a duplicated
    // hard-coded list that can silently stop before newly added schema files.
    const completeMigrationSet = await loadMigrations();
    assert.deepEqual(
      completeMigrationSet.map((migration) => migration.version),
      completeMigrationSet.map((_migration, index) => index + 1),
    );
    assert.equal(completeMigrationSet.find((migration) => migration.version === 8)?.name,
      '0008_runtime_query_authorization_read.sql');
    assert.equal(completeMigrationSet.find((migration) => migration.version === 9)?.name,
      '0009_patient_directory_foundation.sql');
    const remainingMigrations = completeMigrationSet.filter((migration) => migration.version > 7);
    const completeMigrationRun = await runMigrations(pool, completeMigrationSet);
    assert.deepEqual(completeMigrationRun.applied, remainingMigrations.map((migration) => migration.name));
    const completeMigrationRepeat = await runMigrations(pool, completeMigrationSet);
    assert.deepEqual(completeMigrationRepeat.applied, []);
    const schemaReadiness = await pool.query(
      "SELECT to_regclass('dr.patients') AS patients, to_regclass('dr.staff_members') AS staff_members",
    );
    assert.notEqual(schemaReadiness.rows[0].patients, null);
    assert.notEqual(schemaReadiness.rows[0].staff_members, null);

    
    // Exercise the migration-0064 database guards against direct SQL writes.
    // These fixtures are synthetic and live only in dr_host_integration_poc.
    const insuranceFixture = {
      insurerId: randomUUID(),
      contractId: randomUUID(),
      termVersionId: randomUUID(),
      activeTariffVersionId: randomUUID(),
      activeTariffLineId: randomUUID(),
      draftTariffVersionId: randomUUID(),
      draftTariffLineId: randomUUID(),
    };
    await pool.query(
      'INSERT INTO dr.insurers (id, name, normalized_name) VALUES ($1::uuid, $2, $3)',
      [insuranceFixture.insurerId, 'Migration guard fixture', 'migration guard fixture'],
    );
    await pool.query(
      'INSERT INTO dr.insurance_contracts (id, insurer_id, contract_number, effective_from_jalali, expiry_date_jalali) ' +
      'VALUES ($1::uuid, $2::uuid, $3, $4::dr.jalali_date, $5::dr.jalali_date)',
      [insuranceFixture.contractId, insuranceFixture.insurerId, 'MIGRATION-GUARD', '1405-01-01', '1405-12-29'],
    );
    await pool.query(
      'INSERT INTO dr.insurance_contract_term_versions ' +
      '(id, contract_id, version_number, effective_from_jalali, terms_snapshot, reason) ' +
      'VALUES ($1::uuid, $2::uuid, 1, $3::dr.jalali_date, $4::jsonb, $5)',
      [insuranceFixture.termVersionId, insuranceFixture.contractId, '1405-01-01', '{}', 'integration fixture'],
    );
    await assert.rejects(
      () => pool.query(
        'UPDATE dr.insurance_contract_term_versions SET reason = $2 WHERE id = $1::uuid',
        [insuranceFixture.termVersionId, 'tampered'],
      ),
      (error) => error.code === '55000',
    );
    await assert.rejects(
      () => pool.query(
        'DELETE FROM dr.insurance_contract_term_versions WHERE id = $1::uuid',
        [insuranceFixture.termVersionId],
      ),
      (error) => error.code === '55000',
    );

    await pool.query(
      'INSERT INTO dr.tariff_versions ' +
      '(id, insurer_id, contract_id, version_label, version_order, effective_from_jalali, status, activated_at_utc) ' +
      'VALUES ($1::uuid, $2::uuid, $3::uuid, $4, 1, $5::dr.jalali_date, \'active\', clock_timestamp())',
      [insuranceFixture.activeTariffVersionId, insuranceFixture.insurerId, insuranceFixture.contractId, 'Active fixture', '1405-01-01'],
    );
    await pool.query(
      'INSERT INTO dr.tariff_lines (id, tariff_version_id, tariff_type, service_code, service_name, free_price_rial) ' +
      'VALUES ($1::uuid, $2::uuid, $3, $4, $5, 1000)',
      [insuranceFixture.activeTariffLineId, insuranceFixture.activeTariffVersionId, 'general', 'FIX-A', 'Active fixture line'],
    );
    await assert.rejects(
      () => pool.query(
        'UPDATE dr.tariff_lines SET service_name = $2 WHERE id = $1::uuid',
        [insuranceFixture.activeTariffLineId, 'Tampered active fixture line'],
      ),
      (error) => error.code === '55000',
    );

    await pool.query(
      'INSERT INTO dr.tariff_versions ' +
      '(id, insurer_id, contract_id, version_label, version_order, effective_from_jalali) ' +
      'VALUES ($1::uuid, $2::uuid, $3::uuid, $4, 2, $5::dr.jalali_date)',
      [insuranceFixture.draftTariffVersionId, insuranceFixture.insurerId, insuranceFixture.contractId, 'Draft fixture', '1405-01-01'],
    );
    await pool.query(
      'INSERT INTO dr.tariff_lines (id, tariff_version_id, tariff_type, service_code, service_name, free_price_rial) ' +
      'VALUES ($1::uuid, $2::uuid, $3, $4, $5, 1000)',
      [insuranceFixture.draftTariffLineId, insuranceFixture.draftTariffVersionId, 'general', 'FIX-D', 'Draft fixture line'],
    );
    const editableDraftLine = await pool.query(
      'UPDATE dr.tariff_lines SET service_name = $2 WHERE id = $1::uuid RETURNING service_name',
      [insuranceFixture.draftTariffLineId, 'Updated draft fixture line'],
    );
    assert.equal(editableDraftLine.rows[0].service_name, 'Updated draft fixture line');

    const jalaliProbeYears = [1, 2, 4, 1399, 1400, 1403, 1404, 1405, 1406, 1407, 1408, 1634, 1635, 1636, 3176, 3177];
    const jalaliProbes = [];
    for (const year of jalaliProbeYears) {
      for (let month = 1; month <= 12; month += 1) {
        const maximumDay = daysInJalaliMonth(year, month);
        const prefix = String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0') + '-';
        jalaliProbes.push({ value: prefix + '01', expected: true });
        jalaliProbes.push({ value: prefix + String(maximumDay).padStart(2, '0'), expected: true });
        jalaliProbes.push({ value: prefix + String(maximumDay + 1).padStart(2, '0'), expected: false });
      }
    }
    for (const value of ['0000-01-01', '3178-01-01', '1405-00-01', '1405-13-01', '1405-01-00', '۱۴۰۵-۰۱-۰۱', '1405/01/01', '1405-1-01', '1405-01-01garbage', '1405-01-01 ']) {
      jalaliProbes.push({ value, expected: false });
    }
    const jalaliProbeResult = await pool.query(
      'SELECT candidate, dr.jalali_date_is_valid(candidate) AS valid ' +
      'FROM unnest($1::text[]) AS probes(candidate)',
      [jalaliProbes.map((probe) => probe.value)],
    );
    assert.equal(jalaliProbeResult.rowCount, jalaliProbes.length);
    for (let index = 0; index < jalaliProbes.length; index += 1) {
      assert.equal(jalaliProbeResult.rows[index].valid, jalaliProbes[index].expected,
        'PostgreSQL Jalali validation mismatch for ' + jalaliProbes[index].value);
    }
    const acceptedJalaliDomainValue = await pool.query(
      "SELECT $1::dr.jalali_date::text AS value", ['1405-01-01'],
    );
    assert.equal(acceptedJalaliDomainValue.rows[0].value, '1405-01-01');
    await assert.rejects(
      () => pool.query("SELECT $1::dr.jalali_date", ['1405-12-30']),
      (error) => error.code === '23514',
    );

    // Catalogue cardinality grows as later migrations add canonical operations and
    // retain historical aliases. Assert the live contract instead of the obsolete
    // v0.3 seed count: every current matrix permission must exist, while retired
    // aliases must remain present but impossible to grant again.
    const permissionMatrix = await readFile(
      new URL('../../docs/architecture/postgresql-rewrite/42-canonical-host-query-command-access-matrix-v0.1.md', import.meta.url),
      'utf8',
    );
    const canonicalPermissionIds = permissionMatrix.split('\n')
      .filter((line) => line.startsWith('|'))
      .map((line) => line.split('|').map((cell) => cell.trim()))
      .filter((cells) => /^\d+$/.test(cells[1] || ''))
      .map((cells) => (cells[2] || '').replaceAll('`', ''));
    assert.equal(canonicalPermissionIds.length, 182);
    assert.equal(new Set(canonicalPermissionIds).size, canonicalPermissionIds.length);
    const canonicalCatalogue = await pool.query(
      'SELECT permission_id FROM dr.permission_catalogue ' +
      'WHERE permission_id = ANY($1::text[]) ORDER BY permission_id',
      [canonicalPermissionIds],
    );
    assert.deepEqual(
      canonicalCatalogue.rows.map((row) => row.permission_id).sort(),
      [...canonicalPermissionIds].sort(),
      'every current operation in the canonical matrix must exist in the database catalogue',
    );

    const retiredPermissionIds = [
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
    ];
    const retiredCatalogue = await pool.query(
      'SELECT permission_id, assignable FROM dr.permission_catalogue ' +
      'WHERE permission_id = ANY($1::text[]) ORDER BY permission_id',
      [retiredPermissionIds],
    );
    const retiredById = new Map(
      retiredCatalogue.rows.map((row) => [row.permission_id, row.assignable]),
    );
    assert.equal(retiredById.size, retiredPermissionIds.length,
      'all retired aliases must remain in the database catalogue');
    for (const permissionId of retiredPermissionIds) {
      assert.equal(retiredById.get(permissionId), false,
        'retired alias must remain non-assignable: ' + permissionId);
    }
    const installmentObjects = await pool.query(
      "SELECT to_regclass('dr.patient_installment_plans') AS plans, " +
      "to_regclass('dr.patient_installments') AS schedule, " +
      "to_regclass('dr.patient_installment_receipts') AS receipts, " +
      "to_regclass('dr.patient_installment_payment_reversals') AS reversals, " +
      "to_regclass('dr.patient_installment_plan_events') AS events, " +
      "to_regclass('dr.patient_installment_plan_number_seq') AS plan_numbers, " +
      "to_regclass('dr.patient_installment_receipt_number_seq') AS receipt_numbers, " +
      "to_regclass('dr.patient_installment_one_downpayment_idx') AS one_downpayment_index, " +
      "(SELECT count(*)::integer FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid " +
      "JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='dr' " +
      "AND t.tgname IN ('patient_installment_plan_schedule_check','patient_installment_schedule_rows_check')) AS schedule_trigger_count",
    );
    for (const [name, value] of Object.entries(installmentObjects.rows[0])) {
      assert.notEqual(value, null, 'installment schema object must exist: ' + name);
    }

    const installmentFunctions = await pool.query(
      "SELECT p.proname, p.prosecdef, pg_get_userbyid(p.proowner) AS owner, " +
      "has_function_privilege('dr_host_runtime', p.oid, 'EXECUTE') AS runtime_execute, " +
      "EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl " +
      "WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE') AS public_execute " +
      "FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace " +
      "WHERE n.nspname = 'dr' AND p.proname = ANY($1::text[]) ORDER BY p.proname",
      [['validate_finance_payment_allocation', 'validate_insurer_settlement_allocation', 'validate_installment_receipt_insert', 'validate_installment_payment_reversal_insert', 'validate_installment_ledger_links_deferred', 'validate_installment_plan_schedule']],
    );
    assert.equal(installmentFunctions.rowCount, 6);
    assert.equal(installmentObjects.rows[0].schedule_trigger_count, 2);
    for (const fn of installmentFunctions.rows) {
      assert.equal(fn.prosecdef, true, fn.proname + ' must execute with its restricted owner');
      assert.equal(fn.owner, 'dr_host_migrator', fn.proname + ' owner must be the migration role');
      assert.equal(fn.runtime_execute, true, fn.proname + ' must be executable by Host Runtime');
      assert.equal(fn.public_execute, false, fn.proname + ' must not be executable by PUBLIC');
    }

    const installmentPrivileges = await pool.query(
      "SELECT " +
      "has_table_privilege('dr_host_runtime', 'dr.patient_installment_plans', 'SELECT') AS plan_read, " +
      "has_column_privilege('dr_host_runtime', 'dr.patient_installment_plans', 'notes', 'UPDATE') AS plan_notes_update, " +
      "has_column_privilege('dr_host_runtime', 'dr.patient_installment_plans', 'total_amount_rial', 'UPDATE') AS plan_terms_update, " +
      "has_table_privilege('dr_host_runtime', 'dr.patient_installment_receipts', 'SELECT') AS receipt_read, " +
      "has_table_privilege('dr_host_runtime', 'dr.patient_installment_receipts', 'UPDATE') AS receipt_update, " +
      "has_table_privilege('dr_host_runtime', 'dr.patient_installment_receipts', 'DELETE') AS receipt_delete, " +
      "has_table_privilege('dr_host_runtime', 'dr.patient_installment_payment_reversals', 'UPDATE') AS reversal_update, " +
      "has_table_privilege('dr_host_runtime', 'dr.patient_installment_payment_reversals', 'DELETE') AS reversal_delete, " +
      "has_table_privilege('dr_host_runtime', 'dr.patient_installment_plan_events', 'UPDATE') AS event_update, " +
      "has_table_privilege('dr_host_runtime', 'dr.patient_installment_plan_events', 'DELETE') AS event_delete, " +
      "has_column_privilege('dr_host_runtime', 'dr.patient_installments', 'paid_amount_rial', 'UPDATE') AS installment_paid_update, " +
      "has_column_privilege('dr_host_runtime', 'dr.patient_installments', 'amount_rial', 'UPDATE') AS installment_amount_update, " +
      "has_column_privilege('dr_host_runtime', 'dr.patient_installments', 'due_date_jalali', 'UPDATE') AS installment_due_date_update, " +
      "has_table_privilege('dr_host_runtime', 'dr.patient_installments', 'DELETE') AS installment_delete, " +
      "has_table_privilege('dr_host_runtime', 'dr.finance_ledger_entries', 'UPDATE') AS ledger_table_update, " +
      "has_table_privilege('dr_host_runtime', 'dr.finance_ledger_entries', 'DELETE') AS ledger_table_delete, " +
      "has_column_privilege('dr_host_runtime', 'dr.finance_ledger_entries', 'amount_rial', 'UPDATE') AS ledger_amount_update, " +
      "has_column_privilege('dr_host_runtime', 'dr.finance_ledger_entries', 'entry_type', 'INSERT') AS ledger_entry_type_insert",
    );
    const installmentPrivilege = installmentPrivileges.rows[0];
    assert.equal(installmentPrivilege.plan_read, true);
    assert.equal(installmentPrivilege.plan_notes_update, true);
    assert.equal(installmentPrivilege.plan_terms_update, false);
    assert.equal(installmentPrivilege.receipt_read, true);
    assert.equal(installmentPrivilege.receipt_update, false);
    assert.equal(installmentPrivilege.receipt_delete, false);
    assert.equal(installmentPrivilege.reversal_update, false);
    assert.equal(installmentPrivilege.reversal_delete, false);
    assert.equal(installmentPrivilege.event_update, false);
    assert.equal(installmentPrivilege.event_delete, false);
    assert.equal(installmentPrivilege.installment_paid_update, true);
    assert.equal(installmentPrivilege.installment_amount_update, false);
    assert.equal(installmentPrivilege.installment_due_date_update, false);
    assert.equal(installmentPrivilege.installment_delete, false);
    assert.equal(installmentPrivilege.ledger_table_update, false);
    assert.equal(installmentPrivilege.ledger_table_delete, false);
    assert.equal(installmentPrivilege.ledger_amount_update, false);
    assert.equal(installmentPrivilege.ledger_entry_type_insert, true);

    const identityTables = await pool.query(
      "SELECT to_regclass('dr.device_enrollment_challenges') AS challenges, " +
      "to_regclass('dr.devices') AS devices, " +
      "to_regclass('dr.user_sessions') AS sessions, " +
      "to_regclass('dr.device_auth_challenges') AS auth_challenges, " +
      "to_regclass('dr.device_login_rate_limits') AS device_limits, " +
      "to_regclass('dr.user_login_rate_limits') AS user_limits"
    );
    for (const value of Object.values(identityTables.rows[0])) assert.notEqual(value, null);

    // This test is explicitly confined to dr_host_integration_poc, a disposable DB.
    // Reset all synthetic rows so the suite is repeatable without touching the separate POC DB.
    await pool.query(`
      TRUNCATE TABLE
        dr.idempotency_records,
        dr.audit_events,
        dr.user_permission_grants,
        dr.user_sessions,
        dr.device_auth_challenges,
        dr.device_login_rate_limits,
        dr.user_login_rate_limits,
        dr.devices,
        dr.device_enrollment_challenges,
        dr.business_number_counters,
        dr.users,
        dr.permission_catalogue,
        dr.clinic_instance,
        dr.security_guard
      RESTART IDENTITY CASCADE
    `);
    await pool.query('INSERT INTO dr.security_guard (singleton) VALUES (TRUE)');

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
      const ordinaryStaffId = randomUUID();
      const permissionId = `poc.test.${randomUUID().replaceAll('-', '')}`;
      const requestId = randomUUID();
      const idempotencyKey = randomUUID();

      await client.query(
        `INSERT INTO dr.users (user_id, username, username_normalized, display_name, password_hash, is_manager)
         VALUES ($1, 'manager-one', 'manager-one', 'Manager One', 'poc-test-hash-long-enough-1', TRUE),
                ($2, 'manager-two', 'manager-two', 'Manager Two', 'poc-test-hash-long-enough-2', TRUE)`,
        [managerOne, managerTwo],
      );
      await client.query(
        `INSERT INTO dr.staff_members (id, full_name, position_code, status)
         VALUES ($1, 'Operator One', 'operator', 'active')`,
        [ordinaryStaffId],
      );
      await client.query(
        `INSERT INTO dr.users
          (user_id, username, username_normalized, display_name, password_hash, is_manager, staff_id)
         VALUES ($1, 'operator-one', 'operator-one', 'Operator One',
                 'poc-test-hash-long-enough-3', FALSE, $2)`,
        [ordinaryUser, ordinaryStaffId],
      );
      await client.query('SAVEPOINT ordinary_account_requires_staff');
      await assert.rejects(
        () => client.query(
          `INSERT INTO dr.users
            (user_id, username, username_normalized, display_name, password_hash, is_manager)
           VALUES ($1, 'operator-without-staff', 'operator-without-staff', 'Invalid Operator',
                   'poc-test-hash-long-enough-4', FALSE)`,
          [randomUUID()],
        ),
        (error) => error.code === '23514',
      );
      await client.query('ROLLBACK TO SAVEPOINT ordinary_account_requires_staff');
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
    const raceSuffix = randomUUID().replaceAll('-', '').slice(0, 12);
    const raceUsernameOne = `race-manager-${raceSuffix}-one`;
    const raceUsernameTwo = `race-manager-${raceSuffix}-two`;
    await pool.query(
      `INSERT INTO dr.users (user_id, username, username_normalized, display_name, password_hash, is_manager)
       VALUES ($1, $3, $3, 'Race Manager One', 'poc-test-hash-race-one', TRUE),
              ($2, $4, $4, 'Race Manager Two', 'poc-test-hash-race-two', TRUE)`,
      [concurrentManagerOne, concurrentManagerTwo, raceUsernameOne, raceUsernameTwo],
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
      // Attach the rejection assertion immediately. The database is expected to
      // reject this competing update after the first transaction commits; delaying
      // the handler makes Node report a transient unhandled rejection.
      const competingDisableAssertion = assert.rejects(
        competingDisable,
        (error) => error.code === '23514',
      );
      await new Promise((resolve) => setTimeout(resolve, 75));
      await firstClient.query('COMMIT');
      await competingDisableAssertion;
      await secondClient.query('ROLLBACK');
      const activeAfterRace = await pool.query(
        `SELECT
           (SELECT count(*) FROM dr.users WHERE user_id IN ($1, $2) AND is_manager = TRUE AND is_active = TRUE) AS user_count,
           (SELECT active_manager_count FROM dr.security_guard WHERE singleton = TRUE) AS guard_count`,
        [concurrentManagerOne, concurrentManagerTwo],
      );
      assert.equal(activeAfterRace.rows[0].user_count, '1');
      assert.equal(activeAfterRace.rows[0].guard_count, '1');
    } finally {
      try { await firstClient.query('ROLLBACK'); } catch { /* The transaction may already be committed. */ }
      try { await secondClient.query('ROLLBACK'); } catch { /* The transaction may already be rolled back. */ }
      firstClient.release();
      secondClient.release();
    }

    // Device enrollment is Manager-approved, bound to an Ed25519 key, and one-time.
    const nonManagerId = randomUUID();
    const nonManagerStaffId = randomUUID();
    const operatorUsername = `identity-operator-${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    await pool.query(
      `INSERT INTO dr.staff_members (id, full_name, position_code, status)
       VALUES ($1, 'Identity Operator', 'operator', 'active')`,
      [nonManagerStaffId],
    );
    await pool.query(
      'INSERT INTO dr.users (user_id, username, username_normalized, display_name, password_hash, is_manager, staff_id) ' +
      'VALUES ($1, $2, $2, $3, $4, FALSE, $5)',
      [nonManagerId, operatorUsername, 'Identity Operator', 'poc-test-identity-password', nonManagerStaffId],
    );
    const deviceKeyPair = createDeviceKeyPair();
    const enrollment = await issueDeviceEnrollmentChallenge(pool, {
      managerUserId: concurrentManagerTwo,
      deviceName: '  Reception   Laptop  ',
      publicKeyPem: deviceKeyPair.publicKeyPem,
    });
    assert.equal(enrollment.deviceName, 'Reception Laptop');
    assert.match(enrollment.devicePublicKeyFingerprint, /^[a-f0-9]{64}$/);
    const storedChallenge = await pool.query(
      'SELECT challenge_token_hash FROM dr.device_enrollment_challenges WHERE challenge_id = $1',
      [enrollment.challengeId],
    );
    assert.equal(storedChallenge.rows[0].challenge_token_hash.trim(), hashOpaqueToken(enrollment.challenge));
    assert.notEqual(storedChallenge.rows[0].challenge_token_hash.trim(), enrollment.challenge);
    await assert.rejects(
      () => issueDeviceEnrollmentChallenge(pool, {
        managerUserId: nonManagerId,
        deviceName: 'Unapproved Laptop',
        publicKeyPem: createDeviceKeyPair().publicKeyPem,
      }),
      (error) => error.code === 'MANAGER_REQUIRED',
    );

    const anotherDeviceKeyPair = createDeviceKeyPair();
    const wrongProof = signDeviceChallenge(anotherDeviceKeyPair.privateKeyPem, enrollment.challenge);
    await assert.rejects(
      () => completeDeviceEnrollment(pool, { challenge: enrollment.challenge, signature: wrongProof }),
      (error) => error.code === 'INVALID_PROOF',
    );
    const proof = signDeviceChallenge(deviceKeyPair.privateKeyPem, enrollment.challenge);
    const enrolledDevice = await completeDeviceEnrollment(pool, {
      challenge: enrollment.challenge,
      signature: proof,
    });
    assert.equal(enrolledDevice.devicePublicKeyFingerprint, enrollment.devicePublicKeyFingerprint);
    await assert.rejects(
      () => completeDeviceEnrollment(pool, { challenge: enrollment.challenge, signature: proof }),
      (error) => error.code === 'CHALLENGE_UNAVAILABLE',
    );

    // Login requires both the user password and a fresh signature by the enrolled device.
    const managerPassword = 'integration-only-manager-password';
    const managerPasswordHash = await hashPassword(managerPassword);
    await pool.query(
      'UPDATE dr.users SET password_hash = $2, auth_version = auth_version + 1 WHERE user_id = $1',
      [concurrentManagerTwo, managerPasswordHash],
    );

    const wrongProofChallenge = await issueDeviceAuthenticationChallenge(pool, {
      deviceId: enrolledDevice.deviceId,
    });
    assert.ok(wrongProofChallenge);
    const wrongLoginProof = signDeviceChallenge(anotherDeviceKeyPair.privateKeyPem, wrongProofChallenge.challenge);
    assert.equal(await loginWithPassword(pool, {
      deviceId: enrolledDevice.deviceId,
      username: raceUsernameTwo,
      password: managerPassword,
      challenge: wrongProofChallenge.challenge,
      signature: wrongLoginProof,
    }), null);

    const badPasswordChallenge = await issueDeviceAuthenticationChallenge(pool, {
      deviceId: enrolledDevice.deviceId,
    });
    const badPasswordProof = signDeviceChallenge(deviceKeyPair.privateKeyPem, badPasswordChallenge.challenge);
    assert.equal(await loginWithPassword(pool, {
      deviceId: enrolledDevice.deviceId,
      username: raceUsernameTwo,
      password: 'incorrect-integration-password',
      challenge: badPasswordChallenge.challenge,
      signature: badPasswordProof,
    }), null);

    const loginChallenge = await issueDeviceAuthenticationChallenge(pool, {
      deviceId: enrolledDevice.deviceId,
    });
    const loginProof = signDeviceChallenge(deviceKeyPair.privateKeyPem, loginChallenge.challenge);
    const session = await loginWithPassword(pool, {
      deviceId: enrolledDevice.deviceId,
      username: raceUsernameTwo.toUpperCase(),
      password: managerPassword,
      challenge: loginChallenge.challenge,
      signature: loginProof,
    });
    assert.ok(session);
    const storedSession = await pool.query(
      'SELECT access_token_hash FROM dr.user_sessions WHERE session_id = $1',
      [session.sessionId],
    );
    assert.equal(storedSession.rows[0].access_token_hash.trim(), hashOpaqueToken(session.accessToken));
    assert.notEqual(storedSession.rows[0].access_token_hash.trim(), session.accessToken);
    const authenticated = await authenticateUserSession(pool, {
      accessToken: session.accessToken,
      deviceId: enrolledDevice.deviceId,
    });
    assert.equal(authenticated.userId, concurrentManagerTwo);
    assert.equal(await authenticateUserSession(pool, {
      accessToken: session.accessToken,
      deviceId: randomUUID(),
    }), null);

    // Consumed authentication challenges cannot be replayed to create sessions.
    assert.equal(await loginWithPassword(pool, {
      deviceId: enrolledDevice.deviceId,
      username: raceUsernameTwo,
      password: managerPassword,
      challenge: loginChallenge.challenge,
      signature: loginProof,
    }), null);

    await pool.query('UPDATE dr.users SET auth_version = auth_version + 1 WHERE user_id = $1', [concurrentManagerTwo]);
    assert.equal(await authenticateUserSession(pool, {
      accessToken: session.accessToken,
      deviceId: enrolledDevice.deviceId,
    }), null);
    const renewedChallenge = await issueDeviceAuthenticationChallenge(pool, {
      deviceId: enrolledDevice.deviceId,
    });
    const renewedProof = signDeviceChallenge(deviceKeyPair.privateKeyPem, renewedChallenge.challenge);
    const renewedSession = await loginWithPassword(pool, {
      deviceId: enrolledDevice.deviceId,
      username: raceUsernameTwo,
      password: managerPassword,
      challenge: renewedChallenge.challenge,
      signature: renewedProof,
    });
    assert.ok(renewedSession);

    // Exercise the real HTTP identity API. Actor identity for Manager-only
    // operations must come from the authenticated session, never request JSON.
    const identityApiServer = createHostServer({ pool, allowPlainHttpForTests: true });
    await new Promise((resolve, reject) => {
      identityApiServer.once('error', reject);
      identityApiServer.listen(0, '127.0.0.1', resolve);
    });
    const identityApiAddress = identityApiServer.address();
    const identityApiBase = 'http://127.0.0.1:' + identityApiAddress.port;
    try {
      const missingRequestProof = await fetch(identityApiBase + '/api/v1/auth/device-challenge', {
        method: 'POST',
        headers: { 'x-dr-device-id': enrolledDevice.deviceId },
      });
      assert.equal(missingRequestProof.status, 401);
      assert.deepEqual(await missingRequestProof.json(), { error: 'DEVICE_PROOF_REQUIRED' });

      const tamperedBody = '{"probe":"original"}';
      const tamperedOptions = signedDeviceRequestOptions({
        deviceId: enrolledDevice.deviceId, keyPair: deviceKeyPair, method: 'POST',
        url: identityApiBase + '/api/v1/auth/device-challenge',
        headers: { 'content-type': 'application/json' },
        body: tamperedBody,
      });
      tamperedOptions.body = '{"probe":"modified"}';
      const tamperedRequest = await fetch(identityApiBase + '/api/v1/auth/device-challenge', tamperedOptions);
      assert.equal(tamperedRequest.status, 401);

      const staleRequestOptions = signedDeviceRequestOptions({
        deviceId: enrolledDevice.deviceId, keyPair: deviceKeyPair, method: 'POST',
        url: identityApiBase + '/api/v1/auth/device-challenge',
        timestamp: String(Date.now() - 120_000),
      });
      const staleRequest = await fetch(identityApiBase + '/api/v1/auth/device-challenge', staleRequestOptions);
      assert.equal(staleRequest.status, 401);

      const replayUrl = identityApiBase + '/api/v1/auth/device-challenge';
      const replayOptions = signedDeviceRequestOptions({
        deviceId: enrolledDevice.deviceId, keyPair: deviceKeyPair, method: 'POST', url: replayUrl,
      });
      const firstSignedUse = await fetch(replayUrl, replayOptions);
      assert.equal(firstSignedUse.status, 200);
      const replayedRequest = await fetch(replayUrl, replayOptions);
      assert.equal(replayedRequest.status, 401);
      assert.deepEqual(await replayedRequest.json(), { error: 'DEVICE_PROOF_REJECTED' });

      const unauthenticatedSession = await fetchSignedDeviceRequest(identityApiBase + '/api/v1/auth/session', {
        deviceId: enrolledDevice.deviceId, keyPair: deviceKeyPair,
      });
      assert.equal(unauthenticatedSession.status, 401);

      const deviceChallengeResponse = await fetchSignedDeviceRequest(identityApiBase + '/api/v1/auth/device-challenge', {
        deviceId: enrolledDevice.deviceId, keyPair: deviceKeyPair, method: 'POST',
      });
      assert.equal(deviceChallengeResponse.status, 200);
      const apiDeviceChallenge = await deviceChallengeResponse.json();
      const apiLoginResponse = await fetchSignedDeviceRequest(identityApiBase + '/api/v1/auth/login', {
        deviceId: enrolledDevice.deviceId, keyPair: deviceKeyPair, method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          username: raceUsernameTwo,
          password: managerPassword,
          challenge: apiDeviceChallenge.challenge,
          signature: signDeviceChallenge(deviceKeyPair.privateKeyPem, apiDeviceChallenge.challenge),
        }),
      });
      assert.equal(apiLoginResponse.status, 200);
      const apiSession = await apiLoginResponse.json();
      assert.match(apiSession.accessToken, /^[A-Za-z0-9_-]{43}$/);

      const sessionResponse = await fetchSignedDeviceRequest(identityApiBase + '/api/v1/auth/session', {
        deviceId: enrolledDevice.deviceId, keyPair: deviceKeyPair,
        headers: { authorization: 'Bearer ' + apiSession.accessToken },
      });
      assert.equal(sessionResponse.status, 200);
      const sessionView = await sessionResponse.json();
      assert.equal(sessionView.userId, concurrentManagerTwo);
      assert.equal(sessionView.isManager, true);

      const apiEnrolledKeyPair = createDeviceKeyPair();
      const actorSpoofResponse = await fetchSignedDeviceRequest(identityApiBase + '/api/v1/devices/enrollment-challenges', {
        deviceId: enrolledDevice.deviceId, keyPair: deviceKeyPair, method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + renewedSession.accessToken },
        body: JSON.stringify({
          deviceName: 'API enrollment test device',
          publicKeyPem: apiEnrolledKeyPair.publicKeyPem,
          managerUserId: nonManagerId,
        }),
      });
      assert.equal(actorSpoofResponse.status, 400);

      const enrollmentChallengeResponse = await fetchSignedDeviceRequest(identityApiBase + '/api/v1/devices/enrollment-challenges', {
        deviceId: enrolledDevice.deviceId, keyPair: deviceKeyPair, method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + apiSession.accessToken },
        body: JSON.stringify({
          deviceName: 'API enrollment test device',
          publicKeyPem: apiEnrolledKeyPair.publicKeyPem,
        }),
      });
      assert.equal(enrollmentChallengeResponse.status, 200);
      const apiEnrollmentChallenge = await enrollmentChallengeResponse.json();
      const completeEnrollmentResponse = await fetch(identityApiBase + '/api/v1/devices/enroll', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          challenge: apiEnrollmentChallenge.challenge,
          signature: signDeviceChallenge(apiEnrolledKeyPair.privateKeyPem, apiEnrollmentChallenge.challenge),
        }),
      });
      assert.equal(completeEnrollmentResponse.status, 201);
      const apiEnrolledDevice = await completeEnrollmentResponse.json();

      const revokeResponse = await fetchSignedDeviceRequest(identityApiBase + '/api/v1/devices/' + apiEnrolledDevice.deviceId + '/revoke', {
        deviceId: enrolledDevice.deviceId, keyPair: deviceKeyPair, method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + apiSession.accessToken },
        body: JSON.stringify({ reason: 'Integration API revoke' }),
      });
      assert.equal(revokeResponse.status, 200);
      assert.deepEqual(await revokeResponse.json(), { revoked: true, deviceId: apiEnrolledDevice.deviceId });

      const logoutResponse = await fetchSignedDeviceRequest(identityApiBase + '/api/v1/auth/logout', {
        deviceId: enrolledDevice.deviceId, keyPair: deviceKeyPair, method: 'POST',
        headers: { authorization: 'Bearer ' + apiSession.accessToken },
      });
      assert.equal(logoutResponse.status, 200);
      assert.deepEqual(await logoutResponse.json(), { loggedOut: true });

      const afterLogoutResponse = await fetchSignedDeviceRequest(identityApiBase + '/api/v1/auth/session', {
        deviceId: enrolledDevice.deviceId, keyPair: deviceKeyPair,
        headers: { authorization: 'Bearer ' + apiSession.accessToken },
      });
      assert.equal(afterLogoutResponse.status, 401);

      const revokedDeviceChallenge = await fetchSignedDeviceRequest(identityApiBase + '/api/v1/auth/device-challenge', {
        deviceId: apiEnrolledDevice.deviceId, keyPair: apiEnrolledKeyPair, method: 'POST',
      });
      assert.equal(revokedDeviceChallenge.status, 401);
    } finally {
      await new Promise((resolve, reject) => identityApiServer.close((error) => error ? reject(error) : resolve()));
    }

    // Eight failed attempts lock the account centrally; a correct password
    // remains blocked until the lock expires.
    const operatorPassword = 'integration-only-operator-password';
    const operatorHash = await hashPassword(operatorPassword);
    await pool.query(
      'UPDATE dr.users SET password_hash = $2, auth_version = auth_version + 1 WHERE user_id = $1',
      [nonManagerId, operatorHash],
    );
    for (let attemptNumber = 1; attemptNumber <= 8; attemptNumber += 1) {
      const rateChallenge = await issueDeviceAuthenticationChallenge(pool, {
        deviceId: enrolledDevice.deviceId,
      });
      const rateProof = signDeviceChallenge(deviceKeyPair.privateKeyPem, rateChallenge.challenge);
      assert.equal(await loginWithPassword(pool, {
        deviceId: enrolledDevice.deviceId,
        username: operatorUsername,
        password: 'wrong-operator-password',
        challenge: rateChallenge.challenge,
        signature: rateProof,
      }), null);
    }
    const rateLimitState = await pool.query(
      'SELECT attempt_count, locked_until > clock_timestamp() AS is_locked ' +
      'FROM dr.user_login_rate_limits WHERE user_id = $1',
      [nonManagerId],
    );
    assert.equal(rateLimitState.rows[0].attempt_count, 8);
    assert.equal(rateLimitState.rows[0].is_locked, true);
    const blockedCorrectLoginChallenge = await issueDeviceAuthenticationChallenge(pool, {
      deviceId: enrolledDevice.deviceId,
    });
    const blockedCorrectLoginProof = signDeviceChallenge(deviceKeyPair.privateKeyPem, blockedCorrectLoginChallenge.challenge);
    assert.equal(await loginWithPassword(pool, {
      deviceId: enrolledDevice.deviceId,
      username: operatorUsername,
      password: operatorPassword,
      challenge: blockedCorrectLoginChallenge.challenge,
      signature: blockedCorrectLoginProof,
    }), null);

    assert.equal(await revokeDevice(pool, {
      managerUserId: concurrentManagerTwo,
      deviceId: enrolledDevice.deviceId,
      reason: 'POC revocation test',
    }), true);
    assert.equal(await authenticateUserSession(pool, {
      accessToken: renewedSession.accessToken,
      deviceId: enrolledDevice.deviceId,
    }), null);
    assert.equal(await issueDeviceAuthenticationChallenge(pool, {
      deviceId: enrolledDevice.deviceId,
    }), null);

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

    const failureMigrationSql = 'CREATE TABLE dr.poc_should_rollback (id INTEGER); SELECT dr.poc_missing_function();';
    const failureMigrationVersion = completeMigrationSet.at(-1).version + 1;
    const failureMigration = {
      version: failureMigrationVersion,
      name: String(failureMigrationVersion).padStart(4, '0') + '_failure_injection_test.sql',
      sql: failureMigrationSql,
      checksum: createHash('sha256').update(failureMigrationSql, 'utf8').digest('hex'),
    };
    await assert.rejects(() => runMigrations(pool, [...completeMigrationSet, failureMigration]));
    const rollbackCheck = await pool.query(
      `SELECT to_regclass('dr.poc_should_rollback') AS table_name, ` +
      '(SELECT count(*) FROM dr_meta.dr_schema_migrations WHERE version = $1) AS failed_migration_count',
      [failureMigrationVersion],
    );
    assert.equal(rollbackCheck.rows[0].table_name, null);
    assert.equal(rollbackCheck.rows[0].failed_migration_count, '0');

    const runtimeConfig = loadConfig({
      ...process.env,
      PGUSER: 'dr_host_runtime',
      PGPASSWORD: process.env.DR_HOST_RUNTIME_PASSWORD,
    });
    const runtimePool = createPostgresPool(runtimeConfig.postgres);
    try {
      const runtimeProbe = await runtimePool.query('SELECT 1 AS alive');
      assert.equal(runtimeProbe.rows[0].alive, 1);
      const runtimeJalaliDomainProbe = await runtimePool.query(
        "SELECT $1::dr.jalali_date::text AS value", ['1406-01-01'],
      );
      assert.equal(runtimeJalaliDomainProbe.rows[0].value, '1406-01-01');
      await assert.rejects(
        () => runtimePool.query("SELECT $1::dr.jalali_date", ['1405-12-30']),
        (error) => error.code === '23514',
      );
      await assert.rejects(
        () => runtimePool.query("SELECT $1::dr.jalali_date", ['1405-01-01garbage']),
        (error) => error.code === '23514',
      );
      const runtimeIdentityRead = await runtimePool.query(
        'SELECT user_id, username_normalized, password_hash, is_active, is_manager, auth_version FROM dr.users LIMIT 1',
      );
      assert.equal(runtimeIdentityRead.rowCount, 1);
      const runtimePatientProjection = await runtimePool.query(
        'SELECT id, file_number, national_id_normalized, first_name, last_name, phone, mobile, address, ' +
        'registration_date_jalali, is_active, first_name_normalized, last_name_normalized, mobile_search, phone_search ' +
        'FROM dr.patients LIMIT 0',
      );
      assert.equal(runtimePatientProjection.rowCount, 0);
      const runtimeExpenseReversalPrivileges = await runtimePool.query(
        "SELECT has_table_privilege(current_user, 'dr.expense_reversals', 'SELECT') AS can_read, " +
        "has_column_privilege(current_user, 'dr.expense_reversals', 'amount_rial', 'INSERT') AS can_insert_amount, " +
        "has_table_privilege(current_user, 'dr.expense_reversals', 'UPDATE') AS can_update, " +
        "has_column_privilege(current_user, 'dr.expense_reversals', 'created_at_utc', 'INSERT') AS can_forge_timestamp",
      );
      assert.deepEqual(runtimeExpenseReversalPrivileges.rows[0], {
        can_read: true, can_insert_amount: true, can_update: false, can_forge_timestamp: false,
      });
      await assert.rejects(
        () => runtimePool.query('UPDATE dr.expense_reversals SET reason = $2 WHERE expense_id = $1::uuid',
          [randomUUID(), 'runtime tamper']),
        (error) => error.code === '42501',
      );

      // The Host startup backfill runs as dr_host_runtime. PostgreSQL requires
      // SELECT as well as UPDATE on each Gregorian target column because its
      // UPDATE predicate checks that the current target value IS NULL.
      const runtimeDateBackfillPrivileges = await runtimePool.query(
        "SELECT table_name || '.' || column_name AS column_name " +
        "FROM (VALUES " +
        "('dr.patients','birth_date_gregorian'), " +
        "('dr.patients','registration_date_gregorian'), " +
        "('dr.treatment_events','service_date_gregorian'), " +
        "('dr.treatment_events','referral_expiry_snapshot_gregorian'), " +
        "('dr.treatment_clinical_versions','service_date_gregorian'), " +
        "('dr.clinic_service_tariff_versions','effective_from_gregorian'), " +
        "('dr.clinic_service_tariff_versions','effective_to_gregorian'), " +
        "('dr.insurance_contracts','effective_from_gregorian'), " +
        "('dr.insurance_contracts','expiry_date_gregorian'), " +
        "('dr.tariff_versions','effective_from_gregorian'), " +
        "('dr.tariff_versions','effective_to_gregorian'), " +
        "('dr.patient_insurance_referrals','issued_date_gregorian'), " +
        "('dr.patient_insurance_referrals','expiry_date_gregorian') " +
        ") AS required(table_name, column_name) " +
        "WHERE NOT has_column_privilege(current_user, table_name, column_name, 'SELECT') " +
        "   OR NOT has_column_privilege(current_user, table_name, column_name, 'UPDATE') " +
        "ORDER BY 1",
      );
      assert.deepEqual(runtimeDateBackfillPrivileges.rows, []);
      await runtimePool.query(
        'SELECT birth_date_gregorian, registration_date_gregorian FROM dr.patients LIMIT 0',
      );
      await assert.rejects(
        () => runtimePool.query('SELECT created_at_utc FROM dr.patients LIMIT 1'),
        (error) => error.code === '42501',
      );
      await assert.rejects(
        () => runtimePool.query(
          'INSERT INTO dr.patients (id, file_number, national_id_normalized, first_name, last_name, registration_date_jalali, is_active) ' +
          "VALUES ('00000000-0000-4000-8000-000000000091', 991, '0000000000', 'Denied', 'Runtime', '1405-01-01', FALSE)",
        ),
        (error) => error.code === '42501',
      );
      await assert.rejects(
        () => runtimePool.query("UPDATE dr.patients SET created_at_utc = clock_timestamp() WHERE file_number = 101"),
        (error) => error.code === '42501',
      );
      const hostServer = createHostServer({ pool: runtimePool, allowPlainHttpForTests: true });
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
      const runtimeCommandMetadata = await runtimePool.query(
        'SELECT (SELECT count(*) FROM dr.permission_catalogue)::integer AS permissions, ' +
        '(SELECT count(*) FROM dr.user_permission_grants)::integer AS grants, ' +
        '(SELECT count(*) FROM dr.idempotency_records)::integer AS idempotency_rows, ' +
        '(SELECT count(*) FROM dr.business_number_counters)::integer AS counters',
      );
      assert.equal(runtimeCommandMetadata.rows[0].permissions, 0);
      assert.equal(runtimeCommandMetadata.rows[0].grants, 0);
      assert.equal(runtimeCommandMetadata.rows[0].idempotency_rows, 0);
      assert.equal(runtimeCommandMetadata.rows[0].counters, 0);
      const runtimePrivileges = await runtimePool.query(
        "SELECT " +
        "has_table_privilege(current_user, 'dr.permission_catalogue', 'SELECT') AS catalogue_read, " +
        "has_table_privilege(current_user, 'dr.permission_catalogue', 'UPDATE') AS catalogue_write, " +
        "has_table_privilege(current_user, 'dr.user_permission_grants', 'SELECT') AS grant_read, " +
        "has_table_privilege(current_user, 'dr.user_permission_grants', 'INSERT') AS grant_insert, " +
        "has_table_privilege(current_user, 'dr.user_permission_grants', 'DELETE') AS grant_delete, " +
        "has_table_privilege(current_user, 'dr.user_permission_grants', 'UPDATE') AS grant_update, " +
        "has_table_privilege(current_user, 'dr.audit_events', 'INSERT') AS audit_append, " +
        "has_table_privilege(current_user, 'dr.audit_events', 'UPDATE') AS audit_update, " +
        "has_table_privilege(current_user, 'dr.idempotency_records', 'SELECT') AS idempotency_read, " +
        "has_table_privilege(current_user, 'dr.idempotency_records', 'INSERT') AS idempotency_append, " +
        "has_table_privilege(current_user, 'dr.business_number_counters', 'UPDATE') AS counter_table_update, " +
        "has_column_privilege(current_user, 'dr.business_number_counters', 'next_value', 'UPDATE') AS counter_value_update, " +
        "has_column_privilege(current_user, 'dr.business_number_counters', 'updated_at', 'UPDATE') AS counter_timestamp_update, " +
        "has_column_privilege(current_user, 'dr.users', 'created_at', 'SELECT') AS user_created_at_read, " +
        "has_column_privilege(current_user, 'dr.patients', 'address', 'SELECT') AS patient_profile_address_read, " +
        "has_column_privilege(current_user, 'dr.patients', 'address', 'UPDATE') AS patient_profile_address_write, " +
        "has_column_privilege(current_user, 'dr.patients', 'created_at_utc', 'SELECT') AS patient_created_at_read, " +
        "has_column_privilege(current_user, 'dr.patients', 'created_at_utc', 'UPDATE') AS patient_created_at_write, " +
        "has_column_privilege(current_user, 'dr.patients', 'national_id_normalized', 'INSERT') AS patient_nid_insert, " +
        "has_column_privilege(current_user, 'dr.patients', 'is_active', 'INSERT') AS patient_active_override_insert, " +
        "has_table_privilege(current_user, 'dr.patients', 'UPDATE') AS patient_table_update",
      );
      assert.equal(runtimePrivileges.rows[0].catalogue_read, true);
      assert.equal(runtimePrivileges.rows[0].catalogue_write, false);
      assert.equal(runtimePrivileges.rows[0].grant_read, true);
      // Host uses INSERT for Manager-authorized grants and DELETE for revocation;
      // immutable grant history deliberately has no UPDATE privilege.
      assert.equal(runtimePrivileges.rows[0].grant_insert, true);
      assert.equal(runtimePrivileges.rows[0].grant_delete, true);
      assert.equal(runtimePrivileges.rows[0].grant_update, false);
      assert.equal(runtimePrivileges.rows[0].audit_append, true);
      assert.equal(runtimePrivileges.rows[0].audit_update, false);
      assert.equal(runtimePrivileges.rows[0].idempotency_read, true);
      assert.equal(runtimePrivileges.rows[0].idempotency_append, true);
      assert.equal(runtimePrivileges.rows[0].counter_table_update, false);
      assert.equal(runtimePrivileges.rows[0].counter_value_update, true);
      assert.equal(runtimePrivileges.rows[0].counter_timestamp_update, true);
      assert.equal(runtimePrivileges.rows[0].user_created_at_read, false);
      assert.equal(runtimePrivileges.rows[0].patient_profile_address_read, true);
      assert.equal(runtimePrivileges.rows[0].patient_profile_address_write, true);
      assert.equal(runtimePrivileges.rows[0].patient_created_at_read, false);
      assert.equal(runtimePrivileges.rows[0].patient_created_at_write, false);
      assert.equal(runtimePrivileges.rows[0].patient_nid_insert, true);
      assert.equal(runtimePrivileges.rows[0].patient_active_override_insert, false);
      assert.equal(runtimePrivileges.rows[0].patient_table_update, false);
      await runtimePool.query('SELECT * FROM dr.business_number_counters');
      await assert.rejects(
        () => runtimePool.query('SELECT * FROM dr.device_request_nonces'),
        (error) => error.code === '42501',
      );
      await assert.rejects(
        () => runtimePool.query('DELETE FROM dr.device_request_nonces'),
        (error) => error.code === '42501',
      );

      const runtimeAuthorizationMetadata = await runtimePool.query(
        'SELECT ' +
        '(SELECT count(*) FROM dr.permission_catalogue) AS permission_count, ' +
        '(SELECT count(*) FROM dr.user_permission_grants) AS grant_count',
      );
      // This role check intentionally runs after the first disposable-fixture
      // truncate and before canonical permissions are reseeded for the live query.
      // A zero row count is expected; successful SELECT proves the privilege exists.
      assert.equal(runtimeAuthorizationMetadata.rows[0].permission_count, '0');
      assert.equal(runtimeAuthorizationMetadata.rows[0].grant_count, '0');
      await assert.rejects(
        () => runtimePool.query(
          "INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version) " +
          "VALUES ('poc.runtime.forbidden', 'forbidden', TRUE, 'poc')",
        ),
        (error) => error.code === '42501',
      );
      const runtimeGrantCleanup = await runtimePool.query('DELETE FROM dr.user_permission_grants');
      assert.equal(runtimeGrantCleanup.rowCount, 0);
      await assert.rejects(
        () => runtimePool.query('UPDATE dr.user_permission_grants SET granted_at = clock_timestamp()'),
        (error) => error.code === '42501',
      );
    } finally {
      await runtimePool.end();
    }

    // First-run rehearsal on the disposable integration database after clearing all synthetic rows.
    await pool.query(`
      TRUNCATE TABLE
        dr.idempotency_records,
        dr.audit_events,
        dr.user_permission_grants,
        dr.user_sessions,
        dr.device_auth_challenges,
        dr.device_login_rate_limits,
        dr.user_login_rate_limits,
        dr.devices,
        dr.device_enrollment_challenges,
        dr.business_number_counters,
        dr.users,
        dr.permission_catalogue,
        dr.clinic_instance,
        dr.security_guard
      RESTART IDENTITY CASCADE
    `);
    await pool.query('INSERT INTO dr.security_guard (singleton) VALUES (TRUE)');
    // Migrations seed immutable reference permissions before first-run bootstrap.
    // Restore one real canonical permission after the Runtime privilege rehearsal
    // deliberately cleared the catalogue; bootstrap must never run with an empty catalogue.
    await pool.query(
      'INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version) ' +
      'VALUES ($1, $2, TRUE, $3)',
      ['patient.profile.view', 'View the ordinary patient profile', 'v0.3'],
    );

    await pool.query(`
      CREATE FUNCTION dr.poc_reject_bootstrap_device_audit()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $bootstrap$
      BEGIN
        IF NEW.command_id = 'host.bootstrap.first_device' THEN
          RAISE EXCEPTION 'POC injected bootstrap audit failure' USING ERRCODE = 'P0001';
        END IF;
        RETURN NEW;
      END;
      $bootstrap$;
      CREATE TRIGGER poc_reject_bootstrap_device_audit
      BEFORE INSERT ON dr.audit_events
      FOR EACH ROW EXECUTE FUNCTION dr.poc_reject_bootstrap_device_audit();
    `);
    const failedBootstrapKey = createDeviceKeyPair();
    await assert.rejects(
      () => bootstrapFirstManager(pool, {
        username: 'clinicowner',
        displayName: 'Clinic Owner',
        password: 'first-manager-integration-password',
        deviceName: 'Initial Host PC',
        deviceId: randomUUID(),
        publicKeyPem: failedBootstrapKey.publicKeyPem,
        privateKeyPem: failedBootstrapKey.privateKeyPem,
      }),
      (error) => error.code === 'P0001',
    );
    const failedBootstrapState = await pool.query(`
      SELECT
        (SELECT count(*) FROM dr.clinic_instance) AS clinic_count,
        (SELECT count(*) FROM dr.users) AS user_count,
        (SELECT count(*) FROM dr.devices) AS device_count,
        (SELECT count(*) FROM dr.device_enrollment_challenges) AS enrollment_count,
        (SELECT count(*) FROM dr.audit_events) AS audit_count,
        (SELECT count(*) FROM dr.permission_catalogue) AS permission_count,
        (SELECT active_manager_count FROM dr.security_guard WHERE singleton = TRUE) AS manager_count,
        (SELECT manager_state_version FROM dr.security_guard WHERE singleton = TRUE) AS manager_state_version
    `);
    assert.deepEqual(failedBootstrapState.rows[0], {
      clinic_count: '0',
      user_count: '0',
      device_count: '0',
      enrollment_count: '0',
      audit_count: '0',
      permission_count: '1',
      manager_count: '0',
      manager_state_version: '0',
    });
    await pool.query('DROP TRIGGER poc_reject_bootstrap_device_audit ON dr.audit_events');
    await pool.query('DROP FUNCTION dr.poc_reject_bootstrap_device_audit()');

    const initialManagerPassword = 'first-manager-integration-password';
    const initialDeviceKeyPair = createDeviceKeyPair();
    const initialDeviceId = randomUUID();
    const firstRun = await bootstrapFirstManager(pool, {
      username: 'ClinicOwner',
      displayName: 'Clinic Owner',
      password: initialManagerPassword,
      deviceName: 'Initial Host PC',
      deviceId: initialDeviceId,
      publicKeyPem: initialDeviceKeyPair.publicKeyPem,
      privateKeyPem: initialDeviceKeyPair.privateKeyPem,
      timeZone: 'Asia/Tehran',
    });
    assert.equal(firstRun.deviceId, initialDeviceId);
    assert.equal(firstRun.username, 'clinicowner');
    assert.match(firstRun.clinicInstanceId, /^[0-9a-f-]{36}$/i);
    assert.match(firstRun.devicePublicKeyFingerprint, /^[a-f0-9]{64}$/);
    const firstRunState = await pool.query(`
      SELECT
        (SELECT count(*) FROM dr.clinic_instance) AS clinic_count,
        (SELECT count(*) FROM dr.users WHERE is_manager = TRUE AND is_active = TRUE) AS manager_count,
        (SELECT count(*) FROM dr.devices WHERE status = 'active') AS active_device_count,
        (SELECT count(*) FROM dr.audit_events WHERE command_id IN ('host.bootstrap.first_manager', 'host.bootstrap.first_device')) AS bootstrap_audit_count,
        (SELECT time_zone FROM dr.clinic_instance WHERE singleton = TRUE) AS time_zone,
        (SELECT manager_state_version FROM dr.security_guard WHERE singleton = TRUE) AS manager_state_version
    `);
    assert.deepEqual(firstRunState.rows[0], {
      clinic_count: '1',
      manager_count: '1',
      active_device_count: '1',
      bootstrap_audit_count: '2',
      time_zone: 'Asia/Tehran',
      manager_state_version: '1',
    });


    // Exercise inventory projection guards after the first Manager exists so
    // both item and movement actor references point to a real, bootstrapped user.
    const inventoryRuntimePool = createPostgresPool(runtimeConfig.postgres);
    try {
        const runtimeInventoryProjectionPrivileges = await inventoryRuntimePool.query(
          "SELECT has_table_privilege(current_user, 'dr.inventory_balance_projections', 'SELECT') AS can_read, " +
          "has_column_privilege(current_user, 'dr.inventory_balance_projections', 'item_id', 'INSERT') AS can_create_zero_row, " +
          "has_column_privilege(current_user, 'dr.inventory_balance_projections', 'current_quantity', 'INSERT') AS can_seed_quantity, " +
          "has_column_privilege(current_user, 'dr.inventory_balance_projections', 'current_quantity', 'UPDATE') AS can_update_quantity, " +
          "has_table_privilege(current_user, 'dr.inventory_balance_projections', 'UPDATE') AS can_update_table",
        );
        assert.deepEqual(runtimeInventoryProjectionPrivileges.rows[0], {
          can_read: true, can_create_zero_row: true, can_seed_quantity: false,
          can_update_quantity: false, can_update_table: false,
        });
  
        const inventoryFixtureId = randomUUID();
        await inventoryRuntimePool.query(
          'INSERT INTO dr.inventory_items ' +
          '(id, item_code, name, normalized_name, category_code, unit_code, is_active, created_by_user_id) ' +
          'VALUES ($1::uuid, $2, $3, $4, $5, $6, TRUE, $7::uuid)',
          [inventoryFixtureId, 'INV-' + randomUUID().replaceAll('-', '').slice(0, 12),
            'Integration stock item', 'integration stock item', 'poc', 'unit', firstRun.managerUserId],
        );
        await inventoryRuntimePool.query(
          'INSERT INTO dr.inventory_balance_projections (item_id) VALUES ($1::uuid)',
          [inventoryFixtureId],
        );
        const writeInventoryMovement = (kind, quantity, signedQuantity) => inventoryRuntimePool.query(
          'INSERT INTO dr.inventory_movements ' +
          '(id, item_id, movement_kind, quantity, signed_quantity, movement_date_jalali, reason, ' +
          'actor_user_id, actor_label_snapshot, source_idempotency_key) ' +
          'VALUES ($1::uuid, $2::uuid, $3, $4::numeric, $5::numeric, $6::dr.jalali_date, $7, $8::uuid, $9, $10::uuid)',
          [randomUUID(), inventoryFixtureId, kind, quantity, signedQuantity, '1405-01-01',
            'inventory projection integration fixture', firstRun.managerUserId, 'Clinic Owner', randomUUID()],
        );
        await writeInventoryMovement('opening', '10.000', '10.000');
        await writeInventoryMovement('inbound', '5.000', '5.000');
        await writeInventoryMovement('outbound', '2.000', '-2.000');
        await assert.rejects(
          () => writeInventoryMovement('outbound', '20.000', '-20.000'),
          (error) => error.code === '23514' && error.constraint === 'inventory_balance_nonnegative_guard',
        );
        await assert.rejects(
          () => writeInventoryMovement('opening', '1.000', '1.000'),
          (error) => error.code === '23514' && error.constraint === 'inventory_opening_once_guard',
        );
        const inventoryProjectionAfterMovements = await inventoryRuntimePool.query(
          'SELECT current_quantity::text AS current_quantity, source_movement_version::text AS source_movement_version ' +
          'FROM dr.inventory_balance_projections WHERE item_id = $1::uuid',
          [inventoryFixtureId],
        );
        assert.deepEqual(inventoryProjectionAfterMovements.rows[0], {
          current_quantity: '13.000', source_movement_version: '3',
        });
        const inventoryMovementCount = await inventoryRuntimePool.query(
          'SELECT COUNT(*)::integer AS movement_count FROM dr.inventory_movements WHERE item_id = $1::uuid',
          [inventoryFixtureId],
        );
        assert.equal(inventoryMovementCount.rows[0].movement_count, 3);
        await assert.rejects(
          () => inventoryRuntimePool.query(
            'UPDATE dr.inventory_balance_projections SET current_quantity = 999.000 WHERE item_id = $1::uuid',
            [inventoryFixtureId],
          ),
          (error) => error.code === '42501',
        );
        await assert.rejects(
          () => inventoryRuntimePool.query(
            'INSERT INTO dr.inventory_balance_projections (item_id, current_quantity) VALUES ($1::uuid, 999.000)',
            [randomUUID()],
          ),
          (error) => error.code === '42501',
        );
  
        const concurrentOutboundResults = await Promise.allSettled([
          writeInventoryMovement('outbound', '8.000', '-8.000'),
          writeInventoryMovement('outbound', '8.000', '-8.000'),
        ]);
        const concurrentSuccesses = concurrentOutboundResults.filter((result) => result.status === 'fulfilled');
        const concurrentFailures = concurrentOutboundResults.filter((result) => result.status === 'rejected');
        assert.equal(concurrentSuccesses.length, 1,
          'only one concurrent outbound movement may consume the available stock');
        assert.equal(concurrentFailures.length, 1);
        assert.equal(concurrentFailures[0].reason.code, '23514');
        assert.equal(concurrentFailures[0].reason.constraint, 'inventory_balance_nonnegative_guard');
        const inventoryProjectionAfterConcurrentMovements = await inventoryRuntimePool.query(
          'SELECT current_quantity::text AS current_quantity, source_movement_version::text AS source_movement_version ' +
          'FROM dr.inventory_balance_projections WHERE item_id = $1::uuid',
          [inventoryFixtureId],
        );
        assert.deepEqual(inventoryProjectionAfterConcurrentMovements.rows[0], {
          current_quantity: '5.000', source_movement_version: '4',
        });
        const inventoryMovementCountAfterConcurrency = await inventoryRuntimePool.query(
          'SELECT COUNT(*)::integer AS movement_count FROM dr.inventory_movements WHERE item_id = $1::uuid',
          [inventoryFixtureId],
        );
        assert.equal(inventoryMovementCountAfterConcurrency.rows[0].movement_count, 4);
    } finally {
      await inventoryRuntimePool.end();
    }

    // PostgreSQL-level checks for the Manager-only, append-only expense reversal ledger.
    const expenseManager = await pool.query(
      'SELECT user_id::text AS user_id FROM dr.users WHERE username_normalized = $1 AND is_active = TRUE AND is_manager = TRUE',
      ['clinicowner'],
    );
    assert.equal(expenseManager.rowCount, 1);
    const expenseOrdinaryStaffId = randomUUID();
    const expenseOrdinaryUserId = randomUUID();
    const expenseOrdinaryUsername = 'expense-reversal-operator-' + randomUUID().replaceAll('-', '').slice(0, 12);
    await pool.query(
      'INSERT INTO dr.staff_members (id, full_name, position_code, status) VALUES ($1::uuid, $2, $3, $4)',
      [expenseOrdinaryStaffId, 'Expense Reversal Operator', 'operator', 'active'],
    );
    await pool.query(
      'INSERT INTO dr.users (user_id, username, username_normalized, display_name, password_hash, is_manager, staff_id) ' +
      'VALUES ($1::uuid, $2, $2, $3, $4, FALSE, $5::uuid)',
      [expenseOrdinaryUserId, expenseOrdinaryUsername, 'Expense Reversal Operator',
        'poc-test-expense-password-hash', expenseOrdinaryStaffId],
    );
    const ordinaryExpenseActor = await pool.query(
      'SELECT user_id::text AS user_id FROM dr.users WHERE user_id = $1::uuid AND is_active = TRUE AND is_manager = FALSE',
      [expenseOrdinaryUserId],
    );
    assert.equal(ordinaryExpenseActor.rowCount, 1);
    const expenseFixtureId = randomUUID();
    await pool.query(
      'INSERT INTO dr.expenses ' +
      '(id, expense_date_jalali, expense_date_gregorian, category_label, description, amount_rial, method_code, created_by_user_id, creator_label_snapshot) ' +
      'VALUES ($1::uuid, $2::dr.jalali_date, $3::date, $4, $5, $6::bigint, $7, $8::uuid, $9)',
      [expenseFixtureId, '1405-08-01', '2026-10-23', 'integration', 'Expense reversal guard fixture', '1000',
        'cash', expenseManager.rows[0].user_id, 'Clinic Owner'],
    );
    const firstPartialReversalId = randomUUID();
    const secondPartialReversalId = randomUUID();
    const insertExpenseReversal = (id, value, actorId, dateJalali = '1405-08-06', dateGregorian = '2026-10-28') => pool.query(
      'INSERT INTO dr.expense_reversals ' +
      '(id, expense_id, reversal_date_jalali, reversal_date_gregorian, amount_rial, reason, created_by_user_id, creator_label_snapshot) ' +
      'VALUES ($1::uuid, $2::uuid, $3::dr.jalali_date, $4::date, $5::bigint, $6, $7::uuid, $8)',
      [id, expenseFixtureId, dateJalali, dateGregorian, value, 'Integration reversal fixture', actorId, 'Clinic Owner'],
    );
    await insertExpenseReversal(firstPartialReversalId, '400', expenseManager.rows[0].user_id);
    await insertExpenseReversal(secondPartialReversalId, '600', expenseManager.rows[0].user_id);
    const exactReversalAggregate = await pool.query(
      'SELECT e.amount_rial::text AS gross_rial, COALESCE(SUM(r.amount_rial),0)::text AS reversed_rial, ' +
      '(e.amount_rial-COALESCE(SUM(r.amount_rial),0))::text AS remaining_rial ' +
      'FROM dr.expenses e LEFT JOIN dr.expense_reversals r ON r.expense_id=e.id ' +
      'WHERE e.id=$1::uuid GROUP BY e.id',
      [expenseFixtureId],
    );
    assert.deepEqual(exactReversalAggregate.rows[0], {
      gross_rial: '1000', reversed_rial: '1000', remaining_rial: '0',
    });
    await assert.rejects(
      () => insertExpenseReversal(randomUUID(), '1', expenseManager.rows[0].user_id),
      (error) => error.code === '23514',
    );
    await assert.rejects(
      () => insertExpenseReversal(randomUUID(), '1', ordinaryExpenseActor.rows[0].user_id),
      (error) => error.code === '42501',
    );
    await assert.rejects(
      () => insertExpenseReversal(randomUUID(), '1', expenseManager.rows[0].user_id, '1405-07-30', '2026-10-22'),
      (error) => error.code === '23514',
    );
    await assert.rejects(
      () => pool.query('UPDATE dr.expense_reversals SET reason = $2 WHERE id = $1::uuid',
        [firstPartialReversalId, 'tampered reversal']),
      (error) => error.code === '55000',
    );
    await assert.rejects(
      () => pool.query('DELETE FROM dr.expense_reversals WHERE id = $1::uuid', [secondPartialReversalId]),
      (error) => error.code === '55000',
    );


    // Concurrent partial reversals must serialize on the expense key. Two
    // simultaneous 600-Rial reversals against a 1,000-Rial expense cannot both commit.
    const raceExpenseId = randomUUID();
    await pool.query(
      'INSERT INTO dr.expenses ' +
      '(id, expense_date_jalali, expense_date_gregorian, category_label, description, amount_rial, method_code, created_by_user_id, creator_label_snapshot) ' +
      'VALUES ($1::uuid, $2::dr.jalali_date, $3::date, $4, $5, $6::bigint, $7, $8::uuid, $9)',
      [raceExpenseId, '1405-08-01', '2026-10-23', 'integration', 'Concurrent reversal guard fixture', '1000',
        'cash', expenseManager.rows[0].user_id, 'Clinic Owner'],
    );
    const concurrentReversal = (id) => pool.query(
      'INSERT INTO dr.expense_reversals ' +
      '(id, expense_id, reversal_date_jalali, reversal_date_gregorian, amount_rial, reason, created_by_user_id, creator_label_snapshot) ' +
      'VALUES ($1::uuid, $2::uuid, $3::dr.jalali_date, $4::date, $5::bigint, $6, $7::uuid, $8)',
      [id, raceExpenseId, '1405-08-06', '2026-10-28', '600',
        'Concurrent reversal integration fixture', expenseManager.rows[0].user_id, 'Clinic Owner'],
    );
    const concurrentOutcomes = await Promise.allSettled([
      concurrentReversal(randomUUID()),
      concurrentReversal(randomUUID()),
    ]);
    assert.equal(concurrentOutcomes.filter((result) => result.status === 'fulfilled').length, 1);
    const rejectedConcurrent = concurrentOutcomes.find((result) => result.status === 'rejected');
    assert.equal(rejectedConcurrent.reason.code, '23514');
    const concurrentTotal = await pool.query(
      'SELECT COALESCE(SUM(amount_rial),0)::text AS reversed_rial ' +
      'FROM dr.expense_reversals WHERE expense_id=$1::uuid',
      [raceExpenseId],
    );
    assert.equal(concurrentTotal.rows[0].reversed_rial, '600');

    const firstLoginChallenge = await issueDeviceAuthenticationChallenge(pool, { deviceId: initialDeviceId });
    assert.ok(firstLoginChallenge);
    const firstLoginSession = await loginWithPassword(pool, {
      deviceId: initialDeviceId,
      username: 'clinicowner',
      password: initialManagerPassword,
      challenge: firstLoginChallenge.challenge,
      signature: signDeviceChallenge(initialDeviceKeyPair.privateKeyPem, firstLoginChallenge.challenge),
    });
    assert.ok(firstLoginSession);
    const firstAuthenticated = await authenticateUserSession(pool, {
      accessToken: firstLoginSession.accessToken,
      deviceId: initialDeviceId,
    });
    assert.equal(firstAuthenticated.isManager, true);
    assert.equal(firstAuthenticated.username, 'ClinicOwner');

    const secondBootstrapDeviceKey = createDeviceKeyPair();
    await assert.rejects(
      () => bootstrapFirstManager(pool, {
        username: 'second-owner',
        displayName: 'Second Owner',
        password: 'another-first-manager-password',
        deviceName: 'Second Host',
        deviceId: randomUUID(),
        publicKeyPem: secondBootstrapDeviceKey.publicKeyPem,
        privateKeyPem: secondBootstrapDeviceKey.privateKeyPem,
      }),
      (error) => error.code === 'BOOTSTRAP_ALREADY_COMPLETED',
    );
    const managerCountAfterRetry = await pool.query('SELECT count(*) AS count FROM dr.users WHERE is_manager = TRUE AND is_active = TRUE');
    assert.equal(managerCountAfterRetry.rows[0].count, '1');

    const commandPermissionId = 'poc.integration.counter.allocate';
    await pool.query(
      'INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version) ' +
      'VALUES ($1, $2, FALSE, $3)',
      [commandPermissionId, 'Integration-only Manager command', 'poc-integration'],
    );

    // The test setup truncates the canonical catalogue while clearing synthetic
    // identities. Recreate the exact production query permission before calling
    // the HTTPS route so the authorization executor tests the real permission gate.
    await pool.query(
      'INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version) ' +
      'VALUES ($1, $2, TRUE, $3)',
      ['user.directory.view', 'View the account directory projection', 'v0.3'],
    );
    await pool.query(
      'INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version) ' +
      'VALUES ($1, $2, TRUE, $3)',
      ['patient.directory.search', 'Search the safe patient directory projection', 'v0.3'],
    );
    await pool.query(
      'INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version) ' +
      'VALUES ($1, $2, TRUE, $3)',
      ['patient.profile.create', 'Create a patient profile through the Host command', 'v0.3'],
    );
    await pool.query(
      'INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version) ' +
      'VALUES ($1, $2, TRUE, $3)',
      ['patient.form_options.view', 'Read active patient profile form options', 'v1.0'],
    );
    await pool.query(
      'INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version) ' +
      'VALUES ($1, $2, FALSE, $3)',
      ['clinic.options.add', 'Manager-only patient form option creation', 'v1.0'],
    );
    await pool.query(
      'INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version) ' +
      'VALUES ($1, $2, FALSE, $3)',
      ['clinic.options.edit', 'Manager-only patient form option editing', 'v1.0'],
    );
    const firstPatientId = randomUUID();
    const secondPatientId = randomUUID();
    await pool.query(
      'INSERT INTO dr.patients ' +
      '(id, file_number, national_id_normalized, first_name, last_name, phone, mobile, registration_date_jalali) ' +
      'VALUES ($1, 101, $2, $3, $4, $5, $6, $7::dr.jalali_date), ' +
      '($8, 202, $9, $10, $11, $12, $13, $14::dr.jalali_date)',
      [
        firstPatientId, '0123456789', 'علی', 'رضایی', '۰۲۱-۱۲۳۴۵۶۷۸', '۰۹۱۲۱۲۳۴۵۶۷', '1405-01-01',
        secondPatientId, '9876543210', 'مینا', 'محمدی', '021-12345679', '09121234568', '1405-01-02',
      ],
    );
    await assert.rejects(
      () => pool.query(
        'INSERT INTO dr.patients (id, file_number, national_id_normalized, first_name, last_name, mobile, registration_date_jalali) ' +
        "VALUES ($1, '303', '0123456789', 'تکراری', 'کدملی', '09000000000', '1405-01-03'::dr.jalali_date)",
        [randomUUID()],
      ),
      (error) => error.code === '23505',
    );
    await assert.rejects(
      () => pool.query(
        'INSERT INTO dr.patients (id, file_number, national_id_normalized, first_name, last_name, mobile, registration_date_jalali) ' +
        "VALUES ($1, 304, '123', 'نام', 'نام خانوادگی', '09000000001', '1405-01-03'::dr.jalali_date)",
        [randomUUID()],
      ),
      (error) => error.code === '23514',
    );
    await assert.rejects(
      () => pool.query(
        'INSERT INTO dr.patients (id, file_number, first_name, last_name, mobile, registration_date_jalali) ' +
        "VALUES ($1, 305, 'بدون', 'کدملی', '09000000002', '1405-01-03'::dr.jalali_date)",
        [randomUUID()],
      ),
      (error) => error.code === '23502',
    );
    await assert.rejects(
      () => pool.query(
        'INSERT INTO dr.patients (id, file_number, national_id_normalized, first_name, last_name, mobile, registration_date_jalali) ' +
        "VALUES ($1, 101, '1234567890', 'تکرار', 'شماره پرونده', '09000000003', '1405-01-03'::dr.jalali_date)",
        [randomUUID()],
      ),
      (error) => error.code === '23505',
    );

    // Exercise the pinned HTTPS Client adapter against the real Host HTTP stack
    // and PostgreSQL using the actual least-privilege Runtime role.
    const runtimeIdentityConfig = loadConfig({
      ...process.env,
      PGUSER: 'dr_host_runtime',
      PGPASSWORD: process.env.DR_HOST_RUNTIME_PASSWORD,
    });
    const runtimeIdentityPool = createPostgresPool(runtimeIdentityConfig.postgres);
    try {
      // Runtime needs the clinic timezone for Jalali workday and installment guards,
      // but must not receive table-wide access to other clinic configuration fields.
      const runtimeClinicTimezone = await runtimeIdentityPool.query(
        'SELECT time_zone FROM dr.clinic_instance WHERE singleton = TRUE',
      );
      assert.equal(runtimeClinicTimezone.rowCount, 1);
      const runtimeClinicPrivileges = await runtimeIdentityPool.query(
        'SELECT ' +
        "has_column_privilege(current_user, 'dr.clinic_instance', 'singleton', 'SELECT') AS can_read_singleton, " +
        "has_column_privilege(current_user, 'dr.clinic_instance', 'time_zone', 'SELECT') AS can_read_time_zone, " +
        "has_column_privilege(current_user, 'dr.clinic_instance', 'currency_code', 'SELECT') AS can_read_currency, " +
        "has_table_privilege(current_user, 'dr.clinic_instance', 'SELECT') AS can_read_table",
      );
      assert.deepEqual(runtimeClinicPrivileges.rows[0], {
        can_read_singleton: true,
        can_read_time_zone: true,
        can_read_currency: false,
        can_read_table: false,
      });
      const runtimeIdentityServer = createHostServer({
        pool: runtimeIdentityPool,
        tlsOptions: { key: hostTestPrivateKeyPem, cert: hostTestCertificatePem },
      });
      await new Promise((resolve, reject) => {
        runtimeIdentityServer.once('error', reject);
        runtimeIdentityServer.listen(0, '127.0.0.1', resolve);
      });
      const runtimeAddress = runtimeIdentityServer.address();
      const runtimeBase = 'https://127.0.0.1:' + runtimeAddress.port;
      const runtimeTrustBundle = createHostTrustBundle({
        certificatePem: hostTestCertificatePem,
        serverName: '127.0.0.1',
      });
      const runtimeClient = new HostIdentityClient({
        baseUrl: runtimeBase,
        trustBundle: runtimeTrustBundle,
        deviceIdentity: {
          deviceId: initialDeviceId,
          privateKeyPem: initialDeviceKeyPair.privateKeyPem,
        },
      });
      try {
        const runtimeSession = await runtimeClient.login({
          username: 'ClinicOwner',
          password: initialManagerPassword,
        });

        const commandKey = randomUUID();
        const counterKey = 'poc-command-' + randomUUID();
        const commandBody = Buffer.from('{"operation":"allocate-counter"}', 'utf8');
        let commandOperationCalls = 0;
        const commandInput = {
          accessToken: firstLoginSession.accessToken,
          deviceId: initialDeviceId,
          commandId: commandPermissionId,
          permissionId: commandPermissionId,
          idempotencyKey: commandKey,
          requestBodyBytes: commandBody,
          entityType: 'host_command',
          assertScope: async ({ actor }) => actor.isManager === true,
          operation: async ({ client }) => {
            commandOperationCalls += 1;
            await client.query(
              'INSERT INTO dr.business_number_counters (counter_key, next_value) ' +
              'VALUES ($1, 1) ON CONFLICT (counter_key) DO NOTHING',
              [counterKey],
            );
            const allocated = await client.query(
              'UPDATE dr.business_number_counters ' +
              'SET next_value = next_value + 1, updated_at = clock_timestamp() ' +
              'WHERE counter_key = $1 RETURNING next_value - 1 AS allocated',
              [counterKey],
            );
            return { counterKey, allocated: allocated.rows[0].allocated };
          },
        };
        const firstCommandResult = await executeAuthorizedCommand(runtimeIdentityPool, commandInput);
        assert.equal(firstCommandResult.allocated, '1');
        const replayedCommandResult = await executeAuthorizedCommand(runtimeIdentityPool, commandInput);
        assert.deepEqual(replayedCommandResult, firstCommandResult);
        assert.equal(commandOperationCalls, 1, 'idempotent retry must not repeat the handler');
        await assert.rejects(
          () => executeAuthorizedCommand(runtimeIdentityPool, {
            ...commandInput,
            requestBodyBytes: Buffer.from('{"operation":"different"}', 'utf8'),
          }),
          (error) => error.code === 'IDEMPOTENCY_KEY_REUSED' && error.status === 409,
        );
        const persistedCommandEffects = await pool.query(
          'SELECT ' +
          '(SELECT count(*) FROM dr.audit_events WHERE command_id = $1) AS audit_count, ' +
          '(SELECT count(*) FROM dr.idempotency_records WHERE actor_user_id = $2 AND command_id = $1 AND idempotency_key = $3) AS idempotency_count, ' +
          '(SELECT next_value FROM dr.business_number_counters WHERE counter_key = $4) AS next_counter',
          [commandPermissionId, firstRun.managerUserId, commandKey, counterKey],
        );
        assert.deepEqual(persistedCommandEffects.rows[0], {
          audit_count: '1',
          idempotency_count: '1',
          next_counter: '2',
        });
        await pool.query('DELETE FROM dr.business_number_counters WHERE counter_key = $1', [counterKey]);
        assert.equal(runtimeSession.userId, firstRun.managerUserId);
        assert.equal(runtimeSession.deviceId, initialDeviceId);
        assert.equal(runtimeSession.username, 'ClinicOwner');
        assert.equal(runtimeSession.isManager, true);

        const accountDirectory = await runtimeClient.query('user.directory.view', {
          criteria: { search: 'ClinicOwner' },
          page: { limit: 5 },
        });
        assert.equal(accountDirectory.version, 1);
        assert.equal(accountDirectory.queryId, 'user.directory.view');
        assert.equal(accountDirectory.items.length, 1);
        assert.equal(accountDirectory.items[0].username, 'ClinicOwner');
        assert.equal(accountDirectory.items[0].isManager, true);
        assert.equal(Object.hasOwn(accountDirectory.items[0], 'passwordHash'), false);
        assert.equal(Object.hasOwn(accountDirectory.items[0], 'username_normalized'), false);
        assert.equal(accountDirectory.page.nextCursor, null);

        const patientByNationalId = await runtimeClient.query('patient.directory.search', {
          criteria: { search: '۰۱۲۳۴۵۶۷۸۹' },
          page: { limit: 5 },
        });
        assert.equal(patientByNationalId.queryId, 'patient.directory.search');
        assert.equal(patientByNationalId.items.length, 1);
        assert.equal(patientByNationalId.items[0].patientId, firstPatientId);
        assert.equal(patientByNationalId.items[0].fileNumber, '101');
        assert.equal(patientByNationalId.items[0].firstName, 'علی');
        assert.equal(Object.hasOwn(patientByNationalId.items[0], 'nationalId'), false);
        assert.equal(Object.hasOwn(patientByNationalId.items[0], 'address'), false);
        assert.equal(Object.hasOwn(patientByNationalId.items[0], 'balance'), false);

        const patientByArabicName = await runtimeClient.query('patient.directory.search', {
          criteria: { search: 'علي رضايي' },
          page: { limit: 5 },
        });
        assert.equal(patientByArabicName.items.length, 1);
        assert.equal(patientByArabicName.items[0].patientId, firstPatientId);

        const patientByLandline = await runtimeClient.query('patient.directory.search', {
          criteria: { search: '۱۲۳۴۵۶۷۸' },
          page: { limit: 5 },
        });
        assert.equal(patientByLandline.items.length, 1);
        assert.equal(patientByLandline.items[0].patientId, firstPatientId);

        const patientByMobile = await runtimeClient.query('patient.directory.search', {
          criteria: { search: '۰۹۱۲۱۲۳۴۵۶۷' },
          page: { limit: 5 },
        });
        assert.equal(patientByMobile.items.length, 1);
        assert.equal(patientByMobile.items[0].patientId, firstPatientId);

        const patientByFileNumber = await runtimeClient.query('patient.directory.search', {
          criteria: { search: '202' },
          page: { limit: 5 },
        });
        assert.equal(patientByFileNumber.items.length, 1);
        assert.equal(patientByFileNumber.items[0].patientId, secondPatientId);

        const firstPatientPage = await runtimeClient.query('patient.directory.search', {
          criteria: {},
          page: { limit: 1 },
        });
        assert.equal(firstPatientPage.items.length, 1);
        assert.equal(firstPatientPage.items[0].fileNumber, '101');
        assert.equal(typeof firstPatientPage.page.nextCursor, 'string');
        const secondPatientPage = await runtimeClient.query('patient.directory.search', {
          criteria: {},
          page: { limit: 1, cursor: firstPatientPage.page.nextCursor },
        });
        assert.equal(secondPatientPage.items.length, 1);
        assert.equal(secondPatientPage.items[0].fileNumber, '202');
        assert.equal(secondPatientPage.page.nextCursor, null);

        // Exercise the new patient-form option migration using the real Runtime DB role.
        // Manager-only commands must write through the permission/audit pipeline, while
        // the read projection must see only active values and preserve ordering.
        const initialFormOptions = await runtimeClient.query('patient.form_options.view', {
          criteria: {},
          page: { limit: 10 },
        });
        assert.equal(initialFormOptions.queryId, 'patient.form_options.view');
        const getOptionValues = (response, optionSet) => {
          const group = response.items.find((item) => item.optionSet === optionSet);
          assert.ok(group, 'missing patient option set: ' + optionSet);
          return group.options.map((option) => option.value);
        };
        const initialEducationOptions = getOptionValues(initialFormOptions, 'education');
        const initialMaritalOptions = getOptionValues(initialFormOptions, 'maritalStatus');
        const initialAcquaintanceOptions = getOptionValues(initialFormOptions, 'acquaintance');
        assert.ok(initialEducationOptions.includes('کارشناسی'));
        assert.ok(initialMaritalOptions.includes('مجرد'));
        assert.ok(initialAcquaintanceOptions.includes('معرفی بیمار'));

        const addedPatientOption = 'آزمون یکپارچه ' + randomUUID();
        const addedPatientOptionCommand = await runtimeClient.command('clinic.options.add', {
          idempotencyKey: randomUUID(),
          payload: { optionSet: 'education', value: addedPatientOption },
        });
        assert.equal(addedPatientOptionCommand.commandId, 'clinic.options.add');
        assert.equal(addedPatientOptionCommand.result.value, addedPatientOption);

        const afterAddFormOptions = await runtimeClient.query('patient.form_options.view', {
          criteria: {},
          page: { limit: 10 },
        });
        const educationWithAddedOption = getOptionValues(afterAddFormOptions, 'education');
        assert.ok(educationWithAddedOption.includes(addedPatientOption));
        const reorderedEducationOptions = [
          ...educationWithAddedOption.slice(1),
          educationWithAddedOption[0],
        ];
        const editedPatientOptions = await runtimeClient.command('clinic.options.edit', {
          idempotencyKey: randomUUID(),
          payload: {
            education: reorderedEducationOptions,
            maritalStatus: getOptionValues(afterAddFormOptions, 'maritalStatus'),
            acquaintance: getOptionValues(afterAddFormOptions, 'acquaintance'),
          },
        });
        assert.equal(editedPatientOptions.commandId, 'clinic.options.edit');
        assert.equal(editedPatientOptions.result.updated, true);
        const afterReorderFormOptions = await runtimeClient.query('patient.form_options.view', {
          criteria: {},
          page: { limit: 10 },
        });
        assert.deepEqual(getOptionValues(afterReorderFormOptions, 'education'), reorderedEducationOptions);

        const deactivatedPatientOptions = await runtimeClient.command('clinic.options.edit', {
          idempotencyKey: randomUUID(),
          payload: {
            education: reorderedEducationOptions.filter((value) => value !== addedPatientOption),
            maritalStatus: getOptionValues(afterReorderFormOptions, 'maritalStatus'),
            acquaintance: getOptionValues(afterReorderFormOptions, 'acquaintance'),
          },
        });
        assert.equal(deactivatedPatientOptions.result.updated, true);
        const afterDeactivationFormOptions = await runtimeClient.query('patient.form_options.view', {
          criteria: {},
          page: { limit: 10 },
        });
        assert.equal(getOptionValues(afterDeactivationFormOptions, 'education').includes(addedPatientOption), false);
        const retainedHistoricalOption = await pool.query(
          'SELECT is_active FROM dr.patient_profile_options WHERE option_set = $1 AND option_value = $2',
          ['education', addedPatientOption],
        );
        assert.equal(retainedHistoricalOption.rowCount, 1);
        assert.equal(retainedHistoricalOption.rows[0].is_active, false);

        // Create a real patient through the signed HTTPS command route as the least-privilege Runtime role.
        const patientCreatePayload = {
          firstName: 'نرگس',
          lastName: 'آزادی',
          nationalId: '۲۲۲۲۲۲۲۲۲۲',
          birthDateJalali: '۱۳۷۸/۰۵/۱۲',
          gender: 'زن',
          mobile: '۰۹۱۲۱۲۳۴۵۶۹',
          address: 'تهران',
          education: 'کارشناسی',
        };
        const patientCreateKey = randomUUID();
        const createdPatientCommand = await runtimeClient.command('patient.profile.create', {
          idempotencyKey: patientCreateKey,
          payload: patientCreatePayload,
        });
        assert.equal(createdPatientCommand.version, 1);
        assert.equal(createdPatientCommand.commandId, 'patient.profile.create');
        assert.match(createdPatientCommand.result.entityId, /^[0-9a-f-]{36}$/i);
        assert.equal(createdPatientCommand.result.fileNumber, '1');
        assert.equal(createdPatientCommand.result.registrationDateJalali.length, 10);
        assert.equal(createdPatientCommand.result.firstName, 'نرگس');
        assert.equal(createdPatientCommand.result.lastName, 'آزادی');
        assert.equal(Object.hasOwn(createdPatientCommand.result, 'nationalId'), false);

        const idempotentPatientRetry = await runtimeClient.command('patient.profile.create', {
          idempotencyKey: patientCreateKey,
          payload: patientCreatePayload,
        });
        assert.deepEqual(idempotentPatientRetry, createdPatientCommand);

        await assert.rejects(
          () => runtimeClient.command('patient.profile.create', {
            idempotencyKey: patientCreateKey,
            payload: { ...patientCreatePayload, firstName: 'تغییر یافته' },
          }),
          (error) => error.code === 'IDEMPOTENCY_KEY_REUSED' && error.status === 409,
        );
        await assert.rejects(
          () => runtimeClient.command('patient.profile.create', {
            idempotencyKey: randomUUID(),
            payload: { ...patientCreatePayload, nationalId: '۱۲۳۴' },
          }),
          (error) => error.code === 'INVALID_NATIONAL_ID' && error.status === 400,
        );
        await assert.rejects(
          () => runtimeClient.command('patient.profile.create', {
            idempotencyKey: randomUUID(),
            payload: { ...patientCreatePayload, firstName: 'نام تکراری' },
          }),
          (error) => error.code === 'PATIENT_NATIONAL_ID_EXISTS' && error.status === 409,
        );
        const patientCreateEffects = await pool.query(
          'SELECT ' +
          '(SELECT count(*) FROM dr.patients WHERE national_id_normalized = $1) AS patient_count, ' +
          '(SELECT next_value FROM dr.business_number_counters WHERE counter_key = \'patient_file_number\') AS next_file_number, ' +
          '(SELECT count(*) FROM dr.audit_events WHERE command_id = \'patient.profile.create\' AND entity_id = $2) AS audit_count, ' +
          '(SELECT count(*) FROM dr.idempotency_records WHERE command_id = \'patient.profile.create\' AND idempotency_key = $3) AS idempotency_count',
          ['2222222222', createdPatientCommand.result.entityId, patientCreateKey],
        );
        assert.deepEqual(patientCreateEffects.rows[0], {
          patient_count: '1',
          next_file_number: '2',
          audit_count: '1',
          idempotency_count: '1',
        });

        const sessionRefresh = await runtimeClient.getSession();
        assert.equal(sessionRefresh.sessionId, runtimeSession.sessionId);
        assert.equal(sessionRefresh.isManager, true);

        const runtimeNewDeviceKey = createDeviceKeyPair();
        const runtimeEnrollmentChallenge = await runtimeClient.createEnrollmentChallenge({
          deviceName: 'Pinned HTTPS Client Integration Device',
          publicKeyPem: runtimeNewDeviceKey.publicKeyPem,
        });
        assert.equal(runtimeEnrollmentChallenge.deviceName, 'Pinned HTTPS Client Integration Device');
        assert.match(runtimeEnrollmentChallenge.challenge, /^[A-Za-z0-9_-]{43}$/);

        const runtimeEnrolledDevice = await completeClientDeviceEnrollment({
          baseUrl: runtimeBase,
          trustBundle: runtimeTrustBundle,
          challenge: runtimeEnrollmentChallenge.challenge,
          candidatePrivateKeyPem: runtimeNewDeviceKey.privateKeyPem,
        });
        assert.match(runtimeEnrolledDevice.deviceId, /^[0-9a-f-]{36}$/i);
        assert.equal(runtimeEnrolledDevice.deviceName, 'Pinned HTTPS Client Integration Device');

        const revoked = await runtimeClient.revokeDevice(
          runtimeEnrolledDevice.deviceId,
          'Client API integration test',
        );
        assert.equal(revoked.revoked, true);
        const storedRevokedDevice = await pool.query(
          'SELECT status FROM dr.devices WHERE device_id = $1',
          [runtimeEnrolledDevice.deviceId],
        );
        assert.equal(storedRevokedDevice.rows[0].status, 'revoked');

        assert.equal(await runtimeClient.logout(), true);
        const storedRevokedSession = await pool.query(
          'SELECT revoked_at IS NOT NULL AS revoked FROM dr.user_sessions WHERE session_id = $1',
          [runtimeSession.sessionId],
        );
        assert.equal(storedRevokedSession.rows[0].revoked, true);
        await assert.rejects(
          () => runtimeClient.getSession(),
          (error) => error.code === 'AUTHENTICATION_REQUIRED',
        );
      } finally {
        runtimeClient.close();
        await new Promise((resolve, reject) => runtimeIdentityServer.close(
          (error) => error ? reject(error) : resolve(),
        ));
      }


      // Prove the complete Windows trust path: the actual Host entry point
      // loads a DPAPI LocalMachine TLS identity in a separate process, while
      // the Client loads its own DPAPI CurrentUser device key from disk and
      // authenticates over the pinned HTTPS transport as the Runtime DB role.
      const temporaryHostRoot = await mkdtemp(path.join(tmpdir(), 'dr-host-process-e2e-'));
      const processIdentityPath = path.join(temporaryHostRoot, 'Host', 'host-tls-identity.json');
      const processClientDirectory = path.join(temporaryHostRoot, 'Client');
      const processDeviceIdentityPath = path.join(processClientDirectory, 'device-identity.json');
      const processTrustBundlePath = path.join(processClientDirectory, 'host-trust.json');
      let processHost = null;
      let processClosedPromise = null;
      let processPinnedAgent = null;
      let processBridge = null;
      // These diagnostics must outlive the inner try block because teardown
      // assertions run from its finally clause.
      let processOutput = '';
      let processSpawnError = null;
      try {
        await provisionHostTlsIdentity({ filePath: processIdentityPath });
        const processIdentityRecord = JSON.parse(await readFile(processIdentityPath, 'utf8'));
        const processTrustBundle = createHostTrustBundle({
          certificatePem: processIdentityRecord.certificatePem,
          serverName: '127.0.0.1',
        });
        await saveDeviceKeyPair({
          filePath: processDeviceIdentityPath,
          deviceId: initialDeviceId,
          keyPair: initialDeviceKeyPair,
        });
        await writeFile(processTrustBundlePath, JSON.stringify(processTrustBundle), {
          encoding: 'utf8',
          flag: 'wx',
          mode: 0o600,
        });
        const processPort = await reserveLoopbackPort();
        const processBaseUrl = 'https://127.0.0.1:' + processPort;
        const hostDirectory = fileURLToPath(new URL('../', import.meta.url));
        processHost = spawn(process.execPath, [
          '--import',
          // Node interprets a raw Windows drive path as a URL scheme. Pass
          // the preload module as an explicit file URL so child startup works
          // consistently on Windows and POSIX.
          new URL('../src/load-env.mjs', import.meta.url).href,
          fileURLToPath(new URL('../src/main.mjs', import.meta.url)),
        ], {
          cwd: hostDirectory,
          env: {
            ...process.env,
            PGHOST: config.postgres.host,
            PGPORT: String(config.postgres.port),
            PGDATABASE: config.postgres.database,
            PGUSER: 'dr_host_runtime',
            PGPASSWORD: process.env.DR_HOST_RUNTIME_PASSWORD,
            PGSSLMODE: 'disable',
            DR_HOST_BIND_ADDRESS: '127.0.0.1',
            DR_HOST_PORT: String(processPort),
            DR_HOST_TLS_IDENTITY_FILE: processIdentityPath,
            DR_HOST_SERVICE_MODE: '1',
          },
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
        });
        // Wait for 'close', not merely 'exit': the close event follows closure
        // of stdout/stderr, so the final shutdown diagnostics are fully captured.
        processClosedPromise = new Promise((resolve) => {
          processHost.once('close', (exitCode, signalCode) => resolve({ exitCode, signalCode }));
        });
        const appendProcessOutput = (chunk) => {
          processOutput = (processOutput + chunk.toString('utf8')).slice(-4_000);
        };
        processHost.stdout.on('data', appendProcessOutput);
        processHost.stderr.on('data', appendProcessOutput);
        processHost.once('error', (error) => {
          processSpawnError = error?.message || 'Unknown child-process launch error';
        });
        processPinnedAgent = createPinnedHttpsAgent(processTrustBundle);
        await waitForPinnedHostProcess({
          child: processHost,
          url: processBaseUrl + '/health/live',
          agent: processPinnedAgent,
          getOutput: () => processOutput,
          getSpawnError: () => processSpawnError,
        });

        const ipcHandlers = new Map();
        const ipcMainHarness = {
          handle(channel, handler) {
            if (ipcHandlers.has(channel)) throw new Error('Duplicate integration IPC handler: ' + channel);
            ipcHandlers.set(channel, handler);
          },
        };
        const invokeHostPocIpc = (channel, ...args) => {
          const handler = ipcHandlers.get(channel);
          if (!handler) throw new Error('Missing Host POC IPC handler: ' + channel);
          return handler(Object.freeze({ sender: 'trusted-integration-renderer' }), ...args);
        };
        processBridge = registerHostPocIdentityBridge({
          ipcMain: ipcMainHarness,
          isTrustedSender: (event) => event?.sender === 'trusted-integration-renderer',
          env: {
            DR_HOST_POC_ENABLED: '1',
            DR_HOST_POC_URL: processBaseUrl,
            DR_HOST_POC_TRUST_BUNDLE_FILE: processTrustBundlePath,
            DR_HOST_POC_DEVICE_IDENTITY_FILE: processDeviceIdentityPath,
          },
          getUserDataPath: () => processClientDirectory,
          expectedHostUrl: processBaseUrl,
        });
        assert.deepEqual(await invokeHostPocIpc('clinic-host-poc:status'), {
          enabled: true,
          configured: true,
          authenticated: false,
        });
        const processSession = await invokeHostPocIpc('clinic-host-poc:login', {
          username: 'ClinicOwner',
          password: initialManagerPassword,
        });
        assert.equal(processSession.userId, firstRun.managerUserId);
        assert.equal(processSession.deviceId, initialDeviceId);
        assert.equal(processSession.isManager, true);
        assert.equal(Object.hasOwn(processSession, 'accessToken'), false);
        const processSessionView = await invokeHostPocIpc('clinic-host-poc:session');
        assert.equal(processSessionView.sessionId, processSession.sessionId);
        assert.equal(await invokeHostPocIpc('clinic-host-poc:logout'), true);
        assert.deepEqual(await invokeHostPocIpc('clinic-host-poc:status'), {
          enabled: true,
          configured: true,
          authenticated: false,
        });
        const persistedProcessLogout = await pool.query(
          'SELECT revoked_at IS NOT NULL AS revoked FROM dr.user_sessions WHERE session_id = $1',
          [processSession.sessionId],
        );
        assert.equal(persistedProcessLogout.rows[0].revoked, true);
        assert.match(processOutput, /HTTPS listening on 127\.0\.0\.1:/);
      } finally {
        processBridge?.dispose();
        processPinnedAgent?.destroy();
        if (processHost) {
          const shutdownResult = await stopHostChildProcess(processHost, processClosedPromise);
          assert.equal(
            shutdownResult.graceful,
            true,
            'Host must honor the same stdin shutdown command used by the Windows SCM supervisor. '
              + 'alreadyExited=' + shutdownResult.alreadyExited
              + ', termination=' + (shutdownResult.termination || 'not-sent')
              + ', stopCommandWritten=' + shutdownResult.stopCommandWritten
              + ', stdinError=' + (shutdownResult.stdinError || 'none')
              + ', exitCode=' + shutdownResult.exitCode
              + ', signalCode=' + shutdownResult.signalCode
              + ', spawnError=' + (processSpawnError || 'none')
              + '. Captured Host output: ' + (processOutput || '(none)'),
          );
          assert.match(processOutput, /received SERVICE_CONTROL; shutting down/);
          assert.match(processOutput, /shutdown complete/);
          assert.equal(shutdownResult.exitCode, 0);
        }      // Exercise the installment domain through the real Runtime PostgreSQL role,
      // authorization/idempotency/audit executor and the migrated append-only ledger.
      // The workday callback is deliberately disabled only in this isolated DB test;
      // production registration retains assertCurrentWorkdayOpen.
      const installmentPermissionRows = [
        ['installment.patient.view', 'Read full installment plan details'],
        ['installment.register.view_all', 'Read the clinic-wide installment register'],
        ['installment.plan.create', 'Create a patient installment plan'],
        ['installment.plan.edit', 'Edit allowed installment plan notes'],
        ['installment.plan.void', 'Void an installment plan'],
        ['installment.payment.record', 'Record installment and down-payment receipts'],
        ['installment.payment.reverse', 'Reverse an installment receipt'],
        ['finance.patient_ledger.view', 'Read ordinary and installment patient finance balances'],
        ['finance.patient_payment.record', 'Record an ordinary patient receipt'],
      ];
      for (const [permissionId, description] of installmentPermissionRows) {
        await pool.query(
          'INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version) ' +
          'VALUES ($1, $2, TRUE, $3) ON CONFLICT (permission_id) DO NOTHING',
          [permissionId, description, 'v1.0'],
        );
      }

      const installmentDoctorId = randomUUID();
      const installmentTreatmentId = randomUUID();
      await pool.query(
        'INSERT INTO dr.staff_members (id, full_name, position_code, status) ' +
        "VALUES ($1::uuid, 'Integration Doctor', 'doctor', 'active')",
        [installmentDoctorId],
      );
      await pool.query(
        'INSERT INTO dr.treatment_events ' +
        '(id, patient_id, doctor_staff_id, performed_service_code, performed_service_name_snapshot, ' +
        'service_date_jalali, service_date_gregorian, treatment_mode, created_by_user_id, creator_label_snapshot) ' +
        "VALUES ($1::uuid, $2::uuid, $3::uuid, 'INT-01', 'Integration treatment', " +
        "'1405-01-10'::dr.jalali_date, '2026-03-30'::date, 'A', $4::uuid, 'Clinic Owner')",
        [installmentTreatmentId, firstPatientId, installmentDoctorId, firstRun.managerUserId],
      );
      await pool.query(
        'INSERT INTO dr.finance_ledger_entries ' +
        '(id, patient_id, account_type, entry_type, direction, amount_rial, treatment_id, source_key, description_snapshot, created_by_user_id) ' +
        "VALUES ($1::uuid, $2::uuid, 'patient_receivable', 'treatment_charge', 'debit', 10000, $3::uuid, $4, 'Integration debt', $5::uuid)",
        [randomUUID(), firstPatientId, installmentTreatmentId,
          'installment-integration-treatment:' + installmentTreatmentId, firstRun.managerUserId],
      );

      // The earlier Runtime Client scenario deliberately logs out and closes its
      // server. Start a fresh authenticated Runtime Client for the installment
      // end-to-end checks instead of reusing an expired session or block-scoped vars.
      const installmentServer = createHostServer({
        pool: runtimeIdentityPool,
        tlsOptions: { key: hostTestPrivateKeyPem, cert: hostTestCertificatePem },
      });
      await new Promise((resolve, reject) => {
        installmentServer.once('error', reject);
        installmentServer.listen(0, '127.0.0.1', resolve);
      });
      let installmentClient = null;
      t.after(async () => {
        installmentClient?.close();
        await new Promise((resolve, reject) => installmentServer.close(
          (error) => error ? reject(error) : resolve(),
        ));
      });
      const installmentAddress = installmentServer.address();
      const installmentBase = 'https://127.0.0.1:' + installmentAddress.port;
      const installmentTrustBundle = createHostTrustBundle({
        certificatePem: hostTestCertificatePem,
        serverName: '127.0.0.1',
      });
      installmentClient = new HostIdentityClient({
        baseUrl: installmentBase,
        trustBundle: installmentTrustBundle,
        deviceIdentity: {
          deviceId: initialDeviceId,
          privateKeyPem: initialDeviceKeyPair.privateKeyPem,
        },
      });
      const installmentSession = await installmentClient.login({
        username: 'ClinicOwner',
        password: initialManagerPassword,
      });

      const installmentCommands = registerInstallmentCommands(new Map(), {
        assertWorkdayOpen: async () => {},
        clock: () => new Date('2026-03-10T09:00:00.000Z'),
      });
      // The HostIdentityClient keeps its access token private; direct executor checks
      // use the still-active setup Manager session, as the earlier command test does.
      const runInstallmentCommand = async (commandId, payload) => {
        const definition = installmentCommands.get(commandId);
        assert.ok(definition, 'missing installment command: ' + commandId);
        return executeAuthorizedCommand(runtimeIdentityPool, {
          accessToken: firstLoginSession.accessToken,
          deviceId: initialDeviceId,
          commandId,
          permissionId: commandId,
          scopePayload: payload,
          idempotencyKey: randomUUID(),
          requestBodyBytes: Buffer.from(JSON.stringify(payload), 'utf8'),
          entityType: 'installment',
          resource: definition.resource,
          maxExecutionMs: definition.maxExecutionMs,
          assertScope: (scopeContext) => definition.assertScope(scopeContext),
          operation: ({ client, actor }) => definition.operation({ client, actor, payload }),
        });
      };
      const createInstallmentPlan = await runInstallmentCommand('installment.plan.create', {
        patientId: firstPatientId,
        totalAmountRial: '8000',
        downpaymentAmountRial: '2000',
        installmentCount: 3,
        firstDueDateJalali: '1405-02-20',
        downpaymentMethod: 'cash',
      });
      assert.equal(createInstallmentPlan.totalAmountRial, '8000');
      assert.equal(createInstallmentPlan.downpaymentAmountRial, '2000');
      assert.equal(createInstallmentPlan.installmentAmountRial, '6000');
      assert.equal(createInstallmentPlan.installmentCount, 3);

      // Deferred PostgreSQL checks reject absent schedule rows and non-contiguous
      // installment indexes even when raw SQL bypasses all Host command handlers.
      const assertInvalidSchedule = async ({ planNumber, planId: invalidPlanId, indices }) => {
        const connection = await runtimeIdentityPool.connect();
        try {
          await connection.query('BEGIN');
          await connection.query('SAVEPOINT invalid_installment_schedule');
          await connection.query(
            'INSERT INTO dr.patient_installment_plans ' +
            '(id, plan_number, patient_id, total_amount_rial, downpayment_amount_rial, installment_count, ' +
            'first_due_date_jalali, first_due_date_gregorian, status, created_by_user_id, creator_label_snapshot, created_date_jalali) ' +
            "VALUES ($1::uuid, $2::bigint, $3::uuid, 1000, 0, 2, '1405-02-20'::dr.jalali_date, '2026-05-10'::date, 'active', $4::uuid, 'Invalid schedule fixture', '1404-12-19'::dr.jalali_date)",
            [invalidPlanId, planNumber, firstPatientId, firstRun.managerUserId],
          );
          for (const index of indices) {
            await connection.query(
              'INSERT INTO dr.patient_installments ' +
              '(id, plan_id, installment_index, due_date_jalali, due_date_gregorian, amount_rial) ' +
              'VALUES ($1::uuid, $2::uuid, $3, $4::dr.jalali_date, $5::date, 500)',
              [randomUUID(), invalidPlanId, index, '1405-02-20', '2026-05-10'],
            );
          }
          await assert.rejects(
            () => connection.query('SET CONSTRAINTS ALL IMMEDIATE'),
            (error) => error.code === '23514'
              && /INSTALLMENT_PLAN_SCHEDULE_TOTAL_MISMATCH/.test(error.message),
          );
          await connection.query('ROLLBACK TO SAVEPOINT invalid_installment_schedule');
          await connection.query('COMMIT');
        } finally {
          try { await connection.query('ROLLBACK'); } catch { /* transaction already ended */ }
          connection.release();
        }
      };
      const missingScheduleNumber = await runtimeIdentityPool.query(
        "SELECT nextval('dr.patient_installment_plan_number_seq')::text AS value",
      );
      await assertInvalidSchedule({
        planNumber: missingScheduleNumber.rows[0].value,
        planId: randomUUID(),
        indices: [],
      });
      const gappedScheduleNumber = await runtimeIdentityPool.query(
        "SELECT nextval('dr.patient_installment_plan_number_seq')::text AS value",
      );
      await assertInvalidSchedule({
        planNumber: gappedScheduleNumber.rows[0].value,
        planId: randomUUID(),
        indices: [2,3],
      });


      // Runtime cannot commit a standalone installment payment ledger entry
      // unless its append-only receipt record is created in the same transaction.
      const orphanPaymentClient = await runtimeIdentityPool.connect();
      try {
        await orphanPaymentClient.query('BEGIN');
        const orphanPaymentId = randomUUID();
        await orphanPaymentClient.query(
          "INSERT INTO dr.finance_ledger_entries " +
          "(id, patient_id, account_type, entry_type, direction, amount_rial, source_key, description_snapshot, created_by_user_id, payment_method) " +
          "VALUES ($1::uuid, $2::uuid, 'patient_installment_receivable', 'installment_payment', 'credit', 100, $3, 'Orphan payment fixture', $4::uuid, 'cash')",
          [orphanPaymentId, firstPatientId, 'orphan-installment-payment:' + orphanPaymentId, firstRun.managerUserId],
        );
        await assert.rejects(
          () => orphanPaymentClient.query('COMMIT'),
          (error) => error.code === '23514',
        );
        try { await orphanPaymentClient.query('ROLLBACK'); } catch { /* deferred constraint failure already rolled back */ }
      } finally {
        orphanPaymentClient.release();
      }

      // Reversal ledger entries also require their immutable reversal record.
      const orphanReversalClient = await runtimeIdentityPool.connect();
      try {
        await orphanReversalClient.query('BEGIN');
        const orphanReversalId = randomUUID();
        await orphanReversalClient.query(
          "INSERT INTO dr.finance_ledger_entries " +
          "(id, patient_id, account_type, entry_type, direction, amount_rial, source_key, description_snapshot, created_by_user_id) " +
          "VALUES ($1::uuid, $2::uuid, 'patient_installment_receivable', 'installment_payment_reversal', 'debit', 100, $3, 'Orphan reversal fixture', $4::uuid)",
          [orphanReversalId, firstPatientId, 'orphan-installment-reversal:' + orphanReversalId, firstRun.managerUserId],
        );
        await assert.rejects(
          () => orphanReversalClient.query('COMMIT'),
          (error) => error.code === '23514',
        );
        try { await orphanReversalClient.query('ROLLBACK'); } catch { /* deferred constraint failure already rolled back */ }
      } finally {
        orphanReversalClient.release();
      }

      // A standalone plan transfer cannot commit without its opposite-account
      // installment receivable row, even when both source and amount are valid.
      const orphanTransferClient = await runtimeIdentityPool.connect();
      try {
        await orphanTransferClient.query('BEGIN');
        const orphanTransferId = randomUUID();
        await orphanTransferClient.query(
          "INSERT INTO dr.finance_ledger_entries " +
          "(id, patient_id, account_type, entry_type, direction, amount_rial, source_key, description_snapshot, created_by_user_id) " +
          "VALUES ($1::uuid, $2::uuid, 'patient_receivable', 'installment_plan_transfer', 'credit', 100, $3, 'Orphan transfer fixture', $4::uuid)",
          [orphanTransferId, firstPatientId, 'orphan-installment-transfer:' + orphanTransferId, firstRun.managerUserId],
        );
        await assert.rejects(
          () => orphanTransferClient.query('COMMIT'),
          (error) => error.code === '23514',
        );
        try { await orphanTransferClient.query('ROLLBACK'); } catch { /* deferred constraint failure already rolled back */ }
      } finally {
        orphanTransferClient.release();
      }

      const installmentSchedule = await pool.query(
        'SELECT id::text AS id, amount_rial::text AS amount_rial ' +
        'FROM dr.patient_installments WHERE plan_id = $1::uuid ORDER BY installment_index',
        [createInstallmentPlan.planId],
      );
      assert.equal(installmentSchedule.rowCount, 3);
      assert.deepEqual(installmentSchedule.rows.map((row) => row.amount_rial), ['2000','2000','2000']);
      const downpaymentReceipt = await pool.query(
        "SELECT ledger_entry_id::text AS receipt_id FROM dr.patient_installment_receipts " +
        "WHERE plan_id = $1::uuid AND receipt_kind = 'downpayment'",
        [createInstallmentPlan.planId],
      );
      assert.equal(downpaymentReceipt.rowCount, 1);

      // The database trigger must reject a receipt larger than its installment,
      // even when Runtime inserts a syntactically valid ledger row first.
      const invalidReceiptClient = await runtimeIdentityPool.connect();
      try {
        await invalidReceiptClient.query('BEGIN');
        await invalidReceiptClient.query('SAVEPOINT invalid_installment_receipt');
        const invalidReceiptLedgerId = randomUUID();
        const invalidReceiptNumber = await invalidReceiptClient.query(
          "SELECT nextval('dr.patient_installment_receipt_number_seq')::text AS receipt_number",
        );
        await invalidReceiptClient.query(
          "INSERT INTO dr.finance_ledger_entries " +
          "(id, patient_id, account_type, entry_type, direction, amount_rial, source_key, description_snapshot, created_by_user_id, payment_method) " +
          "VALUES ($1::uuid, $2::uuid, 'patient_installment_receivable', 'installment_payment', 'credit', 2001, $3, 'Invalid receipt fixture', $4::uuid, 'cash')",
          [invalidReceiptLedgerId, firstPatientId, 'invalid-installment-receipt:' + invalidReceiptLedgerId, firstRun.managerUserId],
        );
        await assert.rejects(
          () => invalidReceiptClient.query(
            'INSERT INTO dr.patient_installment_receipts ' +
            '(ledger_entry_id, receipt_number, plan_id, installment_id, receipt_kind, amount_rial) ' +
            "VALUES ($1::uuid, $2::bigint, $3::uuid, $4::uuid, 'installment', 2001)",
            [invalidReceiptLedgerId, invalidReceiptNumber.rows[0].receipt_number,
              createInstallmentPlan.planId, installmentSchedule.rows[0].id],
          ),
          (error) => error.code === '23514',
        );
        await invalidReceiptClient.query('ROLLBACK TO SAVEPOINT invalid_installment_receipt');
        await invalidReceiptClient.query('COMMIT');
      } finally {
        try { await invalidReceiptClient.query('ROLLBACK'); } catch { /* transaction already ended */ }
        invalidReceiptClient.release();
      }

      // Deferred ledger-link constraints reject a payment credit without its
      // receipt record and a one-sided plan-transfer posting.
      const orphanLedgerClient = await runtimeIdentityPool.connect();
      try {
        await orphanLedgerClient.query('BEGIN');
        await orphanLedgerClient.query('SAVEPOINT orphan_installment_payment');
        const orphanPaymentId = randomUUID();
        await orphanLedgerClient.query(
          'INSERT INTO dr.finance_ledger_entries ' +
          '(id, patient_id, account_type, entry_type, direction, amount_rial, source_key, description_snapshot, created_by_user_id, payment_method) ' +
          "VALUES ($1::uuid, $2::uuid, 'patient_installment_receivable', 'installment_payment', 'credit', 100, $3, 'Orphan payment fixture', $4::uuid, 'cash')",
          [orphanPaymentId, firstPatientId, 'orphan-installment-payment:' + orphanPaymentId, firstRun.managerUserId],
        );
        await assert.rejects(
          () => orphanLedgerClient.query('SET CONSTRAINTS ALL IMMEDIATE'),
          (error) => error.code === '23514'
            && /INSTALLMENT_PAYMENT_LEDGER_REQUIRES_RECEIPT/.test(error.message),
        );
        await orphanLedgerClient.query('ROLLBACK TO SAVEPOINT orphan_installment_payment');
        await orphanLedgerClient.query('SAVEPOINT orphan_installment_transfer');
        await orphanLedgerClient.query(
          'INSERT INTO dr.finance_ledger_entries ' +
          '(id, patient_id, account_type, entry_type, direction, amount_rial, source_key, description_snapshot, created_by_user_id) ' +
          "VALUES ($1::uuid, $2::uuid, 'patient_receivable', 'installment_plan_transfer', 'credit', 100, $3, 'Orphan transfer fixture', $4::uuid)",
          [randomUUID(), firstPatientId, 'orphan-installment-transfer:' + randomUUID(), firstRun.managerUserId],
        );
        await assert.rejects(
          () => orphanLedgerClient.query('SET CONSTRAINTS ALL IMMEDIATE'),
          (error) => error.code === '23514'
            && /INSTALLMENT_TRANSFER_REQUIRES_MATCHING_LEDGER_ENTRY/.test(error.message),
        );
        await orphanLedgerClient.query('ROLLBACK TO SAVEPOINT orphan_installment_transfer');
        await orphanLedgerClient.query('COMMIT');
      } finally {
        try { await orphanLedgerClient.query('ROLLBACK'); } catch { /* transaction already ended */ }
        orphanLedgerClient.release();
      }

      const installmentPaymentOptions = await installmentClient.query('installment.payment.record', {
        criteria: { patientId: firstPatientId },
        page: { limit: 20 },
      });
      assert.equal(installmentPaymentOptions.queryId, 'installment.payment.record');
      assert.equal(installmentPaymentOptions.items.length, 3);
      assert.deepEqual(
        Object.keys(installmentPaymentOptions.items[0]).sort(),
        ['installmentId','planId','remainingAmountRial'],
      );
      assert.equal(installmentPaymentOptions.items.every((item) =>
        item.planId === createInstallmentPlan.planId && item.remainingAmountRial === '2000'), true);

      const partialInstallmentPayment = await runInstallmentCommand('installment.payment.record', {
        planId: createInstallmentPlan.planId,
        installmentId: installmentSchedule.rows[0].id,
        amountRial: '500',
        method: 'card',
        reference: 'INTEGRATION-POS-1',
      });
      assert.equal(partialInstallmentPayment.amountRial, '500');
      assert.equal(partialInstallmentPayment.remainingAmountRial, '1500');
      const installmentBalancesAfterPayment = await pool.query(
        'SELECT account_type, COALESCE(sum(CASE WHEN direction = \'debit\' THEN amount_rial ELSE -amount_rial END),0)::text AS balance_rial ' +
        'FROM dr.finance_ledger_entries WHERE patient_id = $1::uuid ' +
        "AND account_type IN ('patient_receivable','patient_installment_receivable') GROUP BY account_type",
        [firstPatientId],
      );
      const balanceByAccount = new Map(installmentBalancesAfterPayment.rows.map((row) => [row.account_type, row.balance_rial]));
      assert.equal(balanceByAccount.get('patient_receivable'), '2000');
      assert.equal(balanceByAccount.get('patient_installment_receivable'), '5500');

      const patientFinanceAfterPartial = await installmentClient.query('finance.patient_ledger.view', {
        criteria: { patientId: firstPatientId },
        page: { limit: 20 },
      });
      assert.equal(patientFinanceAfterPartial.items[0].balanceRial, '2000');
      assert.equal(patientFinanceAfterPartial.items[0].installmentBalanceRial, '5500');
      assert.equal(patientFinanceAfterPartial.items[0].totalBalanceRial, '7500');
      assert.equal(patientFinanceAfterPartial.items[0].entries.some((entry) =>
        entry.entryType === 'installment_downpayment'), true);


      const installmentPaymentReceipt = await pool.query(
        "SELECT ledger_entry_id::text AS receipt_id FROM dr.patient_installment_receipts " +
        "WHERE plan_id = $1::uuid AND receipt_kind = 'installment'",
        [createInstallmentPlan.planId],
      );
      assert.equal(installmentPaymentReceipt.rowCount, 1);

      // A reversal row must match the original receipt amount and patient exactly.
      const invalidReversalClient = await runtimeIdentityPool.connect();
      try {
        await invalidReversalClient.query('BEGIN');
        await invalidReversalClient.query('SAVEPOINT invalid_installment_reversal');
        const invalidReversalLedgerId = randomUUID();
        await invalidReversalClient.query(
          "INSERT INTO dr.finance_ledger_entries " +
          "(id, patient_id, account_type, entry_type, direction, amount_rial, source_key, description_snapshot, created_by_user_id) " +
          "VALUES ($1::uuid, $2::uuid, 'patient_installment_receivable', 'installment_payment_reversal', 'debit', 501, $3, 'Invalid reversal fixture', $4::uuid)",
          [invalidReversalLedgerId, firstPatientId, 'invalid-installment-reversal:' + invalidReversalLedgerId, firstRun.managerUserId],
        );
        await assert.rejects(
          () => invalidReversalClient.query(
            'INSERT INTO dr.patient_installment_payment_reversals ' +
            '(original_ledger_entry_id, reversal_ledger_entry_id, reason, actor_user_id, actor_label_snapshot) ' +
            'VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5)',
            [installmentPaymentReceipt.rows[0].receipt_id, invalidReversalLedgerId,
              'Invalid amount fixture', firstRun.managerUserId, 'Clinic Owner'],
          ),
          (error) => error.code === '23514',
        );
        await invalidReversalClient.query('ROLLBACK TO SAVEPOINT invalid_installment_reversal');
        await invalidReversalClient.query('COMMIT');
      } finally {
        try { await invalidReversalClient.query('ROLLBACK'); } catch { /* transaction already ended */ }
        invalidReversalClient.release();
      }

      const fullInstallmentPlan = await installmentClient.query('installment.patient.view', {
        criteria: { patientId: firstPatientId },
        page: { limit: 20 },
      });
      assert.equal(fullInstallmentPlan.items.length, 1);
      assert.equal(fullInstallmentPlan.items[0].receipts.length, 2);
      assert.equal(fullInstallmentPlan.items[0].receipts.some((receipt) =>
        receipt.receiptKind === 'downpayment' && receipt.reversed === false), true);

      const reverseDownpayment = await runInstallmentCommand('installment.payment.reverse', {
        receiptId: downpaymentReceipt.rows[0].receipt_id,
        reason: 'Integration down-payment reversal',
      });
      assert.equal(reverseDownpayment.status, 'downpayment_reversed_and_plan_voided');
      assert.equal(reverseDownpayment.restoredPatientDebtRial, '7500');
      const installmentBalancesAfterDownpaymentReversal = await pool.query(
        'SELECT account_type, COALESCE(sum(CASE WHEN direction = \'debit\' THEN amount_rial ELSE -amount_rial END),0)::text AS balance_rial ' +
        'FROM dr.finance_ledger_entries WHERE patient_id = $1::uuid ' +
        "AND account_type IN ('patient_receivable','patient_installment_receivable') GROUP BY account_type",
        [firstPatientId],
      );
      const reversedDownpaymentBalances = new Map(installmentBalancesAfterDownpaymentReversal.rows.map((row) => [row.account_type, row.balance_rial]));
      assert.equal(reversedDownpaymentBalances.get('patient_receivable'), '9500');
      assert.equal(reversedDownpaymentBalances.get('patient_installment_receivable'), '0');


      // A direct Runtime SQL attempt cannot append a new installment receipt
      // after a plan was voided, even when the amount fits the old schedule row.
      const voidedReceiptClient = await runtimeIdentityPool.connect();
      try {
        await voidedReceiptClient.query('BEGIN');
        await voidedReceiptClient.query('SAVEPOINT voided_plan_new_receipt');
        const voidedPlanLedgerId = randomUUID();
        const voidedPlanReceiptNumber = await voidedReceiptClient.query(
          "SELECT nextval('dr.patient_installment_receipt_number_seq')::text AS receipt_number",
        );
        await voidedReceiptClient.query(
          "INSERT INTO dr.finance_ledger_entries " +
          "(id, patient_id, account_type, entry_type, direction, amount_rial, source_key, description_snapshot, created_by_user_id, payment_method) " +
          "VALUES ($1::uuid, $2::uuid, 'patient_installment_receivable', 'installment_payment', 'credit', 100, $3, 'Voided plan payment fixture', $4::uuid, 'cash')",
          [voidedPlanLedgerId, firstPatientId, 'voided-plan-payment:' + voidedPlanLedgerId, firstRun.managerUserId],
        );
        await assert.rejects(
          () => voidedReceiptClient.query(
            'INSERT INTO dr.patient_installment_receipts ' +
            '(ledger_entry_id, receipt_number, plan_id, installment_id, receipt_kind, amount_rial) ' +
            "VALUES ($1::uuid, $2::bigint, $3::uuid, $4::uuid, 'installment', 100)",
            [voidedPlanLedgerId, voidedPlanReceiptNumber.rows[0].receipt_number,
              createInstallmentPlan.planId, installmentSchedule.rows[0].id],
          ),
          (error) => error.code === '23514',
        );
        await voidedReceiptClient.query('ROLLBACK TO SAVEPOINT voided_plan_new_receipt');
        await voidedReceiptClient.query('COMMIT');
      } finally {
        try { await voidedReceiptClient.query('ROLLBACK'); } catch { /* transaction already ended */ }
        voidedReceiptClient.release();
      }

      const reverseVoidedInstallment = await runInstallmentCommand('installment.payment.reverse', {
        receiptId: installmentPaymentReceipt.rows[0].receipt_id,
        reason: 'Integration voided-plan receipt reversal',
      });
      assert.equal(reverseVoidedInstallment.status, 'reversed');
      const finalInstallmentBalances = await pool.query(
        'SELECT account_type, COALESCE(sum(CASE WHEN direction = \'debit\' THEN amount_rial ELSE -amount_rial END),0)::text AS balance_rial ' +
        'FROM dr.finance_ledger_entries WHERE patient_id = $1::uuid ' +
        "AND account_type IN ('patient_receivable','patient_installment_receivable') GROUP BY account_type",
        [firstPatientId],
      );
      const finalBalances = new Map(finalInstallmentBalances.rows.map((row) => [row.account_type, row.balance_rial]));
      assert.equal(finalBalances.get('patient_receivable'), '10000');
      assert.equal(finalBalances.get('patient_installment_receivable'), '0');
      const patientFinanceAfterReversals = await installmentClient.query('finance.patient_ledger.view', {
        criteria: { patientId: firstPatientId },
        page: { limit: 20 },
      });
      assert.equal(patientFinanceAfterReversals.items[0].balanceRial, '10000');
      assert.equal(patientFinanceAfterReversals.items[0].installmentBalanceRial, '0');
      assert.equal(patientFinanceAfterReversals.items[0].totalBalanceRial, '10000');
      const finalPlanQuery = await installmentClient.query('installment.patient.view', {
        criteria: { patientId: firstPatientId, includeVoided: true },
        page: { limit: 20 },
      });
      assert.equal(finalPlanQuery.items[0].status, 'voided');
      assert.equal(finalPlanQuery.items[0].receipts.every((receipt) => receipt.reversed), true);
      // Exercise the standalone edit and void commands with no down-payment.
      const secondTreatmentId = randomUUID();
      await pool.query(
        'INSERT INTO dr.treatment_events ' +
        '(id, patient_id, doctor_staff_id, performed_service_code, performed_service_name_snapshot, ' +
        'service_date_jalali, service_date_gregorian, treatment_mode, created_by_user_id, creator_label_snapshot) ' +
        "VALUES ($1::uuid, $2::uuid, $3::uuid, 'INT-02', 'Second integration treatment', " +
        "'1405-01-10'::dr.jalali_date, '2026-03-30'::date, 'A', $4::uuid, 'Clinic Owner')",
        [secondTreatmentId, secondPatientId, installmentDoctorId, firstRun.managerUserId],
      );
      await pool.query(
        'INSERT INTO dr.finance_ledger_entries ' +
        '(id, patient_id, account_type, entry_type, direction, amount_rial, treatment_id, source_key, description_snapshot, created_by_user_id) ' +
        "VALUES ($1::uuid, $2::uuid, 'patient_receivable', 'treatment_charge', 'debit', 3000, $3::uuid, $4, 'Second integration debt', $5::uuid)",
        [randomUUID(), secondPatientId, secondTreatmentId,
          'installment-integration-treatment:' + secondTreatmentId, firstRun.managerUserId],
      );
      const secondPlan = await runInstallmentCommand('installment.plan.create', {
        patientId: secondPatientId,
        totalAmountRial: '2000',
        downpaymentAmountRial: '0',
        installmentCount: 2,
        firstDueDateJalali: '1405-02-20',
      });
      assert.equal(secondPlan.downpaymentAmountRial, '0');
      const editedSecondPlan = await runInstallmentCommand('installment.plan.edit', {
        planId: secondPlan.planId,
        notes: 'یادداشت طرح دوم',
      });
      assert.equal(editedSecondPlan.status, 'updated');
      const voidedSecondPlan = await runInstallmentCommand('installment.plan.void', {
        planId: secondPlan.planId,
        reason: 'لغو سناریوی یکپارچه‌سازی',
      });
      assert.equal(voidedSecondPlan.status, 'voided');
      assert.equal(voidedSecondPlan.restoredPatientDebtRial, '2000');
      const secondPatientFinance = await installmentClient.query('finance.patient_ledger.view', {
        criteria: { patientId: secondPatientId },
        page: { limit: 20 },
      });
      assert.equal(secondPatientFinance.items[0].balanceRial, '3000');
      assert.equal(secondPatientFinance.items[0].installmentBalanceRial, '0');
      assert.equal(secondPatientFinance.items[0].totalBalanceRial, '3000');
      const financeCommands = registerFinanceCommands(new Map(), {
        assertWorkdayOpen: async () => {},
        assertWorkdaysOpen: async () => {},
      });
      const patientPaymentDefinition = financeCommands.get('finance.patient_payment.record');
      assert.ok(patientPaymentDefinition);
      const ordinaryReceipt = await executeAuthorizedCommand(runtimeIdentityPool, {
        accessToken: firstLoginSession.accessToken,
        deviceId: initialDeviceId,
        commandId: 'finance.patient_payment.record',
        permissionId: 'finance.patient_payment.record',
        scopePayload: { patientId: secondPatientId, amountRial: '3000', method: 'cash' },
        idempotencyKey: randomUUID(),
        requestBodyBytes: Buffer.from(JSON.stringify({
          patientId: secondPatientId, amountRial: '3000', method: 'cash',
        }), 'utf8'),
        entityType: 'payment',
        resource: patientPaymentDefinition.resource,
        maxExecutionMs: patientPaymentDefinition.maxExecutionMs,
        assertScope: (scopeContext) => patientPaymentDefinition.assertScope(scopeContext),
        operation: ({ client, actor }) => patientPaymentDefinition.operation({
          client, actor,
          payload: { patientId: secondPatientId, amountRial: '3000', method: 'cash' },
        }),
      });
      assert.equal(ordinaryReceipt.allocatedRial, '3000');
      assert.equal(ordinaryReceipt.creditRial, '0');
      const secondPatientFinanceAfterPayment = await installmentClient.query('finance.patient_ledger.view', {
        criteria: { patientId: secondPatientId },
        page: { limit: 20 },
      });
      assert.equal(secondPatientFinanceAfterPayment.items[0].balanceRial, '0');
      assert.equal(secondPatientFinanceAfterPayment.items[0].installmentBalanceRial, '0');
      assert.equal(secondPatientFinanceAfterPayment.items[0].totalBalanceRial, '0');
      assert.equal(secondPatientFinanceAfterPayment.items[0].entries.some((entry) =>
        entry.entryType === 'installment_plan_void_restore' && entry.allocatedRial === '2000'), true);
      const secondPlanDetails = await installmentClient.query('installment.patient.view', {
        criteria: { patientId: secondPatientId, includeVoided: true },
        page: { limit: 20 },
      });
      assert.equal(secondPlanDetails.items.length, 1);
      assert.equal(secondPlanDetails.items[0].status, 'voided');
      assert.equal(secondPlanDetails.items[0].notes, 'یادداشت طرح دوم');
      assert.deepEqual(secondPlanDetails.items[0].receipts, []);
      assert.ok(secondPlanDetails.items[0].events.some((event) => event.eventKind === 'plan_edited'));
      const registerPlans = await installmentClient.query('installment.register.view_all', {
        criteria: { includeVoided: true },
        page: { limit: 20 },
      });
      assert.equal(registerPlans.items.some((plan) => plan.planId === secondPlan.planId), true);
      // An accountant with the explicit clinic-wide register permission can
      // browse all plans without patient/doctor scopes. No account title is inferred.
      const accountantUserId = randomUUID();
      const accountantStaffId = randomUUID();
      const accountantUsername = 'installment-accountant-' + randomUUID().replaceAll('-', '').slice(0, 10);
      const accountantPassword = 'Installment-register-test-password-2026';
      await pool.query(
        'INSERT INTO dr.staff_members (id, full_name, position_code, status) ' +
        "VALUES ($1::uuid, 'Integration Accountant', 'accountant', 'active')",
        [accountantStaffId],
      );
      await pool.query(
        'INSERT INTO dr.users ' +
        '(user_id, username, username_normalized, display_name, password_hash, is_manager, staff_id) ' +
        'VALUES ($1::uuid, $2, $2, $3, $4, FALSE, $5::uuid)',
        [accountantUserId, accountantUsername, 'Integration Accountant',
          await hashPassword(accountantPassword), accountantStaffId],
      );
      await pool.query(
        'INSERT INTO dr.user_permission_grants (user_id, permission_id, granted_by_user_id) ' +
        'VALUES ($1::uuid, $2, $3::uuid)',
        [accountantUserId, 'installment.register.view_all', firstRun.managerUserId],
      );
      await pool.query(
        'INSERT INTO dr.user_permission_grants (user_id, permission_id, granted_by_user_id) ' +
        'VALUES ($1::uuid, $2, $3::uuid)',
        [accountantUserId, 'installment.patient.view', firstRun.managerUserId],
      );
      const accountantScopes = await pool.query(
        'SELECT ' +
        '(SELECT count(*) FROM dr.user_patient_scope_grants WHERE user_id=$1::uuid)::integer AS patient_scopes, ' +
        '(SELECT count(*) FROM dr.user_doctor_scope_grants WHERE user_id=$1::uuid)::integer AS doctor_scopes',
        [accountantUserId],
      );
      assert.deepEqual(accountantScopes.rows[0], { patient_scopes: 0, doctor_scopes: 0 });

      const accountantClient = new HostIdentityClient({
        baseUrl: installmentBase,
        trustBundle: installmentTrustBundle,
        deviceIdentity: {
          deviceId: initialDeviceId,
          privateKeyPem: initialDeviceKeyPair.privateKeyPem,
        },
      });
      try {
        const accountantSession = await accountantClient.login({
          username: accountantUsername,
          password: accountantPassword,
        });
        assert.equal(accountantSession.isManager, false);
        const accountantRegister = await accountantClient.query('installment.register.view_all', {
          criteria: { includeVoided: true },
          page: { limit: 50 },
        });
        assert.equal(accountantRegister.items.some((plan) => plan.planId === createInstallmentPlan.planId), true);
        assert.equal(accountantRegister.items.some((plan) => plan.planId === secondPlan.planId), true);
        const accountantPatientPlan = await accountantClient.query('installment.patient.view', {
          criteria: { patientId: firstPatientId, includeVoided: true },
          page: { limit: 20 },
        });
        assert.equal(accountantPatientPlan.items.some((plan) =>
          plan.planId === createInstallmentPlan.planId), true);
        await assert.rejects(
          () => accountantClient.query('installment.payment.record', {
            criteria: { patientId: firstPatientId },
            page: { limit: 20 },
          }),
          (error) => error.code === 'PERMISSION_DENIED' && error.status === 403,
        );
        await accountantClient.logout();
      } finally {
        accountantClient.close();
      }

      const noPayableInstallments = await installmentClient.query('installment.payment.record', {
        criteria: { patientId: firstPatientId },
        page: { limit: 20 },
      });
      assert.equal(noPayableInstallments.items.length, 0);


        await rm(temporaryHostRoot, { recursive: true, force: true });
      }
    } finally {
      await runtimeIdentityPool.end();
    }


      // The dedicated backup role may read every application row (including
      // RLS-protected rows) but must not be able to mutate or create objects.
      const backupPassword = process.env.DR_HOST_BACKUP_PASSWORD;
      if (typeof backupPassword !== 'string' || backupPassword.length < 24) {
        throw new Error('The disposable PostgreSQL backup-role password is missing.');
      }
      const backupPool = createPostgresPool({
        ...config.postgres,
        user: 'dr_host_backup',
        password: backupPassword,
        poolMax: 1,
      });
      try {
        const backupAccess = await backupPool.query(
          'SELECT current_user AS role, ' +
          '(SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS is_superuser, ' +
          '(SELECT rolcreatedb FROM pg_roles WHERE rolname = current_user) AS can_create_database, ' +
          '(SELECT rolcreaterole FROM pg_roles WHERE rolname = current_user) AS can_create_roles, ' +
          '(SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user) AS bypass_rls, ' +
          'current_setting($10)::boolean AS default_read_only, ' +
          'has_schema_privilege(current_user, $1, $2) AS can_use_clinic_schema, ' +
          'has_schema_privilege(current_user, $1, $3) AS can_create_in_clinic_schema, ' +
          'has_database_privilege(current_user, current_database(), $4) AS can_create_database_objects, ' +
          'has_table_privilege(current_user, $5, $6) AS can_read_patient_options, ' +
          'has_table_privilege(current_user, $5, $7) AS can_insert_patient_options, ' +
          'has_table_privilege(current_user, $5, $8) AS can_update_patient_options, ' +
          'has_table_privilege(current_user, $5, $9) AS can_delete_patient_options',
          [
            'dr',
            'USAGE',
            'CREATE',
            'CREATE',
            'dr.patient_profile_options',
            'SELECT',
            'INSERT',
            'UPDATE',
            'DELETE',
            'default_transaction_read_only',
          ],
        );
        const backupAccessRow = backupAccess.rows[0];
        assert.equal(backupAccessRow.role, 'dr_host_backup');
        assert.equal(backupAccessRow.is_superuser, false);
        assert.equal(backupAccessRow.can_create_database, false);
        assert.equal(backupAccessRow.can_create_roles, false);
        assert.equal(backupAccessRow.bypass_rls, true);
        assert.equal(backupAccessRow.default_read_only, true);
        assert.equal(backupAccessRow.can_use_clinic_schema, true);
        assert.equal(backupAccessRow.can_create_in_clinic_schema, false);
        assert.equal(backupAccessRow.can_create_database_objects, false);
        assert.equal(backupAccessRow.can_read_patient_options, true);
        assert.equal(backupAccessRow.can_insert_patient_options, false);
        assert.equal(backupAccessRow.can_update_patient_options, false);
        assert.equal(backupAccessRow.can_delete_patient_options, false);
        const readableRows = await backupPool.query('SELECT count(*)::integer AS count FROM dr.patient_profile_options');
        assert.ok(Number.isSafeInteger(readableRows.rows[0].count));
      } finally {
        await backupPool.end();
      }

  } finally {
    await pool.end();
  }
});
