import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const preloadUrl = new URL('../src/load-env.mjs', import.meta.url).href;

async function runPreloader(cwd, serviceMode) {
  const env = { ...process.env };
  delete env.DR_HOST_TEST_ENV_SENTINEL;
  if (serviceMode) env.DR_HOST_SERVICE_MODE = '1';
  else delete env.DR_HOST_SERVICE_MODE;
  const result = spawnSync(process.execPath, [
    '--import',
    preloadUrl,
    '-e',
    'process.stdout.write(process.env.DR_HOST_TEST_ENV_SENTINEL || "missing")',
  ], {
    cwd,
    env,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10_000,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

test('SCM service mode never imports the interactive developer .env file', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'dr-host-service-env-'));
  try {
    await writeFile(path.join(directory, '.env'), 'DR_HOST_TEST_ENV_SENTINEL=loaded-from-developer-env\n');
    assert.equal(await runPreloader(directory, true), 'missing');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('ordinary local Host runs retain the documented .env development workflow', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'dr-host-local-env-'));
  try {
    await writeFile(path.join(directory, '.env'), 'DR_HOST_TEST_ENV_SENTINEL=loaded-from-developer-env\n');
    assert.equal(await runPreloader(directory, false), 'loaded-from-developer-env');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
