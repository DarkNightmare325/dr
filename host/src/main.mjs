import { loadConfig } from './config.mjs';
import { createHostServer } from './host-server.mjs';
import { createPostgresPool } from './postgres.mjs';
import { loadHostTlsIdentity } from './security/host-tls-identity.mjs';
import { attachHostServiceControl } from './service-control.mjs';
import { backfillDualCalendarDates } from './calendar/dual-date-backfill.mjs';

const config = loadConfig();
// Production Host startup is HTTPS-only: missing, expired or damaged TLS identity
// prevents the server from listening rather than falling back to plain HTTP.
const tlsIdentity = await loadHostTlsIdentity({ filePath: config.host.tlsIdentityFile });
const pool = createPostgresPool(config.postgres);
pool.on('error', (error) => {
  process.stderr.write(`[host] PostgreSQL pool error: ${error.code || 'UNKNOWN'}\n`);
});

const dateBackfill = await backfillDualCalendarDates(pool);
process.stdout.write(`[host] Jalali/Gregorian date backfill complete: ${JSON.stringify(dateBackfill)}\n`);
const server = createHostServer({
  pool,
  tlsOptions: tlsIdentity,
  onReadinessFailure: () => process.stderr.write('[host] database readiness check failed\n'),
});

let stopping = false;

async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  process.stdout.write(`[host] received ${signal}; shutting down\n`);
  const closed = new Promise((resolve) => server.close(resolve));
  const deadline = setTimeout(() => {
    process.stderr.write('[host] graceful shutdown deadline exceeded\n');
    process.exitCode = 1;
  }, 10_000);
  deadline.unref();
  try {
    await closed;
    await pool.end();
  } catch {
    process.exitCode = 1;
  } finally {
    clearTimeout(deadline);
  }
}

process.once('SIGINT', () => { void shutdown('SIGINT'); });
process.once('SIGTERM', () => { void shutdown('SIGTERM'); });
attachHostServiceControl({ onStop: () => shutdown('SERVICE_CONTROL') });

server.listen(config.host.port, config.host.bindAddress, () => {
  process.stdout.write(`[host] HTTPS listening on ${config.host.bindAddress}:${config.host.port}\n`);
});

server.on('error', (error) => {
  process.stderr.write(`[host] server error: ${error.code || 'UNKNOWN'}\n`);
  process.exitCode = 1;
});
