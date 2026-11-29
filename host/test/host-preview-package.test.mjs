import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const hostRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const projectRoot = path.resolve(hostRoot, '..');
const readHost = (relative) => readFile(path.join(hostRoot, ...relative.split('/')), 'utf8');

function yamlListAfter(lines, startIndex) {
  const values = [];
  for (let index = startIndex + 1; index < lines.length; index += 1) {
    const match = /^\s+-\s+([^\s].*?)\s*$/.exec(lines[index]);
    if (!match) break;
    values.push(match[1].replace(/^['"]|['"]$/g, ''));
  }
  return values;
}

async function collectLocalDependencies(entry) {
  const visited = new Set();
  async function visit(relativePath) {
    if (visited.has(relativePath)) return;
    visited.add(relativePath);
    const source = await readHost('src/' + relativePath);
    const imports = /(?:\bfrom\s*|\bimport\s*\()\s*['"]([^'"]+)['"]/g;
    for (const match of source.matchAll(imports)) {
      const specifier = match[1];
      if (specifier.startsWith('node:')) continue;
      assert.ok(
        specifier.startsWith('./') || specifier.startsWith('../'),
        'Packaged Host Client must not introduce an unbundled external dependency: ' + specifier,
      );
      const dependency = path.posix.normalize(path.posix.join(path.posix.dirname(relativePath), specifier));
      assert.ok(!dependency.startsWith('../') && !path.posix.isAbsolute(dependency),
        'Host Client import escaped host/src: ' + specifier);
      assert.ok(dependency.endsWith('.mjs'), 'Unexpected packaged local module extension: ' + dependency);
      await visit(dependency);
    }
  }
  await visit(entry);
  return [...visited].sort();
}

test('Host Preview NSIS config packages only its isolated Electron application', async () => {
  const builder = await readHost('preview/electron-builder.yml');
  const previewManifest = JSON.parse(await readHost('preview/package.json'));
  const productionManifest = JSON.parse(await readFile(path.join(projectRoot, 'package.json'), 'utf8'));

  assert.equal(previewManifest.main, 'main.cjs');
  assert.equal(previewManifest.private, true);
  assert.match(builder, /^appId: ir\.saadat\.drclinic\.hostpreview$/m);
  assert.match(builder, /^productName: DR Clinic Host Preview$/m);
  assert.match(builder, /^  app: host\/preview$/m);
  assert.match(builder, /^  output: release-host-preview$/m);
  assert.match(builder, /^asar: true$/m);
  assert.match(builder, /^electronVersion: 45\.2\.3$/m);
  assert.equal(productionManifest.devDependencies.electron, '45.2.3');
  assert.notEqual(productionManifest.build.appId, 'ir.saadat.drclinic.hostpreview');

  const lines = builder.split(/\r?\n/);
  const filesIndex = lines.findIndex((line) => line === 'files:');
  assert.notEqual(filesIndex, -1);
  assert.deepEqual(yamlListAfter(lines, filesIndex).sort(), [
    'package.json',
    'main.cjs',
    'preload.cjs',
    'host-preview-contract.cjs',
    'enrollment-material.cjs',
    'index.html',
    'renderer.js',
    'style.css',
  ].sort());

  const winIndex = lines.findIndex((line) => line === 'win:');
  assert.notEqual(winIndex, -1);
  assert.deepEqual(lines.slice(winIndex, winIndex + 5), [
    'win:',
    '  target:',
    '    - target: nsis',
    '      arch:',
    '        - x64',
  ]);
  assert.match(builder.replace(/\r\n/g, '\n'), /^nsis:\n\s+oneClick: false$/m);
  assert.match(builder, /^\s+allowToChangeInstallationDirectory: true$/m);
  assert.match(builder, /^\s+createDesktopShortcut: true$/m);
  assert.match(builder, /^\s+createStartMenuShortcut: true$/m);
});

test('Packaged Host Client resources include the complete transitive local import graph', async () => {
  const builder = await readHost('preview/electron-builder.yml');
  const lines = builder.split(/\r?\n/);
  const extraResourcesIndex = lines.findIndex((line) => line === 'extraResources:');
  assert.notEqual(extraResourcesIndex, -1);
  assert.match(lines[extraResourcesIndex + 1], /^\s+- from: host\/src$/);
  assert.match(lines[extraResourcesIndex + 2], /^\s+to: host-client-src$/);
  const filterIndex = lines.findIndex((line, index) => index > extraResourcesIndex && line.trim() === 'filter:');
  assert.notEqual(filterIndex, -1);
  const configured = yamlListAfter(lines, filterIndex).sort();

  const discovered = await collectLocalDependencies('client/identity-client.mjs');
  assert.deepEqual(configured, discovered);
  assert.deepEqual(configured, [
    'client/identity-client.mjs',
    'security/device-key-store.mjs',
    'security/host-trust.mjs',
    'security/identity-crypto.mjs',
  ].sort());

  const main = await readHost('preview/main.cjs');
  for (const modulePath of configured) {
    assert.ok(main.includes(modulePath.split('/').at(-1)),
      'Preview Main must resolve packaged resource ' + modulePath);
  }
  assert.match(main, /path\.join\(process\.resourcesPath, 'host-client-src'/);
});

test('Host Preview keeps renderer isolation and a fixed loopback-only transport boundary', async () => {
  const main = await readHost('preview/main.cjs');
  const preload = await readHost('preview/preload.cjs');
  const html = await readHost('preview/index.html');

  assert.match(main, /preload:\s*path\.join\(__dirname, 'preload\.cjs'\)/);
  assert.match(main, /contextIsolation:\s*true/);
  assert.match(main, /nodeIntegration:\s*false/);
  assert.match(main, /sandbox:\s*true/);
  assert.match(main, /setWindowOpenHandler\(\(\) => \(\{ action: 'deny' \}\)\)/);
  assert.match(main, /on\('will-navigate',[\s\S]*?event\.preventDefault\(\)/);
  assert.match(main, /const HOST_URL = 'https:\/\/127\.0\.0\.1:48321'/);
  assert.match(main, /inspectEnrollmentMaterial/);
  assert.match(preload, /contextBridge\.exposeInMainWorld\('hostPreview'/);
  assert.match(preload, /ipcRenderer\.invoke\(/);
  assert.equal(preload.includes('ipcRenderer.send('), false);
  assert.equal(preload.includes('ipcRenderer.on('), false);
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /script-src 'self'/);
});


test('Host Preview installer collects Manager passwords securely and sends setup data only via stdin', async () => {
  const installer = await readHost('scripts/install-host-preview.ps1');
  assert.ok(installer.includes('Read-Host') && installer.includes('-AsSecureString'));
  assert.ok(installer.includes('RedirectStandardInput = $true'));
  assert.ok(installer.includes('StandardInput.WriteLine($payloadJson)'));
  assert.ok(installer.includes('--stdin-json'));
  assert.ok(installer.includes('Invoke-HostSetupWithJsonInput'));
  assert.doesNotMatch(installer, /npm run (?:recover:poc:device|bootstrap:poc)/);
});

test('Host Preview status validates on-disk Host trust and DPAPI device keys instead of trusting file existence', async () => {
  const main = await readHost('preview/main.cjs');
  const statusStart = main.indexOf("ipcMain.handle('dr-host-preview:status'");
  const statusEnd = main.indexOf("ipcMain.handle('dr-host-preview:import-trust'", statusStart);
  assert.ok(statusStart >= 0 && statusEnd > statusStart);
  const handler = main.slice(statusStart, statusEnd);
  assert.ok(handler.includes('inspectEnrollmentMaterial'));
  assert.ok(handler.includes('readTrustBundle'));
  assert.ok(handler.includes('loadDeviceKeyPair'));
  assert.ok(handler.includes('validateEnrollmentRequest'));
  assert.equal(handler.includes('deviceConfigured: fs.existsSync(deviceKeyPath)'), false);
  assert.equal(handler.includes('trustConfigured: fs.existsSync(trustPath)'), false);
});

test('Host Preview trust import can repair an invalid bundle without silently discarding it', async () => {
  const main = await readHost('preview/main.cjs');
  const importStart = main.indexOf("ipcMain.handle('dr-host-preview:import-trust'");
  const importEnd = main.indexOf("ipcMain.handle('dr-host-preview:prepare-enrollment'", importStart);
  assert.ok(importStart >= 0 && importEnd > importStart);
  const handler = main.slice(importStart, importEnd);
  assert.ok(handler.includes("error?.code !== 'HOST_TRUST_INVALID'"));
  assert.ok(handler.includes('writeTrustBundleSafely'));
  assert.ok(handler.includes('repairedPreviousTrust'));
  const writerStart = main.indexOf('async function writeTrustBundleSafely');
  const writerEnd = main.indexOf('\nasync function getClient', writerStart);
  assert.ok(writerStart >= 0 && writerEnd > writerStart);
  const writer = main.slice(writerStart, writerEnd);
  assert.ok(writer.includes('invalidBackup'));
  assert.ok(writer.includes('fs.promises.rename(filePath, invalidBackup)'));
  assert.ok(writer.includes('fs.promises.rename(invalidBackup, filePath)'));
  assert.ok(writer.includes('fs.promises.lstat(filePath)'));
  const trustReaderStart = main.indexOf('async function readTrustBundle');
  const trustReaderEnd = main.indexOf('async function writeTrustBundleSafely', trustReaderStart);
  const trustReader = main.slice(trustReaderStart, trustReaderEnd);
  assert.ok(trustReader.includes('fs.promises.lstat(trustPath)'));
  assert.ok(trustReader.includes('stat.isSymbolicLink()'));
});

test('Host Preview exposes Manager-only insurer and contract setup through fixed IPC', async () => {
  const main = await readHost('preview/main.cjs');
  const preload = await readHost('preview/preload.cjs');
  const renderer = await readHost('preview/renderer.js');
  const html = await readHost('preview/index.html');
  assert.match(html, /id="insurance-panel"/);
  assert.match(html, /id="insurance-insurer-form"/);
  assert.match(html, /id="insurance-contract-form"/);
  assert.match(html, /id="insurance-directory-rows"/);
  assert.match(preload, /getInsuranceDirectory/);
  assert.match(preload, /createInsuranceInsurer/);
  assert.match(preload, /createInsuranceContract/);
  assert.match(main, /dr-host-preview:insurance-directory/);
  assert.match(main, /dr-host-preview:insurance-insurer-create/);
  assert.match(main, /dr-host-preview:insurance-contract-create/);
  assert.match(main, /insurance\.directory\.view/);
  assert.match(main, /insurance\.insurer\.create/);
  assert.match(main, /insurance\.contract\.create/);
  assert.match(main, /activeSession\?\.isManager !== true/);
  assert.match(main, /result\.items\.length > 500/);
  assert.match(renderer, /loadInsuranceDirectory/);
  assert.match(renderer, /insurance-insurer-form/);
  assert.match(renderer, /insurance-contract-form/);
  for (const method of ['editInsuranceContract', 'activateInsuranceContract', 'deactivateInsuranceContract']) assert.ok(preload.includes(method));
  for (const channel of ['insurance-contract-edit', 'insurance-contract-activate', 'insurance-contract-deactivate']) assert.ok(main.includes('dr-host-preview:' + channel));
  for (const command of ['insurance.contract.edit', 'insurance.contract.activate', 'insurance.contract.deactivate']) assert.ok(main.includes(command));
  assert.match(renderer, /changeInsuranceContractStatus/);
  assert.match(renderer, /expectedUpdatedAt/);
  assert.match(html, /insurance-contract-reason/);
  assert.doesNotMatch(main, /ipcMain\.handle\([^\n]*commandId/);
});

test('Host Preview exposes tariff version and line workflows through fixed Manager IPC', async () => {
  const main = await readHost('preview/main.cjs');
  const preload = await readHost('preview/preload.cjs');
  const renderer = await readHost('preview/renderer.js');
  const html = await readHost('preview/index.html');
  for (const id of ['insurance-tariff-version-form', 'insurance-tariff-line-form', 'insurance-tariff-version-rows', 'insurance-tariff-line-rows']) {
    assert.ok(html.includes('id="' + id + '"'), 'missing tariff UI element: ' + id);
  }
  for (const method of ['getInsuranceTariffs', 'createInsuranceTariffVersion', 'createInsuranceTariffLine', 'editInsuranceTariffLine', 'activateInsuranceTariffVersion']) assert.ok(preload.includes(method));
  for (const channel of ['insurance-tariffs', 'insurance-tariff-version-create', 'insurance-tariff-line-create', 'insurance-tariff-line-edit', 'insurance-tariff-version-activate']) assert.ok(main.includes('dr-host-preview:' + channel));
  for (const command of ['insurance.tariff.view', 'insurance.tariff_version.create', 'insurance.tariff_line.create', 'insurance.tariff_line.edit', 'insurance.tariff_version.activate']) assert.ok(main.includes(command));
  assert.match(renderer, /beginInsuranceTariffLineEdit/);
  assert.match(html, /insurance-tariff-line-reason/);
  assert.match(main, /insuranceTariffRial/);
  assert.match(main, /insuranceTariffPercent/);
  assert.match(main, /items\.length > 2000/);
  assert.match(renderer, /renderInsuranceTariffs/);
  assert.match(renderer, /activateTariffVersion/);
  assert.match(html, /سهم بیمار/);
});
