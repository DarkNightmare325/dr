#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');
const { validateSupportRecoveryRequest, canonicalSupportRecoveryPayload } =
  require('../electron/clinic-recovery-support.cjs');
const { assertManagerRecoverySigningKeyMatches } =
  require('../electron/clinic-recovery-support-public-key.cjs');
function fail(message) { process.stderr.write(message + '\n'); process.exitCode = 1; }
function main() {
  const [requestPath, privateKeyPath, outputPath] = process.argv.slice(2);
  if (!requestPath || !privateKeyPath || !outputPath) {
    return fail('Usage: node tools/create-manager-recovery-token.cjs <support-request.json> <private-key.pem> <output-token.json>');
  }
  const parsed = JSON.parse(fs.readFileSync(requestPath, 'utf8'));
  const request = parsed.supportRequest || parsed;
  validateSupportRecoveryRequest(request, Date.now());
  const passphrase = process.env.DR_RECOVERY_SIGNING_PASSPHRASE;
  if (!passphrase) return fail('Set DR_RECOVERY_SIGNING_PASSPHRASE in the support machine environment before signing.');
  const privateKey = crypto.createPrivateKey({
    key: fs.readFileSync(privateKeyPath),
    passphrase,
  });
  if (privateKey.asymmetricKeyType !== 'ed25519') return fail('The recovery authorization key must be Ed25519.');
  try { assertManagerRecoverySigningKeyMatches(privateKey); }
  catch (error) { return fail(error instanceof Error ? error.message : 'Manager-recovery signing key does not match this app build.'); }
  const issuedAt = Date.now();
  const expiresAt = Math.min(issuedAt + 30 * 60 * 1000, request.expiresAt);
  if (expiresAt <= issuedAt) return fail('The clinic support request has expired.');
  const payload = {
    version: request.version, purpose: request.purpose, challengeId: request.challengeId,
    clinicId: request.clinicId, envelopeRevision: request.envelopeRevision,
    deviceFingerprint: request.deviceFingerprint, issuedAt, expiresAt,
  };
  const signature = crypto.sign(null, Buffer.from(canonicalSupportRecoveryPayload(payload), 'utf8'), privateKey).toString('base64');
  fs.writeFileSync(outputPath, JSON.stringify({ payload, signature }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  process.stdout.write('One-time clinic manager-recovery authorization created.\n');
  process.stdout.write('Bound to this clinic, key revision, device and challenge; expires within 30 minutes.\n');
}
try { main(); } catch (error) { fail(error instanceof Error ? error.message : 'Could not create recovery authorization.'); }
