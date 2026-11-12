#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const { signLicenseRequest } = require('../electron/license-service.cjs');

function fail(message) {
  process.stderr.write(message + '\n');
  process.exitCode = 1;
}

function main() {
  const [requestPath, privateKeyPath, outputPath, customerName = ''] = process.argv.slice(2);
  if (!requestPath || !privateKeyPath || !outputPath) {
    return fail('Usage: node tools/create-offline-license.cjs <license-request.json> <owner-private-key.pem> <output-license.json> [customer-name]');
  }
  const input = JSON.parse(fs.readFileSync(requestPath, 'utf8'));
  const request = input.licenseRequest || input;
  const privateKey = fs.readFileSync(privateKeyPath);
  const token = signLicenseRequest(request, privateKey, customerName);
  fs.writeFileSync(outputPath, JSON.stringify(token, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  process.stdout.write('Offline license created: ' + outputPath + '\n');
  process.stdout.write('This perpetual license is bound to the exact requesting device.\n');
  process.stdout.write('Keep the owner private key offline. Never send it with the license file.\n');
}

try { main(); } catch (error) {
  fail(error instanceof Error ? error.message : 'Could not create offline license.');
}
