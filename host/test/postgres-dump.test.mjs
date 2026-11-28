import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { backupPostgresDatabase } from '../src/backup/postgres-dump.mjs';

const CONNECTION = Object.freeze({
  host: '127.0.0.1',
  port: 5432,
  database: 'dr_host_poc',
  user: 'dr_host_backup',
  password: 'a-very-long-disposable-backup-password',
});
const TOOLCHAIN = Object.freeze({
  directory: '/trusted/postgresql/bin',
  pgDumpPath: '/trusted/postgresql/bin/pg_dump',
  pgRestorePath: '/trusted/postgresql/bin/pg_restore',
  serverMajor: 18,
  pgDumpMajor: 18,
  pgRestoreMajor: 18,
});
const ENV = Object.freeze({
  PATH: '/untrusted/bin',
  PGPASSWORD: 'runtime-password-must-not-leak',
  SystemRoot: 'C:\\Windows',
  WINDIR: 'C:\\Windows',
  SystemDrive: 'C:',
  ComSpec: 'C:\\Windows\\System32\\cmd.exe',
});

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dr-pg-dump-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return {
    root,
    outputPath: path.join(root, 'clinic.drbackup'),
  };
}

function fakeChildProcess({ exitCode = 0, payload = Buffer.from('fake custom archive') } = {}, captured = {}) {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.killed = false;
  child.exitCode = null;
  child.signalCode = null;
  child.kill = () => {
    if (child.exitCode !== null || child.signalCode !== null) return false;
    child.killed = true;
    queueMicrotask(() => {
      child.stdout.destroy(new Error('pg_dump terminated'));
      child.stderr.end();
      child.signalCode = 'SIGTERM';
      child.emit('close', exitCode === 0 ? 1 : exitCode, 'SIGTERM');
    });
    return true;
  };
  captured.child = child;
  queueMicrotask(() => {
    child.stdout.end(payload);
    child.stderr.end();
    child.exitCode = exitCode;
    child.emit('close', exitCode, null);
  });
  return child;
}

function pool(rows = [{
  server_version_num: 180007,
  database_name: 'dr_host_poc',
  schema_version: 70,
}]) {
  const queries = [];
  return {
    queries,
    async query(sql, params) {
      queries.push({ sql, params });
      return { rows };
    },
  };
}

test('backs up with the dedicated backup role and sends pg_dump stdout directly to encryption', async (t) => {
  const f = await fixture(t);
  const captured = {};
  const db = pool();
  let encryptInput;
  let encryptOptions;
  const result = await backupPostgresDatabase({
    pool: db,
    connection: CONNECTION,
    outputPath: f.outputPath,
    passphrase: 'portable-clinic-backup-passphrase',
    toolDirectory: '/trusted/postgresql/bin',
    platform: 'win32',
    environment: ENV,
    inspectToolchain: async () => TOOLCHAIN,
    spawnImpl: (binary, args, options) => {
      captured.binary = binary;
      captured.args = args;
      captured.options = options;
      return fakeChildProcess({}, captured);
    },
    createEncryptedBackup: async (options) => {
      encryptInput = options.inputStream;
      encryptOptions = options;
      const chunks = [];
      for await (const chunk of options.inputStream) chunks.push(Buffer.from(chunk));
      const payload = Buffer.concat(chunks);
      await writeFile(options.outputPath, payload);
      return { outputPath: options.outputPath, bytesWritten: payload.length, payloadBytes: payload.length, createdAt: '2026-11-28T00:00:00.000Z' };
    },
  });

  assert.equal(result.postgresMajor, 18);
  assert.equal(result.schemaVersion, 70);
  assert.equal(result.payloadBytes, 19);
  assert.equal(captured.binary, TOOLCHAIN.pgDumpPath);
  assert.deepEqual(captured.args, [
    '--host', '127.0.0.1',
    '--port', '5432',
    '--username', 'dr_host_backup',
    '--dbname', 'dr_host_poc',
    '--format=custom',
    '--no-owner',
    '--no-acl',
    '--no-password',
    '--lock-wait-timeout=5000',
    '--file=-',
  ]);
  assert.equal(captured.options.shell, false);
  assert.equal(captured.options.env.PGPASSWORD, CONNECTION.password);
  assert.equal(captured.options.env.PGUSER, 'dr_host_backup');
  assert.equal(captured.options.env.PGPASSWORD === ENV.PGPASSWORD, false);
  assert.equal(encryptInput, captured.child.stdout);
  assert.equal(encryptOptions.passphrase, 'portable-clinic-backup-passphrase');
  assert.deepEqual(encryptOptions.metadata, {
    archiveFormat: 'postgres-custom',
    postgresMajor: 18,
    schemaVersion: 70,
    applicationVersion: '0.1.0',
  });
  assert.equal((await readdir(f.root)).includes(path.basename(f.outputPath)), true);
  assert.equal(db.queries.length, 1);
});

test('rejects a database identity mismatch before launching pg_dump', async (t) => {
  const f = await fixture(t);
  let spawned = false;
  await assert.rejects(backupPostgresDatabase({
    pool: pool([{ server_version_num: 180007, database_name: 'different_db', schema_version: 70 }]),
    connection: CONNECTION,
    outputPath: f.outputPath,
    passphrase: 'portable-clinic-backup-passphrase',
    toolDirectory: '/trusted/postgresql/bin',
    platform: 'win32',
    environment: ENV,
    inspectToolchain: async () => TOOLCHAIN,
    spawnImpl: () => { spawned = true; throw new Error('must not spawn'); },
  }), /could not confirm the database/i);
  assert.equal(spawned, false);
});

test('rejects a server/toolchain version mismatch before starting pg_dump', async (t) => {
  const f = await fixture(t);
  let spawned = false;
  await assert.rejects(backupPostgresDatabase({
    pool: pool([{ server_version_num: 180007, database_name: 'dr_host_poc', schema_version: 70 }]),
    connection: CONNECTION,
    outputPath: f.outputPath,
    passphrase: 'portable-clinic-backup-passphrase',
    toolDirectory: '/trusted/postgresql/bin',
    platform: 'win32',
    environment: ENV,
    inspectToolchain: async () => ({ ...TOOLCHAIN, pgDumpMajor: 17 }),
    spawnImpl: () => { spawned = true; throw new Error('must not spawn'); },
  }), /does not match the database server/i);
  assert.equal(spawned, false);
});

test('rejects all roles except the dedicated dr_host_backup account', async (t) => {
  const f = await fixture(t);
  await assert.rejects(backupPostgresDatabase({
    pool: pool(),
    connection: { ...CONNECTION, user: 'dr_host_runtime' },
    outputPath: f.outputPath,
    passphrase: 'portable-clinic-backup-passphrase',
    toolDirectory: '/trusted/postgresql/bin',
    platform: 'win32',
    environment: ENV,
  }), /dedicated restricted local dr_host_backup role/i);
});

test('does not publish an encrypted archive when pg_dump exits unsuccessfully', async (t) => {
  const f = await fixture(t);
  let staged;
  await assert.rejects(backupPostgresDatabase({
    pool: pool(),
    connection: CONNECTION,
    outputPath: f.outputPath,
    passphrase: 'portable-clinic-backup-passphrase',
    toolDirectory: '/trusted/postgresql/bin',
    platform: 'win32',
    environment: ENV,
    inspectToolchain: async () => TOOLCHAIN,
    spawnImpl: (_binary, _args, _options) => fakeChildProcess({ exitCode: 1 }),
    createEncryptedBackup: async (options) => {
      staged = options.outputPath;
      const fs = await import('node:fs/promises');
      await fs.writeFile(staged, 'partial encrypted data');
      return { outputPath: staged, bytesWritten: 25, payloadBytes: 19, createdAt: new Date().toISOString() };
    },
  }), /did not complete successfully/i);
  const files = await readdir(f.root);
  assert.deepEqual(files, []);
});

test('never starts pg_dump for an invalid output, passphrase or connection target', async (t) => {
  const f = await fixture(t);
  let spawned = false;
  await assert.rejects(backupPostgresDatabase({
    pool: pool(),
    connection: { ...CONNECTION, host: '0.0.0.0' },
    outputPath: f.outputPath,
    passphrase: 'portable-clinic-backup-passphrase',
    toolDirectory: '/trusted/postgresql/bin',
    platform: 'win32',
    environment: ENV,
    spawnImpl: () => { spawned = true; throw new Error('must not spawn'); },
  }), /dedicated restricted local/i);
  assert.equal(spawned, false);
});
