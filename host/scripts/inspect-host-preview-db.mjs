import { pathToFileURL } from 'node:url';
import { loadConfig } from '../src/config.mjs';
import { createPostgresPool } from '../src/postgres.mjs';
import { loadMigrations } from '../src/migrate.mjs';

export async function inspectHostPreviewDatabase({
  config = loadConfig(),
  createPool = createPostgresPool,
  migrations: suppliedMigrations,
} = {}) {
  if (config.postgres.user !== 'dr_host_migrator') {
    throw new Error('Host Preview database inspection requires dr_host_migrator.');
  }
  if (!config.postgres.database.endsWith('_poc')
    || config.postgres.database === 'dr_host_integration_poc') {
    throw new Error('Host Preview may target only a persistent disposable database ending in _poc.');
  }

  const migrations = suppliedMigrations ?? await loadMigrations();
  const latestMigration = migrations.at(-1);
  if (!latestMigration) throw new Error('No Host migrations are available.');

  const pool = createPool(config.postgres);
  try {
    const result = await pool.query(
      'SELECT current_database() AS database_name, current_user AS database_role, ' +
      '(SELECT count(*)::integer FROM dr_meta.dr_schema_migrations WHERE version = $1) AS latest_migration_applied, ' +
      '(SELECT count(*)::integer FROM dr.clinic_instance) AS clinic_count, ' +
      '(SELECT count(*)::integer FROM dr.users) AS user_count, ' +
      '(SELECT count(*)::integer FROM dr.users WHERE is_manager = TRUE AND is_active = TRUE) AS active_manager_count, ' +
      '(SELECT count(*)::integer FROM dr.security_guard WHERE singleton = TRUE) AS guard_row_count, ' +
      '(SELECT active_manager_count::text FROM dr.security_guard WHERE singleton = TRUE) AS guard_active_manager_count',
      [latestMigration.version],
    );
    const state = result.rows[0];
    if (state.database_name !== config.postgres.database || state.database_role !== 'dr_host_migrator') {
      throw new Error('Host Preview database identity differs from the configured target.');
    }
    if (state.latest_migration_applied !== 1) {
      throw new Error('The latest Host migration (' + latestMigration.name + ') is not applied; automatic setup refused.');
    }
    if (
      state.guard_row_count !== 1
      || !Number.isSafeInteger(state.user_count)
      || !Number.isSafeInteger(state.active_manager_count)
      || state.active_manager_count > state.user_count
      || String(state.guard_active_manager_count) !== String(state.active_manager_count)
    ) {
      throw new Error('Host Manager security guard does not match the persisted active Manager accounts; automatic setup refused.');
    }

    if (
      state.user_count === 0
      && state.active_manager_count === 0
      && (state.clinic_count === 0 || state.clinic_count === 1)
    ) {
      return {
        ...state,
        bootstrapRequired: true,
        managerReady: false,
        clinicIdentityPresent: state.clinic_count === 1,
        clinicIdentityMissing: false,
      };
    }
    if (
      state.clinic_count <= 1
      && state.user_count >= 1
      && state.active_manager_count >= 1
    ) {
      return {
        ...state,
        bootstrapRequired: false,
        managerReady: true,
        clinicIdentityPresent: state.clinic_count === 1,
        clinicIdentityMissing: state.clinic_count === 0,
      };
    }
    throw new Error(
      'Host database bootstrap state is inconsistent (clinic rows: ' + state.clinic_count
      + ', user rows: ' + state.user_count
      + ', active Managers: ' + state.active_manager_count
      + '). No clinic or account data was changed; automatic setup stopped to preserve the database.',
    );
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await inspectHostPreviewDatabase();
  process.stdout.write(JSON.stringify(result) + '\n');
}
