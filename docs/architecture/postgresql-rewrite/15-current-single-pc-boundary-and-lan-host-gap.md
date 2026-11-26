# 15 — Current Single-PC Electron Boundary and PostgreSQL/LAN Host Gap

## Scope and audited revision

Source branch: feature/treatment-picker-per-user-permissions-currentbase-20261125  
Source commit: 6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50

This is an architecture/source audit only. No app code, package, database, or configuration was changed.

## 1. The audited product is a local single-computer application

The current README explicitly says:
- operational data is stored in an encrypted SQLite database on the local Windows computer;
- the encryption key is protected through Electron safeStorage/Windows DPAPI and associated with that Windows user/device context;
- moving the SQLite file alone to another computer is not a supported data-transfer method;
- simultaneous multi-computer synchronization is not implemented.

The current package is version 1.0.18. It includes Electron, better-sqlite3-multiple-ciphers, React/Vite, and Express as a package dependency. The inspected Electron Main file does not create an Express app, HTTP server, TCP listener, or LAN API: no server creation/listen path was found there. The current data bridge is Electron IPC through preload.

The main process creates one trusted BrowserWindow. Its sender checks require the request to originate from that window's top-level frame and the expected local renderer URL. This is a desktop-process trust boundary, not a network-client authentication mechanism.

## 2. Database and key are local to one Windows user profile

Main currently resolves:
- clinic.sqlite;
- clinic-db-key.enc;
- legacy encrypted snapshot and migration markers;
- recovery envelope and pending recovery files;
- automatic backup directory;

under Electron app.getPath('userData').

The main process opens SQLite directly through better-sqlite3-multiple-ciphers. The inspected package manifest does not include a PostgreSQL driver or an ORM/migration framework for PostgreSQL. Changing the current SQLite connection to PostgreSQL would therefore require a new data-access/service layer, not just a connection string.

The database key is protected using Electron safeStorage. That is an appropriate local-device design but is not a multi-client authentication/key-distribution architecture. LAN clients must never receive the PostgreSQL credentials or encryption key.

## 3. Authentication sessions are local Electron sessions

ClinicAuthService stores sessions in a process-local map keyed by Electron webContents ID. Main IPC handlers use that local sender ID to identify the user. requireSession reloads the user from the authoritative local user collection, checks account/staff validity, and refreshes permissions for later requests.

This is useful for one trusted local renderer. A remote computer has no webContents ID in the host process, so it cannot reuse this session model. The PostgreSQL release needs a separate Host authentication/session service:
- username/password verification at the Host;
- opaque high-entropy session/token identifiers;
- expiry, logout, password-reset revocation, account-disable revocation;
- per-request server-side actor resolution;
- session/device enrollment and optional concurrent-session policy;
- rate limits and audit events for login attempts;
- no trust in a role or permission array sent by a client.

The user identity, staff link, active status, and current permissions must be read and enforced by the Host.

## 4. Generic storage IPC is not suitable as a LAN API

Current preload exposes a large bridge of individual IPC queries plus a generic set-many persistence call. Each call is authorized using the local Electron sender and current process session. The client and Main process share the renderer's current workflow assumptions.

For the LAN architecture, do not simply expose the generic set-many payload over HTTP. A remote client could submit arbitrary collection snapshots and attempt to combine unrelated updates. The new Host must expose named domain commands and read/query endpoints with explicit data scopes.

Every mutation command should define:
- authenticated actor;
- exact permission contract;
- resource scope;
- business validation;
- idempotency key;
- concurrency/locking rule;
- database rows and projections touched;
- audit record;
- atomic commit/rollback;
- typed result returned after commit.

Read endpoints should similarly define their allowed filters, data scopes, pagination, and response redaction.

## 5. Target topology for the PostgreSQL/LAN product

The intended release architecture should be:

- One clinic host PC: PostgreSQL service + DR Host API/service + optional local desktop client.
- Reception/doctor/other PCs: DR client application only.
- Client → authenticated encrypted LAN connection → Host API → domain command services → PostgreSQL.
- Host API is the only service that has PostgreSQL credentials.
- PostgreSQL listens on loopback on the host and is not exposed to the LAN.
- Host API binds only to the intended clinic LAN interface/firewall profile, with TLS and authenticated enrollment.

The host service should run independently of whether the host PC's desktop user is logged in. A Windows service or equivalent supervised process is more reliable than making the shared database depend on one user's Electron window being open.

No client should silently create a new local clinic database if the host is unavailable. Discovery failure, clinic-ID mismatch, invalid certificate, or expired enrollment should produce a clear connection/trust error and preserve the selected clinic identity.

## 6. Identity, discovery, and device trust

The clinic must have a stable clinic_instance_id independent of IP address, hostname, PostgreSQL database name, or Windows user profile.

Initial client enrollment should bind:
- clinic_instance_id;
- host service identity/certificate;
- enrolled client/device identity;
- clinic endpoint/discovery data;
- enrollment status and revocation state.

Discovery can use a configured address, QR/enrollment code, or LAN discovery protocol, but discovery is not authentication. A client must verify that the discovered Host is the clinic it was enrolled with. An unknown Host must not be accepted merely because it answers on a network port.

The installer must distinguish:
- Host installation (initializes/owns the PostgreSQL database and host identity);
- Client installation (does not initialize a database or contain database credentials);
- upgrade installation (migrates the existing clinic database safely without injecting sample or default clinic records).

## 7. Availability, concurrency, and operational boundaries

The host PC is the shared-data availability point. If it is shut down, asleep, disconnected, or its Host service/PostgreSQL fails, remote clients cannot work against the shared clinic data. The product therefore needs:
- clear online/offline host status;
- safe reconnect and in-flight request cancellation behavior;
- no offline local write queue unless a separately designed conflict-resolution protocol is approved;
- health checks for PostgreSQL, Host service, disk space, backup age, and migration state;
- administrator diagnostics that do not expose patient data unnecessarily;
- tested backup/restore and a documented host replacement procedure.

PostgreSQL concurrency is shared across all users. Every critical operation must rely on database constraints and transaction-level logic, not on the state currently displayed by one renderer. Examples include patient national-ID uniqueness, next file/receipt/plan numbers, stock availability, appointment conflicts, payment outstanding balance, referral cap remaining, and insurance receipt limits.

## 8. Permissions and sessions across LAN clients

The new authorization catalogue from D-014 must be enforced only at the Host/domain boundary. The client may retrieve a capability projection to hide or disable controls, but it is not authoritative.

The Host should load the user's current account status, permissions, resource scope, and session/device state for every command or from a carefully versioned short-lived cache. A permission change should affect subsequent commands after its commit. The agreed in-flight rule should be implemented consistently: commands accepted under a valid authorization snapshot may complete; later commands must use the updated grants. Emergency session revocation may cancel long-running work if explicitly designed.

The Host API must never accept client-supplied createdBy, role, permission IDs, financial balances, or other authoritative audit/ledger facts without deriving or validating them from the authenticated actor and database state.

## 9. Open architecture questions for the final review

- Which Windows account/service identity owns and operates PostgreSQL/Host files, and who may administer the host PC?
- Should local desktop login on the host PC use exactly the same Host API/session flow as remote clients? Recommended: yes, so there is one authorization path.
- What client enrollment mechanism is simplest and safe for the clinic's network?
- Is a client allowed one active session per account, or may an account log in at several PCs simultaneously?
- How should forced logout/password reset behave for remote sessions and in-flight commands?
- What are the recovery objectives (maximum acceptable data loss and restoration time), and should any standby host be supported?
- Which backup copies are retained on the host and which are copied to independent/off-device storage?

These are architecture questions for the final requirements review; no new hardware assumption is introduced here.

## Explicit non-scope

No Express server, PostgreSQL service, Host API, network listener, client enrollment, PostgreSQL connection, or LAN functionality was implemented in this report.
