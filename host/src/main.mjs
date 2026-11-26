import { loadConfig } from './config.mjs';
import { createHostServer } from './host-server.mjs';
import { createPostgresPool } from './postgres.mjs';

const config = loadConfig();
const pool = createPostgresPool(config.postgres);
pool.on('error', (error) => {
  process.stderr.write(`[host] PostgreSQL pool error: ${error.code || 'UNKNOWN'}\n`);
});
const server = createHostServer({
  pool,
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

server.listen(config.host.port, config.host.bindAddress, () => {
  process.stdout.write(`[host] listening on ${config.host.bindAddress}:${config.host.port}\n`);
});

server.on('error', (error) => {
  process.stderr.write(`[host] server error: ${error.code || 'UNKNOWN'}\n`);
  process.exitCode = 1;
});
