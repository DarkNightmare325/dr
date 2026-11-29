# 38 — PostgreSQL Host POC Foundation Execution Log v0.1

## 1. Scope

This log records the first implementation increment on `implementation/postgresql-host-poc-20261127`. It is a disposable technical POC. It is not production clinic software, not a clinic database migration, and not permission to change the existing Electron/SQLite installation.

## 2. Source and commit

- Repository: `DarkNightmare325/dr`
- Implementation branch: `implementation/postgresql-host-poc-20261127`
- Audited source baseline inherited from: `6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50` (`1.0.18`)
- POC foundation commit: `ac55abc47d84b21003b68e81bf6650cc2f13aa95`
- Parent analysis commit: `f821aaaff404a877082a8e418e3124d2c68ba1db`

The commit adds 18 files under `host/` plus one GitHub Actions workflow. It does not modify application files, Electron storage code, package manifests at the repository root, SQLite databases, or release artifacts.

## 3. Implemented in this increment

- Separate Node.js Host project pinned to Node 26.13.1 LTS and exact `pg@8.23.1`.
- PostgreSQL connection pool with explicit timeouts, loopback-only database target and disabled TLS only for this local-only disposable POC.
- HTTP health server exposing only `/health/live` and `/health/ready`; rejects LAN/wildcard bind configuration.
- Graceful shutdown and non-sensitive operational diagnostics.
- Explicit checksum-protected, ordered, transactional SQL migration runner with one checked-out client, advisory transaction lock, contiguous version checks and refusal to rewrite applied migrations.
- Disposable-only role provisioning with distinct non-superuser migrator and runtime roles; destructive or migration commands require explicit confirmation and a database name ending `_poc` or `_test`.
- Initial relational foundation schema for clinic identity, users, permission catalogue/grants, business-number counters, audit, idempotency and a concurrency-safe last-active-Manager guard.
- Unit tests and a real PostgreSQL 18.7 GitHub Actions integration workflow.

No insurers, tariffs, appointments, patients or clinical records are seeded.

## 4. Local validation evidence

Environment used: Node.js `v22.16.0` in the isolated tool container. This is below the pinned CI target, so these results are fast syntax/unit checks only.

- `npm run check`: PASS.
- `npm test`: 21 tests total; 20 passed, 0 failed, 1 skipped.
- The single skipped test is the real PostgreSQL integration suite. No PostgreSQL server, Docker runtime or installed `pg` package was available locally.
- Dependency lockfile could not be generated locally because npm registry access timed out. It is not committed; CI is configured to generate and publish a temporary lockfile for review.

## 5. GitHub Actions attempt

- Workflow run: [45905252064](https://github.com/DarkNightmare325/dr/actions/runs/45905252064)
- Commit: `ac55abc47d84b21003b68e81bf6650cc2f13aa95`
- Outcome observed: `failure`.
- Job metadata reported `runner_id = 0`, an empty runner name, and no executed steps. The workflow logs endpoint did not provide a retrievable job log.
- Therefore this attempt failed before a runner executed the workflow. It is not evidence of a failed Node test, failed SQL migration, or failed PostgreSQL integration check. Do not mark PostgreSQL integration as passed or failed from this run.
- To avoid unnecessary Actions usage, do not repeatedly rerun the job until runner provisioning/Actions availability is understood.

## 6. Current POC status

**Foundation source is committed; PostgreSQL execution is NOT VERIFIED.**

The following remain open before POC-1 can be marked verified:

1. Successful pinned dependency installation and lockfile review.
2. Real PostgreSQL 18.7 execution of role provisioning and migration.
3. Integration assertions for manager concurrency, append-only audit, idempotency uniqueness, concurrent number allocation, migration rollback and runtime least privilege.
4. Clean Windows 11 PostgreSQL/Host lifecycle proof.

POC-2 (device enrollment, authentication, session revocation, Host authorization boundary and TLS) has not started. No LAN listener or business API exists in this increment.

## 7. Safety statement

The only modified ref is the dedicated POC implementation branch and documentation branch. The default branch, current clinic application branch, encrypted SQLite v26 files, clinic records, installed software and installer were not modified. No production migration or cutover was run.


## 8. Windows local execution update — 2026-11-27

The following results were supplied from the owner's isolated local POC worktree on Windows PowerShell. These results supersede the earlier "PostgreSQL execution is NOT VERIFIED" status above for the checks explicitly listed here.

### 8.1 Environment observed

- Node.js: `v26.13.1`
- npm: `11.20.0`
- Docker client/server: `29.7.2`
- Docker Compose: `5.4.0`
- PostgreSQL image: `postgres:18.7`
- PostgreSQL server reported: `18.7 (Debian 18.7-1.pgdg13+5)`
- Container: `dr-host-poc-postgres18`; observed state: `running / healthy`
- PostgreSQL port is published only as `127.0.0.1:5432`.
- Persistent Docker named volume: `dr-host-poc-pg18-data`, mounted at `/var/lib/postgresql` for the PostgreSQL 18 image layout.

### 8.2 Verified commands and results

| Check | Result | Evidence |
|---|---|---|
| `npm install --ignore-scripts --no-audit --no-fund` | PASS | 14 packages added |
| `npm run check` | PASS | All listed Node source files passed `node --check` |
| `npm test` after syntax correction | PASS | 21 tests: 20 passed, 0 failed, 1 expected PostgreSQL integration skip |
| `npm ci --ignore-scripts --no-audit --no-fund` | PASS | 14 packages installed from the local lockfile |
| `npm run provision:poc` on `dr_host_poc` | PASS | Separate migrator/runtime roles and `dr_meta` schema prepared |
| `npm run migrate` on `dr_host_poc` | PASS | Applied `0001_host_foundation.sql` |
| `npm run provision:poc` on `dr_host_integration_poc` | PASS | Separate migrator/runtime roles prepared for the fresh integration DB |
| `npm run test:postgres` on `dr_host_integration_poc` | PASS | 1 integration test passed, 0 failed, 0 skipped |

The PostgreSQL integration test exercised:
- migration application and repeat-run behavior;
- empty initial domain tables;
- last-active-Manager guard, including two competing transactions;
- permission grant foreign keys;
- append-only audit enforcement;
- idempotency uniqueness;
- concurrent business-number allocation;
- failed migration rollback and absence of its partial table/history row;
- runtime-role connection/readiness and denial of DDL and business-table reads.

### 8.3 Corrections discovered by real execution

1. Commit `c87ce6dfe39b5b57ef9cb4991adad63dfd8f8b32` repaired invalid escaping in `host/test/provision.test.mjs`. The rerun changed the unit suite from 17 pass / 1 fail / 1 skip to 20 pass / 0 fail / 1 skip.
2. The first real migration attempt exposed a redundant `CREATE SCHEMA IF NOT EXISTS dr` inside migration 0001. The schema had already been created and assigned to the migrator during provisioning; the redundant statement required database CREATE permission that the migrator intentionally did not have. Commit `8d7f6f4fe730047726ebcd0b36f7300d034c91e6` removed that statement. The migration then applied successfully without granting the migrator unnecessary database CREATE privilege.
3. The first integration attempt correctly failed because it was run against `dr_host_poc`, where migration 0001 had already been applied. A separate empty database `dr_host_integration_poc` was provisioned and used for the successful integration run. The original POC database was not dropped or reset.

### 8.4 Lockfile and local-only secrets

- A local `host/package-lock.json` was generated (5,872 bytes) and `npm ci` succeeded against it.
- The lockfile has not yet been committed to the implementation branch and must be reviewed/committed before dependency reproducibility is marked complete.
- Local `.env`, administrator password and generated migrator/runtime passwords remain local and must never be committed or pasted into issue logs.
- The successful commands used disposable synthetic databases only. No clinic SQLite database, clinic data, production installer or production branch was accessed.

### 8.5 Updated POC gate status

**Verified for the current disposable environment:** Node/npm dependency installation, syntax checks, the 20-test unit suite, PostgreSQL 18.7 provisioning, migration 0001, and the real PostgreSQL integration test.

**Still not verified:** committed lockfile, clean-machine PostgreSQL installation, Windows service supervision/restart after logout, HTTPS, LAN listener, device enrollment/revocation, user login/session lifecycle, typed business API, Electron Client integration, backup/restore, three-profile installation and live SQLite migration.

POC-1 database/Host foundation behavior has meaningful local execution evidence, but the complete POC-1 Windows lifecycle and installer gate remains open. POC-2 has not started. The Host must remain loopback-only until its HTTPS, device trust and authorization gates pass.


## 9. POC-2 identity primitives — Windows local execution update 2026-11-27

The implementation branch adds an initial identity-storage and enrollment increment. The owner ran the updated checks from the local Windows worktree.

### 9.1 Added artifacts

- `host/src/security/identity-crypto.mjs`: opaque 256-bit token creation, SHA-256 token hashing, scrypt password hash/verification with fixed versioned parameters, Ed25519 device key generation/fingerprint and challenge signing/verification.
- `host/src/security/identity-store.mjs`: Manager-approved short-lived device enrollment challenge issue/consume, Ed25519 proof verification, device record creation, device-bound session creation/authentication, auth-version invalidation and Manager-driven device/session revocation.
- `host/migrations/0002_device_enrollment_and_sessions.sql`: challenge, enrolled-device and user-session tables with constraints and indexes.
- Unit tests for crypto primitives and input guards.
- Expanded PostgreSQL integration test for the second migration and identity lifecycle.

### 9.2 Latest local verification

- `npm run check`: PASS.
- `npm test`: 32 tests; 31 passed, 0 failed, 1 PostgreSQL integration test skipped as expected in the unit-only invocation.
- `npm run test:postgres` against the existing disposable `dr_host_poc` database: 1 integration test passed, 0 failed, 0 skipped.
- The integration run applied migration `0002_device_enrollment_and_sessions.sql` to the disposable POC database and confirmed a repeat migration is a no-op.
- Enrollment checks: an active Manager may issue the challenge; a non-Manager is rejected; a wrong Ed25519 signer is rejected; the correct proof enrolls the device; replaying the consumed challenge is rejected.
- Session checks: only the token digest is persisted; a session is bound to its device; a mismatched device fails authentication; incrementing the user's `auth_version` invalidates an earlier session; revoking a device revokes its sessions and prevents new session creation for that device.
- The original PostgreSQL foundation integration assertions continue to pass: manager guard under concurrency, append-only audit, idempotency uniqueness, concurrent counter allocation, migration rollback and runtime least privilege.

### 9.3 Important implementation boundary

This increment is **not yet a complete login/authentication or LAN security system**:
- There is not yet an HTTP login, enrollment or revocation API route.
- Password verification is implemented as a primitive but is not yet wired into an end-to-end credential login flow.
- The device private-key storage adapter using Windows DPAPI / protected OS storage is not implemented. The key-generation helper returns PEM material for POC tests only; do not persist it in plaintext or use it in a production Client.
- There is no TLS/mTLS listener, Host-certificate provisioning, request-level device proof middleware, centralized login throttling/lockout, refresh-token rotation, or Electron Client integration.
- The current Host listener remains loopback-only. Do not enable LAN binding by configuration change alone.

### 9.4 Current phase status

- **POC-1 database/schema and local Node foundation:** verified for the exercised disposable environment, except clean-machine Windows service installation/supervision, installer lifecycle and backup/restore.
- **POC-2 identity primitives and persistence:** initial slice implemented and verified by the local unit/integration commands above.
- **POC-2 end-to-end security boundary:** still in progress; API, protected private-key storage, TLS/device proof middleware, credential login, throttling, session lifecycle integration and negative network tests remain.
- **Three deployment profiles:** requirements captured in document 39; none of the final installers/profiles is yet verified.


## 10. First-run Manager and device bootstrap — implementation committed, verification pending

The next local-security increment adds a deliberate first-run bootstrap path for the disposable Host POC.

### 10.1 Added implementation

- `bootstrapFirstManager` is restricted to a database ending in `_poc` or `_test`, the `dr_host_migrator` database identity, an untouched Manager guard and an entirely empty application data schema.
- It locks the Manager guard and creates the clinic identity, first active Manager, first enrolled device, consumed enrollment evidence and two audit events in one PostgreSQL transaction.
- It refuses a second bootstrap and refuses any pre-existing clinic/user/permission/grant/counter/audit/idempotency/device/session/lockout data.
- The CLI `npm run bootstrap:poc` prompts for the initial username and display name, requires exact target-database confirmation, and reads the Manager password twice without terminal echo or command-line/environment storage.
- A device key pair is generated locally. The Ed25519 private key is protected with Windows DPAPI using the current interactive user's scope and saved under `%LOCALAPPDATA%\DR Clinic\Device\device-identity.json`. Only the public key and fingerprint are stored in PostgreSQL.
- The CLI refuses to overwrite an existing protected device identity. An interrupted first-run attempt can explicitly reuse that protected key for a retry.
- The Host remains loopback-only. No TLS/LAN listener or Electron Client integration is enabled by this increment.

### 10.2 Validation added; not yet executed after this commit

- Unit tests for initial Manager password and device-key input validation.
- Windows-only real DPAPI protect/unprotect round-trip test; a platform-independent test covers the adapter contract and encrypted-file behavior.
- PostgreSQL integration test for successful first Manager/device creation, first login/session, manager guard version, audit evidence and second-bootstrap rejection.
- PostgreSQL failure injection that raises during the final bootstrap audit write and asserts that clinic identity, Manager, device, enrollment, audit rows and Manager-guard counters all roll back.

**Status at commit creation:** implementation is committed; these new checks have not yet been run on the owner's Windows/PostgreSQL environment. Do not mark bootstrap or DPAPI as verified until the full local test command passes.


## 11. First-run bootstrap and Windows DPAPI — local verification update 2026-11-27

The owner ran `npm run test:postgres:local` from the isolated Windows PowerShell worktree after updating to commit `cef300fea771e25ec711918b735010c1f878cdd7`.

### 11.1 Results

| Check | Result | Evidence |
|---|---|---|
| Syntax/configuration checks | PASS | `npm run check` completed successfully |
| Unit tests | PASS | 39 discovered; 38 passed, 0 failed, 1 expected PostgreSQL integration skip in the unit-only phase |
| Real Windows DPAPI | PASS | `Windows DPAPI current-user round trip protects a generated device key` passed |
| PostgreSQL 18 integration | PASS | 1 test passed, 0 failed, 0 skipped |
| Full local validation script | PASS | `SUCCESS: all local Host checks and PostgreSQL integration tests passed.` |

The PostgreSQL integration test verified the disposable integration database `dr_host_integration_poc` using the `dr_host_migrator` role. It exercised the existing migration, constraint, Manager concurrency, audit immutability, idempotency, device enrollment/authentication, login throttling, session/device revocation, HTTP identity API, runtime least-privilege, and number-allocation checks. The newly added first-run checks also passed:

- Bootstrap succeeds once and creates exactly one clinic identity, one active Manager, one active device and two bootstrap audit events.
- The configured clinic time zone is persisted and the Manager state version advances once.
- The first Manager can authenticate through the newly created device and receives an authenticated session.
- A second bootstrap is rejected without creating another account.
- An injected failure during the final device audit write rolls back the clinic identity, Manager, device, enrollment evidence, audit records and Manager guard state together.
- The Windows DPAPI test protected and unprotected a generated device key under the current Windows user scope.

The unit test phase reports one skipped PostgreSQL test by design because PostgreSQL integration is executed separately in phase 3. The actual integration phase reports zero skipped tests.

### 11.2 Corrective change included in the verified commit

Commit `cef300fea771e25ec711918b735010c1f878cdd7` renamed the first migration-run variable in `host/test/postgres.integration.test.mjs` to `initialMigrationRun`, removing a duplicate `const firstRun` declaration that had prevented the integration test module from loading. The subsequent full local run passed.

### 11.3 Updated phase status

- **POC-1 database foundation:** local syntax, unit, PostgreSQL 18 integration and role least-privilege assertions are verified for the exercised disposable environment. Clean-machine Windows service lifecycle, installer and backup/restore remain open.
- **POC-2 identity/bootstrap slice:** Windows DPAPI current-user storage, initial Manager/device bootstrap, HTTP identity routes, authentication/session lifecycle, throttling and revocation have local unit/integration evidence.
- **POC-2 transport/security completion:** still open. The server is plain HTTP and loopback-only. Host TLS certificate issuance/storage/rotation, HTTPS client trust/pinning, per-request device proof or mTLS, Windows service identity and Electron Client integration are not implemented. Do not enable LAN binding.
- **POC-3/4/5:** not started; do not begin broad patient/business schema work until the POC-2 transport and Host trust gates have evidence.

These results apply only to disposable synthetic POC databases. No clinic SQLite data, production branch, installer or live database was accessed.


## 12. Restricted Runtime identity API — local verification update 2026-11-27

The owner ran `npm run test:postgres:local` from the Windows PowerShell worktree after updating through commit `fa07d7e087ed128c62b0df01a6c4a4360a1508a0`.

### 12.1 Results

| Check | Result | Evidence |
|---|---|---|
| Syntax/configuration | PASS | `npm run check` completed successfully |
| Unit suite | PASS | 39 discovered; 38 passed, 0 failed, 1 expected integration skip during the unit phase |
| Windows DPAPI | PASS | Real CurrentUser protect/unprotect test passed |
| PostgreSQL 18 integration | PASS | 1 passed, 0 failed, 0 skipped |
| Full local validation | PASS | Script ended with `SUCCESS: all local Host checks and PostgreSQL integration tests passed.` |

### 12.2 New Runtime-role evidence

Migration `0004_runtime_identity_privileges.sql` grants the Host runtime role access only to the POC authentication/device/session/rate-limit tables and only the columns/actions needed by the identity API. The Runtime role still cannot perform DDL or read business-number tables.

The integration suite now additionally proves, using a connection authenticated as `dr_host_runtime`:

- The Runtime can read the limited identity columns needed for credential verification.
- A live Host server using that Runtime pool serves readiness successfully.
- It can issue a device challenge, authenticate the bootstrapped Manager using password plus Ed25519 device proof, and validate the resulting session.
- It can create a Manager-approved enrollment challenge, complete enrollment with the candidate device's private-key proof, revoke the new device, and log out the Manager session.
- The revoked/logged-out session is rejected on the following request.
- The Runtime role is denied schema DDL, unrestricted `SELECT *` from users, and access to business-number counters.

This closes the specific test gap where identity HTTP routes had previously been exercised only through the migration-role test pool. The integration harness still uses the migration role for schema setup and disposable fixture assertions; the additional API flow deliberately uses the real Runtime role.

### 12.3 Current boundary

- **POC-1 foundation and the exercised POC-2 identity slice:** locally verified in the disposable Windows/PostgreSQL environment.
- **Runtime command authorization for the business domain:** not implemented; business tables remain unavailable to Runtime.
- **Transport security:** still incomplete. Host API remains plain HTTP bound to loopback only. TLS certificate provisioning/storage/rotation, HTTPS trust/pinning, per-request device proof/mTLS, Windows service supervision and Electron Client integration remain open.
- **Production readiness:** not established. This does not authorize LAN exposure, installer release, production clinic data, or live SQLite migration.

No clinic SQLite data or live-clinic database was accessed.


## 13. Per-request signed device proof and replay protection — implementation committed, verification pending

The next POC-2 transport/security increment adds request-level device possession proof to every existing-device identity API route.

### 13.1 Implementation added

- `host/src/security/identity-crypto.mjs` now creates 128-bit random request nonces and signs/verifies a canonical Ed25519 request message containing device ID, uppercase HTTP method, path, Unix-millisecond timestamp, nonce and SHA-256 of the exact request-body bytes.
- `host/src/identity-api.mjs` verifies the active enrolled device's signature on challenge issuance, password login, session reads, logout, Manager device-enrollment approval and device revocation. It rejects query strings/fragments, missing or stale proof headers, modified bodies and invalid signatures.
- The device request timestamp must be within 60 seconds of Host time. Each signed request must carry a fresh 128-bit nonce.
- `host/migrations/0005_device_request_proof.sql` adds a device-bound nonce ledger and a narrow SECURITY DEFINER function to atomically consume a nonce and prune expired entries. Its search path is fixed; the Runtime role can execute the function but cannot read, update or delete the ledger.
- The only existing-device-proof exception is completion of a Manager-approved one-time enrollment challenge. That operation still requires the candidate device's Ed25519 signature over the exact single-use challenge.
- Unit tests cover request canonicalization and field/body binding. PostgreSQL integration tests cover missing proof, body tampering, stale timestamps, replay rejection, Runtime-role execution and denial of direct nonce-ledger access.

### 13.2 Safety and current boundary

Request signatures add device authenticity, integrity and replay protection; they do not encrypt the network connection. The Host remains bound to loopback and plain HTTP. HTTPS, pinned Host certificate trust, certificate provisioning/rotation, protected Host service identity, Windows service supervision and Electron Client wiring remain mandatory open work. Do not enable LAN binding.

**Status:** **VERIFIED LOCALLY on Windows/PostgreSQL 18 (2026-11-27).** The owner ran `npm run test:postgres:local` after fast-forwarding to commit `58f664936c99e14aa26bc4d4d8fe88e2224ecf1e`. Detailed evidence is recorded in section 14 below.


## 14. Per-request signed device proof and replay protection — Windows local verification update 2026-11-27

The owner ran `npm run test:postgres:local` from `D:\\dr-sales-host-poc-20261127\\host` after fast-forwarding the implementation branch from `35591c4` to `58f6649`.

### 14.1 Results

| Check | Result | Evidence |
|---|---|---|
| Syntax/configuration | PASS | `npm run check` completed successfully |
| Unit suite | PASS | 41 discovered; 40 passed, 0 failed, 1 expected PostgreSQL integration skip during the unit phase |
| Windows DPAPI CurrentUser | PASS | Real protect/unprotect round-trip test passed |
| PostgreSQL 18 integration | PASS | 1 passed, 0 failed, 0 skipped |
| Full local validation | PASS | Script ended with `SUCCESS: all local Host checks and PostgreSQL integration tests passed.` |

### 14.2 Signed-request evidence

The complete integration run exercised the identity API using the actual `dr_host_runtime` database role and verified:
- Valid Ed25519 request signatures for enrolled devices.
- Required signature headers and rejection of missing request proof.
- Signature binding to the HTTP method, exact path, device ID, timestamp, nonce and exact raw body bytes.
- Rejection of a modified request body, stale timestamp and replayed nonce.
- Atomic nonce consumption through the restricted PostgreSQL function.
- Runtime-role denial of direct read/delete access to the replay ledger.
- The enrollment-completion exception remains protected by the candidate device's one-time challenge signature.

The earlier test-fixture issue that sent the tampering probe as `text/plain` was corrected by explicitly declaring `Content-Type: application/json`; the expected API result remains HTTP 401 for signature/body mismatch.

### 14.3 Updated phase boundary

- **POC-1 exercised database/Host foundation:** verified in the disposable local Windows/PostgreSQL 18 environment; clean-machine service supervision, installer lifecycle and backup/restore remain open.
- **POC-2 identity, Manager bootstrap, Windows DPAPI CurrentUser storage, signed requests and replay protection:** locally verified for the exercised test scope.
- **POC-2 transport trust:** still incomplete. HTTPS listener, Host certificate provisioning and protected storage, certificate pinning/trust bootstrap and rotation, Windows service identity/supervision and Electron Client integration remain open.
- **LAN exposure:** prohibited until TLS and client trust, device authentication, authorization and deployment-profile tests are complete.
- **POC-3/4/5:** not started. Broad patient/business schema work remains gated on the POC-2 transport and Host-trust evidence.

The integration target was only `dr_host_integration_poc` on PostgreSQL loopback. No clinic SQLite data, production branch, installer or live database was accessed.


## 15. HTTPS Host listener and pinned Client trust — implementation committed, Windows verification pending

This increment moves the real Host entry point from plain HTTP to HTTPS and adds a reusable Client-side trust verifier. The implementation remains loopback-only and does not enable LAN access.

### 15.1 Implementation added

- `host/src/security/host-tls-identity.mjs` provisions a 3072-bit RSA self-signed server certificate in the Windows current-user certificate store, exports it temporarily to PKCS#12, and protects the PFX plus its random passphrase using DPAPI `LocalMachine` scope and application-specific entropy.
- The Host identity directory ACL is explicitly limited to the provisioning Windows user, SYSTEM and local Administrators. The temporary PFX and temporary certificate-store entry are deleted after the protected payload is created. Existing identity files/directories are never overwritten or silently re-ACL'd.
- Host certificate SANs include `localhost`, `127.0.0.1` and `::1`; identity loading checks the certificate validity window, exact certificate SHA-256, SPKI pin, localhost name and loopback IP before the Host can start.
- `host/scripts/setup-host-tls.mjs` and `npm run setup:host-tls` create the protected Host identity and a public `host-trust.json` bundle. The bundle contains the server name, public certificate, certificate fingerprint and SPKI pin only; it contains no private key. It must be transferred to Clients out of band.
- `host/src/security/host-trust.mjs` validates the trust-bundle schema, SAN, certificate lifetime, exact certificate fingerprint and SPKI pin. `createPinnedHttpsAgent()` also uses normal TLS chain/hostname validation and rejects a different leaf certificate or public key.
- `host/src/main.mjs` now loads the protected TLS identity before creating/listening on the Host. It always starts HTTPS and has no plain-HTTP fallback.
- `host/src/host-server.mjs` enforces TLS by default, limits TLS to 1.2–1.3 / HTTP/1.1, and emits HSTS only on encrypted responses. Plain HTTP is available only by explicitly passing `allowPlainHttpForTests: true` in isolated test harnesses.
- Unit tests include a test-only self-signed certificate/private key fixture (documented as public and never valid for deployment), pinned HTTPS handshake, pin-mismatch rejection, the no-HTTP-default guard and a Windows-only real certificate/DPAPI LocalMachine provisioning-load round trip. The Windows test also starts the Host with the protected PFX and completes a TLS request through the pinned client Agent.
- `host/README.md` and `.env.example` document provisioning, trust handoff and the current service identity boundary.

### 15.2 Preliminary implementation checks

The isolated development workspace ran the focused TLS/config/server tests under Node.js `v22.16.0`: 18 tests discovered, 17 passed, 0 failed, and 1 skipped because the real Windows DPAPI test is platform-specific. This is only a preliminary source-level check; it is below the pinned Node.js 26.13.1 target and is not owner Windows/PostgreSQL verification.

### 15.3 Open verification and security boundary

- **Owner verification pending:** run the complete `npm run test:postgres:local` on Windows with the pinned Node.js 26.13.1 environment. The Windows-only test must prove actual certificate provisioning, LocalMachine DPAPI protect/unprotect, protected file contents, and refusal to overwrite.
- **First Host startup pending:** after the local validation passes, explicitly run `npm run setup:host-tls` once on the disposable POC Host machine, inspect and securely transfer `host-trust.json`, then start the Host and verify HTTPS readiness with the pinned trust bundle. Do not run this setup command against a clinic installation.
- **Client integration remains open:** the pinned Node/Electron-main-process Agent exists, but the actual Electron Client networking path has not yet been wired to it or verified.
- **Host lifecycle remains open:** the POC uses the interactive Windows account that provisions the certificate. A dedicated Windows service identity, service installation/supervision, ACL transfer and restart-after-logout tests are not implemented.
- **Certificate lifecycle remains open:** the current setup is one-shot and refuses overwrite. Renewal, two-pin overlap, trusted rotation and recovery from lost Host identity need a separate migration procedure.
- **LAN exposure remains prohibited:** Host and PostgreSQL listeners must remain loopback-only. A self-signed pinned certificate alone does not authorize LAN binding or production deployment.
- **POC-3/4/5 remain gated:** do not start the broad patient/business domain schema until the full POC-2 HTTPS/device/Host-trust and Client integration gates have evidence.

No live clinic data, production database, existing SQLite store, installer or production application branch was accessed by this increment.


## 16. HTTPS Host and pinned trust — Windows local verification update 2026-11-27

The owner ran `npm run test:postgres:local` from `D:\\dr-sales-host-poc-20261127\\host` after fast-forwarding to commit `5536b99f157b29f870d13892f5455429dc10e81e`.

### 16.1 Results

| Check | Result | Evidence |
|---|---|---|
| Syntax/configuration | PASS | `npm run check` completed successfully, including the TLS identity and trust modules |
| Unit suite | PASS | 48 discovered; 47 passed, 0 failed, 1 expected PostgreSQL integration skip during the unit phase |
| Windows DPAPI CurrentUser | PASS | Real device-key protect/unprotect round trip passed |
| Windows DPAPI LocalMachine | PASS | Real Host TLS identity provisioning/load and protected-PFX round trip passed; overwrite refusal passed |
| Pinned HTTPS transport | PASS | Local TLS handshake, certificate name validation, exact leaf fingerprint and SPKI pin test passed |
| PostgreSQL 18 integration | PASS | 1 passed, 0 failed, 0 skipped |
| Full local validation | PASS | Script ended with `SUCCESS: all local Host checks and PostgreSQL integration tests passed.` |

The single unit-phase skip is intentional: the PostgreSQL integration test is run separately in phase 3, where it passed with zero skips. The integration target was only `dr_host_integration_poc` on loopback.

### 16.2 Corrections found during owner validation

- The pinned HTTPS test expected a one-month HSTS max-age while the Host intentionally emits a one-year policy. The test expectation was aligned to `max-age=31536000`; the Host security header was not weakened.
- The PostgreSQL integration harness still constructed a plain-HTTP test server without the explicit test-only opt-in after the Host default was changed to HTTPS-only. The harness now passes `allowPlainHttpForTests: true` on that in-process test server only. The real Host entry point does not enable this option.

### 16.3 Updated phase boundary

- **POC-1 exercised database/Host foundation:** verified in the disposable local Windows/PostgreSQL 18 environment. Clean-machine service installation/supervision, installer lifecycle, backup/restore and three-profile deployment remain open.
- **POC-2 identity/bootstrap/request proof:** verified for the exercised Windows/PostgreSQL test scope.
- **POC-2 HTTPS identity and pinned transport:** Windows LocalMachine DPAPI provisioning/load, protected PFX, HTTPS handshake and pinning tests are now verified.
- **Not yet verified operationally:** running the provisioned real Host process using a generated local identity, transferring its trust bundle to a separate Client process and completing login against that running Host. Dedicated Windows service identity/supervision, certificate rotation and LAN trust bootstrap remain open.
- **LAN exposure remains prohibited.** The Host and PostgreSQL listeners remain loopback-only; the existing Electron app remains on its current SQLite adapter.
- **POC-3/4/5 remain gated** until the POC-2 Client integration and transport/authorization boundaries have evidence.

No live clinic data, production database, current SQLite store, installer or production branch was accessed by this validation.

## 17. Main-process HTTPS Client adapter — implementation committed, owner verification pending

### 17.1 Implementation added

- `host/src/client/identity-client.mjs` adds a Node.js/Electron-main-process-only Client adapter. It refuses plain HTTP, URL credentials, query/fragment/path components, or a Host name that differs from the provisioned trust bundle.
- Every enrolled-device API request uses the pinned HTTPS Agent and a fresh Ed25519 request signature binding device ID, method, path, timestamp, nonce and exact serialized JSON bytes.
- The adapter performs device challenge + password login, holds the opaque access token only in private process memory, fetches the authoritative session, and logs out.
- Manager operations are exposed for issuing device-enrollment challenges and revoking devices. The separate new-device enrollment helper signs the one-time Manager-approved challenge and uses the pinned Host certificate without inventing an enrolled-device request signature for that exception.
- Request bodies and responses are bounded; requests have a finite timeout; redirects are rejected; API errors are typed and no credentials are logged.
- Unit tests exercise a complete pinned HTTPS login/session/logout flow and the new-device enrollment exception against a local test certificate fixture.
- The existing Electron application's SQLite IPC/storage code is intentionally untouched. This is the isolated POC adapter; it does not yet migrate UI commands or activate LAN access.

### 17.2 Verification status

**VERIFIED LOCALLY on Windows/PostgreSQL 18 (2026-11-27).** The owner ran `npm run test:postgres:local` after fast-forwarding through commit `fcf5d855943fb8e85a8f0ab8fecfc75a718e96d7`.

### 17.2.1 Owner Windows verification evidence

| Check | Result | Evidence |
|---|---|---|
| Syntax/configuration | PASS | `npm run check` completed, including the new Client adapter |
| Unit suite | PASS | 51 discovered; 50 passed, 0 failed, 1 expected PostgreSQL integration skip in the unit phase |
| Windows DPAPI CurrentUser | PASS | Real device-key protect/unprotect round trip passed |
| Windows DPAPI LocalMachine | PASS | Protected Host TLS PFX provisioning/load round trip passed |
| Client HTTPS/login/session/logout | PASS | Pinned TLS handshake, signed device challenge/login/session/logout passed |
| New-device enrollment | PASS | Manager-approved challenge was signed by the candidate device over pinned HTTPS |
| PostgreSQL 18 integration | PASS | 1 passed, 0 failed, 0 skipped |
| Full local validation | PASS | Script ended with `SUCCESS: all local Host checks and PostgreSQL integration tests passed.` |

The expected unit-phase skip is the separately executed PostgreSQL integration test; phase 3 passed with zero skips. Integration target was only `dr_host_integration_poc` on loopback.

### 17.3 Remaining boundary

The adapter is not yet integrated into Electron's main process or the renderer's typed UI command interface. No patient/business API exists yet. Do not start broad patient schema work or enable LAN until Host lifecycle, secure trust transfer, Client identity persistence/enrollment, API authorization and typed command contracts are implemented and verified.



## 18. Host + PostgreSQL + pinned HTTPS Client end-to-end — implementation committed, owner verification pending

### 18.1 Added end-to-end integration coverage

The PostgreSQL integration test now runs the HTTPS Host server with a separate pool connected as `dr_host_runtime`, not the migration role. It creates a pinned trust bundle for the test-only certificate and drives the production Client adapter through the complete end-to-end path:

1. Client validates the HTTPS Host name and pinned certificate.
2. Enrolled device signs the device challenge request.
3. Manager logs in using password plus the challenge signature.
4. Client retrieves the authoritative Host session over a separately signed HTTPS request.
5. Manager approves a second device's public key.
6. The new device completes the one-time enrollment challenge over the same pinned HTTPS Host.
7. Manager revokes the newly enrolled device; the integration checks the persisted device state.
8. Manager logs out; the integration checks the persisted session revocation state.

This replaces the prior plain-HTTP manual-fetch Runtime API block with the actual pinned HTTPS Client adapter and Runtime-role Host stack. Existing negative signature/replay, migration, constraints, audit, bootstrap rollback and Runtime privilege tests remain in the integration suite.

The certificate/key used by this integration path are the explicitly documented public test fixtures. They are not generated Host identity material and must never be used outside tests. Real Windows DPAPI LocalMachine provisioning remains separately verified in the Windows unit suite. The integration test does not access the clinic application or production data.

### 18.2 Verification status

**VERIFIED LOCALLY on Windows/PostgreSQL 18 (2026-11-27).** The owner ran `npm run test:postgres:local` after fast-forwarding the implementation branch through commit `0f3279002158d49e7a502aab3e63178f3167fc4b`.

### 18.2.1 Owner Windows verification evidence

| Check | Result | Evidence |
|---|---|---|
| Syntax/configuration | PASS | `npm run check` completed successfully, including `host/src/client/identity-client.mjs` |
| Unit suite | PASS | 51 discovered; 50 passed, 0 failed, 1 expected PostgreSQL integration skip during the unit phase |
| Windows DPAPI CurrentUser | PASS | Real device-key protect/unprotect round trip passed |
| Windows DPAPI LocalMachine | PASS | Protected Host TLS identity provisioning/load round trip passed |
| Pinned HTTPS Client | PASS | Certificate/name/pin verification and signed login/session/logout unit path passed |
| PostgreSQL 18 integration | PASS | 1 passed, 0 failed, 0 skipped |
| Full local validation | PASS | Script ended with `SUCCESS: all local Host checks and PostgreSQL integration tests passed.` |

The PostgreSQL integration test exercised both the in-process HTTPS Host/Runtime-role Client path and the real `host/src/main.mjs` entry point in a separate Node process. For the separate process, the test provisioned a temporary Host TLS identity protected with Windows DPAPI LocalMachine, started the Host against the disposable integration database using `dr_host_runtime`, waited for pinned HTTPS health, logged in through `HostIdentityClient`, retrieved the authenticated session, logged out and queried PostgreSQL to confirm that the session was revoked. The test also confirmed the expected Host HTTPS startup output and clean child-process shutdown.

The initial child-process attempt exposed a Windows ESM preload-path defect: Node treated a raw `D:\\...` path passed to `--import` as an unsupported URL scheme. Commit `0f3279002158d49e7a502aab3e63178f3167fc4b` corrected this by passing the preload module as an explicit `file://` URL. The subsequent full local test run passed.

The one unit-phase skip is intentional because the PostgreSQL test is executed separately in phase 3; the integration phase itself reported zero skips. The destructive integration harness targeted only `dr_host_integration_poc`. The persistent `dr_host_poc` database, production SQLite store, clinic records, existing application and installer were not modified.

### 18.3 Boundary

The child-process test runs the real Host entry point as a separate Node process but still uses the current interactive Windows account, a temporary test identity and an in-process test Client. A Windows Service Control Manager install/start/stop/recovery proof, trust transfer between independently installed machines, and a durable Host certificate lifecycle remain open. No LAN listener, Electron UI wiring, Windows service identity or business CRUD API is enabled by this increment.




## 19. Persistent main-process Client identity loading — implementation committed, owner verification pending

### 19.1 Implementation added

- `createHostIdentityClientFromFiles()` is a main-process helper that accepts the HTTPS Host origin, an out-of-band public trust-bundle path and an optional protected device-identity path.
- Before unprotecting any device key, it checks the trust file is a regular file within a strict 96 KiB limit, parses JSON, validates the trust-bundle schema/certificate/fingerprint/SPKI pin and confirms that the requested HTTPS origin matches the pinned server name.
- It then loads the device identity through the existing Windows DPAPI `CurrentUser` adapter, including the stored public-key fingerprint and private/public key-pair proof, and constructs `HostIdentityClient`. Callers no longer need to pass a private-key PEM into the normal Client initialization path.
- The default device identity location remains the current-user `%LOCALAPPDATA%\\DR Clinic\\Device\\device-identity.json`; the trust-bundle path is explicit because each Client must receive and protect its own trusted Host configuration out of band.
- A Windows-only test provisions a real protected device key file, writes a public trust bundle, starts a local pinned HTTPS fixture, and exercises signed challenge, password login, session retrieval and logout using the file-backed factory. The test also asserts that the stored identity file contains only the protected private-key payload, not a PEM private key.
- No existing Electron/SQLite files, app storage, production database or installer were changed.

### 19.2 Verification status

**Implementation committed; owner Windows verification pending.** Run `npm run test:postgres:local` after syncing the implementation branch. On Windows, the unit phase must execute the new DPAPI-backed Client test (it is intentionally skipped on non-Windows platforms) and the existing PostgreSQL 18 integration phase must remain green.

### 19.3 Boundary

This closes the missing protected-key-to-Client composition step in the isolated POC, but it does **not** mean the Client is wired into the existing Electron application's IPC/renderer command contract. Host trust still requires an authenticated out-of-band handoff; trust-file delivery over an untrusted network is not supported. Windows Service Control Manager supervision, dedicated service identity/ACL migration, certificate renewal/rotation, LAN trust bootstrap, business-command authorization and business APIs remain open. Host and PostgreSQL must remain loopback-only, and no clinic records or production credentials may be used.



## 20. Real Host process + DPAPI-backed Client file identity + PostgreSQL — implementation committed, owner verification pending

### 20.1 Combined end-to-end integration

The real separate-process PostgreSQL integration test has been extended so that it no longer injects the Client's private-key PEM directly. It now exercises the persistent identity path used by a main-process Client:

1. Creates a temporary Host TLS identity using the real Windows certificate/DPAPI LocalMachine provisioning path.
2. Exports and validates the public Host trust bundle from that exact certificate.
3. Saves the bootstrap device key pair to a temporary Client identity file using Windows DPAPI CurrentUser, bound to the same device ID and public key enrolled in PostgreSQL.
4. Starts the real `host/src/main.mjs` Host entry point in a separate Node process using the `dr_host_runtime` PostgreSQL role and a temporary HTTPS loopback port.
5. Waits for the Host's HTTPS health endpoint using the exact certificate trust pin.
6. Creates the Client using `createHostIdentityClientFromFiles()`, which validates the trust bundle before unprotecting the device private key from disk.
7. Completes signed device challenge, password login, authoritative session retrieval and logout through HTTPS.
8. Confirms in PostgreSQL that the session was revoked, then stops the Host child process and removes all temporary test material.

This single test now proves the end-to-end relationship among the real Host process, LocalMachine-protected Host TLS identity, CurrentUser-protected Client device identity, pinned trust bundle, signed device request, Runtime DB role, and persisted PostgreSQL session lifecycle.

### 20.2 Additional negative tests

- File-backed Client rejects a trust-bundle server name that differs from the configured HTTPS URL before trying to open the device key file.
- Malformed JSON trust files are rejected.
- Trust files larger than the 96 KiB limit are rejected before attempting device-key unprotection.
- The Windows-specific file-backed login/session/logout test remains as a focused unit-level check in addition to the real PostgreSQL/child-process integration.

### 20.3 Verification status

**Implementation committed; owner Windows/PostgreSQL verification pending.** The prior successful owner run verifies the previous version of section 18 and the focused file-backed unit test that existed at that point, but it does not verify these new section 20 changes. Run one complete `npm run test:postgres:local` after syncing the latest batch. The expected Windows unit count should increase by two negative tests, and the PostgreSQL integration phase should continue to report one passed test and zero skips.

### 20.4 Safety boundary

All new files are created under a random temporary directory and removed in the integration test's `finally` cleanup. The test continues to use only `dr_host_integration_poc`, loopback networking and synthetic identities. It does not touch the persistent `dr_host_poc` database, production SQLite data, the existing Electron application or any installer. LAN exposure, SCM service installation and production certificate trust remain disabled.



## 21. Windows SCM Host service supervisor — implementation committed, owner Windows verification pending

### 21.1 Implemented

- Added a small .NET Framework Windows Service wrapper (`host/service/DRClinicHostService.cs`) that runs as its own SCM-managed process and starts the pinned Node.js Host as a child process.
- The wrapper waits up to 20 seconds for the real Host process to report its HTTPS loopback listener before returning success from service startup. It captures bounded operational output into a 5 MiB rotating log under ProgramData.
- Normal SCM Stop/Shutdown sends the private `DR_HOST_STOP` command through the child stdin pipe. The Node Host handles that command by closing the HTTPS server and PostgreSQL pool gracefully; the wrapper force-terminates the child only if the 20-second stop window expires.
- If the Node child exits unexpectedly, the wrapper exits with a non-zero status so Windows SCM recovery actions can restart the service. The installer configures delayed automatic startup, service SID access and three restart delays.
- The service runs as the virtual account `NT SERVICE\\DRClinicHostPoc`, not as the interactive developer account and not as LocalSystem. The virtual account has no administrator-managed password.
- Added `install-host-service.ps1` and `uninstall-host-service.ps1`. The first-install script checks the pinned Node.js runtime, copies only Host source, dependencies, service scripts and the Node runtime into Program Files (it does not copy `.env`), compiles the service wrapper, provisions a Host TLS identity under ProgramData when absent, grants the service SID read/execute access only where needed, prompts for the Runtime-role database password, and stores service configuration protected by Windows DPAPI LocalMachine with a restrictive ACL.
- The Windows service process receives only its required environment values. `DR_HOST_SERVICE_MODE=1` prevents the Host preloader from reading a developer `.env` file. PostgreSQL remains loopback-only, uses only `dr_host_runtime`, and the installer rejects the integration-test database and any database not ending in `_poc` or `_test`.
- Added a non-installing Windows check script that parses both PowerShell service scripts and compiles the C# wrapper to a temporary directory. The local test runner now executes this check before unit/PostgreSQL tests.
- Added unit coverage for the service stdin-control channel and changed the real Host child-process PostgreSQL integration test to run in service mode and assert a clean supervisor-style graceful shutdown.

### 21.2 Verification status

**Implementation committed; actual Windows SCM installation and lifecycle verification pending.** The prior owner test output (53 unit tests and PostgreSQL integration passing) predates section 21 and does not verify these new files. The next `npm run test:postgres:local` will also:
- syntax-check `src/service-control.mjs`;
- run the Windows PowerShell parser against the install/uninstall scripts;
- compile `DRClinicHostService.cs` with the local .NET Framework compiler;
- execute the three service-control unit tests;
- run the PostgreSQL integration test with the actual Host child in service mode and validate graceful stdin shutdown.

After that source gate passes, a separate elevated first-install test is still needed to verify the virtual service account, ProgramData/Program Files ACLs, DPAPI LocalMachine unlock under that account, delayed automatic startup, SCM stop, restart after Windows reboot/logoff, and recovery after an unexpected child-process exit. Do not claim these SCM behaviours verified until that on-machine test is completed.

### 21.3 Explicit boundaries

- This is a POC service installer, not a production clinic installer, and it has not yet been installed on the owner's machine.
- The service defaults to the synthetic `dr_host_poc` database and loopback address `127.0.0.1:48321`. It creates no firewall rules and does not enable LAN.
- The installer is intentionally first-install-only and refuses an existing service or Program Files target. The uninstaller removes only the SCM service entry and deliberately preserves encrypted config, Host TLS identity, trust bundle, logs, installation files and PostgreSQL data.
- TLS certificate renewal/rotation and trust-bundle rollover are still open; the one-shot TLS setup continues to refuse overwriting existing identity material.
- No Electron UI/IPC integration, business CRUD API, patient schema, migration of the existing SQLite store, production credentials or clinic data are included.


## 22. Windows service child environment and Node CSPRNG failure — root cause identified; fix committed, owner verification pending

### 22.1 Owner-observed evidence

The owner successfully registered the SCM service, created the Host TLS identity and trust bundle, and confirmed the intended virtual service account `NT SERVICE\\DRClinicHostPoc`. The wrapper's direct Windows CNG call `BCryptGenRandom` succeeded with NTSTATUS `0x00000000`, but the child Node process failed before application startup:

```text
ERR_OSSL_ENTROPY_SOURCE_STRENGTH_TOO_WEAK
Assertion failed: ncrypto::CSPRNG(nullptr, 0)
```

The failure reproduced with both the development Node.js v26.13.1 and the privately installed Node.js v24.22.3. The Node 24 switch alone therefore did **not** solve the problem. The earlier attribution to a Node 26-specific Windows regression was incorrect and is superseded by this section.

### 22.2 Root cause in the Host service wrapper

The service wrapper built the Node child's environment by calling `ProcessStartInfo.EnvironmentVariables.Clear()`, then copying `SystemRoot`, `WINDIR`, `TEMP`, `TMP` and `PATH` using only `EnvironmentVariableTarget.Machine`.

That is an unsafe assumption for a Windows service: the effective `SystemRoot` may be present in the service process environment even when a Machine-scope lookup does not return it. The wrapper could therefore start Node with an explicit, incomplete environment block that omitted `SystemRoot`.

Independent Windows reproductions of the same Node assertion report that a child process with `SystemRoot` removed aborts at `ncrypto::CSPRNG(nullptr, 0)`, and that supplying `SystemRoot` restores Node initialization. This matches the wrapper's explicit-environment construction and both owner-observed Node versions. It is stronger evidence than the earlier theory that Node 26 itself was defective.

### 22.3 Corrective change committed

- The wrapper resolves the Windows directory from `.NET Environment.SpecialFolder.Windows` and explicitly sets both `SystemRoot` and `WINDIR` in the Node child environment.
- Other required process variables are taken from the service process scope first, with Machine-scope fallback; the wrapper still starts from a cleared environment and injects only the intended allowlisted values.
- Before launching the actual Host entry point, the wrapper now starts the same private Node executable with the exact same working directory and environment and runs `crypto.randomBytes(32)`. If it fails, the wrapper logs the preflight failure and refuses to start the Host.
- The existing private Node 24.22.3 runtime is retained. It is an official LTS security release dated 2026-11-11; it is a runtime choice, not the root-cause workaround.
- The in-place repair recompiles and replaces only the service wrapper. It keeps the existing SCM registration, DPAPI LocalMachine service config, TLS private identity, public trust bundle and PostgreSQL data intact.

### 22.4 Verification status

**Root cause is identified from the wrapper code and corroborating Windows reproductions; the corrective wrapper is committed but not yet owner-verified.** The next repair must first log `Node CSPRNG preflight passed under the exact Host service environment.` Only then should the wrapper launch the Host. Final success requires `HOST_SERVICE_RUNNING` and a Host log line showing HTTPS listening on `127.0.0.1:48321`.

After startup, still verify SCM stop/start and recovery. Keep LAN disabled. Do not uninstall the service or delete the protected configuration, TLS identity/trust bundle or PostgreSQL volumes during this verification.


## 23. Windows service installation and restart — owner verified 2026-11-27

The owner completed the elevated Windows SCM restart and post-restart pinned HTTPS checks on the isolated POC installation.

### 23.1 Verified evidence

| Check | Result | Owner-supplied evidence |
|---|---|---|
| Windows SCM service | PASS | `DRClinicHostPoc` returned `Running` |
| Startup type | PASS | `StartType` returned `Automatic` |
| Service identity | PASS | Earlier service inspection/logs confirmed `NT SERVICE\\DRClinicHostPoc` |
| Node CSPRNG preflight | PASS | Service log: `Node CSPRNG preflight passed under the exact Host service environment.` |
| HTTPS listener | PASS | Service log: `HTTPS listening on 127.0.0.1:48321` |
| Pinned HTTPS live check | PASS | `/health/live` returned HTTP 200, `status=ok` |
| PostgreSQL readiness | PASS | `/health/ready` returned HTTP 200, `status=ready` |
| Elevated SCM restart | PASS | Administrator PowerShell `Restart-Service` completed; service returned to `Running` |
| Post-restart probe | PASS | Both pinned HTTPS health checks returned HTTP 200 after restart |

The first restart attempt from a non-elevated PowerShell session failed with `Cannot open DRClinicHostPoc service`. This was a service-control permission limitation of that shell. The same restart succeeded from the elevated Administrator PowerShell. The health probes succeeded from the ordinary PowerShell session.

### 23.2 Remaining lifecycle boundary

- The repair/restart preserved the installed service, DPAPI-protected service config, TLS identity/trust material and PostgreSQL data.
- A full Windows reboot/logoff recovery test and unexpected-child-crash recovery test remain **unverified**.
- Host and PostgreSQL remain loopback-only. No firewall rule or LAN listener was enabled.
- No clinic data, production SQLite store or production application branch was accessed.

## 24. Canonical command authorization foundation — implementation added, verification pending

### 24.1 Added

- Migration `0006_command_authorization_catalogue.sql` seeds all 159 permission IDs from document 22 v0.3: 151 assignable and eight fixed Manager-only operations marked non-assignable.
- Runtime receives read-only permission-catalogue/grant access, append-only audit insertion, idempotency read/insert, and the minimum counter privileges required for transactional allocation. Catalogue/grants remain non-writable; audit remains append-only.
- `executeAuthorizedCommand()` validates an active session bound to an active device in the same transaction as command execution, checks the canonical command's single matching permission, resolves Manager status from PostgreSQL, requires a granted assignable permission for ordinary accounts, and requires an explicit resource-scope evaluator.
- It serializes retries with a PostgreSQL transaction advisory lock. Identical actor/command/key/body retries return the original committed snapshot; a reused key with a different request body fails with a conflict.
- The same checked-out transaction covers the trusted server-side operation, append-only audit event, idempotency response, and session/device last-seen updates.
- Unit tests cover Manager authority, denial before the handler, fixed Manager-only operations, identical replay, key/body conflict, scope denial, single-permission identity, and mandatory scope policy.
- The PostgreSQL integration test applies and repeats migration v6, checks the 159/151 catalogue totals, verifies Runtime privileges, and exercises a real Runtime-role command with counter allocation, audit, idempotent replay, and conflict behavior.

### 24.2 Windows/PostgreSQL verification — owner supplied 2026-11-27

The owner updated the isolated Windows worktree to commit `7676a19503bda5f7ed6c3495ab1315798a36cea8` and ran `npm run test:postgres:local`.

| Check | Result | Evidence |
|---|---|---|
| Syntax/configuration | PASS | `npm run check` completed successfully. |
| Windows service wrapper source | PASS | `check:windows-service` reported `WINDOWS_HOST_SERVICE_SOURCE_CHECKS_PASSED`; this is a source/compile check, not a new service installation. |
| Unit suite | PASS | 68 discovered; 67 passed, 0 failed, 1 expected PostgreSQL integration skip in the unit-only phase. |
| PostgreSQL 18 integration | PASS | 1 passed, 0 failed, 0 skipped against disposable `dr_host_integration_poc`. |
| Complete local validation script | PASS | Ended with `SUCCESS: all local Host checks and PostgreSQL integration tests passed.`. |

The integration test verified the 159-entry command catalogue (151 assignable, eight fixed Manager-only), Runtime-role least-privilege, Manager command execution, transactional counter increment, append-only audit insertion, idempotent replay without a second operation, conflicting-body rejection, and persisted audit/idempotency/counter effects. The final persisted-row verification uses the migration-role test connection because the Runtime role intentionally has INSERT-only access to audit events; no extra Runtime SELECT privilege was granted.

**Status: VERIFIED LOCALLY for this disposable Windows/PostgreSQL 18 test scope.** This closes the test gap for the command-authorization utility. It does not prove that a patient/appointment HTTP command route exists; that typed business API is still future work.

### 24.3 Boundary

- This is a reusable security/transaction boundary, not yet a patient or appointment business API.
- No clinic business rows, patient data, or production database are accessed by this increment.
- The persistent `dr_host_poc` database must not be reset; only `dr_host_integration_poc` is disposable.
- LAN remains disabled. No existing Electron/SQLite storage path has been changed.


## 25. Canonical Jalali engine and PostgreSQL date domain — first Windows run and SQL correction

### 25.1 Owner-supplied Windows verification — 2026-11-27

The owner updated the isolated worktree through commit `3a3ae26a2045cadd7454bcec7502ae509796af6a` and ran `npm run test:postgres:local`.

| Check | Result | Evidence |
|---|---|---|
| Syntax/configuration | PASS | `npm run check` completed. |
| Windows service wrapper source | PASS | `WINDOWS_HOST_SERVICE_SOURCE_CHECKS_PASSED`; no service installation was performed by this check. |
| Unit suite | PASS | 77 discovered; 76 passed, 0 failed, 1 expected PostgreSQL integration skip in the unit-only phase. |
| PostgreSQL 18 integration | FAIL — corrected, retest pending | Migration 0007 failed to parse with SQLSTATE `42601` near `THEN`. |
| Complete local validation | NOT PASSED | The script stopped in phase 4; do not mark this increment verified. |

### 25.2 Correction

The migration file contained malformed/duplicated text in the Jalali-date validation function. Commit `cf3a088d1976256665eb9593b134dd6a23245456` replaces the full migration with a clean definition, preserves the non-truncating TEXT-based domain, and removes duplicate malformed-input fixtures. The repair is source-committed but the PostgreSQL integration test has not yet been rerun.

### 25.3 Boundary

The persistent `dr_host_poc` database, production SQLite store, main application branch, installed Windows service identity and TLS trust files remain outside this test's destructive scope. Only the dedicated `dr_host_integration_poc` database is reset by the integration harness. The official 1405/1406 calendar-source archive and full-day conformance checks remain release gates.

## 26. Jalali date-domain migration repair — Windows/PostgreSQL verification passed 2026-11-27

The owner reran the complete local validation command after fast-forwarding the isolated Windows worktree from `3a3ae26` to `4eb714f13bb78f47f0f1df67e00047dfee9d6f36`.

### 26.1 Exact result

| Check | Result | Owner-supplied evidence |
|---|---|---|
| Target safety guard | PASS | Harness reported target `dr_host_migrator@127.0.0.1:5432/dr_host_integration_poc` before running tests. |
| Syntax/configuration | PASS | `npm run check` completed successfully across the listed Host, security, calendar, migration and Client modules. |
| Windows service wrapper source | PASS | `check:windows-service` reported `WINDOWS_HOST_SERVICE_SOURCE_CHECKS_PASSED` and compiled the temporary wrapper. This was a source/compile check, not a new service installation. |
| Unit suite | PASS | 77 discovered; 76 passed, 0 failed, 1 expected PostgreSQL integration skip during the unit-only phase. |
| Real PostgreSQL 18 integration | PASS | 1 passed, 0 failed, 0 skipped against disposable `dr_host_integration_poc`. |
| Complete local validation | PASS | Script ended with `SUCCESS: all local Host checks and PostgreSQL integration tests passed.` |

The PostgreSQL integration phase completed in approximately 27.2 seconds. The test title reported by Node was `PostgreSQL 18 disposable integration: migrations, constraints, manager guard, audit and numbers`. The successful run exercised the ordered migration set, including corrected migration 0007 and its Jalali-date domain, on the disposable integration database.

### 26.2 Resolution of section 25

The initial SQLSTATE `42601` parse failure near `THEN` recorded in section 25 is resolved in source and has now passed the real PostgreSQL 18 integration run. The clean migration replacement and duplicate-fixture cleanup are present at the tested commit `4eb714f13bb78f47f0f1df67e00047dfee9d6f36`.

This closes the specific Migration 0007 parser defect. It does **not** yet establish full official-calendar conformance for every date in 1405 and 1406; official PDF archival, independent transcription review and full-year comparison remain open.

### 26.3 Scope and boundaries

- The harness explicitly selected `dr_host_integration_poc`; the persistent `dr_host_poc` volume/database was not the test target.
- The run did not install or restart the Windows service; the service wrapper stage is a source/compile check only.
- No clinic records, production SQLite store, application branch, installer or live database were accessed.
- Host and PostgreSQL remain loopback-only. No LAN listener was enabled.

## 27. Electron Main-process Host identity bridge — implementation committed, verification pending

### 27.1 Added

- Added `electron/host-poc-bridge.cjs` as an isolated IPC bridge to the existing pinned-HTTPS `HostIdentityClient` file-backed factory.
- Added a `clinicHostPoc` preload namespace exposing only status, login, session and logout. The renderer never receives the access token, device private key, Host trust-bundle path or device identity path.
- The Main process validates the exact trusted top-level renderer, rejects renderer-supplied device/role/permission/Host URL fields, keeps the Host Client and access token in Main-process memory, and closes the Client during app shutdown.
- The bridge is disabled unless `DR_HOST_POC_ENABLED=1`. The POC URL is restricted to `https://127.0.0.1:48321`; plain HTTP, alternate ports and LAN destinations are rejected. Trust and device-key file paths are Main-process environment/configuration only.
- The Host identity library is loaded lazily from the isolated POC source tree. The existing SQLite authentication/storage IPC and UI startup flow were not replaced or redirected; this is an opt-in identity-only bridge, not the production client cutover.
- Added eight bridge unit tests and included the new Main/Preload/bridge syntax checks in the local Host validation script.
- Closed the shutdown race where a Client factory could resolve after bridge disposal: the late Client is now closed and the pending login fails with `BRIDGE_CLOSED`; a dedicated deferred-factory regression test covers it.

### 27.2 Verification still required

The source is committed but has **not yet been run by the owner**. The next `npm run test:postgres:local` should execute the seven new Electron bridge tests in the unit phase in addition to the existing Host tests and PostgreSQL integration.

This bridge proves only an opt-in Main-process-to-Host authentication/session channel. It does not replace the current renderer's SQLite business workflows, provide patient/appointment CRUD, or qualify the Electron release package. The current Electron Builder file allowlist does not yet package the isolated Host Client library; packaging, trusted Host-bundle provisioning, Manager-approved new-device enrollment UX and full renderer login cutover remain later gates.

No clinic database, production SQLite store, installer, service registration, LAN listener or production branch was accessed or changed by this source increment.

## 28. Electron Main-process Host identity bridge — Windows local verification passed 2026-11-27

The owner updated the isolated Windows worktree from `4eb714f` to `7627c4dfcd52226396f7600cf056deae01e1f3c6` and ran the complete `npm run test:postgres:local` command.

### 28.1 Exact results

| Check | Result | Owner-supplied evidence |
|---|---|---|
| Target safety guard | PASS | Harness confirmed `dr_host_migrator@127.0.0.1:5432/dr_host_integration_poc`. |
| Syntax/configuration | PASS | `npm run check` checked Host modules plus the new Electron bridge, test, Main and Preload files. |
| Windows service wrapper source | PASS | `WINDOWS_HOST_SERVICE_SOURCE_CHECKS_PASSED`; temporary C# wrapper compilation completed. This did not install or restart the service. |
| Unit tests | PASS | 85 discovered; 84 passed, 0 failed, 1 expected PostgreSQL integration skip in the unit-only phase. |
| New Electron bridge tests | PASS | All 8 passed, including disabled-by-default, trusted-renderer enforcement, rejection of HTTP/LAN/alternate ports, credential-field allowlisting, token non-disclosure, session invalidation, disposal and late Client-load shutdown race. |
| PostgreSQL 18 integration | PASS | 1 passed, 0 failed, 0 skipped against disposable `dr_host_integration_poc`. |
| Complete local validation | PASS | Script ended with `SUCCESS: all local Host checks and PostgreSQL integration tests passed.` |

### 28.2 What this verifies

The new isolated Electron Main/Preload bridge compiles and its eight IPC/security/lifecycle unit tests pass on the owner's Windows environment. The previously verified PostgreSQL 18 Host integration also remains green.

### 28.3 Remaining boundary

- The bridge is still opt-in via `DR_HOST_POC_ENABLED=1`; ordinary clinic launches remain on the existing SQLite path.
- The tests do not yet prove a live Electron process logging into the running Windows Host service. The bridge tests use a controlled IPC harness and a fake Client; the Host Client and PostgreSQL integration are independently tested.
- The current UI login flow is not switched to PostgreSQL. No patient, appointment or other business API route has been added.
- Electron Builder packaging does not yet include/provision the isolated Host client/Host runtime/trust material as a verified install profile.
- Host and PostgreSQL remain loopback-only. No LAN listener or firewall exposure was enabled.
- The test harness targeted only `dr_host_integration_poc`; the persistent `dr_host_poc` database/volume and production SQLite data were not reset or migrated.

## 29. Electron IPC bridge through the real Host child process — implementation committed, verification pending

The existing separate tests verified the Electron IPC bridge with a controlled Client and verified the Host/Client directly against PostgreSQL. This increment joins those paths in the PostgreSQL integration test.

### 29.1 Added

- The child-process integration test now registers the real `electron/host-poc-bridge.cjs` against a test IPC harness and runs the bridge's actual file-backed Host Client factory.
- The test bridge logs in to the separately spawned real HTTPS Host child, which uses the least-privilege `dr_host_runtime` PostgreSQL role and the DPAPI-protected temporary device identity.
- The test obtains the session and logs out through `clinic-host-poc:login`, `:session` and `:logout` IPC handlers; it verifies the IPC session excludes the access token and confirms in PostgreSQL that the session is revoked.
- The bridge accepts an optional expected Host origin supplied only by trusted Main-process code. Production Main retains the fixed `https://127.0.0.1:48321` default. The test uses this trusted injection only to match its randomly allocated loopback test port; expected origins that are HTTP, LAN or hostname-based remain invalid.
- Added unit coverage for a matching expected origin, mismatched port and invalid HTTP/LAN/hostname expected origins.

### 29.2 Verification status

**Implementation committed; owner Windows/PostgreSQL verification pending.** The next `npm run test:postgres:local` should report one additional bridge unit test and execute the end-to-end bridge path in the PostgreSQL integration phase.

The integration uses only temporary Host/client identity files and synthetic Manager credentials in `dr_host_integration_poc`. The persistent `dr_host_poc` database/volume, production SQLite store, installed service, production branch and LAN listener remain outside its scope. This is an IPC harness integration, not a launch of the Electron desktop executable; native Electron packaging/runtime proof remains open.

### 29.3 Pre-test source review correction

Before asking for the owner run, the integration assertion's regular-expression escaping was corrected and the ESM import block was normalized. The exact-origin unit test also now verifies that a renderer-configured Host URL cannot differ from the Main-process expected origin.


## 30. Electron Host bridge integration — Windows/PostgreSQL verification passed (2026-11-27)

The owner updated the isolated worktree to `87c29ead992eed042d6a568586963ed1dd04afa9` and ran `npm run test:postgres:local`.

### 30.1 Results

| Check | Result | Evidence |
|---|---|---|
| `npm run check` | PASS | Host, Electron Main/Preload and bridge source/test syntax checks completed |
| `npm run check:windows-service` | PASS | `WINDOWS_HOST_SERVICE_SOURCE_CHECKS_PASSED`; temporary C# service wrapper compiled (SHA-256 `4bc906acb27c0f4d3eb6a1b386a39ec687e776a1584f2f806597e7d7f043133e`) |
| `npm test` | PASS | 86 discovered; 85 passed, 0 failed, 1 expected PostgreSQL integration skip during the unit-only phase |
| `npm run test:postgres` | PASS | PostgreSQL 18 disposable integration: 1 passed, 0 failed, 0 skipped |
| Full `npm run test:postgres:local` | PASS | `SUCCESS: all local Host checks and PostgreSQL integration tests passed.` |

The integration target was `dr_host_integration_poc` using `dr_host_migrator`; the persistent `dr_host_poc` database was not reset.

### 30.2 End-to-end bridge evidence

The PostgreSQL integration now invokes the actual `electron/host-poc-bridge.cjs` handlers through the test IPC harness while a separate real HTTPS Host child process is running. The test uses the actual file-backed Client factory, temporary DPAPI-protected device identity and pinned Host trust. It completed login, session retrieval and logout through the bridge channels, confirmed the access token is absent from the renderer-facing IPC result, and verified that the PostgreSQL session record was revoked.

The nine bridge unit cases also pass, including disabled-by-default behavior, untrusted-renderer rejection, exact-origin enforcement, rejection of renderer-supplied identity/permission/URL authority and safe Client disposal.

### 30.3 Boundaries and remaining evidence

- The Windows service source/temporary C# compile check is not proof of clean-machine service installation, boot, user logout, unexpected process recovery or upgrade/uninstall.
- The IPC integration uses a controlled test harness; it is not a launch of the packaged Electron desktop executable and does not prove the native renderer/login UI path.
- No LAN listener or remote client was enabled.
- No production SQLite database, clinic record, production installer or live migration was accessed.
- The existing persistent POC PostgreSQL database/volume was not dropped or reset.

**Status:** checklist items 21–23 are VERIFIED at the POC boundary. Native Electron runtime/UI integration and the full Windows service lifecycle remain open (see document 40).


## 31. Typed Host read-query authorization foundation — implementation committed, owner verification pending

This increment adds the missing read-side authorization primitive before any patient/appointment query or renderer screen is wired.

### 31.1 Added implementation

- \`host/src/security/query-authorization.mjs\` defines a version-1 read-query envelope with strict top-level and paging fields, object criteria, a bounded page size (1–100), an opaque cursor limit, request-size cap and response-size cap.
- \`executeAuthorizedQuery\` runs only trusted Host-registered handlers inside a PostgreSQL \`REPEATABLE READ READ ONLY\` transaction.
- The executor resolves the active session, user, device and canonical permission from PostgreSQL; renderer-supplied identity/role/grants are not accepted.
- A resource-scope evaluator is mandatory and must return exactly \`true\` before the query handler runs.
- The executor applies a transaction-local statement timeout and returns a standard versioned response envelope (`version`, `queryId`, `requestId`, `items`, `page`). It enforces that the handler returns only `items` and `nextCursor`, rejects non-object rows, rejects more rows than the requested page limit, validates the opaque next cursor and caps the final response at 64 KiB. Any failure rolls back and releases the connection.
- Unit tests cover envelope validation, pagination bounds, exact permission matching, denial-before-handler, scope denial, inactive device/session, timeout, result size and rollback.
- The package syntax check includes the new module; the standard unit test script discovers the new test file automatically.

### 31.2 Verification status

**Implementation committed; owner Windows validation pending.** Run the existing \`npm run test:postgres:local\` command once on the updated commit. The new module/tests have not yet been marked VERIFIED.

The increment adds an internal authorization executor only. It does not yet add HTTP query routes, query-specific business projections, patient/appointment tables or Electron renderer screens. The next code increment will integrate a typed query registry into the HTTPS Host API after this unit/PG validation passes.

### 31.3 Safety boundary

The new transaction is read-only. It does not alter any clinic record, the persistent POC database, the legacy SQLite database, the installed Windows service or the production application.


## 33. HTTPS typed-query route and first safe projection — implementation committed, owner verification pending

Commit: \`aef40bd066fd2991591bfa1e11c8813ad1966560\`

### 33.1 Added

- Added a Host-owned query registry and registered \`user.directory.view\` under the existing canonical permission with the identical ID.
- Integrated \`POST /api/v1/queries/{queryId}\` into the HTTPS identity API. The Host verifies the enrolled device signature over the exact raw request bytes and consumes the one-time nonce before invoking the read-only query executor.
- Unknown query IDs fail closed. Registry entries require exact query/permission ID identity and trusted Host-owned query and scope handlers.
- Added the first account-directory projection using only approved display columns from \`dr.users\`. It is Manager-scoped, validates strict search/include-inactive criteria, uses stable keyset pagination and returns a bounded minimal response. Password hashes, authentication versions, grants, device secrets and session/token material are not selected.
- Added \`HostIdentityClient.query()\` to submit versioned query envelopes over the existing pinned HTTPS transport and device-signature mechanism.
- Extended the disposable PostgreSQL integration test to execute the signed HTTPS query through the real Client. Added unit tests for Manager-only scope, safe projection, criteria validation and cursor paging.

### 33.2 Verification status

**Implementation committed; owner Windows/PostgreSQL validation pending.** The next \`npm run test:postgres:local\` run must verify the new HTTP route and real PostgreSQL projection. Expected additions are three user-directory unit tests and a signed HTTPS integration call.

No patient schema or patient data, production SQLite database, persistent POC database, renderer login switch, LAN listener, installer or Windows service lifecycle change is included. The existing SQLite application remains unchanged.


## 34. Disposable query integration fixture correction — implementation committed, verification pending

The first owner run of the signed HTTPS query batch passed syntax checks and all 103 unit tests, but the PostgreSQL integration returned \`UNKNOWN_QUERY\`.

### 34.1 Cause

The integration harness intentionally truncates \`dr.permission_catalogue\` while clearing the disposable database before the first-Manager rehearsal. It then recreates only the synthetic Manager-command permission. The new signed HTTPS query correctly checked the canonical \`user.directory.view\` permission and rejected the test request because that permission row had not been reseeded in the integration fixture. Production migrations already seed this canonical permission; the failure was a missing fixture row, not a Host authentication or SQL connectivity failure.

### 34.2 Correction

Commit \`b59e26c2f53378c75d14f457fd797b26f41eb34b\` recreates the exact \`user.directory.view\` permission (assignable, catalogue v0.3) after the disposable catalogue reset and before the signed HTTPS query test. No production migration, persistent database or permission policy was changed.

**Status: correction committed; owner Windows/PostgreSQL rerun pending.** The previous run is not marked as a passing end-to-end query integration. The next run must show the signed HTTPS query test passing against \`dr_host_integration_poc\`.


## 35. Runtime authorization-metadata read privileges — implementation committed, owner verification pending

The signed HTTPS query request initially passed all unit tests but PostgreSQL returned a generic internal error. The integration path uses the production-like least-privilege Runtime database role.

### 35.1 Root cause

The read-query executor resolves permission assignability from \`dr.permission_catalogue\` and checks ordinary users' grants in \`dr.user_permission_grants\`. The original Runtime role policy deliberately withheld SELECT on both tables because the identity-only Host had not needed them. Query authorization now requires read-only access to this metadata.

### 35.2 Correction

- Added migration 0008, leaving already-checksummed migration 0004 unchanged.
- Granted Runtime SELECT only on \`dr.permission_catalogue\` and \`dr.user_permission_grants\`.
- No INSERT, UPDATE or DELETE permission is granted by this migration.
- Extended PostgreSQL integration assertions to prove Runtime can read both authorization metadata tables but cannot mutate the canonical catalogue or grants.

**Status:** migration and tests committed; Windows/PostgreSQL owner rerun pending. Only disposable \`dr_host_integration_poc\` is used by the integration harness; persistent \`dr_host_poc\` is not reset.


## 36. Runtime privilege fixture assertion corrected — implementation committed, owner rerun pending

The next owner run confirmed migration 0008 applied and the Runtime role could execute SELECT against both authorization metadata tables. The test nevertheless failed on an assertion that expected the permission catalogue to contain rows.

That expectation was wrong: this privilege check runs after the integration harness's first deliberate truncate (line 384) and before it reseeds the canonical \`user.directory.view\` permission for the signed HTTPS query later in the scenario. At this stage the permission and grant tables are intentionally empty. The successful SELECT itself proves the new read privilege; the test should assert the intentional empty state, not require seeded production data before the fixture has created it.

Commit \`698015b66c45395a4727a05832698ab5f0ac1a57\` changes the assertion to expect zero rows and documents the phase ordering. The later HTTPS PostgreSQL integration remains the real proof that the Runtime role can read the seeded canonical permission and execute the authorized query.

**Status:** test expectation corrected; owner Windows/PostgreSQL rerun pending. No schema privilege change beyond migration 0008 is needed.


## 37. User-directory projection narrowed to Runtime's actual column grants — correction committed, owner rerun pending

The owner rerun after the fixture and migration corrections passed all 103 active unit tests but the real PostgreSQL HTTPS query still returned a generic \`INTERNAL_ERROR\`.

### 37.1 Root cause

The account-directory query selected \`dr.users.created_at\`. The existing Runtime least-privilege migration grants SELECT only on a defined list of account columns; \`created_at\` is intentionally absent. PostgreSQL rejected the query at column-level authorization. The generic API error was correct; the projection was not aligned with its database role.

### 37.2 Correction

- Removed \`created_at\` from the account-directory SELECT and response. The first projection now contains only user ID, username, display name, active state and Manager status.
- Added a unit assertion that the SQL never selects \`created_at\`, password hashes, authentication versions or permission grants.
- Added a PostgreSQL privilege assertion proving that Runtime still does not have SELECT on \`dr.users.created_at\`.
- Kept the existing least-privilege policy and migrations 0004/0008 unchanged; no broader database access was granted.

**Status:** correction committed; owner Windows/PostgreSQL verification pending. The next run must prove the signed HTTPS query succeeds while the column-level denial remains in place.

## 38. Owner verification — signed query route and PostgreSQL 18

On 2026-11-27 the owner ran `npm run test:postgres:local` from `D:\dr-sales-host-poc-20261127\host` after fetching commit `d2d023b30503e5d3af169f344b0e1cb08f9c2182`.

- The test guard confirmed `dr_host_migrator@127.0.0.1:5432/dr_host_integration_poc`.
- `npm run check`: PASS.
- `npm run check:windows-service`: PASS; temporary C# service wrapper compiled with SHA-256 `375e56ca4dd78c5013a7b34ba71a86b2c188d3d5da4dcdd5179babec69c8608f`. No service installation or restart was performed.
- `npm test`: 104 discovered, 103 passed, 0 failed, 1 expected PostgreSQL integration skip during the unit phase.
- `npm run test:postgres`: 1 real PostgreSQL 18 integration test passed, 0 failed, 0 skipped.
- The signed HTTPS query route executed successfully through the pinned Client and least-privilege PostgreSQL Runtime identity. The account-directory projection returned the expected Manager row.
- Only disposable `dr_host_integration_poc` was used. The persistent `dr_host_poc`, production SQLite database, production app, packaged Electron executable and LAN listener were not modified or accepted by this test.

This closes owner verification for the signed HTTPS query route and account-directory projection in checklist items 19–20. It does not verify the subsequent patient-directory source head.

## 39. Patient-directory first read slice — implementation committed, owner validation pending

Source head: `e30fcbce2752ed5f14c34bf8e513f6cf68839c1a`.

- Added migration `0009_patient_directory_foundation.sql` for relational patient identity/profile columns and a minimal staff identity anchor for the primary-doctor FK.
- Added a partial unique index for non-null normalized patient national IDs, a unique positive BIGINT file number and a `patient_file_number` counter initialized at 1. The actual transactional number allocator is not implemented in this slice.
- Added generated normalized first/last name and phone search columns, plus `patient.directory.search` with bounded keyset pagination.
- The result projection omits NID, address, clinical history, notes and financial balances. NID is used only in the search predicate for this query.
- Runtime receives column-specific SELECT only. Patient writes and access to unrelated profile columns remain denied.
- R-07 patient-resource scopes are not yet implemented; this first query is Manager-only and ordinary accounts fail closed.
- Unit tests and live PostgreSQL integration assertions cover Persian/Arabic digit and name normalization, NID/landline/mobile/file-number matching, keyset pagination, duplicate NID rejection, NID format validation and Runtime privilege boundaries.
- This source head is **not owner-verified** until the next local `npm run test:postgres:local` passes.

The patient create/edit command, file-number allocator, full patient subresources and SQLite data migration remain open.
## 40. PostgreSQL integration migration-chain root cause — correction committed, owner verification pending

Owner validation on the prior patient-directory source reached:
- Syntax/configuration: PASS.
- Windows service wrapper/installer source compile: PASS; no service installation was performed.
- Unit tests: 108 discovered, 107 passed, 0 failed, 1 expected PostgreSQL integration skip.
- PostgreSQL integration: failed before the patient query with PostgreSQL 42P01, relation dr.patients does not exist, at the Runtime column-privilege assertion in host/test/postgres.integration.test.mjs.

Three-why root-cause analysis:

1. Why did the query fail? The integration test attempted SELECT FROM dr.patients before migration 0009 had created that table.
2. Why was migration 0009 not applied? The integration test manually assembled its migration list only through 0007. Its later rollback test used a synthetic failed migration named/versioned as 0008, so the real 0008 and 0009 migration files were never applied in that scenario.
3. Why did this escape the previous validation? The unit suite uses mock database clients for the directory query and intentionally skips the PostgreSQL integration test. The integration fixture had a second hard-coded migration list and no assertion that all real migrations in the directory were loaded/applied before referencing newer schema objects.

Correction in source head 6fc78f3f21a370cdce3fd43fb0c0de0669bf884a:

- Exported loadMigrations() from the migration runner and added a unit test proving the on-disk SQL migration set is contiguous, ordered and includes migrations 0008 and 0009.
- Updated the real PostgreSQL integration test to load the complete migration directory after its deliberately staged 0001–0007 checks, apply every remaining real migration and verify the patient/staff tables exist before running Runtime projection assertions.
- Moved the synthetic failure/rollback migration to latest real version + 1, so new real migration numbers cannot collide with the test fixture.
- Added required/unique national-ID and unique file-number constraint probes, plus a missing-NID rejection.
- Removed the arbitrary Manager-only ceiling from patient.directory.search; the exact assignable query permission is sufficient for the bounded directory projection. Other patient subresources remain separately permissioned.
- No grant was added to patient INSERT/UPDATE/DELETE, and no unrelated Runtime column access was widened.

Status: source correction committed; owner rerun pending. The prior run is recorded as a failed integration validation, not a pass. The next local run must prove the full 0001–0009 migration chain, Runtime query permissions, patient constraints and signed HTTPS query path together.

## 41. Patient-directory migration SQL tail — owner rerun pending (2026-11-27)

The owner updated the isolated worktree to the branch head after the previous migration-chain correction and ran `npm run test:postgres:local`.

### 41.1 Results

- `npm run check`: PASS.
- `npm run check:windows-service`: PASS; temporary service wrapper SHA-256 `da642ef7a96b7407999c9f577eccc90fd8d993ef706dcf16af7be9d367baaaaa`. No service installation was performed.
- Unit tests: 109 discovered, 108 passed, 0 failed, 1 expected PostgreSQL integration skip during the unit-only phase.
- PostgreSQL 18 integration: FAILED while applying the complete migration set. PostgreSQL returned SQLSTATE `42601` (syntax error at or near `)`) at migration execution from `host/test/postgres.integration.test.mjs:344`, error position 4440.

### 41.2 Three-why root cause

1. **Why did PostgreSQL reject the migration?** Migration `0009_patient_directory_foundation.sql` contained an orphaned table-constraint fragment beginning immediately after the completed `patient_file_number` counter seed. PostgreSQL's reported position 4440 mapped to that extra closing parenthesis.
2. **Why was the fragment present?** The earlier national-ID constraint correction added the correct table-level unique constraint but did not remove the obsolete trailing copy of the constraint/index/grant/seed block. The resulting migration had a valid first section followed by a second, syntactically invalid fragment.
3. **Why was this not caught earlier?** The PostgreSQL integration fixture had previously stopped before applying migration 0009, so it never parsed this file. The migration-directory unit test checked ordering, names and checksums, but not this migration's terminal SQL structure.

### 41.3 Correction

- Removed all content after the first complete `ON CONFLICT (counter_key) DO NOTHING;` patient counter seed. The migration now has one patient-table definition, one national-ID unique constraint, one set of directory indexes/grants, and one final counter seed.
- Added a regression assertion in `host/test/migrate.test.mjs` that the national-ID unique constraint appears exactly once and that the counter seed is the final complete statement.
- Correction commits: `c1f580439cef562372c5c6b2ae9c935a7d554fab` (migration cleanup), with follow-up test assertion commits ending at `c359be3a1da62b3c8d30ade5713f4df4f892c6ac`.

**Status: source correction committed; owner PostgreSQL rerun pending.** The previous integration run is recorded as failed, not passed. The next local run must pass migration application and the full patient-directory/Runtime/HTTPS integration path. The run is still restricted to disposable `dr_host_integration_poc`; persistent `dr_host_poc`, production SQLite, installed Host service and clinic data remain out of scope.

## 42. Owner verification — patient-directory migration and signed HTTPS read slice PASSED (2026-11-27)

The owner updated the isolated Windows worktree to `65a66da70f0b3e49502f6182fb21c0b038024740` and ran `npm run test:postgres:local`.

### 42.1 Results

| Check | Result | Evidence |
|---|---|---|
| `npm run check` | PASS | Host and Electron syntax/configuration checks completed |
| `npm run check:windows-service` | PASS | `WINDOWS_HOST_SERVICE_SOURCE_CHECKS_PASSED`; temporary C# wrapper SHA-256 `871d9d9ae4bb6a822a54583d8bbed1b3b558623df1fe11d1e16a2d8c42892920` |
| `npm test` | PASS | 109 discovered; 108 passed, 0 failed, 1 expected PostgreSQL integration skip during unit phase |
| `npm run test:postgres` | PASS | PostgreSQL 18 disposable integration: 1 passed, 0 failed, 0 skipped |
| Full `npm run test:postgres:local` | PASS | `SUCCESS: all local Host checks and PostgreSQL integration tests passed.` |

### 42.2 Verified patient-directory behavior

- The complete ordered migration chain 0001–0009 applied in the disposable integration database.
- Patient national-ID required/format/uniqueness and positive unique file-number constraints passed their real PostgreSQL assertions.
- Runtime column-level SELECT restrictions were enforced; patient write access and unrelated profile-column access remain denied.
- The signed HTTPS Client queried the bounded patient directory through the real Host/API and least-privilege Runtime database identity.
- The test used only `dr_host_integration_poc` and `dr_host_migrator`; persistent `dr_host_poc`, production SQLite data, installed Host service, production app, packaged Electron executable and LAN listener were not modified or accepted.

### 42.3 Checklist boundary

The patient-directory schema/read/query and complete migration-chain sub-slice is owner-verified. Checklist item 34 remains IN PROGRESS because patient create/edit commands, transactional patient file-number allocation, complete profile workflows and SQLite data migration are still open. Overall checklist remains 23/60 verified (38%); this run does not verify unimplemented business functionality.

**Next code increment:** build and test a typed, signed Host command route with exact command/permission identity, replay protection, transactional audit/idempotency, then implement the first Manager-scoped patient create command using a transaction-safe file-number counter. Do not expose the write route until those boundaries and failure cases are covered.

## 43. First patient-create command and signed Host command boundary — implemented, owner validation pending (2026-11-27)

Source head at this record: `4d50f8d3387389feea8725a9348082c2f979abf8`. The prior owner-verified baseline remains `65a66da70f0b3e49502f6182fb21c0b038024740`; this new batch has not yet been marked passed.

### 43.1 Implemented

- Added a strict Host-owned command registry and `POST /api/v1/commands/{commandId}` route. The route accepts only registered command IDs with an exact command/permission ID match.
- The Client signs the exact raw JSON envelope with the enrolled device Ed25519 key over pinned HTTPS. The Host verifies and consumes the device nonce before command execution.
- The command envelope requires version 1, a UUID idempotency key and a plain-object payload; unexpected top-level fields are rejected.
- Reused `executeAuthorizedCommand` to resolve the user, active device and session from PostgreSQL, enforce the exact permission and resource-scope evaluator, serialize a bounded result, and atomically commit the business write, append-only audit event and idempotency response snapshot. Same-key/same-body retry returns the original snapshot; same key with a different body is a 409 conflict.
- Added command-level PostgreSQL `statement_timeout`, bounded to 100–10000 ms and validated before acquiring a database connection.
- Added the first command, `patient.profile.create`. In this first slice it is deliberately Manager-scoped until patient-resource scopes (R-07) are implemented; no ordinary-user access is inferred from the assignable catalogue entry.
- Validates first/last names, optional profile fields, gender, Jalali birth date, doctor UUID and the ten-digit NID format. Persian/Arabic digits are normalized to ASCII. This slice enforces ten-digit format and uniqueness; a country-specific NID checksum verifier is not yet implemented.
- Registration date is generated by the Host using the clinic's configured time zone. The file number is allocated by a row-locked PostgreSQL counter with `UPDATE ... RETURNING`; no `MAX(file_number)+1` calculation is used.
- Duplicate national ID maps to a conflict response. The NID itself is not returned in the command response or audit detail snapshot.
- Added migration 0010: Runtime can read only `clinic_instance.time_zone` and INSERT only the explicitly listed patient columns. It cannot set `is_active`, UPDATE or DELETE patient rows. Existing counter/audit/idempotency grants are reused.

### 43.2 Added automated coverage — not yet owner-run

- Unit tests for Manager scope, exact permission, Persian digit/date normalization, payload allowlist, malformed fields, counter allocation and duplicate-NID mapping.
- Client test verifies the dotted command ID, bearer session and signed raw command request over pinned HTTPS.
- PostgreSQL integration now exercises the full command route as `dr_host_runtime`: creates a real patient, verifies first file number and server-generated Jalali date, retries idempotently, rejects changed-body key reuse, rejects malformed and duplicate NID, and checks patient/audit/idempotency/counter state.
- Runtime privilege tests assert approved NID INSERT is available, `is_active` override INSERT is denied, patient UPDATE is denied, and direct unrestricted patient INSERT remains denied.

**Status: implementation committed; owner PostgreSQL 18 validation pending.** Do not treat these tests as passed until the owner runs `npm run test:postgres:local` on this source head. The test harness remains limited to disposable `dr_host_integration_poc`. The persistent POC database, existing SQLite clinic store and installed application are outside scope.

### 43.3 Remaining after this slice

Patient edit/archive and complete profile read commands, resource scopes for ordinary staff, verified NID checksum, configurable dropdown reference rows, doctor/staff workflows, renderer forms, concurrency across separate clients and SQLite v26 import/reconciliation remain open.

## 44. Owner PostgreSQL 18 validation — signed patient-create command PASSED (2026-11-27)

Owner ran `npm run test:postgres:local` after updating to `17527e9b100d9b1520595ec516a389bde9aaf9e6`.

- `npm run check`: PASS.
- `npm run check:windows-service`: PASS; temporary C# wrapper SHA-256 `b7b78a522722f09d35670702396dd40480ed9147fd2dd7bc59bf8204687c006b`. This was a source/compile check only, not a service installation or reboot test.
- `npm test`: 117 discovered, 116 passed, zero failed, one expected PostgreSQL integration skip.
- Real PostgreSQL 18 integration: one passed, zero failed, zero skipped.
- The real signed HTTPS Host Client created a patient under `dr_host_runtime`; file number 1 was returned from the transactional counter, and Jalali registration date was generated by the Host using clinic timezone.
- Same key + same body returned the stored result without rerunning the create handler. Same key + changed body returned 409. Malformed NID and duplicate NID returned their expected validation/conflict responses.
- Real DB checks confirmed exactly one patient, next counter 2, one audit event and one idempotency record for the successful create.
- Runtime privileges permit only the approved INSERT column set; direct generic patient INSERT, patient UPDATE and is_active override remain denied.
- Only `dr_host_integration_poc` was used for destructive integration tests. Persistent `dr_host_poc`, production SQLite and the installed clinic application were not reset or modified.

The patient-create slice is now owner-verified. Checklist item 34 remains IN PROGRESS because patient edit/archive, ordinary-user resource scopes, complete profile workflows and SQLite migration are still open.

## 45. Host Preview desktop sample — source added, Windows build/install acceptance pending

This increment adds a separate desktop sample, not a replacement of the legacy SQLite application:
- A dedicated Electron app directory, package metadata and NSIS configuration.
- A Persian RTL renderer for Manager login, patient-directory search and the current patient-create command.
- A narrow Main/Preload IPC boundary with no renderer Node integration, no renderer-supplied query/command IDs and no token or private key exposed to the renderer.
- The Main process dynamically loads only the Host Client's local source bundle and uses DPAPI CurrentUser device identity plus pinned HTTPS.
- A Windows installation orchestrator applies forward-only migrations to a confirmed persistent `_poc` database, checks bootstrap state, bootstraps only an empty clinic, installs/validates the loopback service, transfers the public trust bundle without overwriting a mismatch, verifies pinned HTTPS readiness and invokes the separate NSIS installer.
- The integration test DB is rejected as an installation destination. No schema reset, truncation, SQLite file change or production app rewrite is part of this sample.
- The uninstall wrapper removes service registration only and deliberately preserves PostgreSQL data, DPAPI config, TLS identity/trust, device key and logs.

**Not yet built or installed on Windows.** This source must first pass the owner's local Host validation, then the NSIS build and real install/login/search/create/uninstall acceptance. Items 24, 25 and 57 are IN PROGRESS. The preview is a small owner-feedback sample, not the finished clinic product or a sales release.

## 46. Latest owner-run Windows + PostgreSQL 18 validation — all local Host checks PASSED (2026-11-29)

Exact source head: `bcc8bade8a0b94e4aad405a425f2157a8b7caf6d`.

The owner ran `npm run test:postgres:local` after fast-forwarding the Windows Host worktree to this commit. The script completed with:

```text
SUCCESS: all local Host checks and PostgreSQL integration tests passed.
```

- Toolchain/syntax/configuration stage: PASS (Node 26.13.1, npm 11.20.0, PostgreSQL 18.7, pg 8.23.1).
- Windows service source/parser and temporary wrapper compilation stage: PASS; wrapper SHA-256 `9768ba3bd503be82362810b3389bc06b9153c7ec2b778188b00b71fde0c7fe2a`. No SCM install, upgrade, restart or uninstall was run.
- Unit suite: 531 tests, 530 passed, 0 failed, 1 expected integration skip in the unit-only phase.
- PostgreSQL integration: 1 passed, 0 failed, 0 skipped on the dedicated disposable database `dr_host_integration_poc` using the migrator role.
- The live PostgreSQL test reported the single integration case for migrations, constraints, Manager guard, audit and numbers as PASS.
- This owner-run result updates the evidence baseline; it does not close the Windows service's unresolved normal-upgrade failure, Host Preview packaging/installation, multi-client acceptance, SQLite migration, recovery/backup scheduling or production-readiness gates.
- The separate SQLite production application and its live clinic data were not included in this POC test path.


## 47. Normal Windows Host upgrade diagnosis and startup-readiness correction — owner validation pending (2026-11-29)

The owner supplied the installed Host log after the normal upgrade rollback. The log establishes the failure sequence:

- The private Node 24.22.3 runtime passed the Windows CNG and Node CSPRNG preflights.
- During `backfillDualCalendarDates`, PostgreSQL refused `127.0.0.1:5432` with `ECONNREFUSED`; the child exited and SCM recovery retried the service approximately once per minute.
- At 19:40:58 UTC, a later SCM start completed the same backfill and began listening on `127.0.0.1:48321`.
- The log contained no `service-bootstrap.log`; the relevant evidence was in `host-service.log`.

This identifies a PostgreSQL availability/startup-order race, not a CSPRNG defect. Source correction commit `015f7a628b1f867d0152c873f1bc68eea5c9ae65`:

1. Starts the HTTPS listener before database startup backfill, allowing the Windows service wrapper to complete its own startup promptly.
2. Keeps every operational API request gated with `503 HOST_STARTING` and keeps `/health/ready` at `503 not_ready` until the idempotent backfill finishes. `/health/live` remains independent of database readiness.
3. Retries only recognised transient PostgreSQL connection/startup errors, with exponential backoff capped at five seconds and a five-minute total retry window. Authentication, schema, data-conversion and other permanent errors are not retried.
4. Extends the staged-upgrade pinned HTTPS/PostgreSQL readiness polling window to six minutes so it can observe bounded Host initialization rather than rolling back during PostgreSQL startup.

Automated tests cover transient versus permanent failures, retry deadline, cancellation, API/readiness gating and the upgrade wait contract. **Status: source correction committed; owner test pending.** Item 09 remains IN PROGRESS until the corrected source passes focused/unit validation and the owner completes a normal elevated upgrade, then clean-machine, reboot/logoff, unexpected child crash recovery and uninstall checks. No PostgreSQL data reset, migration, production SQLite change or live clinic-data access is part of this correction.

## Host Preview insurance administration — initial slice — 2026-11-29

- Added a Manager-only RTL insurer/contract administration panel to the separate Host Preview.
- The panel reads the bounded insurance directory and supports insurer and contract creation through dedicated fixed IPC handlers. Main-process payload validation rejects unknown fields, malformed UUIDs, malformed Jalali date shapes, control characters and oversized text before Host calls.
- Main IPC explicitly requires the active session to be a Manager. It does not expose a generic renderer-to-Host command bridge. The Host still performs the authoritative command authorization, scope, database validation, audit and idempotency.
- Regression tests were added for the fixed Preview IPC/renderer surface and bounded insurer directory query.
- Validation is PENDING OWNER EXECUTION. No Preview package was built or installed in this change, and no PostgreSQL data or installed service was touched.
- Checklist item 36 moves to IN PROGRESS. Verified deliverables remain 25/60; in-progress 13; not-started 22.
## Host Preview tariff administration — 2026-11-29

- Extended the Manager-only insurance panel with tariff-version selection, explicit version ordering, effective dates, tariff-line entry and draft activation.
- Each action uses a fixed preload method and fixed Main IPC channel. Main enforces Manager session and field/amount constraints; Host remains authoritative for permissions, active contract, draft-only line writes, non-empty version activation and activation/deactivation serialization.
- The query follows Host cursors and fails closed above 2,000 rows rather than presenting an incomplete result as complete.
- A package/IPC regression test now covers the new wiring. It has not yet been executed by the owner at this point; Windows UI acceptance remains outstanding.

## Host Preview contract and tariff-line editing — 2026-11-29

- Host Preview now exposes the existing contract edit, contract activate/deactivate and draft tariff-line edit operations through separate fixed IPC channels. All handlers require a Manager session and validate the exact payload field allowlist before forwarding one fixed Host command.
- Contract edits include the expected `updated_at_utc` token and a required reason; stale edits are rejected by Host version-conflict handling. Contract status transitions require a reason and preserve the Host's tariff-active deactivation guard.
- Draft tariff-line edits require a reason and preserve the Host's prohibition on editing non-draft versions or lines already referenced by treatment events. Rial and percentage values use the same bounds as line creation.
- Preview adds explicit edit/cancel controls, contract status actions and visible action columns. The directory now returns contract notes independently from insurer notes so editing one cannot overwrite the other.
- Source/IPC regression assertions have been extended. Validation of this new editing increment is pending the owner's next Windows check; item 36 remains IN PROGRESS and verified totals do not change.
