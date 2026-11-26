# 37 — Analysis Closure and Disposable PostgreSQL/Host POC Execution Contract v0.1

## Status

**Analysis disposition: CLOSED FOR A DISPOSABLE TECHNICAL POC.**  
**Production rewrite and live-clinic migration: NOT AUTHORIZED BY THIS DOCUMENT.**

This document closes the analysis phase at the level required to prove the riskiest architecture decisions in a disposable environment. It does not claim that the complete production schema, all role defaults, every financial policy, the Windows installer or the live migration are already implemented or release-approved.

## 1. Canonical source baseline and branch integrity

The audited application baseline is:

- Repository: `DarkNightmare325/dr`
- Application branch: `feature/treatment-picker-per-user-permissions-currentbase-20261125`
- Exact audited source commit: `6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50`
- Application version at that baseline: `1.0.18`
- SQLite source schema: v26
- Analysis branch: `architecture/postgresql-relational-rewrite-20261126`

Repository comparison established:

1. The architecture branch descends directly from the audited application commit above.
2. Comparing the audited application branch with the architecture branch shows documentation-only changes under `docs/architecture/postgresql-rewrite/`; no application source, package manifest, lockfile, installer or test file is changed by the analysis branch.
3. The repository default branch `main` is a different, older application baseline (version 1.0.17 at commit `2efc06408b7dbfef9f9f12f584264dd5d6071f40`). Do not silently substitute it for the 1.0.18 audited baseline.
4. `storage/01-sqlite-foundation` has diverged history and is not the implementation base for this rewrite.
5. Do not merge the analysis branch into `main` or a release branch as though it were application code.

**Implementation branch rule:** create a dedicated POC branch from the current analysis-branch HEAD, whose ancestry includes the exact audited 1.0.18 baseline and the analysis documents. Keep the current application branch and its installer untouched.

## 2. Architecture and product invariants now frozen for the POC

The following are fixed inputs to the POC and must not be weakened during implementation:

- Replace the whole-record JSON/collection persistence model with a relational PostgreSQL model. JSON/JSONB is restricted to bounded metadata or deliberate immutable snapshots, never the primary business-record store.
- One clinic installation has one authoritative PostgreSQL database. One Host service owns database access and all business writes.
- PostgreSQL listens on Host loopback only. Electron clients, including the Host PC's own UI, use the same typed Host API. No client receives database credentials or connects directly to PostgreSQL.
- No production dual-write, local SQLite fallback or client-writable offline replica. A disconnected client reports Host unavailable; it must not create a second clinic database or pretend stale data is live.
- Existing encrypted SQLite v26 is a migration source only. Development uses synthetic fixtures and verified read-only copies. The source clinic database and its recovery material remain untouched.
- Fresh install, upgrade and restore do not seed insurers, contracts, tariff versions or tariff lines. The clinic owns those records. A version-level deactivate operation disables all its lines for new selection while preserving historic snapshots.
- Every meaningful command/query has one canonical permission ID. Role labels are editable starting presets, not runtime privilege bypasses. A Manager can customize assignable command grants per non-Manager account. Resource scope is separately enforced and never overridden by a grant.
- Patient national ID is ordinary patient-profile data. Reception's Mode D confidentiality prohibition remains non-overridable across every projection, count, report, print, export and API path.
- Money is integer Rial in persistent accounting. Patient overpayment becomes explicit credit/prepayment. A zero receipt is discount-only and cannot create credit.
- Durable entity IDs are UUIDs. Human numbers use transactionally locked counters, never MAX(number)+1.
- All multi-row commands, ledger effects, counters, projections, audit and idempotency outcomes commit or roll back together. The client reports success only after Host commit.
- Every large list is purpose-specific, indexed, bounded and paginated. No full-collection hydration or generic replace-all storage API is carried into the new design.
- Calendar arithmetic, official annual calendar data and clinic workday policy remain three separate concerns. Clients use the Host's configured clinic timezone and date authority.

## 3. Confirmed requirements versus deferred owner policy

### 3.1 Confirmed / controlling

| Area | Frozen rule |
|---|---|
| Database | Full relational PostgreSQL rewrite; no hybrid JSON business store |
| Insurance/tariffs | Empty by default; clinic-created/imported; whole-version deactivation preserves history |
| Permissions | One command/query = one canonical permission; per-account grant customization |
| Patient identity | National ID is ordinary patient data; uniqueness/format validation remain |
| Reception confidentiality | Mode D data is never exposed to Reception; Reception cannot set the hidden marker |
| Finance | Rial integer amounts; overpayment becomes credit; zero receipt cannot create credit |
| Migration safety | Source v26 is read-only; no silent drops or amount transformations; rollback remains possible |
| Calendar | Public dates/holidays follow official Iranian annual publications; clinic closures are a separate overlay |
| Scale | Bounded projections, indexes, keyset pagination where appropriate, measured 100k/1m synthetic tests |
| Host security | No direct PostgreSQL client access; typed authenticated Host API mediates every request |

### 3.2 Deferred decisions — not blockers for the technical POC

The POC must not silently make these product policies permanent. Use the listed conservative behavior until the owner reviews the corresponding workflow:

| Area | POC-safe default / deferred decision |
|---|---|
| Resource scopes | Keep them separate from command grants. Start with explicit inspectable scope presets; per-user customization can be added without changing command IDs. |
| Multiple Managers | Enforce at least one active Manager. Support for multiple Manager accounts is a policy choice; do not expose self-promotion through ordinary grants. |
| Reception payment rights | Preserve the described limited workflow: installment payment entry may receive only the selected due amount/confirmation, not installment history or full plan details. Other receipt/discount/plan commands remain individually assignable and off by default until approved. |
| Mode D creation by roles | Reception Mode D creation remains ungranted unless explicitly approved; its inability to read Mode D rows is absolute. Doctor/Assistant Mode D creation and Assistant clinical/HR capabilities remain off by default until approved. |
| Insurance/Accounting write rights | Claim review, insurer cash receipt, reconciliation, patient receipt, payroll payment and compensation-setting changes remain separate commands and are not implied by a role name. |
| Commission/payroll edge cases | Use effective-dated immutable rate snapshots and avoid paying insurance commission on uncollected insurer receivables. Partial/late receipts, closed-period corrections and legacy commission reconciliation require explicit policy before production. |
| Treatment corrections | Do not provide destructive deletion or generic reversal for history-bearing treatments. A separate append-only correction/compensation design is required. |
| Installment edge cases | Create plans only against existing positive debt; excess ordinary payment remains patient credit. Multiple active plans and voluntary future schedules remain deferred. |
| Contract end date | Use one Jalali calendar month from effective-from/issue date as an editable form default; keep the saved expiry and one-month warning distinct. A fixed mandatory one-month term is not assumed. |
| Concurrent sessions | Bind sessions to enrolled devices and support independent revocation. Final simultaneous-session policy can be decided after the device/authentication POC. |
| Backup objectives | Daily encrypted backups and seven-day local retention remain the baseline. A second physical/off-site encrypted copy and numeric RPO/RTO become a release gate after owner approval and restore rehearsal. |
| Host outage | No writable offline mode. Read-only cached data is excluded from the first POC. |

Deferral is explicit, not permission to invent a permanent business rule. The command catalogue can be implemented and tested without granting every command in every role preset.

## 4. Current technology candidates — all require POC evidence

- **PostgreSQL:** pin PostgreSQL 18.7 for the first POC. PostgreSQL 19.0 was released on 2026-11-19, but is only eight days old at this analysis date; 18.7 was released on 2026-11-12 and is the current patched 18.x minor. Choosing 18.7 for the first POC avoids introducing a just-released major-version change while retaining a supported, security-updated branch. Re-evaluate PostgreSQL 19 before production release after compatibility and installer evidence. The official Windows download page offers an EDB installer and a binary ZIP intended for application bundling. EDB lists PostgreSQL 18 installer tests on Windows Server 2025/2022; Windows 11 is the product target and must be separately proven on a clean Windows 11 machine. Compare silent installer versus ZIP packaging, service lifecycle, upgrade and uninstall preservation before selecting the production package.
- **Host runtime:** pin Node.js 26.13.1 LTS for the first POC because the existing application/domain is TypeScript/JavaScript. It is the published LTS security release dated 2026-11-11. Re-evaluate the latest supported security patch before each release; never use an Alpha/Current runtime for clinic production. Prove a standalone Windows service lifecycle before selecting the service supervisor.
- **Calendar engine:** jalaali-js 2.0.1 / Borkowski is a candidate only. It is not accepted for production until all supported dates, leap boundaries and month arithmetic match the official annual calendars. No mixed Intl/custom algorithm fallback.
- **Official calendar data:** the official Center of Calendar homepage directly links the 1405 and final 1406 PDFs. See document 36 section 11.7. Archive exact source bytes, SHA-256 and retrieval metadata before the dataset is marked verified. The annual dataset must be signed/versioned/offline-capable and independent of clinic workday settings.
- **Service supervision:** WinSW stable 2.x is a candidate only. The POC must test crash recovery, clean shutdown, logs, ACLs, upgrade and uninstall before adoption.
- **Transport/device security:** typed HTTPS API with enrolled device identity; mutual TLS is the preferred candidate. Discovery is not authentication. A device must prove clinic identity and Host trust before a session is accepted.

## 5. Additional correctness risks to prove before the schema is frozen

1. **Money precision across PostgreSQL and JavaScript:** PostgreSQL BIGINT exceeds JavaScript's exact integer range. POC/API contracts must encode Rial and exact NUMERIC percentages as decimal strings at JSON boundaries, then use BigInt or a proven exact-decimal implementation for calculations. Do not round-trip financial values through JavaScript Number.
2. **Jalali database enforcement:** canonical ASCII `YYYY-MM-DD` JalaliDate is the current proposal. The Host validator and PostgreSQL constraint/function must implement the same pinned algorithm and pass identical golden vectors. A regex-only check is insufficient.
3. **Concurrency:** prove transactional number allocation, duplicate-NID protection, appointment overlap, referral-cap consumption, patient credit/debt, insurer receivable, installment partial payment, stock and permission-revocation races with two or more independent workers.
4. **Idempotency and atomicity:** retry after lost response must return the original committed result. Inject failures after each write in multi-row commands and prove there are no partial records, ledger events, counters, projections or success audits.
5. **Data access and performance:** validate query plans and bounded responses on synthetic 100k and 1m row datasets. Partitioning is not a default; use it only after benchmark evidence.
6. **Windows packaging:** prove offline Host installation, client-only installation, service boot/logoff/restart behavior, database port isolation, app upgrade and uninstall without deleting data on a clean Windows 11 VM.
7. **Backup/restore:** prove decryptability, source checksums, isolated staging restore, pre-restore snapshot and reversible cutover. A failed restore must not empty or replace the current database.

## 6. Disposable POC scope and exit criteria

The first implementation phase is deliberately narrow. It is an architecture/technology proof, not the full clinic rewrite.

### POC-1 — Host and database foundation

- Stand up a disposable PostgreSQL 18.x instance.
- Build the standalone Node Host service and readiness/health diagnostics.
- Create separate database owner/migration and runtime roles; prove least privilege.
- Implement ordered schema migrations and stable clinic identity.
- Keep PostgreSQL bound to loopback; expose only the Host API on the LAN test interface.
- Prove clean Windows 11 start/stop/restart and no-internet installation path before choosing the final packaging method.

### POC-2 — Identity, authorization and transport

- Implement test-only device enrollment and independent user authentication.
- Prove HTTPS/device trust, session invalidation and device revocation.
- Implement one canonical permission check at the Host command boundary and explicit resource scope.
- Reject client-supplied actor, role, permission list, clinic ID, balance, timestamp and business-number authority.
- Return typed denial/validation/conflict/unavailable errors.

### POC-3 — First relational domain vertical slice

- Implement only the foundational clinic identity, users/permission grants, patients, appointments, audit, idempotency and transactional business-number counters.
- Use UUID foreign keys, uniqueness/check constraints, explicit delete policies and bounded paginated queries.
- Include concurrent patient-number allocation, normalized national-ID uniqueness and appointment-overlap tests.
- Do not copy generic collection CRUD or whole-domain JSON payloads.

### POC-4 — Calendar and financial precision proof

- Archive official 1405/1406 source PDFs and compute SHA-256.
- Build machine-readable full-year date/weekday/holiday vectors from each official PDF and independently review the transcription.
- Compare the candidate arithmetic engine against every date in both years and dense leap/month boundaries across the supported range.
- Prove Host/PostgreSQL validation parity and add/subtract day/month behavior.
- Prove Rial/percentage string transport and exact calculations beyond Number.MAX_SAFE_INTEGER.

### POC-5 — Migration rehearsal and scale

- Generate a synthetic encrypted SQLite v26 fixture containing every collection and nested child type, edge case and known reconciliation total.
- Run repeatable extraction, mapping, dry-run migration, issue reporting and reconciliation into disposable PostgreSQL.
- Prove that rerunning the same batch does not duplicate rows and unsupported source schema versions block migration.
- Exercise 100k and 1m synthetic patient/appointment/treatment/payment rows; capture query plans, memory, latency and lock behavior.

### POC overall exit criteria

The POC passes only with reproducible artifacts and test logs proving:

- two clients use the same Host data concurrently;
- no client can connect directly to PostgreSQL;
- no duplicate human numbers or double-postings occur under concurrent/retried requests;
- all failpoint-injected multi-write operations roll back atomically;
- permission denial occurs before any business write;
- 1405 and 1406 calendar conformance evidence is complete, and no unverified year is silently treated as non-holiday;
- financial amounts retain exact Rial values end-to-end;
- migration reconciliation has no unexplained count/amount/data loss;
- clean Windows 11 service and installer behavior is understood;
- backup/restore rehearsal preserves the source and supports reversible recovery.

## 7. Explicitly outside this POC

- Do not edit or migrate the clinic's live encrypted SQLite database.
- Do not alter the current app storage path or switch the clinic to PostgreSQL.
- Do not remove SQLite from the release application yet.
- Do not perform dual-write or local offline write queues.
- Do not rewrite every screen before the Host contracts and domain vertical slices pass.
- Do not seed insurers, tariffs or other clinic business rows.
- Do not mark a checklist item VERIFIED without a commit/build/environment-specific artifact.

## 8. Execution order after this closure

1. Create a dedicated POC branch from the current analysis branch HEAD (not from `main`, `storage/01-sqlite-foundation`, or an old release branch).
2. Add a small disposable PostgreSQL/Host skeleton, lock exact runtime/database versions, and write environment/health tests.
3. Complete POC-1 and POC-2 before broad domain schema work.
4. Complete POC-3/4 and resolve their evidence-based findings.
5. Complete POC-5 using synthetic data only.
6. Update documents 26, 28–36 from POC evidence and mark only evidence-backed checklist rows VERIFIED.
7. Obtain separate owner review for deferred workflow policies before final DDL freeze.
8. Obtain separate explicit approval before any live SQLite extraction or clinic cutover.

No production branch, live data, installer or account was changed in preparing this analysis closure.


## 9. POC dependency pin update — 2026-11-27

The first Host POC package should pin the PostgreSQL client library to the exact `pg@8.23.1` version recorded in the 2026-11-27 npm registry review; no range selector is allowed. The PostgreSQL driver must use one checked-out client for the full duration of every multi-statement transaction, never independent `pool.query` calls for transaction steps. Its TLS and pool configuration must be explicit, with the database still restricted to Host loopback.

The chosen POC runtime/database pins are therefore Node.js 26.13.1 LTS + PostgreSQL 18.7 + `pg@8.23.1`. These are POC pins, not a promise that production release versions will remain unchanged; all dependency/security updates require lockfile review and regression tests.
