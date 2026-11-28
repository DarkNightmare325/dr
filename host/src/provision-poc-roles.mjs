import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.mjs';

const ROLE_NAMES = Object.freeze(['dr_host_migrator', 'dr_host_runtime', 'dr_host_backup']);

function quoteLiteral(value) {
  return "'" + value.replaceAll("'", "''") + "'";
}

function quoteIdentifier(value) {
  return '"' + value.replaceAll('"', '""') + '"';
}

function validatePassword(value, name) {
  if (typeof value !== 'string' || value.length < 24 || value.length > 256) {
    throw new Error(name + ' must contain 24 to 256 characters.');
  }
  if (/\s/.test(value)) throw new Error(name + ' must not contain whitespace.');
  return value;
}

async function clearRoleMemberships(pool, role) {
  const memberships = await pool.query(
    'SELECT parent.rolname FROM pg_auth_members membership ' +
    'JOIN pg_roles member ON member.oid = membership.member ' +
    'JOIN pg_roles parent ON parent.oid = membership.roleid ' +
    'WHERE member.rolname = $1',
    [role],
  );
  for (const membership of memberships.rows || []) {
    if (typeof membership.rolname !== 'string' || !membership.rolname) {
      throw new Error('Could not safely reconcile an existing backup-role membership.');
    }
    await pool.query('REVOKE ' + quoteIdentifier(membership.rolname) + ' FROM ' + role);
  }

  const members = await pool.query(
    'SELECT member.rolname FROM pg_auth_members membership ' +
    'JOIN pg_roles member ON member.oid = membership.member ' +
    'JOIN pg_roles parent ON parent.oid = membership.roleid ' +
    'WHERE parent.rolname = $1',
    [role],
  );
  for (const member of members.rows || []) {
    if (typeof member.rolname !== 'string' || !member.rolname) {
      throw new Error('Could not safely reconcile a role granted access to the backup role.');
    }
    await pool.query('REVOKE ' + role + ' FROM ' + quoteIdentifier(member.rolname));
  }
}

async function grantBackupReadPrivileges(pool) {
  await pool.query('ALTER DEFAULT PRIVILEGES FOR ROLE dr_host_migrator REVOKE ALL ON TABLES FROM dr_host_backup');
  await pool.query('ALTER DEFAULT PRIVILEGES FOR ROLE dr_host_migrator REVOKE ALL ON SEQUENCES FROM dr_host_backup');
  for (const schema of ['dr', 'dr_meta', 'public']) {
    const identifier = quoteIdentifier(schema);
    await pool.query('REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA ' + identifier + ' FROM dr_host_backup');
    await pool.query('REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA ' + identifier + ' FROM dr_host_backup');
    await pool.query(
      'ALTER DEFAULT PRIVILEGES FOR ROLE dr_host_migrator IN SCHEMA ' + identifier +
      ' REVOKE ALL ON TABLES FROM dr_host_backup',
    );
    await pool.query(
      'ALTER DEFAULT PRIVILEGES FOR ROLE dr_host_migrator IN SCHEMA ' + identifier +
      ' REVOKE ALL ON SEQUENCES FROM dr_host_backup',
    );
    await pool.query('GRANT USAGE ON SCHEMA ' + identifier + ' TO dr_host_backup');
    await pool.query('GRANT SELECT ON ALL TABLES IN SCHEMA ' + identifier + ' TO dr_host_backup');
    await pool.query('GRANT SELECT ON ALL SEQUENCES IN SCHEMA ' + identifier + ' TO dr_host_backup');
    await pool.query(
      'ALTER DEFAULT PRIVILEGES FOR ROLE dr_host_migrator IN SCHEMA ' + identifier +
      ' GRANT SELECT ON TABLES TO dr_host_backup',
    );
    await pool.query(
      'ALTER DEFAULT PRIVILEGES FOR ROLE dr_host_migrator IN SCHEMA ' + identifier +
      ' GRANT SELECT ON SEQUENCES TO dr_host_backup',
    );
  }
}

export async function provisionDisposableRoles(pool, database, passwords) {
  if (typeof database !== 'string' || !/^[a-z][a-z0-9_]{2,47}$/.test(database)
    || !/(?:_poc|_test)$/.test(database)) {
    throw new Error('Refusing role provisioning: database name must end in _poc or _test.');
  }

  const migratorPassword = validatePassword(passwords?.migrator, 'DR_HOST_MIGRATOR_PASSWORD');
  const runtimePassword = validatePassword(passwords?.runtime, 'DR_HOST_RUNTIME_PASSWORD');
  const backupPassword = validatePassword(passwords?.backup, 'DR_HOST_BACKUP_PASSWORD');
  if (new Set([migratorPassword, runtimePassword, backupPassword]).size !== 3) {
    throw new Error('Migrator, Runtime and Backup passwords must all be different.');
  }

  const roleConfigurations = [
    {
      role: 'dr_host_migrator',
      password: migratorPassword,
      attributes: 'NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS',
    },
    {
      role: 'dr_host_runtime',
      password: runtimePassword,
      attributes: 'NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS',
    },
    {
      role: 'dr_host_backup',
      password: backupPassword,
      attributes: 'NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT BYPASSRLS',
    },
  ];

  for (const configuration of roleConfigurations) {
    const exists = await pool.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [configuration.role]);
    const passwordLiteral = quoteLiteral(configuration.password);
    if (exists.rowCount > 0) {
      await pool.query(
        'ALTER ROLE ' + configuration.role + ' WITH LOGIN PASSWORD ' + passwordLiteral + ' ' + configuration.attributes,
      );
    } else {
      await pool.query(
        'CREATE ROLE ' + configuration.role + ' WITH LOGIN PASSWORD ' + passwordLiteral + ' ' + configuration.attributes,
      );
    }
  }

  await clearRoleMemberships(pool, 'dr_host_backup');

  const databaseIdentifier = quoteIdentifier(database);
  await pool.query('REVOKE CONNECT, TEMPORARY ON DATABASE ' + databaseIdentifier + ' FROM PUBLIC');
  await pool.query('GRANT CONNECT ON DATABASE ' + databaseIdentifier +
    ' TO dr_host_migrator, dr_host_runtime, dr_host_backup');
  await pool.query('REVOKE CREATE ON DATABASE ' + databaseIdentifier + ' FROM dr_host_runtime, dr_host_backup');
  await pool.query('GRANT CREATE ON DATABASE ' + databaseIdentifier + ' TO dr_host_migrator');
  await pool.query('REVOKE TEMPORARY ON DATABASE ' + databaseIdentifier + ' FROM dr_host_backup');
  await pool.query('ALTER ROLE dr_host_backup SET default_transaction_read_only = on');

  await pool.query('CREATE SCHEMA IF NOT EXISTS dr_meta AUTHORIZATION dr_host_migrator');
  await pool.query('ALTER SCHEMA dr_meta OWNER TO dr_host_migrator');
  await pool.query('REVOKE ALL ON SCHEMA dr_meta FROM PUBLIC');
  await pool.query('CREATE SCHEMA IF NOT EXISTS dr AUTHORIZATION dr_host_migrator');
  await pool.query('ALTER SCHEMA dr OWNER TO dr_host_migrator');
  await pool.query('REVOKE ALL ON SCHEMA dr FROM PUBLIC');
  await pool.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
  await pool.query('REVOKE ALL ON SCHEMA dr, dr_meta, public FROM dr_host_backup');
  await grantBackupReadPrivileges(pool);

  return {
    roles: [...ROLE_NAMES],
    backupRole: {
      name: 'dr_host_backup',
      privileges: 'read-only on dr, dr_meta and public; BYPASSRLS',
    },
    migrationMetadataSchema: 'dr_meta',
  };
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
      backup: process.env.DR_HOST_BACKUP_PASSWORD,
    });
    process.stdout.write(JSON.stringify({ status: 'ok', ...result }) + '\n');
  } finally {
    await pool.end();
  }
}
