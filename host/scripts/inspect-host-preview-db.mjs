import { pathToFileURL } from 'node:url';
import { loadConfig } from '../src/config.mjs';
import { createPostgresPool } from '../src/postgres.mjs';

export async function inspectHostPreviewDatabase() {
  const config = loadConfig();
  if (config.postgres.user !== 'dr_host_migrator') {
    throw new Error('Host Preview database inspection requires dr_host_migrator.');
  }
  if (!config.postgres.database.endsWith('_poc')
    || config.postgres.database === 'dr_host_integration_poc') {
    throw new Error('Host Preview may target only a persistent disposable database ending in _poc.');
  }

  const pool = createPostgresPool(config.postgres);
  try {
    const result = await pool.query(
      'SELECT current_database() AS database_name, current_user AS database_role, ' +
      '(SELECT count(*)::integer FROM dr_meta.dr_schema_migrations WHERE version = 10) AS migration_10_applied, ' +
      '(SELECT count(*)::integer FROM dr.clinic_instance) AS clinic_count, ' +
      '(SELECT count(*)::integer FROM dr.users) AS user_count, ' +
      '(SELECT count(*)::integer FROM dr.users WHERE is_manager = TRUE AND is_active = TRUE) AS active_manager_count',
    );
    const state = result.rows[0];
    if (state.database_name !== config.postgres.database || state.database_role !== 'dr_host_migrator') {
      throw new Error('Host Preview database identity differs from the configured target.');
    }
    if (state.migration_10_applied !== 1) {
      throw new Error('Migration 0010 is not applied; do not bootstrap before all required migrations are present.');
    }
    if (state.clinic_count === 0 && state.user_count === 0 && state.active_manager_count === 0) {
      return { ...state, bootstrapRequired: true };
    }
    if (state.clinic_count === 1 && state.user_count >= 1 && state.active_manager_count >= 1) {
      return { ...state, bootstrapRequired: false };
    }
    throw new Error('The POC database is partially initialized or violates the expected bootstrap state. Automatic setup stopped.');
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await inspectHostPreviewDatabase();
  process.stdout.write(JSON.stringify(result) + '\n');
}
