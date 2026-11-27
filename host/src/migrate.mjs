import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { loadConfig } from './config.mjs';

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url));
const MIGRATION_TABLE = 'dr_meta.dr_schema_migrations';
const LOCK_KEY = 7_341_902_611;

export async function loadMigrations() {
  const names = (await readdir(MIGRATIONS_DIR))
    .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name))
    .sort();
  return Promise.all(names.map(async (name) => {
    const sql = await readFile(path.join(MIGRATIONS_DIR, name), 'utf8');
    return {
      name,
      version: Number(name.slice(0, 4)),
      sql,
      checksum: createHash('sha256').update(sql, 'utf8').digest('hex'),
    };
  }));
}

export async function runMigrations(pool, migrations) {
  if (migrations === undefined) migrations = await loadMigrations();
  const client = await pool.connect();
  const applied = [];
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [LOCK_KEY]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS ${MIGRATION_TABLE} (
        version INTEGER PRIMARY KEY CHECK (version > 0),
        name TEXT NOT NULL UNIQUE,
        checksum CHAR(64) NOT NULL CHECK (checksum ~ '^[0-9a-f]{64}$'),
        applied_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
      )
    `);
    const current = await client.query(
      `SELECT version, name, checksum FROM ${MIGRATION_TABLE} ORDER BY version`,
    );
    const appliedByVersion = new Map(current.rows.map((row) => [row.version, row]));
    const appliedVersions = [...appliedByVersion.keys()].sort((a, b) => a - b);
    for (let index = 0; index < appliedVersions.length; index += 1) {
      if (appliedVersions[index] !== index + 1) throw new Error('Applied migration history is not contiguous.');
    }
    const migrationByVersion = new Map(migrations.map((migration) => [migration.version, migration]));
    if (migrationByVersion.size !== migrations.length) throw new Error('Duplicate migration version.');
    for (let index = 0; index < migrations.length; index += 1) {
      if (migrations[index].version !== index + 1) throw new Error('Migration files must be contiguous and start at version 1.');
    }
    for (const [version, existing] of appliedByVersion) {
      const local = migrationByVersion.get(version);
      if (!local || local.name !== existing.name || local.checksum !== existing.checksum) {
        throw new Error(`Applied migration ${version} is missing or has changed locally; refusing to continue.`);
      }
    }

    for (const migration of migrations) {
      if (!Number.isSafeInteger(migration.version) || migration.version < 1 || !migration.name.endsWith('.sql')) {
        throw new Error('Invalid migration metadata.');
      }
      const existing = appliedByVersion.get(migration.version);
      if (existing) {
        if (existing.name !== migration.name || existing.checksum !== migration.checksum) {
          throw new Error(`Applied migration ${migration.version} has changed; refusing to continue.`);
        }
        continue;
      }
      if (migration.version !== appliedByVersion.size + applied.length + 1) {
        throw new Error(`Migration sequence gap before ${migration.name}.`);
      }
      await client.query(migration.sql);
      await client.query(
        `INSERT INTO ${MIGRATION_TABLE} (version, name, checksum) VALUES ($1, $2, $3)`,
        [migration.version, migration.name, migration.checksum],
      );
      applied.push(migration.name);
    }

    await client.query('COMMIT');
    return { applied };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* Preserve the original migration failure. */ }
    throw error;
  } finally {
    client.release();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.env.DR_PG_DISPOSABLE_CONFIRM !== 'YES') {
    throw new Error('Refusing to run migrations without DR_PG_DISPOSABLE_CONFIRM=YES. Use a disposable database only.');
  }
  const [{ createPostgresPool }] = await Promise.all([import('./postgres.mjs')]);
  const config = loadConfig();
  if (!/(?:_poc|_test)$/.test(config.postgres.database)) {
    throw new Error('Refusing to migrate: PGDATABASE must end in _poc or _test.');
  }
  const pool = createPostgresPool(config.postgres);
  try {
    const result = await runMigrations(pool);
    process.stdout.write(`${JSON.stringify({ status: 'ok', applied: result.applied })}\n`);
  } catch (error) {
    process.stderr.write(`Migration failed: ${error.message}\n`);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
