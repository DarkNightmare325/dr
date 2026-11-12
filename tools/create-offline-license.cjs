#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { OfflineLicenseService, signLicenseRequest } = require('../electron/license-service.cjs');

function fail(message) {
  process.stderr.write(message + '\n');
  process.exitCode = 1;
}

function main() {
  const [requestPath, privateKeyPath, outputPath, customerName = ''] = process.argv.slice(2);
  if (!requestPath || !privateKeyPath || !outputPath) {
    return fail('Usage: node tools/create-offline-license.cjs <license-request.json> <owner-private-key.pem> <output-license.json> [customer-name]');
  }
  const repositoryRoot = path.resolve(__dirname, '..');
  const resolvedPrivateKey = path.resolve(privateKeyPath);
  const relativePrivateKey = path.relative(repositoryRoot, resolvedPrivateKey);
  if (!relativePrivateKey.startsWith('..' + path.sep) && relativePrivateKey !== '..' && !path.isAbsolute(relativePrivateKey)) {
    return fail('برای امنیت، کلید خصوصی باید خارج از پوشه مخزن نرم‌افزار نگهداری شود.');
  }
  const input = JSON.parse(fs.readFileSync(requestPath, 'utf8'));
  const request = input.licenseRequest || input;
  const privateKey = fs.readFileSync(privateKeyPath);
  const token = signLicenseRequest(request, privateKey, customerName);
  // Verify that the supplied private key matches the public key embedded in the app.
  const verifier = new OfflineLicenseService({
    licensePath: path.join(os.tmpdir(), 'saadat-license-issuer-validation.json'),
    getDeviceFingerprint: () => request.deviceFingerprint,
  });
  verifier.verifyToken(token);
  fs.writeFileSync(outputPath, JSON.stringify(token, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  process.stdout.write('Offline license created: ' + outputPath + '\n');
  process.stdout.write('This perpetual license is bound to the exact requesting device.\n');
  process.stdout.write('Keep the owner private key offline. Never send it with the license file.\n');
}

try { main(); } catch (error) {
  fail(error instanceof Error ? error.message : 'Could not create offline license.');
}
