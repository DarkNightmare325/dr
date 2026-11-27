import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.mjs';

const ROLE_NAMES = Object.freeze(['dr_host_migrator', 'dr_host_runtime']);

function quoteLiteral(value) {
  return `'${value.replaceAll("'", "''")}'`;
}

function quoteIdentifier(value) {
  return `"${value.replaceAll('"', '""')}"`;
}

function validatePassword(value, name) {
  if (typeof value !== 'string' || value.length < 24 || value.length > 256) {
    throw new Error(`${name} must contain 24 to 256 characters.`);
  }
  if (/\s/.test(value)) throw new Error(`${name} must not contain whitespace.`);
  return value;
}

export async function provisionDisposableRoles(pool, database, passwords) {
  if (!/(?:_poc|_test)$/.test(database)) {
    throw new Error('Refusing role provisioning: database name must end in _poc or _test.');
  }
  const migratorPassword = validatePassword(passwords?.migrator, 'DR_HOST_MIGRATOR_PASSWORD');
  const runtimePassword = validatePassword(passwords?.runtime, 'DR_HOST_RUNTIME_PASSWORD');
  if (migratorPassword === runtimePassword) throw new Error('Migrator and runtime passwords must be different.');

  for (const [role, password] of [
    [ROLE_NAMES[0], migratorPassword],
    [ROLE_NAMES[1], runtimePassword],
  ]) {
    const exists = await pool.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
    const passwordLiteral = quoteLiteral(password);
    if (exists.rowCount > 0) {
      await pool.query(
        `ALTER ROLE ${role} WITH LOGIN PASSWORD ${passwordLiteral} NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT`,
      );
    } else {
      await pool.query(
        `CREATE ROLE ${role} WITH LOGIN PASSWORD ${passwordLiteral} NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT`,
      );
    }
  }

  const databaseIdentifier = quoteIdentifier(database);
  await pool.query(`REVOKE CONNECT, TEMPORARY ON DATABASE ${databaseIdentifier} FROM PUBLIC`);
  for (const role of ROLE_NAMES) {
    await pool.query(`GRANT CONNECT ON DATABASE ${databaseIdentifier} TO ${role}`);
  }
  await pool.query(`REVOKE CREATE ON DATABASE ${databaseIdentifier} FROM dr_host_runtime`);
  await pool.query(`GRANT CREATE ON DATABASE ${databaseIdentifier} TO dr_host_migrator`);
  await pool.query('CREATE SCHEMA IF NOT EXISTS dr_meta AUTHORIZATION dr_host_migrator');
  await pool.query('ALTER SCHEMA dr_meta OWNER TO dr_host_migrator');
  await pool.query('REVOKE ALL ON SCHEMA dr_meta FROM PUBLIC');
  await pool.query('CREATE SCHEMA IF NOT EXISTS dr AUTHORIZATION dr_host_migrator');
  await pool.query('ALTER SCHEMA dr OWNER TO dr_host_migrator');
  await pool.query('REVOKE ALL ON SCHEMA dr FROM PUBLIC');
  await pool.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
  return { roles: [...ROLE_NAMES], migrationMetadataSchema: 'dr_meta' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.env.DR_PG_DISPOSABLE_CONFIRM !== 'YES') {
    throw new Error('Refusing role provisioning without DR_PG_DISPOSABLE_CONFIRM=YES. Use a disposable database only.');
  }
  const [{ createPostgresPool }] = await Promise.all([import('./postgres.mjs')]);
  const config = loadConfig();
  const pool = createPostgresPool(config.postgres);
  try {
    const result = await provisionDisposableRoles(pool, config.postgres.database, {
      migrator: process.env.DR_HOST_MIGRATOR_PASSWORD,
      runtime: process.env.DR_HOST_RUNTIME_PASSWORD,
    });
    process.stdout.write(`${JSON.stringify({ status: 'ok', ...result })}\n`);
  } finally {
    await pool.end();
  }
}
