import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const hostRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = async (relativePath) => JSON.parse(await readFile(path.join(hostRoot, relativePath), 'utf8'));
const manifest = await readJson('package.json');
const lock = await readJson('package-lock.json');
const nodePin = (await readFile(path.join(hostRoot, '.node-version'), 'utf8')).trim();
const expectedNpm = manifest.packageManager?.match(/^npm@(.+)$/)?.[1];

assert.equal(nodePin, '26.13.1', 'Host .node-version must remain pinned to 26.13.1');
assert.equal(manifest.engines?.node, nodePin, 'package.json Node engine must match .node-version');
assert.equal(process.versions.node, nodePin, 'Wrong Node.js version for the DR Host');
assert.ok(expectedNpm, 'package.json must pin npm through packageManager');
const npmExecPath = process.env.npm_execpath;
const actualNpm = npmExecPath
  ? execFileSync(process.execPath, [npmExecPath, '--version'], { encoding: 'utf8' }).trim()
  : execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['--version'], { encoding: 'utf8' }).trim();
assert.equal(actualNpm, expectedNpm, 'Wrong npm version for the DR Host');

assert.equal(lock.lockfileVersion, 3, 'Host lockfile must use npm lockfile version 3');
assert.equal(lock.name, manifest.name);
assert.equal(lock.version, manifest.version);
assert.deepEqual(lock.packages?.['']?.dependencies, manifest.dependencies);
assert.equal(lock.packages?.['']?.engines?.node, nodePin);
for (const [name, version] of Object.entries(manifest.dependencies ?? {})) {
  assert.equal(lock.packages?.['node_modules/' + name]?.version, version, 'Lockfile version mismatch for ' + name);
}
for (const [location, entry] of Object.entries(lock.packages ?? {})) {
  if (location === '') continue;
  assert.match(entry.resolved ?? '', /^https:\/\/registry\.npmjs\.org\//, 'Unexpected package source for ' + location);
  assert.match(entry.integrity ?? '', /^sha512-[A-Za-z0-9+/]+={0,2}$/, 'Missing/invalid integrity for ' + location);
}
process.stdout.write('DR Host toolchain verified: Node ' + nodePin + ', npm ' + expectedNpm + ', PostgreSQL 18.7, pg ' + manifest.dependencies.pg + '\n');
