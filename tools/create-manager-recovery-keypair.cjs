'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const PASSPHRASE_ENV = 'DR_RECOVERY_SIGNING_PASSPHRASE';
const MIN_PASSPHRASE_LENGTH = 24;

function fail(message) {
  process.stderr.write(message + '\n');
  process.exitCode = 1;
}

function writeExclusive(filePath, content) {
  let descriptor = null;
  let created = false;
  try {
    descriptor = fs.openSync(filePath, 'wx', 0o600);
    created = true;
    fs.writeFileSync(descriptor, content, 'utf8');
    fs.fsyncSync(descriptor);
  } catch (error) {
    if (descriptor !== null) {
      try { fs.closeSync(descriptor); } catch {}
      descriptor = null;
    }
    if (created) {
      try { fs.unlinkSync(filePath); } catch {}
    }
    throw error;
  } finally {
    if (descriptor !== null) fs.closeSync(descriptor);
  }
}

function main() {
  const outputDirectory = process.argv[2];
  if (!outputDirectory) {
    return fail('Usage: node tools/create-manager-recovery-keypair.cjs <secure-output-directory>');
  }

  const passphrase = process.env[PASSPHRASE_ENV];
  if (typeof passphrase !== 'string' || passphrase.length < MIN_PASSPHRASE_LENGTH) {
    return fail(PASSPHRASE_ENV + ' must be provided by the approved secret manager and contain at least 24 characters.');
  }

  const directory = path.resolve(outputDirectory);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const privatePath = path.join(directory, 'manager-recovery-private.pem');
  const publicPath = path.join(directory, 'manager-recovery-public.pem');
  if (fs.existsSync(privatePath) || fs.existsSync(publicPath)) {
    return fail('A manager-recovery key file already exists in the output directory; nothing was overwritten.');
  }

  const pair = crypto.generateKeyPairSync('ed25519', {
    privateKeyEncoding: {
      type: 'pkcs8',
      format: 'pem',
      cipher: 'aes-256-cbc',
      passphrase,
    },
    publicKeyEncoding: {
      type: 'spki',
      format: 'pem',
    },
  });

  const createdFiles = [];
  try {
    writeExclusive(privatePath, pair.privateKey);
    createdFiles.push(privatePath);
    writeExclusive(publicPath, pair.publicKey);
    createdFiles.push(publicPath);
  } catch (error) {
    for (const filePath of createdFiles.reverse()) {
      try { fs.unlinkSync(filePath); } catch {}
    }
    throw error;
  }

  const publicObject = crypto.createPublicKey(pair.publicKey);
  const fingerprint = crypto.createHash('sha256')
    .update(publicObject.export({ type: 'spki', format: 'der' }))
    .digest('hex');
  process.stdout.write('MANAGER_RECOVERY_KEYPAIR_CREATED\n');
  process.stdout.write('PUBLIC_KEY_FILE: ' + publicPath + '\n');
  process.stdout.write('PRIVATE_KEY_FILE: ' + privatePath + '\n');
  process.stdout.write('PUBLIC_KEY_SHA256: ' + fingerprint + '\n');
  process.stdout.write('The private key is passphrase-encrypted. Keep it offline and never commit or distribute it.\n');
}

try {
  main();
} catch (error) {
  fail(error instanceof Error ? error.message : 'Could not create manager-recovery signing keys.');
}
