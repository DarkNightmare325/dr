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
- Last owner-verified test baseline: `87c29ead992eed042d6a568586963ed1dd04afa9`
- Current implementation head: `75c74c9f6536e3c46faee8669bfa4886098668c1` (query batch verification pending)
- Checklist closure: **21 / 60 items verified (35%)**
- In progress: **4 items**
- Not started: **35 items**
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
- [~] **19.** A typed read/query envelope foundation is implemented (version, criteria, bounded page size/cursor and response cap); HTTP routing and query-specific schemas remain open.
- [~] **20.** A read-only Host query executor now resolves session/actor, checks exact permission and mandatory scope, applies a statement timeout and caps results; HTTP route integration and production safe projections remain open.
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
- [ ] **34.** Patient profiles, editing, duplicate-national-ID prevention, file numbering and directory search are implemented through typed Host commands/queries.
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

Commit: `87c29ead992eed042d6a568586963ed1dd04afa9`

Owner ran `npm run test:postgres:local` successfully:
- `npm run check`: PASS.
- `npm run check:windows-service`: PASS; temporary C# wrapper compiled. This is a source/compile check, not a service installation/reboot test.
- `npm test`: 86 tests discovered, 85 passed, 0 failed, 1 expected PostgreSQL integration skip in the unit phase.
- `npm run test:postgres`: 1 real PostgreSQL 18 integration test passed, 0 failed, 0 skipped.
- End-to-end bridge test used a real spawned HTTPS Host child, the actual file-backed Client factory, DPAPI-protected device key, pinned Host trust and PostgreSQL runtime role. Login, session retrieval and logout succeeded; token was not returned over IPC and the session row was revoked.
- Only disposable `dr_host_integration_poc` was used. The persistent `dr_host_poc`, production SQLite data, production install, native Electron packaged runtime and LAN listener were not changed/tested.

## Current implementation batch — query/read authorization foundation

- Added a typed version-1 query envelope with strict top-level/page fields, criteria object, bounded cursor pagination and response-size validation.
- Added a Host-only query executor using a repeatable-read, read-only PostgreSQL transaction, server-resolved session/actor, exact permission, mandatory resource scope and statement timeout. It now emits a versioned response envelope and rejects more result rows than the requested limit, malformed cursors, non-object rows, extra result fields and responses above 64 KiB.
- Added unit cases for versioning, malformed/oversized inputs, exact permission, denial-before-handler, scope enforcement, invalid session/device, timeout, rollback and result caps.
- **Status:** implementation is committed, but the owner Windows validation is still pending. Items 19–20 remain IN PROGRESS until that command passes; HTTP routing and query-specific business projections remain later work.

## Next execution batch

After the owner test passes, the next batch will integrate the typed query registry into the Host HTTPS API and add a first synthetic read projection. No patient/appointment production UI or SQLite cutover will be wired in this step.

Every batch closes its code, affected tests and execution-log entry before moving on. The user is only asked to run a local command when owner-machine evidence is needed; previously passed install/login evidence is reused unless the artifact or test path changes.
