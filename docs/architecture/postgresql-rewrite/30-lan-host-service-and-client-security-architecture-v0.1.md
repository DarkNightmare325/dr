# 30 — LAN Host Service and Client Security Architecture v0.1

## Status and source evidence

This is the proposed target deployment/security architecture derived from the audited source baseline:
- App branch: feature/treatment-picker-per-user-permissions-currentbase-20261125
- App commit: 6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50
- Current desktop entry point: electron/main.cjs
- Current preload bridge: electron/preload.cjs
- Current authentication service: electron/auth-service.cjs
- Current storage: electron/sqlite-store.cjs
- Current installer: electron-builder NSIS Windows x64

It does not introduce or enable a Host service in the current app. No product code, installer, firewall, Windows service, PostgreSQL database or clinic data has been changed.

## 1. Verified current deployment boundary

### 1.1 What actually runs today

- The app has one Electron main process and one top-level BrowserWindow. Electron requests a single-instance lock.
- main.cjs opens clinic.sqlite under Electron app.getPath('userData'); this means the database path is tied to the interactive Windows user's profile.
- Device state, encrypted SQLite key, recovery envelope and automatic backups are also stored in the same userData area (with some protected state mirrored under HKCU).
- ClinicAuthService keeps live sessions in an in-memory Map keyed by Electron webContents.id. There is no persistent LAN session service.
- Main-process IPC checks the one trusted top-level BrowserWindow; preload exposes named IPC methods to the renderer.
- The generic clinic-storage:get / set / set-many / replace-all interfaces are local Electron IPC operations, not network-safe business commands.
- before-quit closes the SQLite store. When all windows close on Windows, the Electron app exits.
- app.whenReady initializes device security, license, SQLite and authentication, then creates the UI window.
- package.json declares Express, but the audited runtime has no Express server listener or createServer/listen path. No independent Host API or Windows Host service exists in the source tree.
- The current installer is one NSIS desktop-app installer. It does not install or supervise PostgreSQL and does not deploy a DR Host Windows service.

### 1.2 Consequences

1. Two PCs installing the current desktop application would create two separate userData folders and two independent SQLite clinic stores. They would not be connected to one shared clinic.
2. Changing a storage path to a network share is not an acceptable LAN architecture. It does not provide server-side authentication, safe multi-client transaction ownership, device enrollment or a concurrency boundary.
3. Opening the PostgreSQL port to the LAN and letting desktop clients connect directly would expose database credentials and bypass the Host command/permission model.
4. Reusing the current main-process session Map or webContents.id as the LAN identity model cannot work across separate machines or process restarts.
5. The existing local backup timer is attached to the Electron app lifecycle. It is not a reliable service that continues after the last window closes.
6. Existing DPAPI device binding is a local installation security mechanism, not a complete multi-device enrollment/revocation protocol.

The target must add a separate Host service. It is not achieved by merely adding PostgreSQL or enabling a network port.

## 2. Recommended installation topology

One clinic has one authoritative Host PC and one PostgreSQL database. The Host PC may also run a normal Electron client.

| Component | Host PC | Other clinic PCs |
|---|---|---|
| PostgreSQL Windows service | Yes | No |
| DR Host Windows service/API | Yes | No |
| DR Electron client UI | Yes, connects to its own Host API over loopback HTTPS | Yes, connects to Host API over LAN HTTPS |
| PostgreSQL credentials | Host service only | Never installed or transmitted |
| Clinic database/files | Host protected data directory | No authoritative database copy |
| Device identity/certificate | Host service identity + local UI client device identity | Per-client device identity |
| Backup/restore authority | Host service | Requests through Host command only; no direct file/database edits |

The product has two installer roles:
- **Host installer:** installs PostgreSQL as a Windows service, prepares its protected data directory and least-privilege database roles, installs DR Host service, configures TLS/firewall, runs approved schema migrations and installs the Electron client for the Host PC.
- **Client installer:** installs only the Electron UI, preload/client API adapter, branding/assets and device-enrollment logic. It has no PostgreSQL driver credentials, database files, SQLite fallback or production schema migrator.

The Host PC's visible desktop app must use exactly the same HTTPS API and command handlers as every other client. Do not leave a privileged local IPC-to-database path that bypasses Host authorization.

## 3. DR Host Windows service

### 3.1 Process boundary

Create a separate, non-interactive Host service process. It must:
- start independently of any logged-in Windows desktop user;
- stay running when the Electron UI exits or a user logs out;
- recover automatically from service/process failure under Windows Service Control Manager;
- supervise database readiness, service health, disk space, backup age and schema/catalogue versions;
- own the only production database connection pool and the only PostgreSQL credentials;
- execute all business queries/commands and all business authorization checks;
- own session, device, clinic identity, licensing, audit and idempotency records;
- perform scheduled backups and maintenance even when all client windows are closed.

Do not implement the Host as Electron main.cjs or as a hidden BrowserWindow. Electron is a user-session UI runtime. Do not use Task Scheduler as the main service lifecycle.

### 3.2 Runtime/packaging direction

Recommended first implementation direction:
- Keep the shared business/domain and validation layer in TypeScript/JavaScript where this supports reuse.
- Package a dedicated Node.js Host runtime with a pinned bundled Node version; do not depend on Node being installed globally on the clinic PC.
- Run it as a real Windows Service using a reviewed Windows service wrapper (for example WinSW) or a small native service supervisor. Package and sign the wrapper/runtime/config together.
- Use a separate Host entry point and process; do not start it as a side effect of launching the Electron UI.
- Add a health/readiness endpoint and structured rotating service logs.

The current Express dependency is only a declared package in the audited app. It is not evidence of a working API. It may be reused for the initial HTTPS Host API, but every route must be newly designed as a typed business command/query; never expose a generic storage collection endpoint.

A native .NET Windows Worker Service is a possible alternative, but it would introduce a second server-language implementation and a separate domain-validation stack. The first technical spike should compare reliability, service supervision, signing, patching and operational diagnostics before choosing the wrapper/runtime details. Do not split business rules between Node and .NET.

### 3.3 Windows service identity and filesystem access

- Run DR Host under a dedicated least-privilege virtual service identity/service SID such as NT SERVICE\DRClinicHost, not an interactive clinic-user account and not LocalSystem unless a proven Windows capability requires it.
- Deny interactive logon to the service identity.
- Put authoritative data/configuration in a protected ProgramData directory scoped to the clinic instance, not under a logged-in user's AppData.
- Give only the service identity access to the database credential, protected Host private key, backup staging and clinic data directories.
- Keep program binaries read-only for the service account; upgrades are performed by the signed installer/updater with elevated permission.
- Enable Windows volume encryption (for example BitLocker) for the Host data volume where supported. Separately encrypt exported backups; NTFS ACLs alone are not backup encryption.
- Service logs must not contain passwords, tokens, full national IDs, DB credentials, recovery codes or full medical notes.

The database directory, runtime configuration, backup directory and service secrets need separate ACLs. Do not grant all authenticated Windows users read access to the Host data directory.

## 4. PostgreSQL service boundary

### 4.1 Database listener and credentials

- PostgreSQL runs as a separate Windows service on the Host PC.
- Bind PostgreSQL only to Host loopback addresses (127.0.0.1 and, if enabled, ::1). Do not bind 0.0.0.0 or a LAN interface.
- Firewall must block inbound LAN access to the PostgreSQL port. Only the local DR Host service connects.
- The DR Host service uses a dedicated non-superuser runtime role with only the required DML/sequence/function privileges. It must not have database superuser, role-creation or schema-DDL rights.
- Schema migrations use a separate privileged migration identity, used only by the installer/Host upgrade flow and not retained in the normal runtime process.
- Protect DB credentials using Windows DPAPI/service-account protected storage or another OS-protected secret store; never put them in renderer code, client app configuration, command-line arguments or plaintext files.
- All connections use a local-only transport. PostgreSQL loopback credentials do not become client credentials.
- Define connection-pool limits, statement/transaction timeouts, idle connection cleanup and graceful shutdown.

### 4.2 Database startup and readiness

DR Host readiness is false unless:
1. PostgreSQL is running and accepts authenticated loopback connection;
2. expected clinic identity is present and matches the configured Host instance;
3. schema migration history is valid and supported by this Host version;
4. permission catalogue/schema versions are compatible;
5. critical indexes/constraints exist;
6. a writable test transaction can complete and roll back.

If PostgreSQL is missing, corrupt, unmounted, at an unsupported schema version or reports an unexpected clinic identity, the Host must stop accepting clinic commands. It must not initialize an empty replacement clinic or create a new database as a fallback.

The service startup path must distinguish:
- first-ever licensed Host provisioning, which is a deliberate Manager-owned setup flow;
- existing clinic whose database is temporarily unavailable;
- broken/missing existing database;
- schema upgrade required/failed;
- restore/recovery in progress.

Only the first case may create a new clinic identity/database. Other cases fail closed and preserve existing files.

## 5. LAN API and Electron client boundary

### 5.1 API

- Expose a versioned HTTPS API from DR Host (initial version may be /api/v1).
- Bind only to the configured clinic LAN interface(s) plus loopback for the Host PC client. Do not expose the service to public networks.
- The Host certificate must be trusted/pinned by enrolled clients; clients must reject unexpected certificates and certificate changes without an explicit trusted rotation flow.
- Use TLS 1.2 or later; prefer current TLS defaults supported by the pinned Node/OpenSSL runtime.
- Firewall rule permits the Host API port only on Windows Private profile and intended clinic network. Restrict the subnet where practical; IP restrictions are defense-in-depth, not device authentication.
- Discovery (mDNS, broadcast or manually configured Host address) only locates the Host. It does not authenticate a Host or client.
- Do not publish patient data, schema details or exception stacks from an unauthenticated health endpoint. A minimal readiness response may be exposed.

### 5.2 Device enrollment

Device trust and user authentication are separate checks.

Recommended enrollment:
1. Manager opens “Add clinic computer” on the trusted Host UI.
2. Host issues a cryptographically random, one-time enrollment challenge with short expiry, bound to this clinic identity and intended device.
3. New client generates a device key pair locally. The private key is protected by Windows DPAPI/certificate store and is never sent to Host.
4. Manager approves the enrollment using the one-time challenge/QR/code and sees a device name/fingerprint.
5. Host stores device ID, clinic ID, public key/certificate fingerprint, enrollment actor/time, status and certificate expiry.
6. All subsequent requests prove the enrolled device identity (prefer mutual TLS with per-device certificate; an equivalent reviewed challenge-signature protocol is acceptable only with nonce/replay protection).
7. Manager can revoke a device immediately. Revocation blocks new requests and invalidates that device's sessions.

Do not trust a client based solely on IP address, hostname, MAC address, Windows username, or a copy of the Host's local DPAPI database key. Never distribute the PostgreSQL password or Host private key to a client.

Device certificate renewal/rotation must be an explicit authenticated flow. A lost client device can be revoked without changing patient data or moving the database. Reinstalling a client must not silently re-enroll it.

### 5.3 Client process and IPC

Keep Electron's security posture:
- contextIsolation true;
- nodeIntegration false;
- sandbox true;
- webSecurity true;
- only the intended top-level renderer may call privileged preload methods.

But replace generic collection get/set/set-many/replace-all IPC with typed operations:
- renderer invokes an explicitly named UI operation through preload;
- Electron main validates renderer origin and input schema, keeps the device credential/session material out of renderer/localStorage, and calls Host API over HTTPS;
- Host authenticates client device and user session, checks the one canonical permission, validates data/scope, and executes the PostgreSQL transaction;
- renderer receives a typed committed result or typed failure.

The renderer must never:
- connect directly to PostgreSQL;
- receive DB usernames/passwords, Host certificate private keys or raw filesystem paths;
- submit trusted actor/creator ID, role, permissions, clinic ID, audit timestamp, balance or human sequence number as authority;
- invoke raw SQL or generic collection replacement.

The same API client adapter is used for the Host PC UI (loopback HTTPS) and remote PCs (LAN HTTPS). No local database shortcut.

### 5.4 User authentication and sessions

- User accounts/password hashes are stored in PostgreSQL and verified only by Host.
- A successful login requires both an enrolled, non-revoked device and a valid active user account.
- Host issues high-entropy opaque session/refresh tokens; store token hashes, never raw bearer tokens, in user_sessions.
- Bind sessions to clinic ID, user ID and device ID; store created/last-seen/expiry/revocation and authentication-strength state.
- Keep client access tokens in Electron main-process memory, not renderer localStorage/sessionStorage. On restart, require a secure refresh/re-authentication policy rather than trusting a stale cached session.
- Permission changes take effect for commands accepted after the grant transaction commits. Host reads effective per-account grants from authoritative DB state; do not trust a permission array sent by the client or copied into a long-lived JWT.
- Password reset, account deactivation, device revoke and logout revoke affected sessions transactionally.
- Login throttling/lockout must be enforced by Host across all devices, not only a per-webContents in-memory counter.
- Do not store a raw password or a reusable password-derived token at the client.
- User session multiplicity (one account on several PCs concurrently vs one active device at a time) remains an owner decision in document 25.

## 6. One command/query path

Every business request follows one pipeline:

1. API receives versioned command/query ID and typed payload.
2. Resolve clinic, enrolled device, session, active user and trusted actor from Host state.
3. Check the exact canonical permission once. Fixed Manager-only/security boundaries are enforced centrally.
4. Resolve explicit account resource scope and non-overridable domain invariants (including Mode D Reception exclusion).
5. Validate all data and concurrency preconditions before first write.
6. Begin one PostgreSQL transaction; lock relevant rows/allocate numbers safely.
7. Write the business record(s), ledger or stock movement, derived projections, audit event and idempotency result.
8. Commit.
9. Return a typed response with command ID, transaction/idempotency reference and committed result.

No endpoint like GET /storage/:key, PUT /storage/:key, POST /storage/set-many or replace-all should exist in the production Host API. Existing generic SQLite storage IPC is a migration-era local adapter, not the target service contract.

Every mutation carries:
- clinic ID resolved by Host;
- command ID from the fixed registry;
- idempotency key generated by client for retry safety;
- request correlation ID;
- expected entity version where optimistic conflict detection is appropriate.

The Host owns actor, created_by, human numbering, current balance, claim caps, tariff selection validity, stock balances, permission grants and audit time.

## 7. Network availability and offline behavior

- The clinic workflow must not require Internet access. The Host PC and clients work on the clinic LAN; PostgreSQL and DR Host operate locally on the Host PC.
- The Host PC UI connects to 127.0.0.1 through the same HTTPS API, so it may keep operating even if its LAN cable/Wi-Fi is disconnected, provided local services remain healthy.
- Other clients require a reachable Host API and valid device/user session.
- When Host/network is unavailable, clients show an explicit “Clinic Host unavailable” state, preserve unsaved form input in safe memory where possible, and do not report a successful write.
- No local SQLite fallback database, local write queue, or automatic replay after reconnect.
- Do not create a new clinic identity/database because a client cannot contact the Host.
- A read-only cached snapshot is not part of v1 unless the owner explicitly approves it. If later added, every screen must display last-sync time and stale/offline status, and it must never accept business writes.

This is LAN availability, not cloud dependency. A clinic without Internet can still work while its Host and private LAN are healthy.

## 8. Backup, restore and Host replacement

### 8.1 Scheduled backups

The current Electron app creates encrypted local copies of clinic.sqlite and its protected key with seven-day retention. Its manifest explicitly scopes these copies to the same Windows user. The timer runs in Electron's app lifecycle, so it is not a reliable independent Windows service backup when the desktop app is closed.

Target:
- DR Host service owns scheduled backup independently of all UI clients.
- Preserve daily backup and seven-day local retention as the current clinic baseline.
- Backup is a consistent PostgreSQL snapshot/dump plus all referenced attachments/assets and the necessary clinic identity/schema/permission/calendar metadata.
- Manifest includes clinic ID, schema version, permission catalogue version, Host/app version, backup UTC timestamp, Jalali business date, object sizes and cryptographic hashes.
- Encrypt portable backups with a clinic-controlled recovery key/envelope independent of the current Windows interactive user's DPAPI.
- Verify integrity/decryptability of a staged backup before reporting success.
- Keep backup encryption key recovery separate from DB runtime password and Host TLS private key.
- Audit manual backup, failure, verification, export and restore.

A second encrypted copy to an external disk or off-site target is strongly recommended but remains an owner decision. Seven daily local copies on the same physical Host do not protect against Host disk failure, theft, fire or ransomware.

### 8.2 Safe restore

Only a Manager-approved Host operation can restore:
1. authenticate Manager and verify independent recovery/device proof;
2. verify package manifest, clinic ID, hashes, encryption/recovery envelope, supported schema and attachments;
3. create and verify a pre-restore backup of the currently active database and attachment set;
4. restore into an isolated staging database/directory, never into the live DB in-place;
5. run DB integrity, schema, catalogue, clinic identity, counts and financial/claim/payroll/stock reconciliation;
6. enter maintenance mode and stop new commands;
7. switch Host connection to the validated restored dataset using a reversible cutover;
8. verify service health and login before acknowledging success;
9. retain the old database snapshot until the owner-approved rollback window passes.

On any failure, return to the unchanged pre-restore dataset. No client import can clear a live database. Do not expose a “restore success” toast until the Host confirms cutover and post-restore checks.

### 8.3 Host replacement

Replacing the physical Host is a separate transfer/recovery workflow:
- restore the portable clinic package to a new Host;
- verify stable clinic ID and recovery envelope;
- revoke old Host/client trust when appropriate;
- issue new Host TLS identity and re-enroll/renew clients;
- rotate DB and service secrets;
- perform a reconciliation and Manager sign-off.

Host device identity, clinic identity and client device identities are distinct. Replacing a Host must not silently create a new clinic or sever historical patient data.

## 9. Licensing and device count

The current OfflineLicenseService and device-security fingerprint are local installation/device mechanisms. The new architecture needs one authoritative Host license state:
- Host service verifies the clinic's offline/online license against the Host identity and stable clinic ID.
- Client devices authenticate/enroll against that Host; they do not each create an independent clinic license or data store.
- If licensing limits the number of devices/users, Host enforces the purchased limit at enrollment/session admission, not via client-side checks.
- Host migration uses a controlled license-transfer process so hardware replacement cannot strand the clinic data.

Open business choice: whether the product license is limited by one Host only, by named/simultaneous client devices, by users, or by a hybrid. Do not bind the clinic database encryption key solely to the old Host hardware fingerprint.

## 10. Versioning, upgrades and failure modes

Track separate versions:
- client app build/version;
- Host API contract version;
- PostgreSQL schema version;
- permission catalogue/schema version;
- migration version;
- backup format/version;
- Host/device certificate version;
- Jalali calendar algorithm and holiday dataset version.

Upgrade rules:
1. Back up and verify the Host dataset before schema changes.
2. Acquire one exclusive Host migration lock.
3. Run ordered, transactional/expand-contract migrations with a recorded version.
4. Do not let ordinary clients execute schema migrations.
5. Host advertises compatible client API range; unsupported clients are blocked from writes and offered a signed update.
6. New clients do not silently talk to old Hosts with incompatible permission semantics.
7. If migration fails, Host remains unavailable for writes and preserves the previous usable database/schema path.

Typed failures distinguish authentication, device trust/revocation, permission denial, validation, scope, business-rule conflict, host unavailable, incompatible version, database unavailable, transaction rollback and backup/restore errors.

## 11. Deployment and operational acceptance tests

Before sale of the LAN release, test all of the following on a clean Windows 11 Host and at least two clients:

- Host service starts after reboot before any clinic user logs in.
- Logging out/closing every Electron window does not stop Host or scheduled backups.
- PostgreSQL listens only on loopback; port scan from another clinic PC cannot reach database port.
- Only the Host API port is reachable from the intended private LAN; no public profile rule exists.
- Host UI and remote UI use the exact same API command/authorization path.
- Client install contains no database credentials, authoritative DB file or production SQLite fallback.
- Device enrollment requires single-use short-lived Manager-approved challenge; IP-only spoofing is rejected.
- Revoking one device blocks it immediately without affecting other trusted devices or data.
- User login on an untrusted device fails even if username/password are correct.
- Permission revocation affects next accepted command on every device.
- Concurrent operations from two Reception clients preserve unique IDs/numbers, balances, appointments, claim caps and stock quantities.
- Disconnect LAN mid-command yields definitive committed result or typed failure; retry with same idempotency key never duplicates a record.
- No Internet access does not interrupt Host/LAN workflow.
- Stop PostgreSQL/Host during operation: clients show Host unavailable, no fallback database, no empty/new clinic.
- Reboot or crash Host during a transaction: database recovery completes, no partial business state or false success.
- Daily backup runs with all desktop windows closed, retains seven days, and includes attachments/manifest/key recovery.
- Restore wrong clinic ID, invalid hash, invalid key, unsupported schema and incomplete archive all fail without touching active clinic.
- Host migration/restore and certificate rotation preserve clinic identity and verify client trust.
- Host upgrade with old client and client upgrade with old Host are covered by compatibility tests.
- Logs contain no sensitive patient/authentication data.

## 12. Owner choices and implementation spikes still open

From document 25 plus deployment review:
- R-07: are patient/doctor/payroll/insurance/financial data scopes independently adjustable per account?
- A-01: existing clinic Host PC vs dedicated/server-grade PC.
- A-02: simultaneous multi-PC sessions for the same user, per-device revocation and enrollment approval process.
- A-03: cached read-only data during Host outage; default v1 is no cached access/no offline writes.
- A-04: external/off-site encrypted copy, maximum data loss (RPO), recovery time (RTO), standby Host.
- Licensing: device limit and Host replacement transfer policy.
- Choose Windows service wrapper/runtime with a proof of service recovery, signed deployment, logging and upgrade rollback.
- Validate mTLS/private-key storage on supported Windows 11 versions.
- Decide Host API port/subnet configuration and host discovery UX.

## 13. Explicit non-scope

No Windows service, PostgreSQL server/database, firewall rule, API listener, client enrollment, code, installer, device registry, account grant or clinic data was changed. This is an architecture specification only.
