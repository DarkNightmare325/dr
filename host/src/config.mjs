import { isIP } from 'node:net';
import { defaultHostTlsIdentityFilePath } from './security/host-tls-identity.mjs';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);
const SERVER_NAME_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/;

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

function isPrivateIpv4(value) {
  if (isIP(value) !== 4) return false;
  const [first, second] = value.split('.').map(Number);
  return first === 10
    || (first === 172 && second >= 16 && second <= 31)
    || (first === 192 && second === 168);
}

function normalizeServerName(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 253
    || value !== value.trim() || /[\s/\\]/.test(value)) {
    throw new Error('DR_HOST_TLS_SERVER_NAME must be a DNS name or IP address without a port.');
  }
  const normalized = value.toLowerCase();
  const ipVersion = isIP(normalized);
  // A colon in a non-IPv6 value is a host:port or malformed DNS input.
  // Keep IPv6 literals parseable so the LAN policy can reject them explicitly,
  // while preserving the dedicated loopback-IPv6 validation contract.
  if (normalized === '::1' || (normalized.includes(':') && ipVersion !== 6)) {
    throw new Error('DR_HOST_TLS_SERVER_NAME must be a DNS name or IP address without a port.');
  }
  if (ipVersion !== 0 || SERVER_NAME_PATTERN.test(normalized)) return normalized;
  throw new Error('DR_HOST_TLS_SERVER_NAME must be a valid DNS name or IP address.');
}

export function loadConfig(env = process.env) {
  const bindAddress = env.DR_HOST_BIND_ADDRESS || '127.0.0.1';
  const lanEnabled = env.DR_HOST_LAN_ENABLED === '1';
  const isLoopback = LOOPBACK_HOSTS.has(bindAddress);
  const isLanBind = bindAddress === '0.0.0.0' || isPrivateIpv4(bindAddress);
  if (!isLoopback && (!lanEnabled || !isLanBind)) {
    throw new Error('LAN binding requires DR_HOST_LAN_ENABLED=1 and a private IPv4 address or 0.0.0.0.');
  }

  const serverNameInput = env.DR_HOST_TLS_SERVER_NAME;
  if (!isLoopback && (typeof serverNameInput !== 'string' || serverNameInput.trim() === '')) {
    throw new Error('DR_HOST_TLS_SERVER_NAME is required when the Host listens on the clinic LAN.');
  }
  const serverName = normalizeServerName(serverNameInput || '127.0.0.1');
  const serverNameIpVersion = isIP(serverName);
  // Do not reinterpret shorthand, integer or zero-padded numeric IPv4 forms
  // as DNS labels; the Windows service rejects these ambiguous IP spellings.
  const ambiguousNumericHost = serverNameIpVersion === 0 && /^\d+(?:\.\d+)*$/.test(serverName);
  if (!isLoopback && (
    LOOPBACK_HOSTS.has(serverName)
    || serverName.startsWith('localhost.')
    || ambiguousNumericHost
    || (serverNameIpVersion !== 0
      && (serverNameIpVersion !== 4 || !isPrivateIpv4(serverName)))
  )) {
    throw new Error('A LAN Host must use a non-loopback DNS name or private IPv4 address as DR_HOST_TLS_SERVER_NAME.');
  }

  const postgresHost = env.PGHOST || '127.0.0.1';
  if (!LOOPBACK_HOSTS.has(postgresHost)) {
    throw new Error('PostgreSQL must listen on the Host loopback interface only.');
  }

  const sslMode = env.PGSSLMODE || 'disable';
  if (sslMode !== 'disable') {
    throw new Error('The Host-to-PostgreSQL connection must remain on loopback with PGSSLMODE=disable.');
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
      serverName,
      lanEnabled,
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
