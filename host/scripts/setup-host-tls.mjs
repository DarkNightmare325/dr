import { readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { defaultHostTlsIdentityFilePath, provisionHostTlsIdentity } from '../src/security/host-tls-identity.mjs';
import { createHostTrustBundle } from '../src/security/host-trust.mjs';

const identityPath = process.env.DR_HOST_TLS_IDENTITY_FILE || defaultHostTlsIdentityFilePath();
const dnsNames = (process.env.DR_HOST_TLS_DNS_NAMES || 'localhost,127.0.0.1,::1')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);
const serverName = process.env.DR_HOST_TLS_SERVER_NAME || '127.0.0.1';
const trustBundlePath = process.env.DR_HOST_TRUST_BUNDLE_FILE || path.join(path.dirname(identityPath), 'host-trust.json');
if (path.resolve(identityPath) === path.resolve(trustBundlePath)) {
  throw new Error('Host identity and public trust bundle must use different file paths.');
}
if (!dnsNames.map((value) => value.toLowerCase()).includes(serverName.toLowerCase())) {
  throw new Error('DR_HOST_TLS_SERVER_NAME must be included in DR_HOST_TLS_DNS_NAMES.');
}

for (const pathToCheck of [identityPath, trustBundlePath]) {
  try { await stat(pathToCheck); throw new Error(`Refusing to overwrite existing TLS material: ${pathToCheck}`); }
  catch (error) { if (error?.code !== 'ENOENT') throw error; }
}
const identity = await provisionHostTlsIdentity({ filePath: identityPath, dnsNames });
const storedIdentity = JSON.parse(await readFile(identityPath, 'utf8'));
const trustBundle = createHostTrustBundle({ certificatePem: storedIdentity.certificatePem, serverName });
if (trustBundle.certificateSha256 !== identity.certificateSha256 || trustBundle.spkiPin !== identity.spkiPin) {
  throw new Error('Exported Host trust details do not match the provisioned Host identity.');
}
await writeFile(trustBundlePath, JSON.stringify(trustBundle, null, 2) + '\n', { encoding: 'utf8', flag: 'wx', mode: 0o644 });
process.stdout.write(`Host HTTPS identity created: ${identityPath}\n`);
process.stdout.write(`Public trust bundle created: ${trustBundlePath}\n`);
process.stdout.write(`Server name: ${serverName}\n`);
process.stdout.write(`Certificate SHA-256: ${identity.certificateSha256}\n`);
process.stdout.write(`SPKI pin: ${identity.spkiPin}\n`);
process.stdout.write('Transfer host-trust.json to Clients out of band; do not send it over an untrusted network.\n');
