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

## Current progress snapshot — 2026-11-29

- Implementation branch: `implementation/postgresql-host-poc-20261127`
- Latest owner-run validation baseline: `bcc8bade8a0b94e4aad405a425f2157a8b7caf6d` (full `npm run test:postgres:local` passed on Windows on 2026-11-29). Syntax/config and Windows service wrapper checks passed; 531 unit tests were discovered, 530 passed, zero failed, and one expected PostgreSQL integration skip occurred in the unit-only phase; the dedicated PostgreSQL 18 disposable integration test passed 1/1 with zero skips. This is automated local validation only: it does not prove real SCM install/upgrade/uninstall acceptance, Preview package owner acceptance, multi-PC use, UI/E2E acceptance or production backup scheduling.
- Local PostgreSQL test-launcher hardening (2026-11-28): the Windows runner reads separate migrator/runtime secrets from the ignored local `.env`, provisions only the named disposable container/database, and applies the integration connection as a temporary process-level override. The owner successfully ran the updated launcher at `5800de4`; the effective target was `dr_host_integration_poc`, and the ordinary Host `.env` was not rewritten. A subsequent hardening change suppresses psql standard output during role provisioning so password-bearing generated SQL is not echoed.
- Checklist closure: **25 / 60 items verified (42%)**
- In progress: **13 items** (09, 24, 25, 26, 31, 34, 35, 36, 41, 42, 43, 55, 57)
- Not started: **22 items**
- The latest payroll implementation increment moved items 41 and 42 from NOT STARTED to IN PROGRESS. Item 26 is now IN PROGRESS after adding the separate Host Preview enrollment/trust-transfer workflow; it remains unverified until Windows packaging and owner acceptance. Neither item is closed: staff directory/profile workflows remain incomplete; doctor commission now has source-basis accrual generation, cadence enforcement and append-only payment reversals; insurer settlement date reconciliation is implemented, while the commission UI and broader financial reconciliation remain incomplete.
- Item 34 now includes owner-validated patient creation, server-generated Jalali registration date, atomic file numbering, duplicate-NID rejection, and transactional audit/idempotency. Patient editing, ordinary-user resource scopes and the remaining patient workflows are open.
- A separate Host Preview sample is being prepared for real owner feedback. It is not the current SQLite application, not a data cutover, and not a sales-ready product.
- The percentage is the count of checklist deliverables closed, with each line counted once. It is not an effort-weighted estimate and does **not** mean the product is 42% sale-ready. Business modules, migration, installer and final acceptance are still outstanding.

## A. PostgreSQL and Host foundation

- [x] **01.** Dedicated implementation branch and safe POC boundaries are in place; production branch, live SQLite data and clinic installation are excluded.
- [x] **02.** Node `26.13.1`, npm `11.20.0`, PostgreSQL `18.7` and `pg` `8.23.1` are pinned. `host/package-lock.json` commits the complete npm v3 dependency graph with registry URLs and SHA-512 integrity values; CI uses `npm ci` and verifies manifest/runtime/lock consistency. Owner completed a clean `npm ci` (14 packages) and `npm run test:postgres:local` on Windows on 2026-11-28: toolchain/syntax checks PASS, Windows service source/compile checks PASS, unit tests 405 PASS, 0 FAIL, 1 expected PostgreSQL integration skip (406 discovered), and the dedicated PostgreSQL 18 integration test 1/1 PASS. Final script result: `SUCCESS: all local Host checks and PostgreSQL integration tests passed.`
- [x] **03.** Persistent PostgreSQL 18.7 POC environment is available on loopback.
- [x] **04.** Local PostgreSQL test harness validates its target and uses the disposable `dr_host_integration_poc` database.
- [x] **05.** Ordered, checksummed, transactional migration runner is implemented and tested.
- [x] **06.** Separate migrator/runtime database roles and runtime least-privilege restrictions are tested.
- [x] **07.** Initial relational Host foundation exists: clinic identity, accounts/permissions, audit, idempotency, guard and transactional number counters.
- [x] **08.** Health/readiness endpoints, database readiness behavior and loopback-only defaults are tested.
- [~] **09.** Windows Host service lifecycle implementation includes a private SHA-256-verified Node 24.22.3 runtime, staged upgrade, protected DPAPI configuration validation, pinned HTTPS/PostgreSQL readiness and automatic binary rollback; uninstall waits for SCM deletion without deleting ProgramData or database data. Owner's 2026-11-29 log review identified the normal-upgrade failure: the new Host process reached the dual-calendar backfill while PostgreSQL was not yet accepting loopback connections (`ECONNREFUSED 127.0.0.1:5432`); Windows SCM recovery eventually succeeded at 19:40:58 UTC and the Host began listening on `127.0.0.1:48321`. The failure was PostgreSQL startup ordering, not the Node CSPRNG preflight. Source correction commit `015f7a628b1f867d0152c873f1bc68eea5c9ae65` starts the HTTPS listener first while returning `503` for operational APIs and `/health/ready` until the backfill is complete; transient PostgreSQL startup failures receive bounded retry (up to five minutes), and staged-upgrade readiness waits up to six minutes. **Owner validation pending on this correction. Still IN PROGRESS** pending a successful normal upgrade, clean-machine behavior, reboot/logoff, unexpected child-process crash recovery, and uninstall.

## B. Host identity and security

- [x] **10.** Opaque tokens, password hashing, Ed25519 device proof and signed-request primitives have unit coverage.
- [x] **11.** First Manager bootstrap is transactional, guarded against repeat setup and failure-injection tested.
- [x] **12.** Client device private-key protection uses Windows DPAPI CurrentUser; a real Windows round trip passes.
- [x] **13.** Host TLS identity provisioning and Windows DPAPI LocalMachine protection have tests.
- [x] **14.** Host trust bundle, certificate/SPKI pinning and pinned HTTPS client behavior have positive and substitution-rejection tests.
- [x] **15.** Manager-approved, short-lived, single-use device enrollment challenge and signed proof are implemented and tested.
- [x] **16.** Password login, device-bound sessions, lockout/throttling, session invalidation, device revocation and logout have integration coverage.

## C. Authorization, API and Electron client boundary

- [x] **17.** The 182-operation permission catalogue, command contract matrix and role presets are documented and reconciled. **Design artifact verified; runtime coverage is tracked separately in item 55.**
- [x] **18.** The base Host mutation authorization path checks permission/scope before the handler and tests transaction, audit and idempotency behavior.
- [x] **19.** Typed read/query envelope is implemented and unit-tested: versioned criteria, bounded page/cursor, strict fields and request/response caps. Signed HTTPS query routing passed the owner PostgreSQL 18 integration run on 2026-11-27.
- [x] **20.** Read-only Host query executor is implemented and tested: server-resolved session/actor, exact permission, mandatory scope, read-only transaction, statement timeout and bounded response. The signed HTTPS route and Manager-scoped account-directory query passed the owner PostgreSQL 18 integration run on 2026-11-27.
- [x] **21.** Electron Main/Preload Host bridge is opt-in, disabled by default and fails closed.
- [x] **22.** IPC rejects untrusted renderer calls and renderer-supplied identity/permission/URL authority; access tokens are not returned to the renderer.
- [x] **23.** Real Host child process + PostgreSQL + DPAPI-backed Client + Electron bridge IPC-harness login/session/logout integration passes; database session revocation is verified.
- [~] **24.** A separate native Electron Host Preview app now has a dedicated NSIS build definition and Main/Preload IPC bridge to the pinned Host Client. Package build, installation and Windows launch against the real Host have not yet been owner-verified. This does not rewire or replace the current SQLite application's Electron entry point.
- [~] **25.** A separate Persian RTL Host Preview renderer now exercises Manager login, safe patient-directory search and patient creation through narrow IPC methods; errors are surfaced without false success. The preview is not yet installed or owner-tested, and it is not the finished production renderer.
- [~] **26.** Host Preview now has a trust-bundle import flow (certificate and pin validation against the loopback Host), DPAPI-protected pending Ed25519 key creation, a public enrollment-request export, Manager-only challenge issuance, and candidate-device challenge completion. Pending key and request are cross-checked before use; the private key never leaves the candidate device. Unit coverage was added for request fingerprint validation and challenge shape/expiry. The flow is source-complete but has not been run or packaged on Windows; first-manager bootstrap and owner acceptance remain open.
- [ ] **27.** Production client no longer depends on generic local SQLite collection persistence or falls back to an empty/local clinic when Host is unavailable. This is a later, separately controlled cutover.
- [ ] **28.** Two or more clients use the same Host concurrently; permission revocation, duplicate retries and network interruptions are tested across clients.

## D. Jalali calendar and financial precision

- [x] **29.** One Borkowski-based Jalali engine provides canonical dates, date arithmetic and day-level round-trip/boundary tests.
- [x] **30.** PostgreSQL JalaliDate domain/migration enforces valid dates and has passed the real PostgreSQL integration run.
- [~] **31.** The official 1405 source has been identified and 12 published month-start weekday/Gregorian anchors are covered by a 365-day traversal and round-trip regression. The 1406 year-start reference is also covered. The original PDFs are not yet archived or fully inspected, and complete per-day weekday/occasion/holiday vectors for both years remain outstanding.
- [ ] **32.** Rial and exact percentage values remain exact across PostgreSQL, Host JSON/API and UI calculations, including values beyond JavaScript's safe integer range.

## E. Clinic business domains

- [ ] **33.** Approved relational DDL for all operational clinic domains is implemented; no whole-record JSON/JSONB business storage and no pre-seeded insurers/tariffs.
- [~] **34.** Patient-directory query is registered under its exact assignable permission; the permission authorizes the bounded directory projection without an extra Manager-only role ceiling. The relational patient table enforces required normalized 10-digit unique national ID and unique positive file number. **Owner PostgreSQL 18 validation of migrations 0001–0010, Runtime column grants, signed HTTPS directory query and the Manager-scoped patient-create command PASSED on 2026-11-27.** The create flow commits patient, audit and idempotency in one transaction, allocates file numbers atomically and generates the Jalali registration date using the clinic time zone. Migration 0010 limits Runtime INSERT to approved columns. Patient edit, ordinary-user resource scopes, full profile workflows and SQLite data migration remain open.
- [~] **35.** Host Preview exercises bounded Jalali schedule queries and appointment CRUD/status/follow-up. Host serializes doctor and patient schedule resources and rejects overlapping active appointments for the same patient across different doctors, including create, prospect linking and rescheduling. A new Manager-only relational clinic policy defines all seven weekly days and up to four non-overlapping intervals per open day; dated open/closed exceptions override the weekly rule, and create/reschedule checks are enforced inside the Host transaction under a shared policy lock (policy edits take the exclusive lock). Incomplete weekly setup fails closed. Official holidays remain informational warnings and require an explicit clinic exception to close a date. Focused unit/contract/query coverage has been added; Windows execution, policy owner acceptance and full role-specific production UI remain open. This is not the production SQLite application.
- [~] **36.** Insurer, contract and versioned tariff Host operations exist without seeded insurers/tariffs. Host Preview now includes a Manager-only RTL screen to list insurers/contracts, create insurers/contracts, edit contract terms with expected-version conflict checks and a required reason, activate/deactivate contracts with a required reason, create explicitly numbered tariff versions, add/edit draft tariff lines with required edit reasons, list version lines and activate draft versions. Main IPC uses fixed operation-specific handlers, Manager checks, strict field allowlists and Rial/percentage bounds; Host remains authoritative for scope, audit/version history, active-contract rules, treatment-use locks and activation/deactivation constraints. Still open: owner acceptance of the end-to-end workflows, actual Preview package build/install, and complete tariff/contract acceptance sequence. This item is IN PROGRESS, not verified.
- [ ] **37.** Treatment modes A/B/C/D, immutable financial snapshots, corrections and non-overridable Mode D confidentiality are implemented.
- [ ] **38.** Patient receipts, discounts, zero receipts, patient ledger, debt/credit, overpayment and reversals are implemented without manual balance editing.
- [ ] **39.** Installment plans, downpayments/prepayments, schedules and payment allocations are implemented without double counting.
- [ ] **40.** Claim workflow, review/closure, insurer receipts and insurer receivable reconciliation are implemented.
- [~] **41.** Partial Host implementation exists: staff directory create/edit/deactivate/reactivate and bounded search, compensation terms, shift entry with multi-doctor assignment counting, append-only shift correction events, payroll adjustments, period issuance, payslip snapshots and employee payments. Staff banking/payment details, shift approval workflow, UI, payroll PDF and owner verification remain open. Migration 0045 adds staff profile fields and least-privilege grants; new staff workflow tests are written but not run.
- [~] **42.** Commission rate/accrual/payment schema and append-only ledger exist; manager-only effective-dated rate-history creation, history query, accrual generation and payment posting are registered. Accrual generation is idempotent and snapshots treatment financial inputs, effective rates and payout cadence. Payment posting validates exact allocation totals, locks accrual rows, rejects cross-doctor allocation and overpayment, enforces exact month for monthly/manual and Jalali-quarter period after quarter close for quarterly payouts. A payment contains only one bucket (free, franchise or insurance). Manager-only partial reversals append reasoned rows linked to original allocations and cannot exceed the unreversed amount. Migration 0047 adds the manager-controlled insurer basis (`collected_only` or `full_claimed`). Migration 0053 adds append-only settlement-date reconciliation; accrual uses the latest reconciled business date and blocks date changes after accrual. Insurer reports separate claimed, total received, claim-allocated and outstanding values, plus bounded settlement history. UI, integration of commission amounts into fixed-plus-commission payroll statements, full runtime validation and owner verification remain open.
- [~] **43.** Inventory catalogue create/edit/deactivate, exact NUMERIC(18,3) opening quantities, append-only inbound/outbound movement ledger, low-stock query and bounded exports are implemented with unit coverage. Migration 0069 makes PostgreSQL derive the balance/version from every movement; Runtime can create only a zero-valued projection and cannot seed or directly rewrite stock. PostgreSQL execution/reconciliation, an explicit correction command/UI, Host Preview acceptance and owner verification remain open.
- [x] **44.** The expense ledger has a separate Manager-only reversal command, mandatory reason and Jalali business date, append-only reversal rows, active-Manager and date guards, database-level serialization and a cumulative reversal cap that prevents returning more than the original amount. The bounded ledger query exposes gross, reversed and net Rial totals plus reversal history; daily workday snapshots separately capture reversal count and amount. Owner validation passed at `a89aa4c6c580d1767f4d104c1f41a6631b4dc1d6`: focused unit coverage, PostgreSQL privilege/append-only/date/cap/concurrency checks, snapshot aggregation checks and full local Host validation all passed.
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
- [~] **55.** Shared/exclusive permission-set locking, Manager-only grant view/edit, optimistic grant-set versioning, reasoned audit detail, database-side assignability/issuer guards, ordinary account lifecycle, password reset/self-change, six reviewed canonical role presets and the initial FK-backed patient/doctor/insurer/staff resource-scope editor/query enforcement are implemented with focused unit tests. Full 182-operation allow/deny, write-command scope enforcement, role/scope and projection coverage, PostgreSQL interleaving, UI and owner verification remain open.
- [ ] **56.** Failure-injection and concurrency suites cover business writes, counters, ledger allocation, claims, installments, stock, retries and lost API responses.

## H. Packaging and sale acceptance

- [~] **57.** A combined PowerShell + NSIS Host Preview installation path is implemented. It builds a separate client, applies forward-only migrations to an explicitly confirmed persistent `_poc` database, bootstraps only an empty database, installs or validates the loopback Host service, pins the Host certificate for the current Windows user, and preserves data/recovery material on uninstall. Clean Windows 11 execution, repeat install/update and uninstall acceptance are still pending.
- [ ] **58.** Client-only setup, enrollment, Host trust, LAN firewall/TLS isolation and multi-PC acceptance pass; clients cannot connect directly to PostgreSQL.
- [ ] **59.** Full Persian RTL UI, Jalali dates/calendar, role-specific clinic workflows, printing and owner acceptance pass on the release candidate.
- [ ] **60.** Signed release artifacts, update manifest, rollback/support procedures, recovery guide and final evidence bundle are ready.


## Latest owner-verified Host batch — patient create and signed command route — 2026-11-27

Owner ran `npm run test:postgres:local` on `17527e9b100d9b1520595ec516a389bde9aaf9e6`:
- `npm run check`: PASS.
- `npm run check:windows-service`: PASS; temporary C# wrapper compiled (SHA-256 `b7b78a522722f09d35670702396dd40480ed9147fd2dd7bc59bf8204687c006b`). No service was installed by this validation.
- `npm test`: 117 tests discovered, 116 passed, 0 failed, 1 expected PostgreSQL integration skip during the unit-only phase.
- `npm run test:postgres`: 1 real PostgreSQL 18 integration test passed, 0 failed, 0 skipped.
- Real Host Client signed HTTPS call created a patient through the least-privilege Runtime role. The first file number, server-generated Jalali registration date, idempotent retry, changed-body conflict, malformed/duplicate NID handling and persisted patient/audit/idempotency/counter state all passed.
- Runtime privilege tests confirmed allowed patient INSERT columns, denied is_active override and denied patient UPDATE.
- Only disposable `dr_host_integration_poc` was reset/tested. Persistent `dr_host_poc`, production SQLite and installed clinic app were not changed.

## Host Preview desktop sample — implementation added, owner Windows build/install pending

- Separate Electron app directory and NSIS configuration; the existing production SQLite Electron entry point and installer remain unchanged.
- Persian RTL sample renderer for Manager login, patient-directory search and patient creation.
- Main/Preload boundary exposes only fixed operations; session token/device private key remain in Main, renderer has no Node integration, and no renderer connection to PostgreSQL exists.
- Main process uses the same DPAPI CurrentUser device key and certificate-pinned HTTPS Host Client as the tested Host stack.
- Combined PowerShell orchestrator checks the selected database name, applies only pending migrations, inspects bootstrap state, bootstraps the first Manager only when database business tables are empty, verifies or installs the loopback Host service, copies trust only when absent/equal, performs a pinned HTTPS readiness check, and launches the separate NSIS package.
- The installer refuses the disposable integration database and all database names not ending in `_poc`; it does not reset tables or change SQLite data. Existing service configuration and trust material are not silently overwritten. Removal retains DPAPI keys, TLS trust, logs and PostgreSQL data.
- **This source has not yet been built into an NSIS installer or installed on Windows.** Items 24, 25 and 57 remain IN PROGRESS until the owner builds, installs and exercises the desktop preview on the actual Windows machine. This is a workflow sample, not a full clinic application or a final sales installer.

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


## Latest payroll implementation increment — 2026-11-27

Branch: `implementation/postgresql-host-poc-20261127`

New implementation evidence since the last checklist snapshot:
- Manager-scoped commands now create compensation terms, shifts, payroll adjustments, payroll periods, issue immutable payroll statements and record employee payments.
- Monthly, hourly and per-shift calculation paths use integer Rial arithmetic; approved shifts only are counted. One assistant assigned to two doctors counts as two paid shift units.
- Overtime, additions and deductions are included in statement calculation. Issuance fails closed for missing or mid-period-changing compensation, empty staff sets, excessive deductions and the unimplemented fixed-plus-commission model.
- Shift corrections are append-only void events; shifts belonging to issued/closed periods cannot be voided.
- Migrations 0042 and 0043 add shift correction events and immutable compensation history.
- Unit tests were added for period creation/issuance, partial payroll payments, compensation terms, adjustments, multi-doctor shifts and shift correction.

**Validation status:** none of these new payroll tests or migrations have been executed against PostgreSQL in this increment. This is implementation evidence only, not verified checklist closure. Existing owner-verified PostgreSQL 18 evidence remains tied to the earlier exact commit recorded above.


Additional item 42 evidence after the latest payroll increment: `payroll.doctor.commission.manage` rate-history command is registered, validates the three bucket percentages and schedules, records insurance basis and actor snapshot, and serializes rate-history writes by locking the doctor row. Its unit tests are added but not run. This does not close item 42.


Additional item 42 evidence: the commission history query is registered in the core query directory and has tests for Manager-only access, filter/cursor validation, outstanding balance projection, rate-history and payment-history results. The query tests and rate-command tests are added to syntax checks. None have been executed; item 42 remains IN PROGRESS.
\n\n## Doctor insurance commission policy increment — 2026-11-27\n\nMigration `0047_doctor_insurance_payout_basis.sql` adds an effective-dated manager choice: `collected_only` (default) or `full_claimed`. The three commission buckets remain separate: free, franchise/patient share, and insurance. The insurance policy controls the commission basis only; insurer reporting continues to distinguish full receivable, actual allocated settlements, and outstanding amount. Command validation, rate-history query projection, and unit coverage were updated. **Automatic accrual generation and final reconciliation against all treatment/insurance source events remain open; no tests or migrations were executed.**\n\n## Clinic expense ledger increment — 2026-11-27\n\nMigration `0046_clinic_expense_ledger.sql` adds a separate append-only clinic expense register. `expense.create` records the Jalali expense date, internal Gregorian date, user-entered category, optional payee, description, positive exact Rial amount, payment method/reference and creator snapshot. `expense.register.view` provides bounded filters and keyset paging with total amount/count. Runtime has SELECT and INSERT only; database triggers reject updates/deletes. Duplicate non-null payment references are rejected. Unit tests and syntax-check entries have been added; **no tests or migrations were executed**. Item 44 is IN PROGRESS; workday lifecycle, correction/reversal and accounting summaries remain.\n

## Finance/commission implementation increment — 2026-11-27

- `finance.insurer_receivables.view` now returns separate `claimedRial`, `collectedRial` (all remittances), `allocatedToClaimsRial`, `outstandingRial`, and `unappliedCreditRial` aggregates. This keeps actual cash received distinct from amounts applied to claim receivables; `receivableRial` remains a compatibility alias for outstanding.
- Migration `0048_insurer_settlement_business_date.sql` adds the actual Jalali receipt date and derived Gregorian date to insurer remittances. New settlement commands require the Jalali business date. Historical settlement dates remain NULL until explicitly reconciled; UTC timestamps are not silently used as a substitute.
- Tests were updated/added and the finance unit test was added to the source syntax-check list. **No checks, tests or migrations were executed.** Item 42 remains IN PROGRESS because accrual generation, discount-source mapping, cadence generation, reversals and UI are still open. Item 44 remains IN PROGRESS. Checklist totals remain 23 verified, 11 in progress, 26 not started.


## Treatment financial source increment — 2026-11-27

- Migration `0049_treatment_financial_snapshots.sql` adds one immutable financial snapshot per posted treatment, reconciling gross amount, patient share before/after discount, insurer share, discount amount and full-discount flag.
- Ordinary treatment posting now requires gross/patient-before-discount inputs, derives the net patient receivable, validates discount bounds/reason and rejects conflicting net amounts. Full-discount treatments preserve gross basis with no patient receivable. Mode D uses only its tariff snapshot and stores a zero-discount snapshot.
- Unit tests were added for discount arithmetic, full-discount handling, and invalid discount amounts. They have not been run. Item 42 remains IN PROGRESS until accrual generation, cadence, reversals, and UI are completed. Checklist totals remain unchanged: 23 complete, 11 in progress, 26 not started.


## Automatic doctor commission accrual increment — 2026-11-27

- Added Manager-only `payroll.doctor.commission.accrual.generate` and permission migration `0050`. It generates separate monthly free, franchise and insurance accrual rows, keyed by stable source version for idempotency.
- Free basis = gross full-discount treatment value; franchise basis = patient share after treatment discount; insurance basis = full posted insurer receivable or actual settlement allocations under the manager's effective-dated policy. Collected-only recognition uses the remittance's explicit Jalali business month and the treatment-date commission rate.
- Calculations use integer basis points and Rial rounding. Unit tests cover role guard, period validation, all three buckets, exact amounts, rerun idempotency and invalid stored rates. Tests/checks/migrations have not been executed.
- Item 42 remains IN PROGRESS: payout cadence enforcement, correction/reversal flow, historical date reconciliation, UI, and end-to-end integration remain. Totals unchanged: 23 complete, 11 in progress, 26 not started.

- Commission bucket safety: insurance-only Mode D treatments are excluded from free/franchise patient-side accruals and contribute only to insurance commission. This preserves the legacy exclusion of insurance-only rows from patient-side commission.

## Commission payout and insurer-date reconciliation increment — 2026-11-27

- Migration 0051 snapshots each accrual's effective payout cadence. Legacy accruals are conservatively classified as manual rather than guessing historical monthly/quarterly settings.
- Payment posting enforces exact-month monthly/manual payouts and quarter-start quarterly payout periods; quarterly allocations can span the three months only after the next quarter begins. Mixed cadence batches are rejected.
- Migration 0052 and `payroll.doctor.commission.reverse` add Manager-only, reasoned, partial reversals linked to original allocation rows. Cumulative reversals cannot exceed the original allocation; source payment/accrual rows remain immutable.
- Migration 0053 and `finance.insurer_payment.date.reconcile` add append-only, reasoned Jalali business-date corrections for insurer settlements. Accrual generation uses the latest reconciled date. A shared advisory lock serializes reconciliation against accrual generation, and a settlement date cannot be changed after an accrual has been generated for it.
- Access matrix now contains 181 canonical operation rows. Checklist closure remains **23 / 60 verified (38%)**, 13 in progress and 24 not started; item 44 remains open pending execution of its new unit and PostgreSQL reversal tests.
- Unit tests were added/updated for cadence, reversals and settlement-date reconciliation. **No tests, checks, migrations or PostgreSQL integration runs were executed in this increment**, as requested; validation is deferred until implementation is complete.


## Resource-scope implementation increment — 2026-11-28 (not yet validated)

- Migration 0057 adds independent per-account direct-patient, assigned-doctor and selected-insurer scope tables with FK constraints, active-Manager issuer checks, immutable grants and a monotonic scope-set version.
- Manager grant editing now also supports expected-version resource-scope changes and emits the exact added/revoked scope IDs in private audit metadata. Manager scope view returns bounded IDs and truncation flags.
- Patient-related read queries and appointment/insurance lists now apply server-side scopes; empty ordinary scope sets deny records. Manager remains implicit full-scope. Presets do not assign scopes automatically.
- Unit tests cover patient/doctor/insurer scope evaluation, Manager bypass, version conflicts and scope-edit audit deltas. Tests and migrations have not been run.
- **No checklist item is closed by this increment.** Item 44 remains IN PROGRESS until its PostgreSQL and unit validation run; the current checklist markers remain 23 complete, 13 in progress and 24 not started (38% verified).


Additional command-scope coverage in this increment: patient profile, medical-history and dental-chart edits; treatment create/clinical edit; appointment create/edit/cancel/archive/link; treatment posting, patient payments and insurer settlements; and insurer contract/tariff/referral writes now check the target patient, doctor or insurer scope inside the Host transaction. This is only a first write-side slice; the full 178-operation scope review remains open.


Canonical permission registry alignment: the active Host handlers now use matrix operation IDs; former dotted/monolithic payroll, referral, report and staff-directory aliases are retired as non-assignable by migration 0058 while historical grant rows are retained. This is implementation cleanup only; row-level scope coverage, PostgreSQL verification and UI acceptance remain open.


HR write safety: migration 0059 keeps staff profile create/edit/deactivate non-assignable and their Host command scope Manager-only until staff-specific resource grants and the Manager UI exist. The generic staff directory projection remains a separate permission. This does not close the HR workflow or authorization checklist.


Finance/commission scope extension: commission rate edits, payouts, reversals and accrual generation now apply the actor's explicit doctor scopes inside the command transaction; non-Manager accrual candidates are filtered in every source branch. Insurer settlement date reconciliation is assignable but requires explicit insurer scope. Unit tests were authored/updated for scoped allow/deny paths; none were executed. Item 55 remains IN PROGRESS.


2026-11-28 — Explicit HR row-scope increment:
- Migration 0060 adds FK-backed staff scope grants to the same versioned Manager permission editor. Staff scope IDs are visible in the Manager permission-view projection.
- Staff directory and payroll statement reads, doctor-performance report summary/detail, staff compensation changes, payroll adjustments/payments and shift operations now enforce employee/doctor row scope in their Host SQL/command paths.
- Staff profile edit/deactivate become assignable only after their target staff row is checked; staff creation remains Manager-only.
- Focused unit tests were added/updated for scoped allow/deny and no-write-on-denial. No tests, checks, migrations or PostgreSQL integration were run. Item 55 remains IN PROGRESS.


HR read-query completion in this increment: `staff.compensation.view` and `shift.roster.view` now have dedicated Host Query handlers, registry wiring and focused unit tests. They enforce staff row scope in SQL and validate their Jalali/cursor filters. No tests or checks were executed; item 55 remains IN PROGRESS.


Payroll period safety: migration 0062 adds the missing canonical `payroll.period.create` catalogue entry and makes both period creation and whole-clinic payroll issuance non-assignable. They remain Manager-only because period issuance snapshots every active employee. No checklist item was closed by this policy fix.


2026-11-28 — Inventory Host foundation:
- Migration 0063 introduces inventory catalogue, append-only movement ledger and rebuildable quantity projection with least-privilege runtime grants.
- Host registers exact separate permissions for catalogue/movement reads, item create/edit/deactivate, stock movements and both exports. Opening quantity is represented as an opening movement in the same transaction.
- Outbound movement locks item and balance projection, checks exact stock and rejects negative balance; item deactivation requires zero stock.
- Unit tests were authored for initial stock, CRUD, stock underflow/overflow, read projections and exports. No tests/checks/migrations/PostgreSQL tests were run.
- Inventory UI, correction/reversal policy, workday-block policy, projection rebuild validation and concurrency verification remain open. Item 50 and item 55 remain IN PROGRESS.


2026-11-28 — Dashboard aggregate increment:
- Dedicated Query handlers are registered for appointment counts, treatment counts and inventory summary. Each has its own canonical permission.
- Appointment and treatment aggregates apply per-row patient/doctor scope in SQL before counting; appointment counts exclude archived rows. Ordinary-user treatment counts exclude Mode D and hidden-from-reception rows until the wider clinical policy is resolved.
- Inventory summary returns only aggregate counts from the balance projection, never movement detail.
- Focused unit tests were authored/updated; no tests, checks or migrations were run. No checklist item was closed.


2026-11-28 — Insurance contract and tariff administration:
- Contracts now create an initial immutable terms snapshot and versioned edits guarded by expected `updated_at_utc` and a required reason. Activation/deactivation append a new terms snapshot; contract deactivation is blocked while its linked active tariff version remains active.
- Contract and tariff mutations apply insurer scope in their target-row queries. Tariff view is a dedicated `insurance.tariff.view` Query; insurer directory no longer exposes tariff prices/share fields.
- Draft tariff-line edit rejects lines already used by treatment. Migration 0064 gives only column-scoped UPDATE privileges and a PostgreSQL trigger independently rejects edits of non-draft or already-used lines. Treatment tariff selection already holds shared locks on insurer/version/line, serializing with this guard.
- Tariff version deactivation is separate; activation requires an active insurer and (when linked) active contract.
- Focused tests and migration assertions were authored/updated. No tests, syntax checks or migrations were executed. Claims, claim batches, claim decisions/evidence and insurance receipt allocation remain open. No checklist item was closed; totals remain 23 complete, 11 in progress, 26 not started.


2026-11-28 — Treatment/insurance lock-order alignment:
- Mode D treatment tariff selection now locks the linked active contract and validates the service date against its Jalali effective/expiry dates before locking insurer, tariff version and line.
- Contract-dependent tariff-version creation, tariff-line creation and patient-referral creation use the same parent-first order. Activation/deactivation serializes on the insurer before the version row.
- This is still implementation evidence only. Tests and PostgreSQL integration checks have not been run; claim workflows and UI remain open.


## Official annual calendar source and anchor regression — 2026-11-28

- The Institute of Geophysics, University of Tehran public-relations channel announced that the official 1405 calendar had been uploaded to the Calendar Center and linked the original PDF: https://calendar.ut.ac.ir/documents/2139738/7092644/Calendar-1405.pdf
- An accessible final-copy rendering of that calendar identifies the occasions as approved by the Public Culture Council and the compiler as the Calendar Center of the Institute of Geophysics, University of Tehran. Its published Gregorian date and weekday columns were used only for the twelve monthly-start anchors in the regression test: https://www.avazehgostar.com/file/pdf/calendar_1405
- The 1406 publication notice reports the equinox at 23:54:43 Iran time on 2027-03-20; the next Jalali day, 1406-01-01, is 2027-03-21 (Sunday). The 1406 PDF endpoint on the Public Culture Council host was identified, but could not be retrieved for full inspection in this run.
- Added `test/calendar-official-reference-vectors.test.mjs`: it checks the twelve 1405 monthly start dates against the published weekday/Gregorian anchors, walks all 365 dates of 1405 through the engine with Gregorian round trips, and checks the 1406 year-start anchor.
- **Limitations:** no annual PDF has yet been committed to the repository; the complete holiday/occasion inventory has not been transcribed or reconciled; and 1406 is not represented by a full-year vector. This is partial regression evidence only. Item 31 remains IN PROGRESS, not verified.
- **Execution status:** tests were authored and added to `npm run check`; they have not yet been run in the owner's Windows environment.


## Authoritative workday lifecycle increment — 2026-11-28 (not yet validated)

- Migration `0067_workday_lifecycle.sql` introduces clinic-local daily records, a transition-event ledger and typed, versioned close totals. Runtime cannot update/delete transition history or close snapshots.
- `workday.close` and `workday.reopen` are fixed Manager-only operations. Closing derives appointment, performed-treatment/financial, patient-payment, insurer-receipt, expense and inventory-movement totals from stored relational rows; client-supplied totals are not accepted.
- Reopening requires a 3–500 character reason, retains every previous snapshot version and appends a transition event.
- Daily write commands now acquire a shared lock on the current clinic-local workday; close/reopen acquire an exclusive row lock. Treatment creation, treatment financial posting, patient payments, insurer receipts, expenses, inbound/outbound stock movements and positive opening-balance movements are blocked while that day is closed. Future appointment booking remains allowed; create/edit/cancel/archive/link operations on today or historical appointment dates are guarded. Zero-opening catalogue edits, payroll and retrospective administrative corrections remain outside the day-close lock.
- A day record is created idempotently at first use after the clinic-local date changes and an explicit system event records that rollover. Previous-day records and close snapshots remain available; no automatic close is inferred at midnight.
- The first implementation adds no Host Preview screen yet. Workday query/history UI, daily scheduled maintenance, reconciliation/rebuild acceptance and owner confirmation remain open.
- Focused unit tests and migration assertions are authored and added to syntax checks. No runtime tests, migrations or PostgreSQL lock-interleaving checks have been executed. No checklist item is closed by this increment.


### Host Preview workday management surface — 2026-11-28

The Manager-only Host Preview now includes a status view for the current clinic-local Jalali day, latest versioned close totals, and the latest 20 transition events. It exposes explicit close and reason-required reopen actions through a strict IPC allowlist and the same fixed Manager-only Host operations. Ordinary accounts do not receive the panel or the status query. This is UI wiring for the PostgreSQL Host Preview only; the SQLite desktop application has not been migrated or replaced by this code. Owner workflow acceptance, actual PostgreSQL migration execution and concurrency validation remain outstanding, so no checklist item is marked verified by this increment.


### Selected-date workday management — 2026-11-28

The Manager-only Host Preview reads the current or a selected historical Jalali date. The same selected date is sent to close/reopen commands; future dates are rejected by both the read query and mutation handler. Historical workday operations retain snapshots and transition events, and date-specific shared/exclusive row locks also protect backdated treatment, expense, insurer-settlement and inventory writes. This remains PostgreSQL Host Preview work; no SQLite desktop cutover or owner acceptance is implied.


### Closed-day mutation coverage extension — 2026-11-28

The date guard now covers all appointment mutations against the affected current/historical appointment date. Appointment create only acquires a workday lock when its date is today or earlier; future booking dates remain permitted and do not create premature workday rows. Rescheduling checks both original and target dates. Archiving, cancellation and patient-linking on a closed day require reopening first. Clinical edits to performed treatments check both the original and new service dates, preventing a closed-day snapshot from being changed by moving or editing a treatment later. Unit coverage was extended; PostgreSQL execution and concurrency tests remain outstanding.


### Workday snapshot reconciliation hardening — 2026-11-28

The daily close derives insurer receipt business dates from the latest append-only `insurer_settlement_date_reconciliations` row, falling back to the original settlement date. Legacy settlements with neither date are surfaced as separate clinic-wide unattributed count/amount totals rather than silently omitted from the snapshot. The close also records a day-specific count of performed treatments missing a financial snapshot, so the Manager can see incomplete charge posting before accepting the daily summary. These metrics do not rewrite or guess legacy dates.


### Live daily-close preview — 2026-11-28

The Manager date query now returns a read-only live aggregate preview for any open or not-yet-initialized date. The close command and preview use the exact same shared SQL module and serializer, including latest insurer date reconciliations, unattributed legacy insurer settlements and performed treatments missing financial snapshots. Closed dates display their persisted snapshot instead of a live preview; reopened dates display both the immutable last snapshot and the current live preview. The Host Preview UI renders the preview before the Manager confirms closing. No source ledger rows are exposed.


### Appointment outcome breakdown in daily close preview — 2026-11-28

The shared daily snapshot now reports total appointments and the six stored statuses (scheduled, confirmed, arrived, completed, cancelled and no-show). These counts are derived in one filtered aggregate over non-archived appointments and are included identically in preview and persisted close snapshots.


### Financial completeness gate before closing a workday — 2026-11-28

The close command now refuses to persist a daily snapshot when any performed treatment on that date lacks its financial snapshot. It validates the required aggregate row and parses its count as an integer before writing any close totals or changing the day state. The Manager sees the pending count in the live preview and receives an explicit actionable error. The close remains atomic in the Host command transaction.


## Owner-verified Host toolchain and PostgreSQL validation — 2026-11-28

Commit tested: `492768da23ee1a6a4899cf37d22e36914dc3f53c`
- Clean dependency install from the committed lockfile: `npm ci --ignore-scripts --no-audit --no-fund` — PASS (14 packages installed; lockfile itself had not changed in the follow-up test-only commits).
- `npm run check`: PASS; verified Node 26.13.1, npm 11.20.0, PostgreSQL 18.7 and pg 8.23.1, plus the registered Host/Electron source syntax checks.
- `npm run check:windows-service`: PASS; Windows service wrapper source checks and temporary compilation passed. This does not install or exercise the service.
- `npm test`: 402 tests discovered, 401 passed, 0 failed, 1 expected PostgreSQL integration skip during the unit-only phase.
- `npm run test:postgres`: 1 real PostgreSQL 18 disposable integration test passed, 0 failed, 0 skipped. The suite exercised the complete migration chain, Runtime privilege boundaries, inventory-ledger/projection constraints and concurrency, Manager bootstrap/login, financial ledger constraints, and signed Host/query workflows.
- Only the dedicated `dr_host_integration_poc` database was reset and tested. The persistent POC database, production SQLite application/data and installed clinic service were not changed by this test run.
- GitHub Actions remains unable to allocate a runner (`runner_id=0`, no steps); local owner-run evidence is the validation basis for item 02.
- **Checklist effect:** item 02 is VERIFIED. Totals are 24/60 verified (40%), 13 in progress, 23 not started. Item 09 remains IN PROGRESS; its clean-machine install/boot/recovery/upgrade acceptance is not covered by this test.


## Windows service lifecycle implementation update — 2026-11-28

Implementation commit: `dc0635fb846d925db33bb45f22582a2d2da20c3e` (single consolidated change after the owner-verified item02 baseline `492768da23ee1a6a4899cf37d22e36914dc3f53c`). Static source-contract checks were inspected in the repository; the Windows PowerShell parser, .NET wrapper compile, full unit suite and actual SCM upgrade/rollback have not yet been rerun on the owner machine. No service installation, upgrade, uninstall or database migration was executed as part of this code change. The Node runtime archive is not committed in this POC branch; the installer can use a supplied/bundled archive or download the pinned official ZIP. Item09 remains open until the owner completes the Windows acceptance sequence.


## Owner-verified expense ledger and reversal slice — 2026-11-28

Source commit tested: `a89aa4c6c580d1767f4d104c1f41a6631b4dc1d6`.

The owner ran `npm run test:postgres:local` successfully on Windows:
- `npm run check`: PASS; pinned Node 26.13.1, npm 11.20.0, PostgreSQL 18.7 and pg 8.23.1; all registered source syntax checks passed.
- `npm run check:windows-service`: PASS; PowerShell parsing and temporary C# service-wrapper compilation passed. No service installation or upgrade was performed.
- `npm test`: 448 discovered, 447 passed, 0 failed, 1 expected PostgreSQL integration skip during the unit-only phase.
- `npm run test:postgres`: 1 PostgreSQL 18 disposable integration test passed, 0 failed, 0 skipped.
- Expense reversal evidence included Manager vs ordinary-user database privileges, append-only enforcement, valid/invalid Jalali reversal dates, exact full/partial aggregate arithmetic, reversal cap enforcement, and a concurrent two-writer test where only one of two 600-Rial reversals against a 1,000-Rial expense committed.
- Workday snapshot unit coverage verified reversal count and Rial totals are part of the persisted daily close snapshot.
- The runner confirmed `dr_host_integration_poc` on loopback. Only its `dr` and `dr_meta` schemas were reset; production SQLite data, persistent `dr_host_poc`, installed Host service and clinic data were not modified.

**Checklist effect:** item 44 is VERIFIED. Totals are now 25/60 verified (42%), 12 in progress, and 23 not started. Items 09, 24–26, 31, 34–35, 41–43, 55 and 57 remain open.

## Host service upgrade diagnostics hardening — 2026-11-28 (Windows retest pending)

- `host/scripts/upgrade-host-service.ps1` now prints the last 40 lines of the service bootstrap and Host logs when an upgrade fails, before automatic binary rollback. Secret-like key/value fields and Bearer values are redacted in the displayed diagnostics.
- `host/test/windows-service-install.test.mjs` adds a regression assertion that diagnostics are bounded, include both log sources, redact credential-shaped values, and run before rollback.
- This is diagnostic hardening, **not** a fix for the previously observed normal-upgrade startup failure. Checklist item 09 remains IN PROGRESS until the targeted regression test passes and a normal Windows upgrade reaches pinned HTTPS/PostgreSQL readiness.
- No Windows service, PostgreSQL database, DPAPI configuration, TLS identity, or clinic data was touched by this repository change. The new test has not been executed in this environment.

## Owner-verified Host validation on latest branch head — 2026-11-29

Source commit: `bcc8bade8a0b94e4aad405a425f2157a8b7caf6d`.

The owner ran `npm run test:postgres:local` from the Windows Host worktree and the launcher ended with `SUCCESS: all local Host checks and PostgreSQL integration tests passed.`

- `npm run check`: PASS. Pinned Node 26.13.1, npm 11.20.0, PostgreSQL 18.7 and pg 8.23.1 were verified; registered Host/Electron syntax and configuration checks passed.
- `npm run check:windows-service`: PASS. PowerShell service source checks passed and the temporary .NET service wrapper compiled; reported wrapper SHA-256: `9768ba3bd503be82362810b3389bc06b9153c7ec2b778188b00b71fde0c7fe2a`. This remains a source/compile check, not an actual service install or lifecycle test.
- `npm test`: 531 discovered, 530 passed, 0 failed, 1 expected PostgreSQL integration skip during the unit-only phase.
- `npm run test:postgres`: 1 real PostgreSQL 18.7 disposable integration test passed, 0 failed, 0 skipped. The exercised test covers the migration chain, constraints, Manager guard, audit and transactional numbering.
- The integration target reported by the launcher was `dr_host_integration_poc`, using `dr_host_migrator`. The test harness is restricted to that dedicated disposable database.
- No Windows SCM service installation, normal upgrade, reboot/logoff recovery, Preview NSIS package build/install, live multi-client session or live-clinic data cutover was performed by this validation.
- **Checklist effect:** item 02 remains VERIFIED with its latest owner-run evidence refreshed. The verified total remains 25/60 (42%); item 09 and Preview items 24–26/57 remain open. No feature item is closed solely because the automated suites passed.

## Host Preview insurance administration — initial UI slice — 2026-11-29

- Added a Manager-only Persian RTL Host Preview panel for listing insurers/contracts and creating an insurer or contract.
- The renderer receives only three narrow preload methods. Main IPC applies an explicit Manager boundary and strict allowlists, then delegates to the existing insurance directory, insurer-create and contract-create Host operations. The Host remains the authoritative permission, scope, contract-date, audit and idempotency boundary.
- The insurer/contract directory query is capped at 501 rows so the Preview rejects rather than displaying a silently truncated or unbounded list.
- No insurer/tariff seed data is introduced. No existing records are edited or deleted by this screen.
- Added package/IPC and bounded-query regression tests. They have not yet been executed on the owner's Windows machine; package build and UI acceptance remain pending.
- Item 36 moves from NOT STARTED to IN PROGRESS. The overall verified count remains **25/60 (42%)**; in-progress rises to 13 and not-started falls to 22. This is not a verified item and not a sale-readiness percentage.
### Tariff administration extension — 2026-11-29

- Added Manager-only tariff-version listing/creation, explicit user-entered version order, effective dates, tariff-line creation with Rial integer amounts and percentage shares, and draft-version activation through exact Host commands.
- Only draft versions can receive new lines. Activation delegates to the existing Host operation that serializes changes and deactivates the prior active version for that insurer.
- Main IPC validates identifiers, allowlisted fields, Rial integer bounds and percentage range. Tariff rows are paged by Host cursor and capped at 2,000 rows.
- Package/IPC regression coverage has been added. Owner execution and full tariff workflow acceptance remain pending; item 36 stays IN PROGRESS and the verified count is unchanged.