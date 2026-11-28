import { loadConfig } from './config.mjs';
import { createHostServer } from './host-server.mjs';
import { createPostgresPool } from './postgres.mjs';
import { loadHostTlsIdentity } from './security/host-tls-identity.mjs';
import { attachHostServiceControl } from './service-control.mjs';
import { backfillDualCalendarDates } from './calendar/dual-date-backfill.mjs';

const config = loadConfig();
// Production Host startup is HTTPS-only: missing, expired or damaged TLS identity
// prevents the server from listening rather than falling back to plain HTTP.
const tlsIdentity = await loadHostTlsIdentity({
  filePath: config.host.tlsIdentityFile,
  expectedServerName: config.host.serverName,
});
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

  let deadlineExceeded = false;
  const deadline = setTimeout(() => {
    deadlineExceeded = true;
    process.stderr.write('[host] graceful shutdown deadline exceeded; closing remaining HTTP connections\n');
    // Keep normal shutdown graceful, but do not leave the SCM supervisor waiting
    // forever for a connection that failed to drain.
    server.closeAllConnections?.();
  }, 10_000);
  deadline.unref();

  try {
    const closed = new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    // Explicitly close idle keep-alive sockets after stopping new accepts. The
    // pinned Windows Node runtime supports this API; optional chaining keeps
    // the shutdown path safe on compatible test runtimes too.
    server.closeIdleConnections?.();
    await closed;
    await pool.end();
    if (deadlineExceeded) process.exitCode = 1;
    process.stdout.write('[host] shutdown complete\n');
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
