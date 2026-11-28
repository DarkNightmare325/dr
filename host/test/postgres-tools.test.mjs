import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { inspectPostgresToolchain } from '../src/backup/postgres-tools.mjs';

async function fixture(t, platform = 'win32') {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dr-pg-tools-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const binDirectory = path.join(root, 'PostgreSQL', '18', 'bin');
  await mkdir(binDirectory, { recursive: true });
  const suffix = platform === 'win32' ? '.exe' : '';
  await writeFile(path.join(binDirectory, 'pg_dump' + suffix), 'test binary placeholder');
  await writeFile(path.join(binDirectory, 'pg_restore' + suffix), 'test binary placeholder');
  return { root, binDirectory, suffix };
}

function fakeExecFile({ dump = 'pg_dump (PostgreSQL) 18.7', restore = 'pg_restore (PostgreSQL) 18.7' } = {}, calls = []) {
  return (binaryPath, args, options, callback) => {
    calls.push({ binaryPath, args, options });
    const output = path.basename(binaryPath).startsWith('pg_dump') ? dump : restore;
    queueMicrotask(() => callback(null, output, ''));
    return {};
  };
}

const WINDOWS_ENV = Object.freeze({
  SystemRoot: 'C:\\Windows',
  WINDIR: 'C:\\Windows',
  SystemDrive: 'C:',
  ComSpec: 'C:\\Windows\\System32\\cmd.exe',
  PATH: 'C:\\Untrusted\\UserTools',
  PGPASSWORD: 'must-not-be-forwarded',
  DR_HOST_RUNTIME_PASSWORD: 'must-not-be-forwarded',
});

test('accepts absolute pg_dump and pg_restore binaries matching PostgreSQL server major', async (t) => {
  const f = await fixture(t);
  const calls = [];
  const result = await inspectPostgresToolchain({
    binDirectory: f.binDirectory,
    serverVersionNum: 180007,
    platform: 'win32',
    environment: WINDOWS_ENV,
    execFileImpl: fakeExecFile({}, calls),
  });

  assert.equal(result.serverMajor, 18);
  assert.equal(result.pgDumpMajor, 18);
  assert.equal(result.pgRestoreMajor, 18);
  assert.equal(path.basename(result.pgDumpPath), 'pg_dump.exe');
  assert.equal(path.basename(result.pgRestorePath), 'pg_restore.exe');
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.deepEqual(call.args, ['--version']);
    assert.equal(call.options.shell, false);
    assert.equal(call.options.windowsHide, true);
    assert.equal(call.options.env.PGPASSWORD, undefined);
    assert.equal(call.options.env.DR_HOST_RUNTIME_PASSWORD, undefined);
    assert.equal(call.options.env.PATH.includes('Untrusted'), false);
    assert.equal(call.options.env.SystemRoot, WINDOWS_ENV.SystemRoot);
    assert.equal(call.options.timeout, 5000);
    assert.ok(path.isAbsolute(call.binaryPath));
  }
});

test('rejects a pg_dump version newer or older than the database server', async (t) => {
  const f = await fixture(t);
  await assert.rejects(inspectPostgresToolchain({
    binDirectory: f.binDirectory,
    serverVersionNum: 180007,
    platform: 'win32',
    environment: WINDOWS_ENV,
    execFileImpl: fakeExecFile({ dump: 'pg_dump (PostgreSQL) 17.6' }),
  }), /must match the database server major version/i);
});

test('rejects a mismatched pg_restore version even when pg_dump matches', async (t) => {
  const f = await fixture(t);
  await assert.rejects(inspectPostgresToolchain({
    binDirectory: f.binDirectory,
    serverVersionNum: 180007,
    platform: 'win32',
    environment: WINDOWS_ENV,
    execFileImpl: fakeExecFile({ restore: 'pg_restore (PostgreSQL) 17.9' }),
  }), /must match the database server major version/i);
});

test('fails closed when a PostgreSQL tool is missing or is not a regular file', async (t) => {
  const f = await fixture(t);
  await rm(path.join(f.binDirectory, 'pg_restore.exe'));
  await assert.rejects(inspectPostgresToolchain({
    binDirectory: f.binDirectory,
    serverVersionNum: 180007,
    platform: 'win32',
    environment: WINDOWS_ENV,
    execFileImpl: fakeExecFile(),
  }), /ENOENT|regular file/i);
});

test('rejects relative, linked or non-directory tool locations', async (t) => {
  const f = await fixture(t);
  await assert.rejects(inspectPostgresToolchain({
    binDirectory: 'relative\\PostgreSQL\\bin',
    serverVersionNum: 180007,
    platform: 'win32',
    environment: WINDOWS_ENV,
    execFileImpl: fakeExecFile(),
  }), /absolute path/i);

  if (process.platform !== 'win32') {
    const linkPath = path.join(f.root, 'linked-bin');
    await symlink(f.binDirectory, linkPath, 'dir');
    await assert.rejects(inspectPostgresToolchain({
      binDirectory: linkPath,
      serverVersionNum: 180007,
      platform: 'win32',
      environment: WINDOWS_ENV,
      execFileImpl: fakeExecFile(),
    }), /real directory|symbolic link/i);
  }
});

test('rejects malformed server version, client output and child process failures', async (t) => {
  const f = await fixture(t);
  await assert.rejects(inspectPostgresToolchain({
    binDirectory: f.binDirectory,
    serverVersionNum: 180007,
    platform: 'win32',
    environment: WINDOWS_ENV,
    execFileImpl: fakeExecFile({ dump: 'pg_dump version unknown' }),
  }), /Could not parse/i);

  await assert.rejects(inspectPostgresToolchain({
    binDirectory: f.binDirectory,
    serverVersionNum: 18,
    platform: 'win32',
    environment: WINDOWS_ENV,
    execFileImpl: fakeExecFile(),
  }), /server_version_num/i);

  await assert.rejects(inspectPostgresToolchain({
    binDirectory: f.binDirectory,
    serverVersionNum: 180007,
    platform: 'win32',
    environment: WINDOWS_ENV,
    execFileImpl: (_file, _args, _options, callback) => {
      queueMicrotask(() => callback(new Error('simulated spawn failure'), '', ''));
      return {};
    },
  }), /could not be executed/i);
});

test('validates timeout bounds before running either executable', async (t) => {
  const f = await fixture(t);
  let calls = 0;
  await assert.rejects(inspectPostgresToolchain({
    binDirectory: f.binDirectory,
    serverVersionNum: 180007,
    platform: 'win32',
    environment: WINDOWS_ENV,
    timeoutMs: 50,
    execFileImpl: (...args) => { calls += 1; return fakeExecFile()(...args); },
  }), /timeout must be between/i);
  assert.equal(calls, 0);
});
