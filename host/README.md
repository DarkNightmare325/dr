# DR Clinic Host — disposable POC

This is a separate Node.js service project. It does not replace or import the current Electron/SQLite storage path.

## Pinned POC baseline

- Node.js 26.13.1 for the current development/test shell, or Node.js 24.22.3 LTS.
- Windows SCM service runtime: Node.js 24.22.3 LTS, downloaded from the official Node.js release archive and SHA-256 verified before installation.
- PostgreSQL 18.7
- `pg` 8.23.1

These are POC pins and must be reviewed before a production release.

The Windows service uses Node.js 24.22.3 as its private, security-patched LTS runtime; this is not considered the fix for the observed CSPRNG failure. The root cause was the supervisor constructing an incomplete child-process environment: it cleared all inherited variables and copied `SystemRoot` only from Machine scope. Windows services can have the effective `SystemRoot` in their process environment while a Machine-scope lookup does not return it. Node/OpenSSL on Windows aborts during CSPRNG initialization when this required variable is absent. The service wrapper now derives the Windows directory from `.NET Environment.SpecialFolder.Windows`, explicitly sets both `SystemRoot` and `WINDIR`, uses process-scope environment values before Machine-scope fallbacks for other required variables, and runs a `crypto.randomBytes(32)` preflight using the exact child environment before launching the Host. The service installer downloads the official Node 24.22.3 x64 ZIP, verifies its pinned SHA-256 digest, performs a runtime-level CSPRNG check, preserves the prior private runtime executable, and does not change the system-wide Node installation. Node 24.22.3 is an official LTS security release dated 2026-11-11.

## Safety boundary

- The real Host entry point is HTTPS-only. It defaults to `127.0.0.1`; the Node console runtime can bind to a private IPv4 LAN only when `DR_HOST_LAN_ENABLED=1`, a private bind address or `0.0.0.0`, and an explicit TLS server name are supplied. Startup verifies that the TLS certificate SAN covers that exact server name.
- Plain HTTP can only be enabled by an explicit `allowPlainHttpForTests: true` option in isolated in-process tests. It is not used by `src/main.mjs`.
- PostgreSQL remains restricted to a loopback endpoint even when the HTTPS API listens on the LAN. No database credentials are exposed to Electron or a Client.
- A public Host trust bundle is exported for out-of-band Client provisioning. The reusable pinned HTTPS Agent validates hostname/SAN, normal certificate verification, exact leaf certificate SHA-256 fingerprint and SPKI pin. Remote Electron Client configuration additionally requires `DR_HOST_POC_ALLOW_REMOTE=1`.
- The Windows service POC now supports an explicit, opt-in private-LAN installation with a versioned DPAPI config and scoped firewall rules. The default remains loopback-only. This is still only for synthetic-data POC testing: the packaged Electron app has no user-facing Host discovery, trust-import, enrollment or certificate-rotation wizard. Do not use this LAN path with clinic data.
- The installed POC Host runs under the virtual account `NT SERVICE\\DRClinicHostPoc`, not the interactive provisioning account or LocalSystem. Its DPAPI LocalMachine-protected service configuration and TLS identity are stored under ProgramData; the installer grants the service SID only the required read/execute access. The wrapper builds an explicit child environment and runs a Node CSPRNG preflight before launching the Host.
- Database migrations are a separate explicit command; the server never runs DDL at startup.
- Use only disposable databases and synthetic data. Never point this POC at a clinic database.

## Environment

Required variables: `PGDATABASE`, `PGUSER`, and `PGPASSWORD`. Use separate PostgreSQL identities: `dr_host_migrator` for schema migrations and `dr_host_runtime` for the Host process.

Role provisioning also requires `DR_HOST_MIGRATOR_PASSWORD` and `DR_HOST_RUNTIME_PASSWORD`. Optional variables: `PGHOST` (default `127.0.0.1`), `PGPORT` (default `5432`), `DR_HOST_BIND_ADDRESS` (default `127.0.0.1`), `DR_HOST_PORT` (default `48321`), `DR_HOST_LAN_ENABLED` (default off; exact value `1` enables private-LAN binding in the Node runtime), `DR_HOST_TLS_SERVER_NAME` (required for LAN binding), `DR_PG_POOL_MAX` (default `10`), `DR_PG_CONNECT_TIMEOUT_MS` (default `3000`), `DR_PG_STATEMENT_TIMEOUT_MS` (default `5000`), and `DR_HOST_TLS_IDENTITY_FILE` (defaults to `%LOCALAPPDATA%\\DR Clinic\\Host\\host-tls-identity.json`).

`PGHOST` must be `127.0.0.1`, `::1`, or `localhost`; `PGDATABASE` must end in `_poc` or `_test` for migrations/integration tests; `PGSSLMODE` must be `disable` because the Host-to-PostgreSQL connection remains loopback-only. The Host API itself always uses HTTPS.

## Host TLS identity and Client trust

Run once from Windows PowerShell in this directory:

```powershell
npm run setup:host-tls
```

The command creates a 3072-bit RSA server certificate with SAN entries for `localhost`, `127.0.0.1` and `::1`, valid for 12 months. It exports the PFX into a DPAPI `LocalMachine`-protected payload, then removes the temporary PFX and certificate-store entry. The Host identity folder receives an explicit ACL for the provisioning Windows user, SYSTEM and local Administrators. The unprotected PFX and random PFX password exist in memory only while the Host starts. The identity command refuses to overwrite an existing identity or reuse an existing directory with unknown ACLs.

The command also creates `host-trust.json`. This file is public trust material: it contains the server name, public certificate, full-certificate SHA-256 fingerprint and SPKI pin, but no private key. Transfer it to each Client through a trusted out-of-band path; do not fetch it from an untrusted network. A Node/Electron main-process Client must call `createPinnedHttpsAgent()` with this bundle and use the configured `serverName` as the HTTPS URL host.

The helper checks normal TLS certificate validity and hostname verification, then pins both the full leaf certificate and its public key. Certificate renewal changes the full-certificate fingerprint and requires deliberate trust-bundle replacement on every Client. Automatic rotation, previous/new pin overlap and a secure remote enrollment ceremony are not implemented yet.

For guarded Node-console LAN testing only (not the installed Windows service), provision a certificate with the actual Host DNS name or private IP included in its SAN list:

```powershell
$env:DR_HOST_LAN_ENABLED = '1'
$env:DR_HOST_BIND_ADDRESS = '0.0.0.0'
$env:DR_HOST_TLS_SERVER_NAME = 'clinic-host.lan'
$env:DR_HOST_TLS_DNS_NAMES = 'localhost,127.0.0.1,::1,clinic-host.lan'
npm run setup:host-tls
```

For the Windows service POC, a separate explicit opt-in installer mode can bind the Host to the private clinic LAN. It is still limited to disposable `_poc`/`_test` databases and synthetic data; it is not approved for live patient records. From an elevated PowerShell terminal in `host/`, provide the actual Host DNS name and the canonical private subnet used by Client PCs:

```powershell
.\scripts\install-host-service.ps1 -EnableLan -HostServerName 'clinic-host.lan' -AllowedClientSubnet '192.168.10.0/24'
```

The installer validates the DNS/IP identity and subnet, provisions that name into the TLS certificate SAN, and persists the bind/name/LAN flag and exact allowed client CIDR in a versioned DPAPI LocalMachine-protected service config. The upgrade path re-reads that protected CIDR and refuses to proceed unless both firewall rules still have the exact expected program, port, address scope and profiles. It creates an Allow firewall rule for the Host Node executable on TCP 48321, scoped to the supplied RFC1918 subnet and Domain/Private profiles, plus an explicit Block rule for that executable/port on the Public profile. The default installation remains loopback-only and creates no firewall rules. Existing v1 protected service configurations continue to load as loopback-only.

A remote Electron Client must be explicitly enabled and given the matching trust bundle:

```powershell
$env:DR_HOST_POC_ENABLED = '1'
$env:DR_HOST_POC_ALLOW_REMOTE = '1'
$env:DR_HOST_POC_URL = 'https://clinic-host.lan:48321'
$env:DR_HOST_POC_TRUST_BUNDLE_FILE = 'C:\ProgramData\DR Clinic\Host\host-trust.json'
```

The hostname in the HTTPS URL must exactly match `serverName` in the imported trust bundle and must resolve to the Host's private LAN address from both the Host and each Client PC. The installer and upgrade/repair checks use the effective Windows Firewall policy (including applied Group Policy), not only the locally stored rule definitions. The installer creates the subnet-scoped Allow rule and the explicit Public-profile Block rule; confirm that the Host network is classified as Domain or Private and that the Client PC is inside the approved subnet. Do not disable Windows Defender Firewall or manually broaden either rule.

## POC-2 identity primitives and API

The disposable POC includes:
- scrypt password-hash creation/verification with fixed versioned parameters;
- 256-bit opaque session tokens; only SHA-256 token hashes are persisted;
- Ed25519 device-key generation, fingerprinting and one-time challenge proof;
- Manager-issued, short-lived enrollment challenges; only the challenge hash is stored;
- device enrollment, active-device/session binding, session expiry and device/session revocation;
- account `auth_version` checks so incrementing the version invalidates older sessions;
- a versioned identity API protected by Ed25519 request signatures and PostgreSQL nonce replay protection.

Every request from an already-enrolled device to the identity API must carry a signature binding the device ID, HTTP method, path, timestamp, nonce and exact raw body. Signatures provide device authenticity, integrity and replay resistance; TLS protects the network connection. Completing the Manager-approved one-time enrollment challenge is the sole exception to the enrolled-device request signature, and the new device must sign the challenge itself.

**This remains a disposable POC, not production clinic software.** The Host API and Windows service supervisor exist as POC components, but the Electron Client is not wired into the live clinic workflows; user-facing Host discovery, secure device enrollment, certificate rotation/revocation, production migration and recovery are incomplete. Do not use it with clinic data or production credentials.


## Main-process HTTPS Client adapter

The disposable POC now includes `src/client/identity-client.mjs`. It is intended to run only in the Electron main process (or another trusted Node.js process), never in a renderer:

- Validates that the configured Host URL is HTTPS and that its DNS/IP name exactly matches the out-of-band trust bundle.
- Uses the pinned HTTPS Agent for normal TLS validation, hostname/SAN checks, leaf-certificate fingerprint and SPKI pin.
- Signs every enrolled-device request with Ed25519 over the exact body bytes, method, path, device ID, timestamp and fresh nonce.
- Performs the device-challenge + password login sequence, holds the opaque access token only in the Client object's private main-process memory, retrieves the authoritative session and logs out.
- Provides Manager-only API calls for enrollment challenge creation and device revocation.
- Exposes a separate `completeDeviceEnrollment()` helper for the new device's one-time Manager-approved challenge proof. It does not add enrolled-device request headers to that one exception route.
- Exposes `createHostIdentityClientFromFiles()` for trusted main-process startup. It validates a bounded out-of-band trust-bundle file and exact HTTPS origin before unlocking the DPAPI CurrentUser-protected device identity file, then constructs the Client without returning the private key to its caller.
- Bounds request/response sizes and request timeout, rejects redirects, and returns typed API/transport errors without logging credentials.

The Client adapter includes tests against a local pinned HTTPS fixture for the complete challenge/password/session/logout flow and new-device enrollment proof. It is not yet wired into the existing Electron application's current SQLite IPC/storage path; that path remains unchanged and must not be mixed with this POC. A later migration step will replace the UI data adapter with typed Host commands after the command/permission contract is implemented and verified.

## First-run Manager/device bootstrap

After creating an empty disposable database and applying the Host migrations, run `npm run bootstrap:poc` from an interactive Windows PowerShell terminal with `PGDATABASE` set to a new empty disposable database name ending in `_poc` or `_test`, and `PGUSER=dr_host_migrator` with its local migration password. The command prompts for the initial Manager account and a password without terminal echo. It creates the clinic identity, first Manager and first device in one PostgreSQL transaction.

The first device's Ed25519 private key is protected with Windows DPAPI `CurrentUser` and saved under `%LOCALAPPDATA%\DR Clinic\Device\device-identity.json`. Only the public key/fingerprint is stored in PostgreSQL. Do not delete the Windows user profile or this protected identity file before enrolling a replacement device.

## Commands

From this directory, copy `.env.example` to `.env` and set long, different local disposable passwords. After creating a fresh local database named `dr_host_poc`, run:

```powershell
npm install
npm run check
npm test
$env:DR_PG_DISPOSABLE_CONFIRM='YES'
$env:PGUSER='postgres'
$env:PGPASSWORD='your-local-postgres-admin-password'
npm run provision:poc
$env:PGUSER='dr_host_migrator'
$env:PGPASSWORD=$env:DR_HOST_MIGRATOR_PASSWORD
npm run migrate
npm run setup:host-tls
$env:PGUSER='dr_host_runtime'
$env:PGPASSWORD=$env:DR_HOST_RUNTIME_PASSWORD
npm start
```

Host startup requires the TLS identity generated by `npm run setup:host-tls`. The integration tests use a test-only HTTP server only when explicitly configured in their in-process test harness; they do not enable an HTTP listener in the real Host entry point.

## Reproducible Host toolchain
Use Node `26.13.1`, npm `11.20.0`, PostgreSQL `18.7` and the exact `pg` driver version in `package.json`. Run `npm ci --ignore-scripts --no-audit --no-fund` from `host/`; the committed npm lockfile fixes every transitive version and integrity value. `npm run check:toolchain` verifies the installed Node/npm versions and checks that the lockfile matches the manifest.

## Local PostgreSQL integration tests

Run `npm run test:postgres:local` from the Host directory. The launcher reads the two distinct disposable role passwords from the local `.env` without printing them, first verifies that the existing `.env` itself points to a loopback-only `_poc`/`_test` database with `PGSSLMODE=disable`, and confirms that the current Runtime/Migrator password agrees with its dedicated secret before changing any PostgreSQL role. It then verifies the existing `dr-host-poc-postgres18` container is running PostgreSQL 18 and creates or updates only `dr_host_migrator`, `dr_host_runtime` and the fixed `dr_host_integration_poc` database. It temporarily overrides PostgreSQL variables in its own PowerShell process to connect as the migrator; it does not rewrite `.env` or change the normal `dr_host_poc` runtime target. The integration test itself drops/recreates only the `dr` and `dr_meta` schemas inside `dr_host_integration_poc`. The launcher then runs syntax/configuration checks, unit tests (including the pinned-HTTPS handshake and certificate-pin tests, the Windows-only DPAPI LocalMachine Host-TLS and DPAPI CurrentUser device-key tests, plus the file-backed Client login/session/logout test), and the PostgreSQL 18 integration test against that dedicated disposable database. The PostgreSQL test also launches the real Host entry point as a separate process, provisions temporary LocalMachine-protected Host TLS material, stores a temporary DPAPI CurrentUser-protected Client device identity, validates an out-of-band trust bundle, and completes signed HTTPS login/session/logout against PostgreSQL using the Runtime database role. It refuses any other database target.

## Windows Service Control Manager supervisor (POC only)

The branch now contains a Windows service wrapper and a first-install script. This is an isolated deployment experiment, not yet an approved clinic installer.

From an **elevated Windows PowerShell** terminal in the Host directory:

```powershell
.\scripts\install-host-service.ps1
```

This direct PowerShell invocation does not require Node.js or npm on the target PC. `npm run service:install` is a convenience for development machines that already have the pinned toolchain.

The service installer itself does not require globally installed Node.js or npm. It prepares its private Node.js 24.22.3 runtime from a checksum-pinned x64 ZIP, verifies the archive SHA-256 and runs CSPRNG plus PostgreSQL-driver preflights. A release package may bundle the ZIP at `host/vendor/node-v24.22.3-win-x64.zip`; the installer also accepts an explicit `-NodeArchivePath`. If neither is supplied/present, the POC script downloads the official archive. The system-wide Node version is never changed.
- The separate development/test shell remains pinned to Node.js 26.13.1 and npm 11.20.0.
- The installer compiles the Host service wrapper and the native SCM registration helper.

If an earlier attempt created the Program Files directory but stopped before registering the service, do not delete the directory or TLS data. After confirming the service is not registered, use the guarded resume path from an elevated PowerShell terminal:

```powershell
npm run service:resume
```

Resume requires the expected copied Host files and runtime to be present, refuses to proceed if the service already exists, and refuses to overwrite any existing TLS identity or public trust bundle. It refreshes only the known Host source/runtime folders before continuing.
- Compiles a small .NET Framework 4.x Windows Service Control Manager wrapper; the target PC does not need a global Node.js installation.
- Copies the Host runtime files and Node executable into `%ProgramFiles%\DR Clinic\Host POC`; it deliberately does not copy the developer `.env` file.
- Creates service `DRClinicHostPoc` under the virtual service identity `NT SERVICE\DRClinicHostPoc`, enables its service SID, delayed automatic startup and SCM restart-on-failure actions.
- Prompts for the dedicated `dr_host_runtime` PostgreSQL password without echoing it, protects the resulting service configuration using DPAPI LocalMachine and limits the config ACL to the service SID, SYSTEM and local Administrators.
- Creates a loopback-only Host certificate and public trust bundle under `%ProgramData%\DR Clinic\Host\Tls` when they do not already exist, then grants the service SID read access to the protected TLS identity.
- Writes service logs under `%ProgramData%\DR Clinic\Host\Logs`. The service wrapper supervises the Node Host child, waits for its HTTPS listener before reporting service startup success, sends a private stdin shutdown command on SCM stop, and lets SCM recovery restart the wrapper after an unexpected Host exit.

The default database target is `dr_host_poc`; only a disposable `_poc` or `_test` database is permitted, and the integration-test database is explicitly rejected. By default the service is bound to `127.0.0.1:48321` and PostgreSQL remains on loopback; no firewall rule or LAN listener is created. The explicit `-EnableLan` option described above is only for isolated POC networking tests and does not change the PostgreSQL loopback boundary.

If the service has been registered but exits during startup, the wrapper writes a sanitized bootstrap diagnostic to `%ProgramData%\DR Clinic\Host\Logs\service-bootstrap.log`. To update only the wrapper and retry startup without changing the protected DPAPI configuration or Host TLS identity, use the guarded repair command from an elevated terminal:

```powershell
npm run service:repair
```

The repair script verifies the existing SCM binary path and virtual service account, requires the existing protected config and TLS identity, stops the service before updating its wrapper and checksum-pinned Node 24 runtime, and preserves PostgreSQL data and all TLS material.

To upgrade the Host code/runtime without changing the existing DPAPI service config, Host TLS identity/trust, logs or PostgreSQL data:

```powershell
.\scripts\upgrade-host-service.ps1
```

The `npm run service:upgrade` command is a development-machine convenience; the direct PowerShell script does not require a global Node/npm installation.

The upgrade prepares the new source/dependencies/runtime in a staging directory, stops the service, swaps the staged tree into place, then requires the pinned HTTPS/PostgreSQL readiness check to pass. If startup or readiness fails, it restores the prior Program Files tree and attempts to restart/check the previous version. The previous binary tree is retained for manual rollback. This code upgrade does not run schema migrations; migrations remain a separate approved operation.

For a controlled rollback acceptance test on the existing disposable POC service (the service must already be Running), use:

```powershell
.\scripts\upgrade-host-service.ps1 -TestForceReadinessFailureAfterSwap
```

This switch deliberately fails the new version's readiness check after the binary swap. Exit code 0 and `HOST_SERVICE_ROLLBACK_TEST_PASSED` mean the prior binaries were restored and the prior service passed its pinned HTTPS/PostgreSQL readiness check. The failed staged version is retained under the `Host POC.failed-*` folder for inspection. The script still rejects anything except the approved loopback `_poc`/`_test` target and never runs migrations. Do not use this test switch with non-disposable clinic data.

To unregister only the SCM service entry:

```powershell
.\scripts\uninstall-host-service.ps1
```

The `npm run service:uninstall` command is an optional development-machine shortcut.

Uninstall intentionally preserves the encrypted service configuration, TLS identity, public trust bundle, logs, Program Files copy and all PostgreSQL data. It does not delete data or restore any previous configuration. Inspect these paths before manual cleanup.

**Verification status (owner Windows machine, 2026-11-28):**
- **Passed:** initial service installation and startup under the virtual service identity (previously recorded); controlled binary-swap rollback with an injected readiness failure; migration of the dedicated `dr_host_poc` database from version 10 through version 69, followed by a read-only check confirming all required dual-calendar columns exist; normal binary upgrade completed with `HOST_SERVICE_UPGRADED_AND_READY`, including the private Node CSPRNG preflight and pinned HTTPS/PostgreSQL readiness check. The upgrade retained the DPAPI config, TLS identity/trust, logs and PostgreSQL data; the upgrade script ran no migrations.
- **Passed (additional owner test):** an unexpected forced exit of the Node Host child was detected by the service wrapper; Windows SCM restarted the wrapper under the configured virtual service identity, a new Host child was spawned under the same identity, and the recovered instance passed the pinned HTTPS readiness check (`HOST_SCM_CRASH_RECOVERY_TEST_PASSED`). The first manual health-check invocation used the interactive user's default trust path and failed to locate it; the test was rerun with the existing ProgramData trust bundle path explicitly supplied and passed.
- **Still open:** logoff/reboot recovery and validation of effective access (not just ACL listings) for service, TLS and ProgramData paths. The current PostgreSQL POC dependency runs in Docker Desktop's `docker-desktop` WSL 2 backend; the owner observed `com.docker.service` as stopped/manual, which is consistent with the WSL 2 backend and does **not** by itself prove the database engine has stopped. Logoff acceptance is deferred until PostgreSQL availability is independent of the interactive Docker Desktop session (or its continuity is separately proven). Do not treat Docker Desktop's privileged helper service as the PostgreSQL engine. Full Windows service-lifecycle acceptance therefore remains open. Keep all listeners loopback-only.

## Production boundary

This remains a disposable POC. The self-signed HTTPS certificate and the guarded LAN service option are suitable only for isolated synthetic-data tests, not live clinic use. Clean-machine Windows service lifecycle, certificate renewal/rotation, secure trust distribution and revocation, production Electron Client wiring, authorization parity for all business workflows, synthetic SQLite migration/reconciliation, performance tests and the three supported deployment profiles remain open.
