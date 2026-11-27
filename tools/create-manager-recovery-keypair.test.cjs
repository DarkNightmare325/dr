'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const SCRIPT = path.join(__dirname, 'create-manager-recovery-keypair.cjs');
const PASSPHRASE = 'test-only-manager-recovery-passphrase-2026';

function run(directory, passphrase = PASSPHRASE) {
  const env = { ...process.env };
  if (passphrase === null) delete env.DR_RECOVERY_SIGNING_PASSPHRASE;
  else env.DR_RECOVERY_SIGNING_PASSPHRASE = passphrase;
  return execFileSync(process.execPath, [SCRIPT, directory], {
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

test('creates an encrypted Ed25519 private key paired with the exported public key', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-manager-recovery-keygen-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  const output = run(directory);
  const privatePath = path.join(directory, 'manager-recovery-private.pem');
  const publicPath = path.join(directory, 'manager-recovery-public.pem');
  const encryptedPrivate = fs.readFileSync(privatePath, 'utf8');
  const publicPem = fs.readFileSync(publicPath, 'utf8');

  assert.match(output, /MANAGER_RECOVERY_KEYPAIR_CREATED/);
  assert.match(output, /PUBLIC_KEY_SHA256: [a-f0-9]{64}/);
  assert.match(encryptedPrivate, /BEGIN ENCRYPTED PRIVATE KEY/);
  assert.doesNotMatch(output, /BEGIN (?:ENCRYPTED )?PRIVATE KEY/);
  assert.throws(() => crypto.createPrivateKey(encryptedPrivate));

  const privateKey = crypto.createPrivateKey({ key: encryptedPrivate, passphrase: PASSPHRASE });
  const publicKey = crypto.createPublicKey(publicPem);
  assert.equal(privateKey.asymmetricKeyType, 'ed25519');
  assert.equal(publicKey.asymmetricKeyType, 'ed25519');
  assert.deepEqual(
    crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' }),
    publicKey.export({ type: 'spki', format: 'der' })
  );
});

test('requires the signing passphrase and creates no files when it is missing', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-manager-recovery-keygen-missing-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  assert.throws(
    () => run(directory, null),
    error => error.status === 1 && /DR_RECOVERY_SIGNING_PASSPHRASE/.test(String(error.stderr))
  );
  assert.deepEqual(fs.readdirSync(directory), []);
});

test('refuses to overwrite an existing key pair', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-manager-recovery-keygen-existing-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  run(directory);
  const beforePrivate = fs.readFileSync(path.join(directory, 'manager-recovery-private.pem'));
  const beforePublic = fs.readFileSync(path.join(directory, 'manager-recovery-public.pem'));
  assert.throws(
    () => run(directory),
    error => error.status === 1 && /already exists/.test(String(error.stderr))
  );
  assert.deepEqual(fs.readFileSync(path.join(directory, 'manager-recovery-private.pem')), beforePrivate);
  assert.deepEqual(fs.readFileSync(path.join(directory, 'manager-recovery-public.pem')), beforePublic);
});
