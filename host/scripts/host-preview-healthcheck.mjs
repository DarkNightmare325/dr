import https from 'node:https';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { defaultDeviceKeyFilePath } from '../src/security/device-key-store.mjs';
import { createPinnedHttpsAgent } from '../src/security/host-trust.mjs';

const trustPath = process.env.DR_HOST_POC_TRUST_BUNDLE_FILE
  || path.join(path.dirname(defaultDeviceKeyFilePath()), 'host-trust.json');
const trustBundle = JSON.parse(await readFile(trustPath, 'utf8'));
const expectedServerName = trustBundle?.serverName;
if (typeof expectedServerName !== 'string' || expectedServerName.length < 1 || expectedServerName.length > 253) {
  throw new Error('The Host trust bundle does not contain a valid server name.');
}
const agent = createPinnedHttpsAgent(trustBundle, { expectedServerName });
const healthUrl = new URL(`https://${expectedServerName}:48321/health/ready`);

try {
  const result = await new Promise((resolve, reject) => {
    const request = https.get(healthUrl, {
      agent,
      timeout: 5000,
    }, (response) => {
      const chunks = [];
      let bytes = 0;
      response.on('data', (chunk) => {
        bytes += chunk.length;
        if (bytes > 4096) {
          response.destroy(new Error('Health response exceeded its size limit.'));
          return;
        }
        chunks.push(chunk);
      });
      response.once('error', reject);
      response.once('end', () => {
        try {
          resolve({
            status: response.statusCode,
            body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
          });
        } catch (error) {
          reject(error);
        }
      });
    });
    request.once('error', reject);
    request.setTimeout(5000, () => request.destroy(new Error('Host health check timed out.')));
  });
  if (result.status !== 200 || result.body?.status !== 'ready') {
    throw new Error('Pinned Host readiness endpoint did not return ready.');
  }
  process.stdout.write('HOST_PREVIEW_PINNED_HTTPS_READY\n');
} finally {
  agent.destroy();
}
