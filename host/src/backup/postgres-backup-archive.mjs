import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scrypt as scryptCallback,
} from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { link, lstat, open, unlink } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const scrypt = promisify(scryptCallback);

const MAGIC = Buffer.from('DRHOSTBK', 'ascii');
const PREFIX_BYTES = MAGIC.length + 4;
const FORMAT = 'dr-clinic-host-backup';
const APPLICATION = 'dr-clinic-host';
const VERSION = 1;
const CIPHER = 'AES-256-GCM';
const KDF = 'scrypt';
const SCRYPT_N = 1 << 15;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const MAXMEM = 64 * 1024 * 1024;
const KEY_BYTES = 32;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const MAX_HEADER_BYTES = 16 * 1024;
const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024 * 1024;
const MAX_BACKUP_FILE_BYTES = MAX_ARCHIVE_BYTES + MAX_HEADER_BYTES + PREFIX_BYTES + TAG_BYTES;
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

function assertPassphrase(value) {
  if (typeof value !== 'string' || value.length < 12 || value.length > 128 || !value.trim()) {
    throw new TypeError('Backup passphrase must contain 12 to 128 non-whitespace characters.');
  }
}

function assertPlainRecord(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError(label + ' must be a plain object.');
  }
}

function validateMetadata(value) {
  assertPlainRecord(value, 'Backup metadata');
  const allowed = new Set(['archiveFormat', 'postgresMajor', 'schemaVersion', 'applicationVersion']);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !allowed.has(key)) {
      throw new TypeError('Backup metadata contains an unsupported field.');
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError('Backup metadata contains an unsupported property.');
    }
  }

  if (value.archiveFormat !== 'postgres-custom'
    || !Number.isSafeInteger(value.postgresMajor) || value.postgresMajor < 10 || value.postgresMajor > 99
    || !Number.isSafeInteger(value.schemaVersion) || value.schemaVersion < 1 || value.schemaVersion > 9999) {
    throw new TypeError('Backup metadata does not describe a supported PostgreSQL custom archive.');
  }
  if (value.applicationVersion !== undefined
    && (typeof value.applicationVersion !== 'string' || !SEMVER.test(value.applicationVersion))) {
    throw new TypeError('Backup application version is invalid.');
  }

  const metadata = {
    archiveFormat: value.archiveFormat,
    postgresMajor: value.postgresMajor,
    schemaVersion: value.schemaVersion,
  };
  if (value.applicationVersion !== undefined) metadata.applicationVersion = value.applicationVersion;
  return Object.freeze(metadata);
}

function canonicalTimestamp(value) {
  if (typeof value !== 'string') return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value;
}

function encodeBase64(value) {
  return value.toString('base64');
}

function decodeBase64(value, expectedLength, label) {
  if (typeof value !== 'string'
    || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new Error('Backup ' + label + ' is malformed.');
  }
  const decoded = Buffer.from(value, 'base64');
  if (decoded.toString('base64') !== value || decoded.length !== expectedLength) {
    throw new Error('Backup ' + label + ' has an invalid length or encoding.');
  }
  return decoded;
}

function encodeHeader({ metadata, createdAt, payloadBytes, salt, iv }) {
  const header = {
    format: FORMAT,
    application: APPLICATION,
    version: VERSION,
    cipher: CIPHER,
    kdf: KDF,
    scryptN: SCRYPT_N,
    scryptR: SCRYPT_R,
    scryptP: SCRYPT_P,
    salt: encodeBase64(salt),
    iv: encodeBase64(iv),
    createdAt,
    payloadBytes,
    metadata,
  };
  const headerBytes = Buffer.from(JSON.stringify(header), 'utf8');
  if (headerBytes.length < 2 || headerBytes.length > MAX_HEADER_BYTES) {
    throw new RangeError('Backup header exceeds the supported size.');
  }
  const prefix = Buffer.alloc(PREFIX_BYTES);
  MAGIC.copy(prefix, 0);
  prefix.writeUInt32BE(headerBytes.length, MAGIC.length);
  return { header, headerBytes, aad: Buffer.concat([prefix, headerBytes]), prefix };
}

function validateHeader(header) {
  assertPlainRecord(header, 'Backup header');
  const expected = [
    'format', 'application', 'version', 'cipher', 'kdf', 'scryptN', 'scryptR', 'scryptP',
    'salt', 'iv', 'createdAt', 'payloadBytes', 'metadata',
  ].sort();
  const actual = Reflect.ownKeys(header).sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new Error('Backup header contains missing or unsupported fields.');
  }
  if (header.format !== FORMAT || header.application !== APPLICATION || header.version !== VERSION
    || header.cipher !== CIPHER || header.kdf !== KDF
    || header.scryptN !== SCRYPT_N || header.scryptR !== SCRYPT_R || header.scryptP !== SCRYPT_P
    || !canonicalTimestamp(header.createdAt)
    || (header.payloadBytes !== null && (!Number.isSafeInteger(header.payloadBytes)
      || header.payloadBytes < 1 || header.payloadBytes > MAX_ARCHIVE_BYTES))) {
    throw new Error('Backup header is unsupported or invalid.');
  }
  decodeBase64(header.salt, SALT_BYTES, 'salt');
  decodeBase64(header.iv, IV_BYTES, 'nonce');
  const metadata = validateMetadata(header.metadata);
  return { ...header, metadata };
}

async function deriveEncryptionKey(passphrase, salt) {
  return scrypt(Buffer.from(passphrase, 'utf8'), salt, KEY_BYTES, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: MAXMEM,
  });
}

async function assertOutputDirectory(filePath) {
  const directory = path.dirname(filePath);
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new Error('Backup output directory must already exist and must not be a symbolic link.');
  }
}

function resolveDistinctPaths(inputPath, outputPath) {
  if (typeof inputPath !== 'string' || !path.isAbsolute(inputPath)
    || typeof outputPath !== 'string' || !path.isAbsolute(outputPath)) {
    throw new TypeError('Backup input and output paths must be absolute.');
  }
  const source = path.resolve(inputPath);
  const destination = path.resolve(outputPath);
  if (source.toLowerCase() === destination.toLowerCase()) {
    throw new Error('Backup input and output paths must be different.');
  }
  return { source, destination };
}

function temporaryPath(destination) {
  return path.join(path.dirname(destination), '.' + path.basename(destination)
    + '.tmp-' + randomBytes(12).toString('hex'));
}

async function publishWithoutOverwrite(temporary, destination) {
  // A hard link is an atomic, same-volume, create-new publication on NTFS.
  // It also fails rather than replacing an existing backup.
  await link(temporary, destination);
  await unlink(temporary).catch(() => {});
}

async function readExactly(handle, length, position) {
  const result = Buffer.alloc(length);
  let offset = 0;
  while (offset < length) {
    const { bytesRead } = await handle.read(result, offset, length - offset, position + offset);
    if (bytesRead === 0) throw new Error('Backup file is truncated.');
    offset += bytesRead;
  }
  return result;
}

export async function createEncryptedPostgresBackup({
  inputPath,
  outputPath,
  passphrase,
  metadata,
  now = new Date(),
}) {
  assertPassphrase(passphrase);
  const normalizedMetadata = validateMetadata(metadata);
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new TypeError('Backup creation time must be a valid Date.');
  }
  const createdAt = now.toISOString();
  const { source, destination } = resolveDistinctPaths(inputPath, outputPath);
  await assertOutputDirectory(destination);

  const sourceInfo = await assertRegularFile(source, 'PostgreSQL dump', MAX_ARCHIVE_BYTES);
  const sourceHandle = await open(source, 'r');
  let temporary;
  let key;
  try {
    const initial = await sourceHandle.stat();
    if (!initial.isFile() || !Number.isSafeInteger(initial.size)
      || initial.size < 1 || initial.size > MAX_ARCHIVE_BYTES
      || initial.size !== sourceInfo.size || initial.mtimeMs !== sourceInfo.mtimeMs) {
      throw new RangeError('PostgreSQL dump file size is outside the supported range.');
    }

    const salt = randomBytes(SALT_BYTES);
    const iv = randomBytes(IV_BYTES);
    const { header, headerBytes, aad, prefix } = encodeHeader({
      metadata: normalizedMetadata,
      createdAt,
      payloadBytes: initial.size,
      salt,
      iv,
    });
    key = await deriveEncryptionKey(passphrase, salt);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(aad);
    temporary = temporaryPath(destination);

    async function* encryptedChunks() {
      yield prefix;
      yield headerBytes;
      let consumed = 0;
      for await (const chunk of sourceHandle.createReadStream({ start: 0, autoClose: false })) {
        consumed += chunk.length;
        if (consumed > initial.size) throw new Error('PostgreSQL dump changed while it was being encrypted.');
        const encrypted = cipher.update(chunk);
        if (encrypted.length) yield encrypted;
      }
      if (consumed !== initial.size) throw new Error('PostgreSQL dump changed while it was being encrypted.');
      const final = cipher.final();
      if (final.length) yield final;
      yield cipher.getAuthTag();
    }

    await pipeline(
      Readable.from(encryptedChunks(), { objectMode: false }),
      createWriteStream(temporary, { flags: 'wx', mode: 0o600 }),
    );

    const finalSource = await sourceHandle.stat();
    if (finalSource.size !== initial.size || finalSource.mtimeMs !== initial.mtimeMs) {
      throw new Error('PostgreSQL dump changed while it was being encrypted.');
    }

    const temporaryHandle = await open(temporary, 'r+');
    try { await temporaryHandle.sync(); } finally { await temporaryHandle.close(); }
    await publishWithoutOverwrite(temporary, destination);
    temporary = undefined;

    return Object.freeze({
      outputPath: destination,
      bytesWritten: PREFIX_BYTES + headerBytes.length + initial.size + TAG_BYTES,
      createdAt: header.createdAt,
      metadata: header.metadata,
    });
  } catch (error) {
    if (temporary) await unlink(temporary).catch(() => {});
    throw error;
  } finally {
    if (key) key.fill(0);
    await sourceHandle.close();
  }
}


/**
 * Encrypt a PostgreSQL dump directly from a readable stream.
 * The dump size is intentionally omitted from the public header; the GCM tag
 * authenticates the complete stream and the archive length bounds it on read.
 * This lets pg_dump stdout flow directly into encryption without a plaintext
 * temporary dump ever being written to disk.
 */
export async function createEncryptedPostgresBackupFromStream({
  inputStream,
  outputPath,
  passphrase,
  metadata,
  now = new Date(),
}) {
  assertPassphrase(passphrase);
  const normalizedMetadata = validateMetadata(metadata);
  if (!inputStream || typeof inputStream[Symbol.asyncIterator] !== 'function'
    || typeof inputStream.destroy !== 'function') {
    throw new TypeError('PostgreSQL dump input must be a readable Node stream.');
  }
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new TypeError('Backup creation time must be a valid Date.');
  }
  if (typeof outputPath !== 'string' || !path.isAbsolute(outputPath)) {
    throw new TypeError('Backup output path must be absolute.');
  }
  const destination = path.resolve(outputPath);
  await assertOutputDirectory(destination);

  const createdAt = now.toISOString();
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const { header, headerBytes, aad, prefix } = encodeHeader({
    metadata: normalizedMetadata,
    createdAt,
    payloadBytes: null,
    salt,
    iv,
  });
  let key;
  let temporary;
  let payloadBytes = 0;
  try {
    key = await deriveEncryptionKey(passphrase, salt);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(aad);
    temporary = temporaryPath(destination);

    async function* encryptedChunks() {
      yield prefix;
      yield headerBytes;
      for await (const chunk of inputStream) {
        if (!Buffer.isBuffer(chunk) && !ArrayBuffer.isView(chunk)) {
          throw new TypeError('PostgreSQL dump stream yielded a non-binary chunk.');
        }
        const bytes = Buffer.isBuffer(chunk)
          ? chunk
          : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
        payloadBytes += bytes.byteLength;
        if (payloadBytes > MAX_ARCHIVE_BYTES) {
          throw new RangeError('PostgreSQL dump exceeds the maximum supported archive size.');
        }
        const encrypted = cipher.update(bytes);
        if (encrypted.length) yield encrypted;
      }
      if (payloadBytes < 1) throw new Error('PostgreSQL dump stream was empty.');
      const final = cipher.final();
      if (final.length) yield final;
      yield cipher.getAuthTag();
    }

    await pipeline(
      Readable.from(encryptedChunks(), { objectMode: false }),
      createWriteStream(temporary, { flags: 'wx', mode: 0o600 }),
    );

    const temporaryInfo = await lstat(temporary);
    const expectedSize = PREFIX_BYTES + headerBytes.length + payloadBytes + TAG_BYTES;
    if (!temporaryInfo.isFile() || temporaryInfo.size !== expectedSize) {
      throw new Error('Encrypted PostgreSQL archive length did not match the streamed input.');
    }

    const temporaryHandle = await open(temporary, 'r+');
    try { await temporaryHandle.sync(); } finally { await temporaryHandle.close(); }
    await publishWithoutOverwrite(temporary, destination);
    temporary = undefined;

    return Object.freeze({
      outputPath: destination,
      bytesWritten: expectedSize,
      payloadBytes,
      createdAt: header.createdAt,
      metadata: header.metadata,
    });
  } catch (error) {
    inputStream.destroy();
    if (temporary) await unlink(temporary).catch(() => {});
    throw error;
  } finally {
    if (key) key.fill(0);
  }
}

async function assertRegularFile(filePath, label, maximumBytes = MAX_BACKUP_FILE_BYTES) {
  const info = await lstat(filePath);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error(label + ' must be a regular, non-symlink file.');
  if (!Number.isSafeInteger(info.size) || info.size < 1 || info.size > maximumBytes) {
    throw new RangeError(label + ' size is outside the supported range.');
  }
  return info;
}

async function readBackupHeader(sourceHandle, fileSize) {
  if (fileSize < PREFIX_BYTES + 2 + TAG_BYTES
    || fileSize > MAX_ARCHIVE_BYTES + MAX_HEADER_BYTES + PREFIX_BYTES + TAG_BYTES) {
    throw new RangeError('Backup file size is outside the supported range.');
  }
  const prefix = await readExactly(sourceHandle, PREFIX_BYTES, 0);
  if (!prefix.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('File is not a DR PostgreSQL backup.');
  const headerLength = prefix.readUInt32BE(MAGIC.length);
  if (headerLength < 2 || headerLength > MAX_HEADER_BYTES) throw new Error('Backup header length is invalid.');
  const headerBytes = await readExactly(sourceHandle, headerLength, PREFIX_BYTES);
  let parsed;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(headerBytes));
  } catch {
    throw new Error('Backup header JSON is invalid.');
  }
  const header = validateHeader(parsed);
  const payloadBytes = header.payloadBytes === null
    ? fileSize - PREFIX_BYTES - headerLength - TAG_BYTES
    : header.payloadBytes;
  if (!Number.isSafeInteger(payloadBytes) || payloadBytes < 1 || payloadBytes > MAX_ARCHIVE_BYTES) {
    throw new Error('Backup payload length is outside the supported range.');
  }
  const expectedSize = PREFIX_BYTES + headerLength + payloadBytes + TAG_BYTES;
  if (fileSize !== expectedSize) throw new Error('Backup file length does not match its authenticated header.');
  return {
    header,
    payloadBytes,
    prefix,
    headerBytes,
    aad: Buffer.concat([prefix, headerBytes]),
    payloadStart: PREFIX_BYTES + headerLength,
  };
}

export async function decryptEncryptedPostgresBackup({
  inputPath,
  outputPath,
  passphrase,
}) {
  assertPassphrase(passphrase);
  const { source, destination } = resolveDistinctPaths(inputPath, outputPath);
  await assertOutputDirectory(destination);
  const sourceInfo = await assertRegularFile(source, 'Backup file');
  const sourceHandle = await open(source, 'r');
  let temporary;
  let key;
  try {
    const openedInfo = await sourceHandle.stat();
    if (openedInfo.size !== sourceInfo.size) throw new Error('Backup file changed while it was being opened.');
    const { header, aad, payloadStart, payloadBytes } = await readBackupHeader(sourceHandle, openedInfo.size);
    const salt = decodeBase64(header.salt, SALT_BYTES, 'salt');
    const iv = decodeBase64(header.iv, IV_BYTES, 'nonce');
    const tag = await readExactly(sourceHandle, TAG_BYTES, openedInfo.size - TAG_BYTES);
    key = await deriveEncryptionKey(passphrase, salt);
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    temporary = temporaryPath(destination);

    try {
      await pipeline(
        sourceHandle.createReadStream({
          start: payloadStart,
          end: payloadStart + payloadBytes - 1,
          autoClose: false,
        }),
        decipher,
        createWriteStream(temporary, { flags: 'wx', mode: 0o600 }),
      );
    } catch (error) {
      throw new Error('Backup passphrase is incorrect or the encrypted archive failed authentication.', { cause: error });
    }

    const temporaryInfo = await lstat(temporary);
    if (!temporaryInfo.isFile() || temporaryInfo.size !== payloadBytes) {
      throw new Error('Decrypted PostgreSQL archive length does not match its authenticated header.');
    }
    const finalSource = await sourceHandle.stat();
    if (finalSource.size !== openedInfo.size || finalSource.mtimeMs !== openedInfo.mtimeMs) {
      throw new Error('Backup file changed while it was being decrypted.');
    }

    const temporaryHandle = await open(temporary, 'r+');
    try { await temporaryHandle.sync(); } finally { await temporaryHandle.close(); }
    await publishWithoutOverwrite(temporary, destination);
    temporary = undefined;

    return Object.freeze({
      outputPath: destination,
      bytesWritten: payloadBytes,
      createdAt: header.createdAt,
      metadata: header.metadata,
    });
  } catch (error) {
    if (temporary) await unlink(temporary).catch(() => {});
    throw error;
  } finally {
    if (key) key.fill(0);
    await sourceHandle.close();
  }
}

export const postgresBackupArchiveConstants = Object.freeze({
  format: FORMAT,
  version: VERSION,
  cipher: CIPHER,
  kdf: KDF,
  scryptN: SCRYPT_N,
  scryptR: SCRYPT_R,
  scryptP: SCRYPT_P,
  maxArchiveBytes: MAX_ARCHIVE_BYTES,
});
