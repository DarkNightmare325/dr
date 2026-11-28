import { spawn as defaultSpawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { link, lstat, unlink } from 'node:fs/promises';
import path from 'node:path';
import {
  createEncryptedPostgresBackupFromStream,
} from './postgres-backup-archive.mjs';
import { inspectPostgresToolchain } from './postgres-tools.mjs';

const MAX_STDERR_BYTES = 16 * 1024;
const DEFAULT_TIMEOUT_MS = 6 * 60 * 60 * 1000;
const MAX_TIMEOUT_MS = 24 * 60 * 60 * 1000;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);
const DATABASE_NAME = /^[a-z][a-z0-9_]{2,47}$/;

function validateConnection(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('A dedicated PostgreSQL backup connection is required.');
  }
  const allowed = new Set(['host', 'port', 'database', 'user', 'password']);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !allowed.has(key)) {
      throw new TypeError('Backup connection contains an unsupported field.');
    }
  }
  if (!LOOPBACK_HOSTS.has(value.host)
    || !Number.isSafeInteger(value.port) || value.port < 1 || value.port > 65535
    || typeof value.database !== 'string' || !DATABASE_NAME.test(value.database)
    || value.user !== 'dr_host_backup'
    || typeof value.password !== 'string' || value.password.length < 24
    || value.password.length > 256 || /\s/.test(value.password)) {
    throw new TypeError('Backup credentials must use the dedicated restricted local dr_host_backup role.');
  }
  return Object.freeze({
    host: value.host,
    port: value.port,
    database: value.database,
    user: value.user,
    password: value.password,
  });
}

function childEnvironment({ toolDirectory, connection, platform, environment }) {
  const values = {
    PGHOST: connection.host,
    PGPORT: String(connection.port),
    PGUSER: connection.user,
    PGDATABASE: connection.database,
    PGPASSWORD: connection.password,
    PGSSLMODE: 'disable',
    PGCONNECT_TIMEOUT: '5',
    PGAPPNAME: 'dr-clinic-postgres-backup',
  };
  if (platform === 'win32') {
    const windowsRoot = environment.SystemRoot || environment.WINDIR;
    if (typeof windowsRoot !== 'string' || !path.win32.isAbsolute(windowsRoot)) {
      throw new Error('A valid Windows SystemRoot is required to run pg_dump.');
    }
    const result = {
      SystemRoot: windowsRoot,
      WINDIR: windowsRoot,
      PATH: toolDirectory + ';' + windowsRoot.replace(/[\\/]+$/, '') + '\\System32',
      ...values,
    };
    if (typeof environment.SystemDrive === 'string') result.SystemDrive = environment.SystemDrive;
    if (typeof environment.ComSpec === 'string' && path.win32.isAbsolute(environment.ComSpec)) {
      result.ComSpec = environment.ComSpec;
    }
    return result;
  }

  return {
    PATH: toolDirectory + ':' + (typeof environment.PATH === 'string' ? environment.PATH : '/usr/bin:/bin'),
    LANG: typeof environment.LANG === 'string' ? environment.LANG : 'C',
    ...values,
  };
}

function readServerMetadata(rows, expectedDatabase) {
  if (!Array.isArray(rows) || rows.length !== 1) {
    throw new Error('PostgreSQL backup preflight returned an unexpected database identity response.');
  }
  const row = rows[0];
  const serverVersionNum = Number(row.server_version_num);
  const schemaVersion = Number(row.schema_version);
  if (row.database_name !== expectedDatabase
    || !Number.isSafeInteger(serverVersionNum) || serverVersionNum < 100_000
    || !Number.isSafeInteger(schemaVersion) || schemaVersion < 1) {
    throw new Error('PostgreSQL backup preflight could not confirm the database and migration version.');
  }
  return { serverVersionNum, schemaVersion };
}

function collectStderr(stream) {
  const chunks = [];
  let size = 0;
  let truncated = false;
  stream.on('data', (chunk) => {
    const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    const remaining = MAX_STDERR_BYTES - size;
    if (remaining > 0) {
      chunks.push(value.subarray(0, remaining));
      size += Math.min(value.length, remaining);
    }
    if (value.length > remaining) truncated = true;
  });
  return () => ({
    bytes: size,
    truncated,
    text: Buffer.concat(chunks).toString('utf8'),
  });
}

function waitForChild(child, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timedOut = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.removeListener('error', onError);
      child.removeListener('close', onClose);
      if (error) reject(error);
      else resolve(value);
    };
    const onError = (error) => finish(new Error('pg_dump could not be started or monitored.', { cause: error }));
    const onClose = (code, signal) => {
      if (timedOut) {
        finish(new Error('pg_dump exceeded the configured backup timeout.'));
        return;
      }
      if (code !== 0) {
        finish(new Error('pg_dump did not complete successfully (exit code ' + String(code) + ', signal ' + String(signal) + ').'));
        return;
      }
      finish(null, { code, signal });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill(); } catch { /* The close/error path reports the failure. */ }
    }, timeoutMs);
    timer.unref?.();
    child.once('error', onError);
    child.once('close', onClose);
  });
}

function validateToolchain(toolchain, serverMajor) {
  if (!toolchain || typeof toolchain !== 'object'
    || !path.isAbsolute(toolchain.directory)
    || !path.isAbsolute(toolchain.pgDumpPath)
    || !path.isAbsolute(toolchain.pgRestorePath)
    || toolchain.serverMajor !== serverMajor
    || toolchain.pgDumpMajor !== serverMajor
    || toolchain.pgRestoreMajor !== serverMajor) {
    throw new Error('The PostgreSQL client toolchain is missing or does not match the database server.');
  }
}

async function publishWithoutOverwrite(stagingPath, outputPath) {
  await link(stagingPath, outputPath);
  await unlink(stagingPath).catch(() => {});
}

/**
 * Create a portable encrypted PostgreSQL custom-format backup.
 *
 * The pool must be connected using dr_host_backup, not dr_host_runtime.
 * pg_dump stdout is encrypted as a stream; there is no plaintext dump file.
 */
export async function backupPostgresDatabase({
  pool,
  connection: rawConnection,
  outputPath,
  passphrase,
  toolDirectory,
  applicationVersion = '0.1.0',
  timeoutMs = DEFAULT_TIMEOUT_MS,
  platform = process.platform,
  environment = process.env,
  spawnImpl = defaultSpawn,
  inspectToolchain = inspectPostgresToolchain,
  createEncryptedBackup = createEncryptedPostgresBackupFromStream,
  now = new Date(),
} = {}) {
  const connection = validateConnection(rawConnection);
  if (!pool || typeof pool.query !== 'function') {
    throw new TypeError('A PostgreSQL pool authenticated as dr_host_backup is required.');
  }
  if (typeof outputPath !== 'string' || !path.isAbsolute(outputPath)) {
    throw new TypeError('Encrypted backup output path must be absolute.');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 60_000 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new RangeError('PostgreSQL backup timeout must be between one minute and 24 hours.');
  }
  if (typeof spawnImpl !== 'function' || typeof inspectToolchain !== 'function'
    || typeof createEncryptedBackup !== 'function') {
    throw new TypeError('Trusted PostgreSQL backup process adapters are required.');
  }

  const output = path.resolve(outputPath);
  const outputDirectory = path.dirname(output);
  const directoryInfo = await lstat(outputDirectory);
  if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) {
    throw new Error('Encrypted backup directory must be a real, existing directory.');
  }
  if (typeof applicationVersion !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(applicationVersion)) {
    throw new TypeError('Application version is invalid for a backup manifest.');
  }

  const preflight = await pool.query(
    'SELECT current_setting($1)::integer AS server_version_num, current_database() AS database_name, ' +
    '(SELECT MAX(version) FROM dr_meta.dr_schema_migrations) AS schema_version',
    ['server_version_num'],
  );
  const server = readServerMetadata(preflight.rows, connection.database);
  const toolchain = await inspectToolchain({
    binDirectory: toolDirectory,
    serverVersionNum: server.serverVersionNum,
    platform,
    environment,
  });
  validateToolchain(toolchain, Math.floor(server.serverVersionNum / 10_000));

  const args = [
    '--host', connection.host,
    '--port', String(connection.port),
    '--username', connection.user,
    '--dbname', connection.database,
    '--format=custom',
    '--no-owner',
    '--no-acl',
    '--no-password',
    '--lock-wait-timeout=5000',
    '--file=-',
  ];
  const childEnv = childEnvironment({
    toolDirectory: toolchain.directory,
    connection,
    platform,
    environment,
  });

  const stagingPath = path.join(
    outputDirectory,
    '.' + path.basename(output) + '.staging-' + randomBytes(12).toString('hex'),
  );
  let child;
  let closePromise;
  let stderrSummary = () => ({ bytes: 0, truncated: false, text: '' });
  let published = false;
  let encryptionPromise;
  try {
    child = spawnImpl(toolchain.pgDumpPath, args, {
      cwd: toolchain.directory,
      env: childEnv,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (!child || !child.stdout || !child.stderr || typeof child.kill !== 'function'
      || typeof child.once !== 'function') {
      throw new TypeError('pg_dump did not return a valid child process.');
    }
    stderrSummary = collectStderr(child.stderr);
    closePromise = waitForChild(child, timeoutMs);

    let encrypted;
    try {
      encryptionPromise = createEncryptedBackup({
        inputStream: child.stdout,
        outputPath: stagingPath,
        passphrase,
        metadata: {
          archiveFormat: 'postgres-custom',
          postgresMajor: toolchain.serverMajor,
          schemaVersion: server.schemaVersion,
          applicationVersion,
        },
        now,
      });
      const completed = await Promise.all([encryptionPromise, closePromise]);
      encrypted = completed[0];
    } catch (error) {
      try { child.kill(); } catch { /* Wait for process close below. */ }
      child.stdout.destroy();
      await closePromise.catch(() => {});
      await encryptionPromise?.catch(() => {});
      throw error;
    }

    await closePromise;
    await publishWithoutOverwrite(stagingPath, output);
    published = true;
    return Object.freeze({
      outputPath: output,
      bytesWritten: encrypted.bytesWritten,
      payloadBytes: encrypted.payloadBytes,
      createdAt: encrypted.createdAt,
      postgresMajor: toolchain.serverMajor,
      schemaVersion: server.schemaVersion,
    });
  } catch (error) {
    if (child && typeof child.kill === 'function'
      && child.exitCode === null && child.signalCode === null) {
      try { child.kill(); } catch { /* Preserve the original failure. */ }
      if (closePromise) await closePromise.catch(() => {});
    }
    await unlink(stagingPath).catch(() => {});
    if (published) await unlink(output).catch(() => {});
    throw error;
  }
}
