#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const { canonicalUnlockPayload } = require('../electron/device-security.cjs');

function fail(message) {
  process.stderr.write(message + '\n');
  process.exitCode = 1;
}

function main() {
  const [requestPath, privateKeyPath, outputPath] = process.argv.slice(2);
  if (!requestPath || !privateKeyPath || !outputPath) {
    return fail('Usage: node tools/create-support-unlock-token.cjs <support-request.json> <private-key.pem> <output-token.json>');
  }
  const request = JSON.parse(fs.readFileSync(requestPath, 'utf8'));
  const challenge = request.supportRequest || request;
  if (challenge.version !== 1 || typeof challenge.challengeId !== 'string' ||
      !/^[a-f0-9]{64}$/.test(challenge.deviceFingerprint || '') ||
      typeof challenge.reason !== 'string') {
    return fail('Support request is incomplete or invalid.');
  }
  const privateKey = crypto.createPrivateKey(fs.readFileSync(privateKeyPath));
  if (privateKey.asymmetricKeyType !== 'ed25519') return fail('The support private key must be Ed25519.');
  const issuedAt = Date.now();
  const payload = {
    version: 1,
    challengeId: challenge.challengeId,
    deviceFingerprint: challenge.deviceFingerprint,
    reason: challenge.reason,
    issuedAt,
    expiresAt: issuedAt + 30 * 60 * 1000,
  };
  const signature = crypto.sign(null, Buffer.from(canonicalUnlockPayload(payload)), privateKey).toString('base64');
  const output = path.resolve(outputPath);
  fs.writeFileSync(output, JSON.stringify({ payload, signature }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  process.stdout.write('Support unlock token created: ' + output + '\n');
  process.stdout.write('Token validity: 30 minutes. It is bound to the exact device challenge.\n');
}

try { main(); } catch (error) { fail(error instanceof Error ? error.message : 'Could not create support unlock token.'); }
