import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile, open, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import {
  createEncryptedPostgresBackup,
  createEncryptedPostgresBackupFromStream,
  decryptEncryptedPostgresBackup,
  postgresBackupArchiveConstants,
} from '../src/backup/postgres-backup-archive.mjs';

const METADATA = Object.freeze({
  archiveFormat: 'postgres-custom',
  postgresMajor: 18,
  schemaVersion: 70,
  applicationVersion: '0.1.0',
});
const PASSPHRASE = 'clinic-backup-test-passphrase';
const MAGIC = Buffer.from('DRHOSTBK', 'ascii');

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dr-host-backup-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return {
    root,
    inputPath: path.join(root, 'clinic.dump'),
    backupPath: path.join(root, 'clinic.drbackup'),
    restoredPath: path.join(root, 'restored.dump'),
  };
}

test('creates an authenticated encrypted PostgreSQL archive without loading it as one buffer', async (t) => {
  const f = await fixture(t);
  const payload = Buffer.concat([
    Buffer.from('SENSITIVE_CLINIC_DUMP_MARKER:'),
    randomBytes(3 * 1024 * 1024 + 19),
  ]);
  await writeFile(f.inputPath, payload);

  const created = await createEncryptedPostgresBackup({
    inputPath: f.inputPath,
    outputPath: f.backupPath,
    passphrase: PASSPHRASE,
    metadata: METADATA,
    now: new Date('2026-11-28T12:00:00.000Z'),
  });

  assert.ok(created.bytesWritten > payload.length + 28);
  assert.equal(created.createdAt, '2026-11-28T12:00:00.000Z');
  assert.deepEqual(created.metadata, METADATA);

  const encrypted = await readFile(f.backupPath);
  assert.ok(encrypted.subarray(0, MAGIC.length).equals(MAGIC));
  assert.equal(encrypted.includes(Buffer.from('SENSITIVE_CLINIC_DUMP_MARKER')), false);
  assert.equal(encrypted.length, created.bytesWritten);

  const restored = await decryptEncryptedPostgresBackup({
    inputPath: f.backupPath,
    outputPath: f.restoredPath,
    passphrase: PASSPHRASE,
  });
  assert.equal(restored.bytesWritten, payload.length);
  assert.deepEqual(restored.metadata, METADATA);
  assert.deepEqual(await readFile(f.restoredPath), payload);
});

test('rejects a wrong passphrase and removes the incomplete plaintext restore', async (t) => {
  const f = await fixture(t);
  await writeFile(f.inputPath, randomBytes(256 * 1024));
  await createEncryptedPostgresBackup({
    inputPath: f.inputPath, outputPath: f.backupPath, passphrase: PASSPHRASE, metadata: METADATA,
  });

  await assert.rejects(
    decryptEncryptedPostgresBackup({
      inputPath: f.backupPath, outputPath: f.restoredPath, passphrase: 'wrong-clinic-password',
    }),
    /passphrase is incorrect|failed authentication/i,
  );
  assert.equal(await fileExists(f.restoredPath), false);
  assert.deepEqual((await readdir(f.root)).sort(), ['clinic.drbackup', 'clinic.dump']);
});

test('rejects ciphertext or authentication-tag tampering', async (t) => {
  const f = await fixture(t);
  await writeFile(f.inputPath, randomBytes(128 * 1024));
  await createEncryptedPostgresBackup({
    inputPath: f.inputPath, outputPath: f.backupPath, passphrase: PASSPHRASE, metadata: METADATA,
  });

  const original = await readFile(f.backupPath);
  for (const offset of [original.length - 17, original.length - 1]) {
    const tampered = Buffer.from(original);
    tampered[offset] ^= 0x01;
    const damagedPath = path.join(f.root, 'damaged-' + offset + '.drbackup');
    await writeFile(damagedPath, tampered);
    await assert.rejects(
      decryptEncryptedPostgresBackup({
        inputPath: damagedPath,
        outputPath: path.join(f.root, 'restore-' + offset + '.dump'),
        passphrase: PASSPHRASE,
      }),
      /passphrase is incorrect|failed authentication/i,
    );
  }
});

test('rejects malformed, truncated and oversized headers before writing output', async (t) => {
  const f = await fixture(t);
  const malformedPath = path.join(f.root, 'malformed.drbackup');
  await writeFile(malformedPath, Buffer.from('not-a-backup'));
  await assert.rejects(decryptEncryptedPostgresBackup({
    inputPath: malformedPath, outputPath: f.restoredPath, passphrase: PASSPHRASE,
  }), /DR PostgreSQL backup|size/i);

  const truncatedPath = path.join(f.root, 'truncated.drbackup');
  await writeFile(truncatedPath, Buffer.concat([MAGIC, Buffer.from([0, 0, 0, 40]), Buffer.from('{}')]));
  await assert.rejects(decryptEncryptedPostgresBackup({
    inputPath: truncatedPath, outputPath: f.restoredPath, passphrase: PASSPHRASE,
  }), /truncated|size/i);
  assert.equal(await fileExists(f.restoredPath), false);
});

test('authenticates header metadata and refuses unsupported or private metadata fields', async (t) => {
  const f = await fixture(t);
  await writeFile(f.inputPath, randomBytes(1024));
  await assert.rejects(createEncryptedPostgresBackup({
    inputPath: f.inputPath,
    outputPath: f.backupPath,
    passphrase: PASSPHRASE,
    metadata: { ...METADATA, databaseName: 'private_clinic_database' },
  }), /unsupported field/i);

  await createEncryptedPostgresBackup({
    inputPath: f.inputPath, outputPath: f.backupPath, passphrase: PASSPHRASE, metadata: METADATA,
  });
  const original = await readFile(f.backupPath);
  const headerLength = original.readUInt32BE(MAGIC.length);
  const headerStart = MAGIC.length + 4;
  const header = JSON.parse(original.subarray(headerStart, headerStart + headerLength).toString('utf8'));
  header.metadata.postgresMajor = 17;
  const changedHeader = Buffer.from(JSON.stringify(header), 'utf8');
  const prefix = Buffer.from(original.subarray(0, headerStart));
  prefix.writeUInt32BE(changedHeader.length, MAGIC.length);
  const payloadStart = headerStart + headerLength;
  const tampered = Buffer.concat([
    prefix,
    changedHeader,
    original.subarray(payloadStart),
  ]);
  const tamperedPath = path.join(f.root, 'header-tampered.drbackup');
  await writeFile(tamperedPath, tampered);
  await assert.rejects(decryptEncryptedPostgresBackup({
    inputPath: tamperedPath,
    outputPath: f.restoredPath,
    passphrase: PASSPHRASE,
  }), /authentication|passphrase is incorrect|file length/i);
});

test('never overwrites an existing backup or restored dump', async (t) => {
  const f = await fixture(t);
  const sentinel = Buffer.from('KEEP_EXISTING_FILE');
  await writeFile(f.inputPath, randomBytes(2048));
  await writeFile(f.backupPath, sentinel);
  await assert.rejects(createEncryptedPostgresBackup({
    inputPath: f.inputPath, outputPath: f.backupPath, passphrase: PASSPHRASE, metadata: METADATA,
  }), { code: 'EEXIST' });
  assert.deepEqual(await readFile(f.backupPath), sentinel);

  const secondBackup = path.join(f.root, 'second.drbackup');
  await createEncryptedPostgresBackup({
    inputPath: f.inputPath, outputPath: secondBackup, passphrase: PASSPHRASE, metadata: METADATA,
  });
  await writeFile(f.restoredPath, sentinel);
  await assert.rejects(decryptEncryptedPostgresBackup({
    inputPath: secondBackup, outputPath: f.restoredPath, passphrase: PASSPHRASE,
  }), { code: 'EEXIST' });
  assert.deepEqual(await readFile(f.restoredPath), sentinel);
});

test('validates paths, passphrases, metadata and source immutability', async (t) => {
  const f = await fixture(t);
  await writeFile(f.inputPath, Buffer.from('archive'));
  await assert.rejects(createEncryptedPostgresBackup({
    inputPath: f.inputPath, outputPath: f.backupPath, passphrase: 'short', metadata: METADATA,
  }), /12 to 128/i);
  await assert.rejects(createEncryptedPostgresBackup({
    inputPath: f.inputPath, outputPath: f.backupPath, passphrase: PASSPHRASE,
    metadata: { archiveFormat: 'plain-sql', postgresMajor: 18, schemaVersion: 70 },
  }), /supported PostgreSQL custom archive/i);
  await assert.rejects(createEncryptedPostgresBackup({
    inputPath: f.inputPath, outputPath: f.inputPath, passphrase: PASSPHRASE, metadata: METADATA,
  }), /must be different/i);
  const before = await readFile(f.inputPath);
  await createEncryptedPostgresBackup({
    inputPath: f.inputPath, outputPath: f.backupPath, passphrase: PASSPHRASE, metadata: METADATA,
  });
  assert.deepEqual(await readFile(f.inputPath), before);
  assert.equal((await stat(f.backupPath)).isFile(), true);
});

async function fileExists(filePath) {
  try {
    const handle = await open(filePath, 'r');
    await handle.close();
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}


test('encrypts pg_dump stdout directly without creating a plaintext dump file', async (t) => {
  const f = await fixture(t);
  const marker = Buffer.from('STREAMED_SENSITIVE_CLINIC_DUMP:');
  const chunks = [
    marker,
    randomBytes(2 * 1024 * 1024 + 29),
    randomBytes(1024 * 1024 + 7),
  ];
  const payload = Buffer.concat(chunks);
  const result = await createEncryptedPostgresBackupFromStream({
    inputStream: Readable.from(chunks),
    outputPath: f.backupPath,
    passphrase: PASSPHRASE,
    metadata: METADATA,
    now: new Date('2026-11-28T12:05:00.000Z'),
  });

  assert.equal(result.payloadBytes, payload.length);
  assert.equal(result.createdAt, '2026-11-28T12:05:00.000Z');
  assert.equal(await fileExists(f.inputPath), false);
  const encrypted = await readFile(f.backupPath);
  assert.equal(encrypted.includes(marker), false);

  const restored = await decryptEncryptedPostgresBackup({
    inputPath: f.backupPath,
    outputPath: f.restoredPath,
    passphrase: PASSPHRASE,
  });
  assert.equal(restored.bytesWritten, payload.length);
  assert.deepEqual(await readFile(f.restoredPath), payload);
});

test('rejects empty or failed pg_dump streams without publishing an archive', async (t) => {
  const f = await fixture(t);
  await assert.rejects(createEncryptedPostgresBackupFromStream({
    inputStream: Readable.from([]),
    outputPath: f.backupPath,
    passphrase: PASSPHRASE,
    metadata: METADATA,
  }), /stream was empty/i);
  assert.equal(await fileExists(f.backupPath), false);

  const failedStream = new Readable({
    read() {
      this.push(Buffer.from('partial-dump'));
      this.destroy(new Error('simulated pg_dump failure'));
    },
  });
  await assert.rejects(createEncryptedPostgresBackupFromStream({
    inputStream: failedStream,
    outputPath: f.backupPath,
    passphrase: PASSPHRASE,
    metadata: METADATA,
  }), /simulated pg_dump failure/i);
  assert.equal(await fileExists(f.backupPath), false);
  assert.deepEqual((await readdir(f.root)).sort(), []);
});

test('exports fixed KDF and archive constants for compatibility checks', () => {
  assert.deepEqual(postgresBackupArchiveConstants, {
    format: 'dr-clinic-host-backup',
    version: 1,
    cipher: 'AES-256-GCM',
    kdf: 'scrypt',
    scryptN: 1 << 15,
    scryptR: 8,
    scryptP: 1,
    maxArchiveBytes: 100 * 1024 * 1024 * 1024,
  });
});
