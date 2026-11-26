# 35 — PostgreSQL Rewrite Implementation and Release Gate Checklist v0.1

## Status

This is the implementation plan for the architecture and migration package in documents 00–34. It is a checklist for the future rewrite, not a report that implementation or release tests have already passed.

Current baseline:

- Production/source application branch audited: feature/treatment-picker-per-user-permissions-currentbase-20261125
- Audited source commit: 6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50
- Analysis branch: architecture/postgresql-relational-rewrite-20261126
- Target data model: fully relational PostgreSQL; no whole-record JSONB business model
- Target topology: one clinic Host service + loopback-only PostgreSQL + HTTPS LAN clients
- Permission design baseline: 159 canonical command/query IDs
- Migration source: encrypted SQLite schema v26, frozen read-only copy only
- Implementation status at this document: NOT STARTED. Analysis docs are not executable implementation.

No application source, PostgreSQL schema/database, SQLite clinic data, installer, account, permission grant, Host service or production record has been changed.

## 1. Rules for execution

1. Do not merge the documentation branch into a production/source branch as if it were implementation.
2. Do not edit the live clinic SQLite database or connect a PostgreSQL migration to it during development.
3. Do not write application code until the architecture, open owner decisions and this implementation checklist have an explicit approval.
4. Implement and test against disposable databases, synthetic clinic fixtures and encrypted copies of deliberately generated migration fixtures.
5. Build one logical milestone at a time. Finish its code, local tests, failure tests and documentation before starting the next.
6. Batch related source changes into a small number of meaningful commits. Do not create a commit for every tiny edit.
7. Run inexpensive local checks before consuming a GitHub Actions run. Trigger CI at completed milestone boundaries, not after every one-file change.
8. Never repeat a manual installation or user-acceptance test just because an unrelated commit changed. Reuse evidence only when build artifact, commit, environment and test scope are identical. Re-run the affected automated tests after changes; repeat full installer/restore acceptance only when its inputs or packaging path change and at final release.
9. Keep the original SQLite dataset and its recovery key untouched throughout every rehearsal and cutover.
10. Every checklist item must have an artifact/log/test report or an explicit blocker. A checked box without evidence does not close the item.

## 2. Gate 0 — Freeze the owner-facing requirements

| Item | Required outcome | Evidence / source |
|---|---|---|
| G0.1 | Confirm or amend independent per-account resource scopes, distinct from command grants | Owner decision proposal 33; R-07 |
| G0.2 | Confirm whether multiple separately authenticated Manager accounts are allowed, preserving minimum-one-active-Manager invariant | Proposal 33; R-08 |
| G0.3 | Confirm Reception's limited financial workflow, including whether installment-payment entry can be granted without exposing plan history | Proposal 33; R-01 |
| G0.4 | Confirm Reception Mode D creation; keep the hidden-marker prohibition and Mode D Reception visibility invariant fixed | Decision register 25; D-014 |
| G0.5 | Confirm Doctor Mode D creation, own-commission visibility, appointment write and medical-history edit | Role baseline 24 |
| G0.6 | Confirm Assistant Mode D visibility, chart/clinical-note editing, attendance and own payroll | Role baseline 24 |
| G0.7 | Confirm Insurance Manager claim review, insurer receipt and reconciliation rights | Role baseline 24 |
| G0.8 | Confirm Accountant receipt, installment, payroll and commission write commands | Role baseline 24 |
| G0.9 | Confirm same-account sessions on multiple enrolled PCs, with independent per-device revoke | Proposal 33; A-02 |
| G0.10 | Confirm second encrypted off-device backup and target RPO/RTO | Proposal 33; A-04 |
| G0.11 | Confirm contract expiry is an editable one-month Jalali default or a fixed one-month contract term | Proposal 33; documents 28, 32 |
| G0.12 | Confirm one-month Jalali arithmetic clamp rule and supported calendar year range after technical proof | Document 28 |
| G0.13 | Confirm any owner decisions that alter financial history semantics: employee-discount salary posting, claim review vs receipt split, commission accrual basis, installment/downpayment/credit behavior | Documents 25 and 33 |

**Gate exit:** every item is marked Approved, Rejected with a replacement rule, or explicitly Deferred with a conservative default. No implementation may silently convert a deferred business decision into a permanent assumption.

## 3. Gate 1 — Freeze the logical and physical schema

| Item | Required outcome | Evidence / source |
|---|---|---|
| G1.1 | Approve entity/relationship map and field ownership | Documents 26, 29, 32 |
| G1.2 | Approve the 20-collection + nested-array source mapping and migration issue policy | Document 34 |
| G1.3 | Freeze UUID primary keys, human-number counters and uniqueness rules | Decisions D-002; documents 26/32 |
| G1.4 | Freeze JalaliDate physical representation, validator, year range, one-month clamp and timezone semantics | Document 28 |
| G1.5 | Freeze Rial BIGINT domains and exact percentage types | Documents 26/32 |
| G1.6 | Freeze immutable patient and insurer subledgers, projections and source-event FKs | Documents 02, 26, 31, 32 |
| G1.7 | Freeze insurance, contract, tariff-version, tariff-line and referral relationships; preserve unresolved insurer cap as legacy-only data | Documents 05, 32, 34 |
| G1.8 | Freeze treatment A/B/C/D representation, Mode D non-overridable Reception exclusion and correction boundary | Documents 02, 04, 29, 32 |
| G1.9 | Freeze the 159-command catalogue, role presets, data scopes and old permission mapping rules | Documents 22–25, 33 |
| G1.10 | Freeze FK delete restrictions, unique/check constraints, append-only policy and index/query catalogue | Documents 31–32 |
| G1.11 | Freeze schema dependency order, ownership/migration role and upgrade rollback design | Documents 30–32 |

**Gate exit:** one versioned ERD, field dictionary, DDL design, migration map and decision log agree. No contradictory table name, field owner, permission ID or business rule remains.

## 4. Gate 2 — Create and verify PostgreSQL schema in disposable environments

Do not install PostgreSQL on the clinic Host yet.

### 4.1 Database and type foundation

- [ ] Pin a supported PostgreSQL major/minor version and test on clean supported Windows 11.
- [ ] Create the disposable database, database encoding/collation and required extensions only after review.
- [ ] Create the custom JalaliDate validator/domain only after calendar tests prove it.
- [ ] Create Rial and signed-Rial domains and exact percentage types.
- [ ] Create separate migration-owner and runtime application roles.
- [ ] Verify runtime role cannot create/drop schema, roles, extensions or arbitrary tables.
- [ ] Verify Host service credentials are separate from client/device keys and backup recovery keys.
- [ ] Create schema version and ordered migration infrastructure.

### 4.2 DDL dependency order

1. Clinic identity, settings, schema metadata and business-number counters.
2. Static permission catalogue, user accounts, staff identities and permission grants.
3. Device registry, sessions, security guard, role templates and approved resource scopes.
4. Insurers, contracts, contract-term history, tariff versions and tariff lines.
5. Patients, medical profiles, patient policy/referrals, dental surfaces and configurable options.
6. Appointments and appointment event history.
7. Treatment events, clinical revisions, surfaces, tariff/financial snapshots and visibility events.
8. Claim workflow, batches, evidence, decisions, insurer receipts and insurer receivable subledger.
9. Payment receipts, discounts, allocations, patient financial source events and patient ledger.
10. Installment plans, schedule items, payment allocations and balance projections.
11. Staff compensation, shifts, adjustments, employee payroll, doctor commission accruals/payments.
12. Inventory items, movements and stock projections.
13. Expenses, workdays, workday snapshots and typed report-support projections.
14. Attachments, audit events, idempotency records and backup manifests.
15. Indexes, constraints, triggers/functions and permission/query-support views after table dependencies are stable.

This is a build order, not permission to create speculative fields or unused tables. Every table must trace to an audited source, approved workflow, domain invariant or Host infrastructure requirement.

### 4.3 Database validation

- [ ] Apply every migration from empty database and from the immediately previous schema version.
- [ ] Re-run migrations to prove idempotent version handling.
- [ ] Validate all foreign keys and delete restrictions.
- [ ] Validate uniqueness under concurrent inserts.
- [ ] Validate canonical Jalali sorting and range index plans.
- [ ] Validate amount-domain, percentage and business-state constraints.
- [ ] Verify no insurer/contract/tariff rows are inserted by an empty-schema migration.
- [ ] Verify no whole-record payload_json/JSONB table is used for operational business data.
- [ ] Export schema-only DDL and compare it with the approved field dictionary.
- [ ] Prove runtime role cannot bypass append-only rules or invoke migration privileges.

**Gate exit:** clean database creation, upgrade path, schema validation and role-isolation tests all pass in disposable PostgreSQL.

## 5. Gate 3 — Host service and security foundation

- [ ] Build a separate Host process that starts independently of Electron and interactive Windows login.
- [ ] Pin and bundle the tested Node runtime or the approved service runtime; do not rely on globally installed Node.
- [ ] Install Host under Windows Service Control Manager with least-privilege service identity, recovery policy and clean shutdown.
- [ ] Install PostgreSQL as a separate managed Windows service.
- [ ] Restrict PostgreSQL to loopback only; verify inbound LAN PostgreSQL port is blocked.
- [ ] Expose only the versioned HTTPS Host API on the intended private LAN interface.
- [ ] Configure TLS, device identity and certificate renewal/rotation.
- [ ] Implement Manager-approved, single-use, short-lived device enrollment challenge.
- [ ] Bind sessions to clinic + account + device; store only token hashes.
- [ ] Revoke all sessions on account deactivate/password reset/device revoke as specified.
- [ ] Enforce login throttling centrally on Host.
- [ ] Store Host secrets under service-account protected storage; do not copy DB credentials to client.
- [ ] Create health/readiness endpoints, structured redacted logs and Host diagnostics.
- [ ] Prove Host service auto-start, recovery after process crash and operation after user logout.
- [ ] Prove Host UI uses loopback HTTPS through the same API as LAN clients.
- [ ] Prove no privileged direct database IPC remains in the desktop renderer/main process.

**Gate exit:** two remote test clients and Host UI connect through the same authenticated Host API; PostgreSQL remains unreachable from other PCs.

## 6. Gate 4 — Command authorization and transaction framework

Implement one reusable Host command pipeline before broad business modules.

- [ ] Define versioned command/query envelope and typed response schema.
- [ ] Resolve actor, role label, active account, clinic, enrolled device and session server-side.
- [ ] Verify exactly one canonical permission per command.
- [ ] Apply resource scopes independently from action grants.
- [ ] Apply non-overridable Mode D and other domain restrictions to every relevant query/projection.
- [ ] Validate complete input and concurrency preconditions before first write.
- [ ] Begin one database transaction for every mutation.
- [ ] Lock relevant records in deterministic order and allocate human numbers transactionally.
- [ ] Write source event, child rows, ledger, projection, audit, counter and idempotency result in that transaction.
- [ ] Commit before returning a success response.
- [ ] On rollback, return a typed error and no success-shaped empty/zero fallback.
- [ ] Retry the same idempotency key with the same digest; prove no duplicate rows.
- [ ] Reuse a key with a different payload; return conflict.
- [ ] Revoke a permission in one client; prove the next accepted command on every other client sees the new state.
- [ ] Test concurrent duplicate patient NID/file number, appointment overlap, payment allocation, referral cap, claim receivable and stock movement.
- [ ] Test database disconnect/crash before commit, during commit and after commit before API response.
- [ ] Preserve correlation ID and definitive commit result so a client can safely resolve an uncertain network outcome.

**Gate exit:** a generic test command proves authorization-before-write, all-or-nothing commit, idempotent retry, typed failures and concurrency control.

## 7. Gate 5 — Domain command implementation order

Implement one domain group at a time against the canonical matrix in document 23. Every row retains its own command ID and single permission.

1. Clinic/user/device administration and feature lock controls.
2. Patients, patient directory, patient profile, medical history, dental chart and referrals.
3. Appointments, prospect creation, edits/cancellations and patient linking.
4. Tariff/contract/insurer management and all version lifecycle operations.
5. Treatment Modes A/B/C/D, snapshots and Mode D query-domain enforcement.
6. Patient receipts, discounts, zero receipts, patient ledger, credit and reversals.
7. Installment plans, schedules, downpayment and receipt allocations.
8. Claims, claim review, closure, actual insurer receipts and receivable reconciliation.
9. Staff profiles, effective compensation terms, shifts, attendance and payroll adjustments.
10. Employee salary payments, doctor commission accruals and bucket payments.
11. Inventory catalogue, opening movement and inbound/outbound movements.
12. Expenses, workday open/close/reopen and accounting summaries.
13. Dashboards, reports, previews, print and export projections.
14. Backup, restore, audit, recovery, licensing and Host migration workflows.

For each domain group:
- [ ] Map each UI action to exactly one matrix command ID.
- [ ] Add typed request/response and validation tests.
- [ ] Add permission allow/deny tests with the exact actor/scope combination.
- [ ] Add transaction rollback and idempotency tests.
- [ ] Add concurrent-write tests for the relevant unique/limit/balance conditions.
- [ ] Add audit event and reconciliation tests.
- [ ] Add Mode D / field projection tests wherever those rows can appear.
- [ ] Do not carry over the legacy patient-NID print mask or add a special reveal permission; ordinary authorized patient/document projections include patient NID under D-015. Keep employee HR NID restricted.
- [ ] Complete UI/API acceptance for that group before declaring it done.

## 8. Gate 6 — Replace local SQLite client persistence

- [ ] Introduce one typed Host API adapter in the Electron main process.
- [ ] Keep access/refresh tokens out of renderer localStorage/sessionStorage.
- [ ] Remove generic production collection get/set/setMany/replace-all APIs from the client boundary.
- [ ] Replace React Context authoritative mutable collections with paged/scoped Host queries and committed command responses.
- [ ] Do not hydrate whole patient/treatment/payment/claim/payroll/inventory collections at login.
- [ ] Use indexed server-side queries, cursor pagination and explicit projections.
- [ ] Preserve unsaved form input in safe transient UI memory on Host/network outage; never report a failed or unconfirmed write as success.
- [ ] Remove local clinic SQLite fallback and prevent a fresh empty clinic being created when Host cannot be reached.
- [ ] Ensure Host PC and LAN clients use the same API route and permission logic.
- [ ] Keep only non-authoritative UI settings locally where explicitly allowed.
- [ ] Handle API/schema version mismatch and require a signed compatible client update before writes.

**Gate exit:** the client contains no production clinic DB, PostgreSQL credentials or generic storage replacement path; every business write reaches Host and waits for commit.

## 9. Gate 7 — Migration engine and rehearsal

Use document 34 as the migration contract.

- [ ] Implement a read-only SQLite v26 extractor with exact source hash and collection/settings/counter coverage.
- [ ] Check SQLite integrity, foreign_key_check, contiguous migrations and explicit Rial marker.
- [ ] Extract all 20 collections, all nested arrays, settings, counters, separate referrals and metadata.
- [ ] Normalize dates/NID/search strings into staging; never mutate raw source.
- [ ] Generate deterministic source-to-target mapping for all nested rows.
- [ ] Resolve duplicate referrals, treatment/claim parent rows, appointment prospect references and installment allocations.
- [ ] Keep old insurer cap separate from patient referral cap.
- [ ] Preserve both legacy commission flows and map them without double counting.
- [ ] Compare each staff member's current pay/commission fields with dated history; never infer term effective dates from employment start. Obtain Manager-approved prospective effective dates before activating migrated current rates.
- [ ] Reconcile inventory quantity against movement history; obtain approval for any opening balance adjustment.
- [ ] Map every permission by stable legacy ID and approved explicit crosswalk; do not auto-grant ambiguous legacy rights.
- [ ] Validate old password hash compatibility; if unsupported, use controlled password reset without data deletion.
- [ ] Determine the verified highest-ever allocated patient file, receipt and installment-plan numbers; do not rely on current-row MAX only because source receipt/plan high-water marks are process-local and may omit deleted highest numbers.
- [ ] Resolve every unknown sequence high-water mark using source/audit/backup evidence or a recorded Manager/owner-approved target starting value.
- [ ] Generate a source/target issue report by UUID, nested path, count and exact Rial delta.
- [ ] Resolve every blocking issue and save owner approvals.
- [ ] Run the same migration twice against disposable targets; prove no duplicate records.
- [ ] Verify all per-domain totals and projections before any cutover.
- [ ] Verify each business_number_counters row starts above every verified or explicitly approved historical number and increments only inside the successful insert transaction.
- [ ] Test abort at each migration stage and ensure original source remains intact.
- [ ] Verify PostgreSQL backup/restore of the migrated test target including attachments and key recovery.

**Gate exit:** signed dry-run migration report has zero unresolved blocking issues, complete counts and exact financial reconciliation.

## 10. Gate 8 — Automated and manual verification strategy

### 10.1 Preserve existing evidence

The audited source contains an existing automated test suite, including 434 assertions/tests across six key authorization/storage test files recorded in document 18. These are regression inputs, not evidence that the PostgreSQL rewrite already passes.

Use this sequence:
1. Record a baseline test run once for the exact audited source commit, if the baseline report is not already attached to this project.
2. Keep the baseline report with commit SHA, command, environment and result.
3. When code changes, run the tests directly affected by the change, then the relevant domain suite.
4. Run the full unit/integration suite at completed milestones and before release.
5. Do not rerun old manual install/login tests after every unrelated commit. Reuse the exact artifact/environment evidence when unchanged.
6. Run the full clean-install, multi-PC, upgrade, backup and restore matrix when the installer/Host/package path is finalized and again for the signed release candidate only if release inputs changed.

Do not claim old SQLite tests prove PostgreSQL correctness. Tests must be ported/replaced where storage/transaction behavior changes.

### 10.2 Required automated test groups

- Schema: types, constraints, FKs, indexes, migrations, role separation.
- Calendar: year range, leap years, month clamp, 10-day referral warning, expiry block, timezone boundaries and holiday coverage.
- Permissions: all 159 command/query IDs, fixed Manager operations, role label independence, explicit scopes and permission revocation.
- Confidentiality: Mode D never appears in Reception queries, counts, reports, documents, print/export or API; patient NID has no special redaction/reveal permission in ordinary authorized patient/document projections, while employee HR NID remains restricted.
- Transactions: rollback every composite command at each write boundary; audit/counter/projection rollback; commit acknowledgement.
- Concurrency: duplicate NID/file number, appointment overlaps, counters, claim caps, referral caps, installment/receipt allocation and stock.
- Financial: integer Rial; Mode A/B/C/D; B ≤ G; Mode D zero patient-side effect; normal overpayment credit; zero receipt no cash/card/credit; installment transfer without double debt; correction entries.
- Tariffs: no seeded insurers/tariffs; draft-only line edits; sort order; version activation/deactivation; no historic snapshot mutation; future/effective-date selection.
- Payroll: shift covering two doctors = two units; employee discount never double-deducts; legacy and new doctor commission paths do not double count; staff pay/commission terms use approved effective dates; late insurer receipts and closed-period corrections follow approved policy.
- Migration: all 20 collections, nested records, exact UUID/file numbers, referential integrity, no duplication, count/Rial reconciliation, no loss of Mode D/referrals/audit.
- Security: device trust/revoke, session invalidation, recovery proof, secret storage, Host-only DB credentials, redacted logs.
- Backup/restore: service-owned daily backup with UI closed, seven-day retention, external copy (if approved), integrity/decryptability, isolated restore, wrong clinic/key/hash/schema rejection and rollback.
- API/LAN: Host unavailable, network loss mid-transaction, duplicate retry, version incompatibility and no SQLite fallback.
- Performance: bounded query sizes, keyset pagination, query plans, concurrent clients and 100k/1m-row representative data.
- UI: Persian RTL, Jalali inputs/displays, report/print templates, explicit status/loading/error states, no false success and no hidden permission prompts.

### 10.3 Manual acceptance — do once at the right stage

After all structure and automated tests pass:
- install Host on a clean Windows 11 machine;
- install at least two client PCs;
- test Host service boot/recovery and normal use after logout;
- verify patient/appointment/treatment/finance/insurance/payroll/inventory workflows using role-specific accounts;
- disconnect/reconnect LAN during a command and prove no duplicate or false success;
- take daily backup with all Electron windows closed;
- restore to a clean replacement Host and verify clinic identity, login, attachments and financial totals;
- test upgrade/rollback of Host and clients;
- run a realistic busy-day workflow with simultaneous Reception/Doctor/Accountant/Insurance Manager actions;
- sign off on the final migration and restore report.

## 11. Gate 9 — Installer, updates, operations and support

- [ ] Host installer installs/updates PostgreSQL, Host service, certificate, firewall, protected paths and runtime roles.
- [ ] Client installer installs UI only and asks for trusted Host enrollment; it never creates a separate clinic DB.
- [ ] Signed artifacts and update manifests are validated before install.
- [ ] Host service starts before any user logon and survives Electron close/logoff.
- [ ] Upgrade backs up and verifies data before schema migration; one exclusive migration lock prevents concurrent upgrades.
- [ ] Old/unsupported clients are blocked from writes with a clear version message.
- [ ] Uninstall does not silently delete database, encryption/recovery key or backup files.
- [ ] Backup runs independently of UI lifetime and reports last success/failure/verification.
- [ ] Restore requires Manager plus independent recovery/device proof and uses staging/cutover/rollback.
- [ ] Host replacement preserves stable clinic identity and handles device certificate re-enrollment.
- [ ] Logs are redacted and include enough diagnostics to support a clinic without exposing patient data.
- [ ] Support workflow is time-limited, challenged, audited and disabled by default.
- [ ] Host disk-full, backup failure, certificate expiry, database-down and incompatible-client states are visible and actionable.

## 12. Final sale-readiness definition

The rewrite is not sale-ready merely because PostgreSQL starts or a login screen works. All of the following must be true:

1. The approved schema, all domain commands, permission model and role/resource scope matrix are implemented.
2. Every mutation waits for a Host commit and has rollback/idempotency/concurrency tests.
3. The old SQLite collection store is not used as a production fallback.
4. The SQLite v26 migration passes a complete dry run with exact patient/clinical/financial/claim/payroll/inventory/audit reconciliation.
5. Mode D confidentiality and patient NID rules pass every projection/print/export/report test.
6. No default insurers, contracts or tariffs are inserted; manager-owned tariff versions work as specified.
7. Host/client installers work on clean Windows 11; Host service starts independently of users and database port is not exposed to LAN.
8. Two or more clients can use the same clinic data concurrently without duplicate numbers, double postings or lost updates.
9. Backup/restore and Host replacement are rehearsed successfully; no restore can clear live data on failure.
10. Common queries stay within agreed response-time budgets at representative row counts, including 100k/1m-row synthetic sets where applicable.
11. Persian RTL, Jalali calendar/holiday coverage, documents/printing and required clinic workflows pass owner acceptance.
12. Every release artifact, migration, test report, permission mapping, recovery instruction and rollback procedure is versioned and supportable.

Any failure in data integrity, permissions, Mode D confidentiality, financial reconciliation, backup/restore or Host isolation blocks sale.

## 13. Status tracking policy

Use only these states:

- NOT STARTED — no implementation artifact exists.
- IN PROGRESS — a code/artifact exists but the acceptance evidence is incomplete.
- BLOCKED — an explicit dependency or owner decision prevents progress.
- VERIFIED — evidence exists for the exact commit/build/environment and all acceptance checks for that item pass.

Do not publish a percentage from document counts or commits. A sale-readiness percentage must be computed only after a weighted checklist is frozen and each item has a verified evidence link. Until then, report the phase and blocking gates rather than an invented percent.

## 14. Production implementation gate

The next authorized engineering activity after owner review is a disposable PostgreSQL DDL/Host proof-of-concept only. It must use synthetic fixtures, not the clinic database.

Application rewrite, client cutover and live SQLite migration require separate explicit approvals after the disposable schema, Host, migration and rollback proof passes.
