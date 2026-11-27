# 40 — DR PostgreSQL Rewrite — Live Execution Checklist v0.1

## Purpose and rules

This is the live, evidence-based execution board for the PostgreSQL rewrite. Document 35 remains the detailed implementation/release specification; document 37 defines the disposable POC boundaries; document 38 records test evidence. This document makes the remaining work visible in one place.

**Scope:** the replacement DR clinic application, not the older SQLite release/install checklist. The old application remains untouched until a separately approved cutover.

**Status meanings**
- [x] VERIFIED — implementation or design deliverable is complete and has evidence for the exact source/commit/environment.
- [~] IN PROGRESS — work exists, but one or more acceptance conditions remain.
- [ ] NOT STARTED — no qualifying implementation evidence yet.
- [!] BLOCKED — a named dependency or owner decision prevents progress.

A check mark is never awarded for a document alone where the item requires working code. Design-only completion is explicitly labelled. A test is not repeated just because an unrelated commit changes; only affected automated suites are rerun, while clean-install/restore acceptance is reserved for the final package path.

## Current progress snapshot — 2026-11-27

- Implementation branch: `implementation/postgresql-host-poc-20261127`
- Last owner-verified test baseline: `65a66da70f0b3e49502f6182fb21c0b038024740`
- Current implementation head: signed typed command route + first patient-create command `4d50f8d3387389feea8725a9348082c2f979abf8` (owner validation pending)
- Checklist closure: **23 / 60 items verified (38%)**
- In progress: **3 items**
- Not started: **34 items**
- The patient-directory read slice in item 34 is owner-validated. The first Manager-scoped create command and transactional file-number allocation are now implemented but not yet owner-validated; patient edit, complete profile workflows and SQLite data migration remain open.
- The percentage is the count of checklist deliverables closed, with each line counted once. It is not an effort-weighted estimate and does **not** mean the product is 35% sale-ready. Business modules, migration, installer and final acceptance are still outstanding.

## A. PostgreSQL and Host foundation

- [x] **01.** Dedicated implementation branch and safe POC boundaries are in place; production branch, live SQLite data and clinic installation are excluded.
- [~] **02.** Pin Node/PostgreSQL/driver versions and commit/review a reproducible dependency lockfile. Runtime pins are recorded; the lockfile is not yet committed in this branch.
- [x] **03.** Persistent PostgreSQL 18.7 POC environment is available on loopback.
- [x] **04.** Local PostgreSQL test harness validates its target and uses the disposable `dr_host_integration_poc` database.
- [x] **05.** Ordered, checksummed, transactional migration runner is implemented and tested.
- [x] **06.** Separate migrator/runtime database roles and runtime least-privilege restrictions are tested.
- [x] **07.** Initial relational Host foundation exists: clinic identity, accounts/permissions, audit, idempotency, guard and transactional number counters.
- [x] **08.** Health/readiness endpoints, database readiness behavior and loopback-only defaults are tested.
- [~] **09.** Windows Host service lifecycle is not fully accepted yet: wrapper source/temporary compile checks pass and owner has exercised service operation, but clean-machine install, boot, logout, process-crash recovery and upgrade/uninstall acceptance remain open.

## B. Host identity and security

- [x] **10.** Opaque tokens, password hashing, Ed25519 device proof and signed-request primitives have unit coverage.
- [x] **11.** First Manager bootstrap is transactional, guarded against repeat setup and failure-injection tested.
- [x] **12.** Client device private-key protection uses Windows DPAPI CurrentUser; a real Windows round trip passes.
- [x] **13.** Host TLS identity provisioning and Windows DPAPI LocalMachine protection have tests.
- [x] **14.** Host trust bundle, certificate/SPKI pinning and pinned HTTPS client behavior have positive and substitution-rejection tests.
- [x] **15.** Manager-approved, short-lived, single-use device enrollment challenge and signed proof are implemented and tested.
- [x] **16.** Password login, device-bound sessions, lockout/throttling, session invalidation, device revocation and logout have integration coverage.

## C. Authorization, API and Electron client boundary

- [x] **17.** The 159-command permission catalogue, command contract matrix and role presets are documented and reconciled. **Design artifact verified; runtime coverage is tracked separately in item 55.**
- [x] **18.** The base Host mutation authorization path checks permission/scope before the handler and tests transaction, audit and idempotency behavior.
- [x] **19.** Typed read/query envelope is implemented and unit-tested: versioned criteria, bounded page/cursor, strict fields and request/response caps. Signed HTTPS query routing passed the owner PostgreSQL 18 integration run on 2026-11-27.
- [x] **20.** Read-only Host query executor is implemented and tested: server-resolved session/actor, exact permission, mandatory scope, read-only transaction, statement timeout and bounded response. The signed HTTPS route and Manager-scoped account-directory query passed the owner PostgreSQL 18 integration run on 2026-11-27.
- [x] **21.** Electron Main/Preload Host bridge is opt-in, disabled by default and fails closed.
- [x] **22.** IPC rejects untrusted renderer calls and renderer-supplied identity/permission/URL authority; access tokens are not returned to the renderer.
- [x] **23.** Real Host child process + PostgreSQL + DPAPI-backed Client + Electron bridge IPC-harness login/session/logout integration passes; database session revocation is verified.
- [ ] **24.** Native Electron executable/package launches and runs the bridge against the Host; IPC-harness proof alone is not enough.
- [ ] **25.** Actual renderer login/session UI is integrated with Host and does not report false success.
- [ ] **26.** First-device enrollment and Host trust transfer/configuration UX is implemented and tested.
- [ ] **27.** Production client no longer depends on generic local SQLite collection persistence or falls back to an empty/local clinic when Host is unavailable. This is a later, separately controlled cutover.
- [ ] **28.** Two or more clients use the same Host concurrently; permission revocation, duplicate retries and network interruptions are tested across clients.

## D. Jalali calendar and financial precision

- [x] **29.** One Borkowski-based Jalali engine provides canonical dates, date arithmetic and day-level round-trip/boundary tests.
- [x] **30.** PostgreSQL JalaliDate domain/migration enforces valid dates and has passed the real PostgreSQL integration run.
- [ ] **31.** Official 1405/1406 calendar PDFs are archived and every date, weekday and holiday is represented in reviewed machine-readable vectors and compared against the engine.
- [ ] **32.** Rial and exact percentage values remain exact across PostgreSQL, Host JSON/API and UI calculations, including values beyond JavaScript's safe integer range.

## E. Clinic business domains

- [ ] **33.** Approved relational DDL for all operational clinic domains is implemented; no whole-record JSON/JSONB business storage and no pre-seeded insurers/tariffs.
- [~] **34.** Patient-directory query is registered under its exact assignable permission; the permission authorizes the bounded directory projection without an extra Manager-only role ceiling. The relational patient table enforces required normalized 10-digit unique national ID and unique positive file number. **Owner PostgreSQL 18 validation of migrations 0001–0009, constraints, Runtime column grants and signed HTTPS directory query PASSED on 2026-11-27.** The first Manager-scoped `patient.profile.create` command, signed command route, idempotency/audit transaction, Jalali registration date and atomic counter allocator are implemented; migration 0010 limits Runtime INSERT to approved columns. This new write batch awaits owner PostgreSQL 18 validation. Patient edit, ordinary-user resource scopes, full profile workflows and SQLite data migration remain open.
- [ ] **35.** Appointments, edits/cancellations, follow-ups, patient linking, Jalali calendar and clinic workday/holiday rules are implemented.
- [ ] **36.** Insurers, contracts, tariff versions/lines, ordering, activation/deactivation and contract expiry rules are implemented without hard-coded insurer/tariff data.
- [ ] **37.** Treatment modes A/B/C/D, immutable financial snapshots, corrections and non-overridable Mode D confidentiality are implemented.
- [ ] **38.** Patient receipts, discounts, zero receipts, patient ledger, debt/credit, overpayment and reversals are implemented without manual balance editing.
- [ ] **39.** Installment plans, downpayments/prepayments, schedules and payment allocations are implemented without double counting.
- [ ] **40.** Claim workflow, review/closure, insurer receipts and insurer receivable reconciliation are implemented.
- [ ] **41.** Staff/assistant profiles, multi-doctor shift counting, attendance, compensation terms and payroll adjustments are implemented.
- [ ] **42.** Doctor commission accrual, quarterly/periodic buckets, receipt allocation and payment history are implemented.
- [ ] **43.** Inventory catalogue, opening balances and auditable inbound/outbound stock movements are implemented.
- [ ] **44.** Expenses, workday open/close/reopen and accounting summaries are implemented.
- [ ] **45.** Dashboards, reports, previews, print/export and the required PDF forms are implemented with permission-safe projections.
- [ ] **46.** Clinic settings, configurable dropdown values, doctors, users, account permissions and technical feature locks are implemented in the new Host-backed workflow.

## F. SQLite v26 migration and reconciliation

- [ ] **47.** A read-only encrypted SQLite v26 extractor validates integrity, schema version, migration history and source hash without changing the source.
- [ ] **48.** All 20 source collections, nested arrays, settings, counters and metadata are mapped deterministically to normalized PostgreSQL rows.
- [ ] **49.** Disposable staging migration produces source/target counts, exact Rial differences and UUID/path-level issue reports; every blocking issue is resolved.
- [ ] **50.** Repeated migration, failure/rollback, number high-water marks, attachments, permissions and ledger/claim/payroll/inventory reconciliation pass.
- [ ] **51.** Live clinic migration is rehearsed and approved with a verified backup, cutover window and rollback plan. **Requires a separate explicit owner approval; never performed automatically.**

## G. Operations, quality and recovery

- [ ] **52.** Host-owned daily backup runs independently of UI lifetime with the approved seven-day retention and integrity verification.
- [ ] **53.** Restore to an isolated replacement Host, recovery-key handling, attachment recovery and rollback are successfully rehearsed.
- [ ] **54.** Representative 100k/1m-row synthetic performance and query-plan tests meet agreed response/lock/memory budgets.
- [ ] **55.** All 159 command/query IDs have allow/deny, role/scope, projection and permission-revocation coverage.
- [ ] **56.** Failure-injection and concurrency suites cover business writes, counters, ledger allocation, claims, installments, stock, retries and lost API responses.

## H. Packaging and sale acceptance

- [ ] **57.** Clean Windows 11 Host install/update/uninstall works for the agreed deployment profiles without silently deleting clinic data or recovery material.
- [ ] **58.** Client-only setup, enrollment, Host trust, LAN firewall/TLS isolation and multi-PC acceptance pass; clients cannot connect directly to PostgreSQL.
- [ ] **59.** Full Persian RTL UI, Jalali dates/calendar, role-specific clinic workflows, printing and owner acceptance pass on the release candidate.
- [ ] **60.** Signed release artifacts, update manifest, rollback/support procedures, recovery guide and final evidence bundle are ready.

## Latest verified batch — 2026-11-27

Commit: `d2d023b30503e5d3af169f344b0e1cb08f9c2182`

Owner ran `npm run test:postgres:local` successfully:
- `npm run check`: PASS.
- `npm run check:windows-service`: PASS; temporary C# wrapper compiled (SHA-256 `375e56ca4dd78c5013a7b34ba71a86b2c188d3d5da4dcdd5179babec69c8608f`). This is a source/compile check, not a service installation/reboot test.
- `npm test`: 104 tests discovered, 103 passed, 0 failed, 1 expected PostgreSQL integration skip in the unit phase.
- `npm run test:postgres`: 1 real PostgreSQL 18 integration test passed, 0 failed, 0 skipped.
- End-to-end bridge test used a real spawned HTTPS Host child, the actual file-backed Client factory, DPAPI-protected device key, pinned Host trust and PostgreSQL runtime role. Login, session retrieval and logout succeeded; token was not returned over IPC and the session row was revoked.
- Only disposable `dr_host_integration_poc` was used. The persistent `dr_host_poc`, production SQLite data, production install, native Electron packaged runtime and LAN listener were not changed/tested.

## Current implementation batch — signed HTTPS query route and first safe projection

- Added the Host-owned \`user.directory.view\` query registry entry mapped to the existing canonical permission with the identical ID.
- Added \`POST /api/v1/queries/{queryId}\`; exact raw request bytes are verified with the enrolled device signature and replay-protected nonce before the read-only executor runs.
- Added a Manager-only account directory projection with strict criteria, stable keyset paging and an explicit minimal field allowlist. Password hashes and authentication/session/device secrets are not selected or returned.
- Added \`HostIdentityClient.query()\` for signed requests over pinned HTTPS and a live disposable PostgreSQL integration call.
- **Status:** source committed in `d2d023b30503e5d3af169f344b0e1cb08f9c2182`; owner Windows/PostgreSQL verification PASSED on 2026-11-27. Items 19–20 include the signed HTTPS route and Manager-scoped account-directory projection.

## Patient directory and integration-migration correction — owner verification pending

- Migration `0009_patient_directory_foundation.sql` creates typed patient identity/profile columns, a required normalized 10-digit national ID with a unique constraint, a unique positive BIGINT file number, Jalali dates, normalized search columns and the primary-doctor FK.
- `patient.directory.search` uses the existing signed HTTPS query route. It supports file number, national ID, landline/mobile and first/last name; Persian/Arabic digits and common Arabic Yeh/Kaf variants normalize consistently. Results are bounded and keyset-paginated.
- The directory projection returns patient ID, file number, names, phone/mobile, Jalali registration date and active state. It does not return national ID, address, clinical history, notes or financial balances.
- The exact assignable `patient.directory.search` permission is the authorization boundary. No extra Manager-only restriction is imposed; a regular account with this exact grant can query the directory. This does not grant full patient-profile, medical-history, balance, dental-chart or referral access.
- Runtime has column-level SELECT only for the projection and search predicates. Patient writes and unrelated profile columns remain denied.
- Patient create/edit, transactional file-number allocation, complete clinical/financial subresources, full SQLite migration and UI remain open. Item 34 is in progress, not complete; the 23/60 verified count is unchanged.
- **Source head:** `6fc78f3f21a370cdce3fd43fb0c0de0669bf884a`. Owner rerun is required before this slice is marked verified.

## Latest owner-verified patient-directory slice — 2026-11-27

Source commit: `65a66da70f0b3e49502f6182fb21c0b038024740`

Owner ran `npm run test:postgres:local` from the isolated Windows worktree:
- `npm run check`: PASS.
- `npm run check:windows-service`: PASS; temporary C# wrapper compiled (SHA-256 `871d9d9ae4bb6a822a54583d8bbed1b3b558623df1fe11d1e16a2d8c42892920`). This was not a service installation or lifecycle test.
- `npm test`: 109 discovered, 108 passed, 0 failed, 1 expected PostgreSQL integration skip in the unit-only phase.
- `npm run test:postgres`: 1 real PostgreSQL 18 integration test passed, 0 failed, 0 skipped.
- Final result: `SUCCESS: all local Host checks and PostgreSQL integration tests passed.`
- The verified database was `dr_host_integration_poc`, role `dr_host_migrator`. The test applied the full migration chain 0001–0009, checked patient constraints and Runtime privileges, and exercised the signed HTTPS patient-directory query with the disposable PostgreSQL Runtime role.
- The persistent `dr_host_poc`, production SQLite data, installed service, packaged Electron runtime and LAN listener were not modified or accepted by this run.

**Checklist effect:** item 34 remains IN PROGRESS, but its patient-directory schema + read/query + migration-chain verification sub-slice is now owner-verified. Patient create/edit, safe transactional file-number allocation, broader patient profile commands and SQLite migration remain unimplemented. Overall verified checklist count stays 23/60.

## Next execution batch

After this directory slice passes owner validation, build the typed Host command HTTP boundary and its idempotent signed request handling, then add Manager-scoped patient creation with transactional `patient_file_number` allocation. Do not expose patient writes until the command route and atomicity/failure tests pass. R-07 remains a separate scope decision; no ordinary-account patient access is inferred.
Every batch closes its code, affected tests and execution-log entry before moving on. Previously passed install/login evidence is reused unless the artifact or test path changes.
