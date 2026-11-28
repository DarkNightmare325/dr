import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectHostPreviewDatabase } from '../scripts/inspect-host-preview-db.mjs';

const hostRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFile(path.join(hostRoot, relative), 'utf8');


function inspectorInput(state) {
  const pool = {
    async query() {
      return { rowCount: 1, rows: [{
        database_name: 'dr_host_poc',
        database_role: 'dr_host_migrator',
        latest_migration_applied: 1,
        clinic_count: 0,
        user_count: 0,
        active_manager_count: 0,
        guard_row_count: 1,
        guard_active_manager_count: '0',
        ...state,
      }] };
    },
    async end() {},
  };
  return {
    config: { postgres: { database: 'dr_host_poc', user: 'dr_host_migrator' } },
    createPool: () => pool,
    migrations: [{ version: 70, name: '0070_patient_profile_form_options.sql' }],
  };
}

test('Host Preview inspector classifies an empty database for first Manager bootstrap', async () => {
  const state = await inspectHostPreviewDatabase(inspectorInput({}));
  assert.equal(state.bootstrapRequired, true);
  assert.equal(state.managerReady, false);
  assert.equal(state.clinicIdentityPresent, false);
});

test('Host Preview inspector permits an authenticated repair when Managers exist but the clinic singleton is missing', async () => {
  const state = await inspectHostPreviewDatabase(inspectorInput({
    clinic_count: 0,
    user_count: 3,
    active_manager_count: 1,
    guard_active_manager_count: '1',
  }));
  assert.equal(state.bootstrapRequired, false);
  assert.equal(state.managerReady, true);
  assert.equal(state.clinicIdentityMissing, true);
});

test('Host Preview inspector rejects a security guard that disagrees with active Manager rows', async () => {
  await assert.rejects(
    () => inspectHostPreviewDatabase(inspectorInput({
      clinic_count: 0,
      user_count: 3,
      active_manager_count: 1,
      guard_active_manager_count: '0',
    })),
    /security guard does not match/,
  );
});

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

test('Windows service keeps loopback legacy configs safe and scopes opt-in LAN to a private subnet', async () => {
  const installer = await read('scripts/install-host-service.ps1');
  const service = await read('service/DRClinicHostService.cs');
  const checker = await read('scripts/check-host-service.ps1');

  assert.ok(installer.includes('[switch]$EnableLan'));
  assert.ok(installer.includes('Assert-PrivateClientSubnet $AllowedClientSubnet'));
  assert.ok(installer.includes("hostBindAddress = $hostBindAddress"));
  assert.ok(installer.includes("hostTlsServerName = $hostTlsServerName"));
  assert.ok(installer.includes("hostLanEnabled = $hostLanEnabled"));
  assert.ok(installer.includes("hostAllowedClientSubnet = $hostAllowedClientSubnet"));
  assert.ok(installer.includes("Assert-HostLanFirewallPolicy -NodePath $runtimeNode -HostPort $hostPort -AllowedClientSubnet $hostAllowedClientSubnet"));
  assert.ok(installer.includes("Profile = 'Domain,Private'"));
  assert.ok(installer.includes("Name = $firewallRuleId"));
  assert.ok(installer.includes("Name = $firewallPublicBlockRuleId"));
  assert.ok(installer.includes("Action = 'Allow'"));
  assert.ok(installer.includes('RemoteAddress = $AllowedClientSubnet'));
  assert.ok(installer.includes('Program = $runtimeNode'));
  assert.ok(installer.includes("Profile = 'Public'"));
  assert.ok(installer.includes("Action = 'Block'"));
  assert.ok(installer.includes("RemoteAddress = 'Any'"));

  assert.ok(service.includes('version=1'));
  assert.ok(service.includes('version=2'));
  assert.ok(service.includes('"hostBindAddress", "hostTlsServerName", "hostLanEnabled", "hostAllowedClientSubnet"'));
  assert.ok(service.includes('IsCanonicalPrivateSubnet(config.HostAllowedClientSubnet)'));
  assert.ok(service.includes('DR_HOST_LAN_ENABLED'));
  assert.ok(service.includes('_configuration.HostBindAddress'));
  assert.ok(service.includes('Loopback-only Host service configuration contains inconsistent LAN settings.'));
  assert.ok(service.includes('address.ToString() != value'));
  assert.ok(service.includes('value.StartsWith("localhost.", StringComparison.OrdinalIgnoreCase)'));
  assert.ok(checker.includes('Both Host LAN firewall rule definitions must be present in their expected order.'));
  assert.ok(checker.includes('Host LAN firewall policy must use stable rule IDs, allow only Domain/Private profiles and explicitly block Public.'));

  const upgrade = await read('scripts/upgrade-host-service.ps1');
  const healthcheck = await read('scripts/host-preview-healthcheck.mjs');
  assert.ok(upgrade.includes("$versionTwo = $lines.Count -gt 0 -and $lines[0] -eq 'version=2'"));
  assert.ok(upgrade.includes("$values['hostLanEnabled'] = '0'"));
  assert.ok(upgrade.includes("$values['hostAllowedClientSubnet'] = 'none'"));
  assert.ok(upgrade.includes('Assert-HostLanFirewallPolicy'));
  const repair = await read('scripts/repair-host-service.ps1');
  const firewallPolicy = await read('scripts/host-firewall-policy.ps1');
  assert.ok(repair.includes('Read-HostServiceNetworkSettings'));
  assert.ok(repair.includes('Assert-HostLanFirewallPolicy'));
  assert.ok(firewallPolicy.includes('Get-NetFirewallPortFilter'));
  assert.ok(firewallPolicy.includes('Get-NetFirewallAddressFilter'));
  assert.ok(firewallPolicy.includes('Get-NetFirewallApplicationFilter'));
  assert.ok(firewallPolicy.includes('-PolicyStore ActiveStore'));
  assert.ok(upgrade.includes(". (Join-Path $PSScriptRoot 'host-firewall-policy.ps1')"));
  assert.ok(upgrade.indexOf(". (Join-Path $PSScriptRoot 'host-firewall-policy.ps1')") < upgrade.indexOf("Test-CanonicalPrivateIpv4Cidr $config.hostAllowedClientSubnet"));
  assert.ok(upgrade.includes("$config.hostLanEnabled -eq '1' -and ("));
  assert.ok(upgrade.includes("$config.hostTlsServerName -match '^(?i:localhost)([.]|$)'"));
  assert.ok(upgrade.includes("$config.hostTlsServerName -notmatch"));
  assert.ok(healthcheck.includes('expectedServerName = trustBundle?.serverName'));
  assert.ok(healthcheck.includes("new URL(`https://${expectedServerName}:48321/health/ready`)"));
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

test('Host service upgrade waits for bounded database startup recovery readiness', async () => {
  const main = await read('src/main.mjs');
  const server = await read('src/host-server.mjs');
  const retry = await read('src/postgres-startup-retry.mjs');
  const upgrade = await read('scripts/upgrade-host-service.ps1');
  assert.ok(main.includes('retryPostgresStartup'));
  assert.ok(main.includes('isStartupReady: () => startupReady'));
  const initializationDefinition = main.indexOf('async function initializeDatabase()');
  const backfillInvocation = main.indexOf('() => backfillDualCalendarDates(pool)');
  const listenerRegistration = main.indexOf('server.listen(config.host.port');
  const initializationStart = main.indexOf('startupTask = initializeDatabase();');
  assert.ok(initializationDefinition >= 0 && backfillInvocation > initializationDefinition);
  assert.ok(listenerRegistration > backfillInvocation && initializationStart > listenerRegistration);
  assert.ok(server.includes("writeJson(response, 503, { error: 'HOST_STARTING' }"));
  assert.ok(server.includes('if (!startupReady)'));
  assert.ok(retry.includes('ECONNREFUSED'));
  assert.ok(retry.includes('timeoutMs = 5 * 60 * 1000'));
  assert.ok(upgrade.includes('$healthDeadline = [DateTime]::UtcNow.AddMinutes(6)'));
});

test('failed Host service upgrades print bounded startup diagnostics before rollback', async () => {
  const upgrade = await read('scripts/upgrade-host-service.ps1');
  const catchOffset = upgrade.indexOf('  $upgradeError = $_');
  const diagnosticsOffset = upgrade.indexOf('  Show-HostUpgradeDiagnostics', catchOffset);
  const rollbackOffset = upgrade.indexOf('if ($oldMoved', catchOffset);

  assert.ok(catchOffset >= 0);
  assert.ok(diagnosticsOffset > catchOffset && diagnosticsOffset < rollbackOffset);
  assert.ok(upgrade.includes("service-bootstrap.log"));
  assert.ok(upgrade.includes("host-service.log"));
  assert.ok(upgrade.includes("-Tail 40"));
  assert.ok(upgrade.includes("<redacted>"));
  assert.ok(upgrade.includes("Bearer <redacted>"));
});

test('Host service uninstall removes only the product-owned LAN firewall rules', async () => {
  const uninstall = await read('scripts/uninstall-host-service.ps1');
  assert.ok(uninstall.includes('DRClinicHostLanAllow'));
  assert.ok(uninstall.includes('DRClinicHostLanPublicBlock'));
  assert.ok(uninstall.includes('Get-NetFirewallRule -Name $ruleName'));
  assert.ok(uninstall.includes('Remove-NetFirewallRule'));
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
  assert.ok(installer.includes("Invoke-HostSetupWithJsonInput 'src/bootstrap-first-manager.mjs'"));
  assert.ok(installer.includes("Invoke-HostSetupWithJsonInput 'scripts/recover-manager-device.mjs'"));
  assert.ok(installer.includes('Read-Host') && installer.includes('-AsSecureString'));
  assert.ok(installer.includes('--stdin-json'));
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
  assert.ok(installer.includes("Invoke-HostSetupWithJsonInput 'src/bootstrap-first-manager.mjs'"));
  assert.ok(installer.includes("Invoke-HostSetupWithJsonInput 'scripts/recover-manager-device.mjs'"));
  assert.ok(installer.includes('RedirectStandardInput = $true'));
  assert.ok(installer.includes('StandardInput.WriteLine($payloadJson)'));
  assert.ok(installer.includes('HOST_PREVIEW_DEVICE_IDENTITY_READY'));
  assert.equal(installer.includes('HOST_PREVIEW_ENROLLMENT_REQUIRED'), false);
  assert.ok(identityStore.includes('registerManagerRecoveryDevice'));
  assert.ok(identityStore.includes('MANAGER_CREDENTIALS_INVALID'));
  assert.ok(identityStore.includes('host.bootstrap.clinic_identity_recovery'));
  assert.ok(recoveryCli.includes('loadDeviceKeyPair'));
  assert.ok(recoveryCli.includes('Windows DPAPI'));
  assert.ok(installer.includes('$state.clinicIdentityMissing'));
  assert.ok(installer.includes('$verifiedState.clinicIdentityPresent'));
  assert.equal(packageJson.scripts['recover:poc:device'], 'node --import ./src/load-env.mjs scripts/recover-manager-device.mjs');
});

test('bootstrap guard permits migration-seeded canonical permissions but still blocks pre-existing account/domain data', async () => {
  const identityStore = await read('src/security/identity-store.mjs');
  assert.ok(identityStore.includes('Migrations 0006+ seed the immutable permission catalogue'));
  assert.ok(identityStore.includes('permissionCount < 1'));
  assert.ok(identityStore.includes("key !== 'permission_count'"));
  assert.ok(identityStore.includes('clinicState.some(([, count]) => count !== \'0\')'));
});

test('Host password rules preserve the clinic five-character minimum across setup and account operations', async () => {
  const policy = await read('src/security/password-policy.mjs');
  const identityStore = await read('src/security/identity-store.mjs');
  const bootstrap = await read('src/bootstrap-first-manager.mjs');
  const recovery = await read('scripts/recover-manager-device.mjs');
  const installer = await read('scripts/install-host-preview.ps1');
  const userPassword = await read('src/commands/user-password.mjs');
  const accountLifecycle = await read('src/commands/user-account-lifecycle.mjs');

  assert.match(policy, /MIN_PASSWORD_LENGTH = 5/);
  for (const source of [identityStore, bootstrap, recovery, userPassword, accountLifecycle]) {
    assert.ok(source.includes('password-policy.mjs'));
  }
  assert.ok(installer.includes('$managerPassword.Length -lt 5'));
  assert.equal(installer.includes('$managerPassword.Length -lt 12'), false);
});

test('Host service exit handler uses the event process and ignores stale child-process exit events', async () => {
  const service = await read('service/DRClinicHostService.cs');
  const start = service.indexOf('private void OnHostExited');
  const end = service.indexOf('private void StopChildProcess', start);
  assert.ok(start >= 0 && end > start, 'Host child exit handler must be present');
  const handler = service.slice(start, end);

  assert.ok(handler.includes('Process exitedProcess = sender as Process;'));
  assert.ok(handler.includes('Object.ReferenceEquals(exitedProcess, _hostProcess)'));
  assert.ok(handler.includes('exitedProcess.ExitCode'));
  assert.equal(handler.includes('_hostProcess.ExitCode'), false);
  assert.ok(handler.includes('Ignoring exit event from a superseded Host child process.'));
  assert.ok(handler.indexOf('Object.ReferenceEquals') < handler.indexOf('Environment.Exit(1)'));

  const sourceCheck = await read('scripts/check-host-service.ps1');
  for (const marker of [
    'Process exitedProcess = sender as Process;',
    'Object.ReferenceEquals(exitedProcess, _hostProcess)',
    'exitedProcess.ExitCode',
    'Ignoring exit event from a superseded Host child process.'
  ]) {
    assert.ok(sourceCheck.includes(marker), `Windows source check must enforce: ${marker}`);
  }
});
