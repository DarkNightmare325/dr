import { isIP } from 'node:net';
import { defaultHostTlsIdentityFilePath } from './security/host-tls-identity.mjs';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);

function readPort(value, fallback, name) {
  const raw = value === undefined || value === '' ? String(fallback) : String(value);
  if (!/^\d+$/.test(raw)) throw new Error(`${name} must be an integer port.`);
  const port = Number(raw);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${name} must be between 1 and 65535.`);
  }
  return port;
}

function requiredText(value, name) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${name} is required.`);
  }
  return value;
}

export function loadConfig(env = process.env) {
  const bindAddress = env.DR_HOST_BIND_ADDRESS || '127.0.0.1';
  if (!LOOPBACK_HOSTS.has(bindAddress) || (isIP(bindAddress) === 0 && bindAddress !== 'localhost')) {
    throw new Error('The POC Host may bind only to loopback. LAN exposure is not enabled by this configuration.');
  }

  const postgresHost = env.PGHOST || '127.0.0.1';
  if (!LOOPBACK_HOSTS.has(postgresHost)) {
    throw new Error('PostgreSQL must listen on the Host loopback interface only.');
  }

  const sslMode = env.PGSSLMODE || 'disable';
  if (sslMode !== 'disable') {
    throw new Error('The POC database connection is loopback-only and currently requires PGSSLMODE=disable.');
  }

  const tlsIdentityFile = env.DR_HOST_TLS_IDENTITY_FILE || defaultHostTlsIdentityFilePath(env);
  if (typeof tlsIdentityFile !== 'string' || tlsIdentityFile.trim() === '') {
    throw new Error('DR_HOST_TLS_IDENTITY_FILE must be a non-empty path.');
  }

  return Object.freeze({
    host: Object.freeze({
      bindAddress,
      port: readPort(env.DR_HOST_PORT, 48321, 'DR_HOST_PORT'),
      tlsIdentityFile,
    }),
    postgres: Object.freeze({
      host: postgresHost,
      port: readPort(env.PGPORT, 5432, 'PGPORT'),
      database: requiredText(env.PGDATABASE, 'PGDATABASE'),
      user: requiredText(env.PGUSER, 'PGUSER'),
      password: requiredText(env.PGPASSWORD, 'PGPASSWORD'),
      sslMode,
      poolMax: readPort(env.DR_PG_POOL_MAX, 10, 'DR_PG_POOL_MAX'),
      connectionTimeoutMillis: readPort(env.DR_PG_CONNECT_TIMEOUT_MS, 3000, 'DR_PG_CONNECT_TIMEOUT_MS'),
      statementTimeoutMillis: readPort(env.DR_PG_STATEMENT_TIMEOUT_MS, 5000, 'DR_PG_STATEMENT_TIMEOUT_MS'),
    }),
  });
}
