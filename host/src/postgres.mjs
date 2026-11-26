import pg from 'pg';

const { Pool } = pg;

export function createPostgresPool(config) {
  if (!config || typeof config !== 'object') throw new TypeError('A validated PostgreSQL config is required.');
  return new Pool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    ssl: false,
    max: config.poolMax,
    connectionTimeoutMillis: config.connectionTimeoutMillis,
    idleTimeoutMillis: 30_000,
    keepAlive: true,
    application_name: 'dr-clinic-host-poc',
    statement_timeout: config.statementTimeoutMillis,
    idle_in_transaction_session_timeout: 15_000,
  });
}
