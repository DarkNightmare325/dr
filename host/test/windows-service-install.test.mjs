import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const hostRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFile(path.join(hostRoot, relative), 'utf8');

test('Host service installation does not depend on globally installed Node or npm', async () => {
  const installer = await read('scripts/install-host-service.ps1');
  const runtimeInstaller = await read('scripts/install-host-node-runtime.ps1');
  assert.equal(installer.includes('Get-Command node.exe'), false);
  assert.ok(installer.includes('install-host-node-runtime.ps1'));
  assert.ok(installer.includes('HOST_RUNTIME_OK'));
  assert.ok(runtimeInstaller.includes('expectedSha256'));
  assert.ok(runtimeInstaller.includes('ArchivePath'));
  assert.ok(runtimeInstaller.includes('vendor\\$archiveName'));
  assert.ok(runtimeInstaller.includes('https://nodejs.org/dist/'));
  const serviceInstaller = await read('scripts/install-host-service.ps1');
  assert.ok(serviceInstaller.includes('& $nodeRuntimeInstaller -DestinationDirectory $runtimeDirectory'));
  assert.ok(serviceInstaller.includes('-ArchivePath $bundledArchive'));
  assert.equal(serviceInstaller.includes('& $nodeRuntimeInstaller @runtimeArguments'), false);
});

test('Host service upgrade stages a complete version and retains rollback material', async () => {
  const upgrade = await read('scripts/upgrade-host-service.ps1');
  assert.ok(upgrade.includes('.Host POC.stage-'));
  assert.ok(upgrade.includes('Host POC.previous-'));
  assert.ok(upgrade.includes('Move-Item -LiteralPath $installRoot -Destination $backupRoot'));
  assert.ok(upgrade.includes('Move-Item -LiteralPath $backupRoot -Destination $installRoot'));
  assert.ok(upgrade.includes('HOST_SERVICE_UPGRADED_AND_READY'));
  assert.ok(upgrade.includes('HOST_SERVICE_UPGRADE_ROLLED_BACK'));
  assert.ok(upgrade.includes('TestForceReadinessFailureAfterSwap'));
  assert.ok(upgrade.includes('-InjectReadinessFailure:$TestForceReadinessFailureAfterSwap'));
  assert.ok(upgrade.includes('HOST_SERVICE_ROLLBACK_TEST_PASSED'));
  assert.ok(upgrade.includes('host-preview-healthcheck.mjs'));
  assert.ok(upgrade.includes('& $nodeRuntimeInstaller -DestinationDirectory $stageRuntime'));
  assert.equal(upgrade.includes('& $nodeRuntimeInstaller @runtimeArguments'), false);
  assert.ok(upgrade.includes('$healthScript = Join-Path $hostDirectory'));
  assert.ok(upgrade.includes('service-config.dpapi'));
  assert.equal(upgrade.includes('npm run migrate'), false);
  assert.equal(upgrade.includes('DROP SCHEMA'), false);
  assert.equal(upgrade.includes('TRUNCATE TABLE'), false);
});

test('Host service uninstall waits for SCM deletion and preserves protected state', async () => {
  const uninstall = await read('scripts/uninstall-host-service.ps1');
  assert.ok(uninstall.includes('sc query $serviceName'));
  assert.ok(uninstall.includes('deleteDeadline'));
  assert.ok(uninstall.includes('$service.Dispose()'));
  assert.ok(uninstall.includes('DPAPI service configuration'));
  assert.ok(uninstall.includes('PostgreSQL data'));
});

test('service repair documents the actual SystemRoot/CSPRNG fix, not an incorrect Node 26 theory', async () => {
  const repair = await read('scripts/repair-host-service.ps1');
  assert.ok(repair.includes('incomplete Windows child environment'));
  assert.equal(repair.includes('Node.js 26 on Windows has a known OpenSSL CSPRNG initialization regression'), false);
});

test('Host Preview installer automatically provisions a local device for both fresh and existing Manager databases', async () => {
  const installer = await read('scripts/install-host-preview.ps1');
  const packageJson = JSON.parse(await read('package.json'));
  assert.ok(installer.includes('npm run bootstrap:poc'));
  assert.ok(installer.includes('npm run recover:poc:device'));
  assert.ok(installer.includes('$state.bootstrapRequired'));
  assert.ok(installer.includes('$state.managerReady'));
  assert.ok(installer.includes("Write-Host 'HOST_PREVIEW_DEVICE_IDENTITY_READY'"));
  assert.equal(installer.includes('HOST_PREVIEW_ENROLLMENT_REQUIRED'), false);
  assert.equal(typeof packageJson.scripts['recover:poc:device'], 'string');
});

test('single Host Preview installer bootstraps a fresh database and recovers a known Manager device without manual enrollment exchange', async () => {
  const installer = await read('scripts/install-host-preview.ps1');
  const identityStore = await read('src/security/identity-store.mjs');
  const recoveryCli = await read('scripts/recover-manager-device.mjs');
  const packageJson = JSON.parse(await read('package.json'));

  assert.ok(installer.includes('npm run check'));
  assert.ok(installer.includes('npm run check:windows-service'));
  assert.ok(installer.includes('npm test'));
  assert.ok(installer.includes('npm run migrate'));
  assert.ok(installer.includes('DR_HOST_POC_INSTALLER_CONFIRMED')); 
  assert.ok(installer.includes('npm run bootstrap:poc'));
  assert.ok(installer.includes('npm run recover:poc:device'));
  assert.ok(installer.includes('HOST_PREVIEW_DEVICE_IDENTITY_READY'));
  assert.equal(installer.includes('HOST_PREVIEW_ENROLLMENT_REQUIRED'), false);
  assert.ok(identityStore.includes('registerManagerRecoveryDevice'));
  assert.ok(identityStore.includes('MANAGER_CREDENTIALS_INVALID'));
  assert.ok(recoveryCli.includes('Windows DPAPI'));
  assert.equal(packageJson.scripts['recover:poc:device'], 'node --import ./src/load-env.mjs scripts/recover-manager-device.mjs');
});

test('bootstrap guard permits migration-seeded canonical permissions but still blocks pre-existing account/domain data', async () => {
  const identityStore = await read('src/security/identity-store.mjs');
  assert.ok(identityStore.includes('Migrations 0006+ seed the immutable permission catalogue'));
  assert.ok(identityStore.includes('permissionCount < 1'));
  assert.ok(identityStore.includes("key !== 'permission_count'"));
  assert.ok(identityStore.includes('clinicState.some(([, count]) => count !== \'0\')'));
});
