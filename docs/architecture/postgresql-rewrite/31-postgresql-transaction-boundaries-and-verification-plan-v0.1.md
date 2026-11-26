
# 31 — PostgreSQL Transaction Boundaries and Verification Plan v0.1

## Status

This plan converts documents 23, 26, 27, 29 and 30 into transaction, concurrency and release-test requirements. Audited application baseline: 6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50.

The current repository has 434 named tests across six core authorization/authentication/write-handler suites, in addition to SQLite and domain tests. Those tests are evidence to preserve and selectively rewrite; they are not proof of the new PostgreSQL Host.

No source code, test code, package, schema, installer, service or clinic data was changed.

## 1. Mandatory command transaction contract

Every Host mutation must:
1. Resolve clinic, device, active user and actor from Host-owned state. Ignore actor, role, permission list, clinic ID, timestamps, balance and business number supplied by the renderer.
2. Check exactly the one canonical permission for that command, plus its explicit resource scope and non-overridable domain rules. No second page/parent/collection grant in a helper.
3. Parse a strict command-specific request; reject unrelated or mixed patient/clinical/financial fields.
4. Validate all references, states, dates, amounts, workday, tariff/referral, resource scope and concurrency conditions before the first business write.
5. Lock relevant authoritative rows in a documented, deterministic order, or rely on a database constraint that safely serializes competing writes.
6. Write every business row, linked row, ledger/stock effect, number counter, projection and success audit event in one PostgreSQL transaction.
7. Store the idempotency key and committed result in the same transaction.
8. Return success only after COMMIT. Renderer may show success, close a form or print an authoritative receipt only after that response.
9. On failure, rollback all writes and return a typed error. Never convert denial/DB failure into an empty list, zero or success-shaped fallback.
10. Log successful mutation audit inside the transaction. Failed security attempts are logged through a separate append-only security audit path and must not claim business success.

### 1.1 Permission revocation race

Recommended rule: business commands hold a shared lock on the relevant user security row while reading grants and through commit. Grant/revoke, role-template apply, account deactivation and password reset take an exclusive lock on the same row. A revocation waits for already accepted in-flight commands to finish; after the revocation commits, no new command can use the revoked permission. No network call, print dialog or human wait may occur while that DB lock is held.

## 2. Command-level atomic write sets

| Command family | All-or-nothing write set | Authoritative locks/preflight |
|---|---|---|
| Patient create | patient + transactional file number + audit + idempotency | normalized NID uniqueness; file counter; required profile fields |
| Patient profile edit/archive | profile version/status + audit | patient row; strict field allow-list |
| Medical history/dental chart edit | medical profile or tooth/surface rows + audit | patient and relevant subresource; valid field/tooth/surface |
| Referral create/edit/archive/evidence | referral/evidence + term history + audit | patient/referral/insurer; expiry/cap terms; used cap amount |
| Appointment create/edit/link/cancel/archive | appointment/event + audit + idempotency | doctor/day and patient/day overlap checks; target patient active; appointment state |
| Treatment ordinary create | clinical event + clinical details + tariff/referral/financial snapshots + insurer claim/service lines + patient ledger/projection when applicable + audit | patient/doctor/referral/tariff/workday; lock referral cap and patient balance |
| Treatment Mode D create | clinical event + insurer claim line + Mode D snapshot + audit; no patient debt/credit posting for franchise or cap excess | patient/doctor/referral/tariff and insurer cap; Reception output filter |
| Treatment clinical edit | clinical version/change + audit | treatment row; reject financial fields |
| Treatment financial edit | new financial snapshot/correction + ledger compensation + balance projection + audit | treatment, patient balance, claim/referral state; reject clinical fields |
| Hidden-marker change | marker state/event + audit | treatment row; reason; Reception cannot perform |
| Ordinary receipt create | receipt + allocations + patient ledger + balance projection + number + audit | patient/balance lock; money/method validation; overpayment allowed |
| Discounted/zero receipt | receipt + discount fact + allocations + ledger + projection + number + audit | debt/balance lock; reason and discount ceiling; zero receipt has zero cash/card/net collected |
| Receipt edit/reverse | allowed correction version or immutable reversal + compensating ledger/allocation + projection + audit | receipt and patient ledger locks; installment/insurer receipt type checks |
| Installment plan create with optional downpayment | plan + schedule rows + optional receipt + allocation + patient debt/credit transfer + projections + plan number + audit | patient/balance lock; exact debt/prepayment policy; date/count/amount validation |
| Installment payment/reverse | receipt + allocation + paid/status projection + reversal/ledger effects + audit | plan/installment/patient locks; partial payment and idempotency |
| Installment plan void | plan status event + transfer of unpaid amount + projections + audit | plan/installment/patient lock; paid rows remain immutable |
| Insurer/contract lifecycle | insurer/contract + effective-term history + audit | insurer/contract lock; date/number uniqueness and lifecycle |
| Tariff version/line commands | version/line lifecycle + audit | lock version; draft-only line changes; version-wide activate/deactivate |
| Claim batch submission | batch + submission snapshot + selected claim state changes + counter + audit | lock eligible claims in stable order; evidence/referral/insurer validation |
| Claim review | append-only decision + receivable projection + audit | claim lock; accepted/rejected totals within claim base; Mode D invariant |
| Insurer receipt | receipt + claim receivable reduction + cash/ledger effect + audit | claim receivable lock; amount cannot exceed outstanding |
| Expense create | expense + approved accounting posting + audit | category/date/amount/workday |
| Staff create | staff profile + initial compensation terms + audit | unique staff identity and compensation model; login remains separate Manager-only action |
| Compensation/commission settings | effective-dated terms + audit | staff/doctor and effective-period locks; closed historical terms immutable |
| Payroll adjustment/decision | append-only adjustment/decision + audit | employee/period and adjustment eligibility |
| Salary/doctor commission payment | payment + bucket/allocation rows + linked expense/ledger + payroll projections + audit | employee/doctor/period/bucket locks; due calculated from source records |
| Shift commands | shift + doctor assignment rows or attendance event + audit | assistant/doctor state; duplicate assignments; time overlap; local time |
| Inventory item create | item + optional opening movement + balance projection + audit | unique item; nonnegative opening quantity |
| Inventory movement | immutable movement + quantity projection + audit | item row lock; direction/quantity; sufficient stock for outbound |
| Options/feature locks | option or feature state + reason/event + audit | unique option; permanent-feature guard; reason required |
| Base-data import | validated staging + reference rows + import audit; replace uses reversible staging swap | package signature/hash/version; complete FK/reference preflight |
| Workday close/reopen | workday state + typed immutable close snapshot + event/audit | workday row lock; exact internal summary inputs; reason for reopen |
| Permission grant batch/preset | complete grant diff + audit + session/version invalidation | target account exclusive lock; fixed commands non-assignable; at least one active Manager |
| Backup/restore/transfer | verified snapshot package/manifest or isolated staging restore + reversible cutover + audit | Manager/recovery/device/clinic identity; checksum/schema/key validation; pre-restore backup |

The field dictionary and final DDL must declare the exact tables and keys for every row. Any additional write must be reflected in this matrix and its tests.

## 3. Concurrency and database constraints

| Race | Required control |
|---|---|
| Duplicate patient NID | normalized value with UNIQUE constraint and Host validation |
| Human file/receipt/plan/claim-batch number | transactional counter allocation; never MAX+1 |
| Appointment overlap | Prefer GiST exclusion constraints for doctor/date/time and linked patient/date/time using btree_gist where supported; otherwise deterministic per-resource/day guard locks. Test two simultaneous requests. |
| Referral cap consumption | lock referral/cap usage state so two treatments cannot consume the same remaining cap |
| Patient debt/credit | lock patient balance projection and append immutable ledger event |
| Insurer receivable | lock claim/receivable so partial receipts cannot exceed remaining claim |
| Installment payments | lock plan and schedule item so concurrent partial payments cannot overpay |
| Stock outbound | lock item balance so concurrent outbound cannot create negative stock |
| Payroll payout | lock employee/doctor, period and bucket/accrual rows |
| Permission revoke | exclusive target-account security lock; commands use shared lock until commit |
| Workday close | lock workday so close cannot race with a command requiring it to be open |
| Idempotent retry | unique clinic + actor + command + idempotency key and request digest |

Use READ COMMITTED with explicit row locks and constraints for most commands. Do not force SERIALIZABLE on every request without evidence. Use stronger isolation only for an invariant that cannot be correctly enforced through constraints/locks and after a concurrency test. Deadlock/serialization retries reuse the same idempotency key. Never hold DB transactions open during network calls, printing, file selection or user confirmation.

## 4. Failure-injection tests

Test-only failpoints must inject an error after every persistent write stage for:
- patient create after patient insert, counter and audit;
- treatment create after clinical event, tariff snapshot, claim line, ledger and balance projection;
- discount/zero receipt after receipt, discount, ledger and projection;
- installment create after plan, schedule, downpayment receipt, allocation and projection;
- installment payment/reversal after receipt, allocation, paid amount/status and balance;
- claim batch after batch and each selected claim state;
- claim review and insurer receipt after decision/receipt/receivable/ledger;
- salary/commission payment after payment, allocations, expense and projection;
- stock movement after movement and quantity update;
- permission grant batch after grant inserts/removals and audit;
- workday close after snapshot and state change;
- base-data import during staging and cutover.

Every injected failure must leave no partial business row, counter allocation, ledger/projection delta, related record or success audit event.

### Uncertain network response

1. Host commits a command.
2. Connection drops before the client receives the response.
3. Client retries with the same idempotency key.
4. Host returns the original result and does not duplicate the row, human number, ledger posting or success event.

If the Host crashes before COMMIT, no partial state remains. If it crashes after COMMIT but before response, retry returns the committed result.

## 5. Authorization and projection tests

For each of the 159 command/query permission IDs:
- the exact grant succeeds for an in-scope account;
- missing grant returns PERMISSION_DENIED before mutation;
- unrelated page/read/write grants cannot substitute;
- output contains only the documented projection and resource scope;
- create does not imply view; view does not imply edit; print/export does not imply general browse;
- internal selector/lookups required by an authorized action do not demand another permission;
- Host reads current grants, not renderer permission arrays or stale token claims;
- revocation is visible across devices after commit.

Mandatory regressions:
- Mode D is absent from every Reception list/search/count/report/export/preview/print/API response, even with an intentionally injected accidental grant.
- Doctor and Manager retain clinical visibility without implicit insurer financial access.
- Patient NID is available under ordinary profile rules and validated/unique; no special patient NID permission/redaction remains.
- Staff HR national-ID protection remains independent.
- Reception cannot change the hidden-from-Reception marker.
- No ordinary account can become Manager; at least one active Manager remains.
- Unauthorized queries are never converted to empty/zero success.
- Password reset, account deactivation, device revoke and recovery revoke the appropriate sessions.

## 6. Legacy test migration

Classify existing tests rather than copying them wholesale.

**Preserve and port:** denial-before-write, rollback after related/audit write failure, trusted actor stamping, append-only audit, session invalidation, field-safe projections, financial/referral/cap math, installment reversal, no negative inventory, schema version/currency guards, migration idempotency and unchanged source backup.

**Rewrite because policy changed:** tests that require page plus command grants, parent permission inheritance, role-label assignability ceiling, print/export requiring view, patient view_national_id/redaction, close_workday requiring view_accounting, generic setMany write behavior, and mixed claim/review/receipt or treatment commands.

**Retire only after equivalent coverage:** SQLite-only whole-collection hydration and permission-tree helper tests after PostgreSQL query handlers, Host commands and renderer projections are tested. Do not delete tests merely to make a new suite green.

Migration tests must use actual supported SQLite source versions, including schema v26, and validate nested arrays, patient_referrals versus embedded referralLetters, duplicate normalized NIDs, legacy commission history, Rial totals, counters, Mode D, audit and all projections. Future/unsupported source schema versions must block migration.

## 7. CI, integration and release test pyramid

| Test layer | Environment | Purpose |
|---|---|---|
| Domain unit | Node/TypeScript | Jalali arithmetic, tariff/referral/Mode D, receipt math, permissions, request field allow-lists |
| PostgreSQL migration | Real disposable PostgreSQL | DDL, constraints, schema upgrades, retry, indexes and rollback |
| Host command integration | PostgreSQL + Host API | authorization, typed errors, write sets, audit, idempotency and projections |
| Concurrency/load | PostgreSQL + multiple workers | appointment, balance, stock, cap, payroll and counter races |
| Device/API security | HTTPS Host + test certificates | enrollment, TLS pinning, revocation, replay/session behavior and versioning |
| Electron end-to-end | Windows + Host process | UI/IPC, success only after commit, Host unavailable states |
| Windows service acceptance | Clean Windows 11 VM | boot/logoff/restart, service ACL, firewall, upgrade and rollback |
| Backup/restore rehearsal | Disposable full Host | dump, attachments, key recovery, staging restore, pre-restore rollback |
| Scale test | 100k/1m representative synthetic rows | bounded memory, query plans, keyset pagination, lock wait and common workflow latency |

Recommended CI: fast lint/typecheck/unit; Linux PostgreSQL service-container suite; Windows Electron/client E2E; Windows Host service acceptance on a clean VM; separately gated release migration/backup/restore/scale rehearsal. Pin runtime, database driver, service wrapper and calendar dependencies.

## 8. Release acceptance gates

1. Every current user action maps to one Host command/query or is explicitly Manager/system/recovery/migration-only.
2. 159 canonical permissions map one-to-one to 159 command/query IDs; no hidden second check.
3. No production generic collection set/get/setMany/replace-all path remains.
4. Failure injection proves atomic rollback for every multi-write command.
5. Same idempotency key never creates duplicate rows, business numbers or ledger postings.
6. Parallel two-client tests prove all identified resource races.
7. Mode D never leaks to Reception; patient NID has no special permission/redaction; HR NID rule remains.
8. Every patient balance, installment balance, stock and claim receivable projection reconciles to its authoritative event history.
9. SQLite-to-PostgreSQL migration and restore pass on a copy while original source remains unchanged.
10. Host service, device enrollment/revocation, firewall, TLS, backup and restore pass clean Windows 11 acceptance.
11. Scale tests meet performance budgets defined before release.
12. Lint or unit tests alone are never presented as proof of release readiness.

## 9. Implementation sequence

1. Freeze owner-dependent workflow, scope, financial and Jalali boundary decisions.
2. Create/verify immutable encrypted SQLite backup and read-only migration extractor.
3. Build separate Host Windows service, readiness, clinic identity, TLS/device enrollment, account/session and version endpoints.
4. Build normalized PostgreSQL schema, constraints, indexes, immutable ledgers/projections and migration tests.
5. Build typed Host command/query framework with one-grant authorization, scope, idempotency, audit, typed errors and failpoints.
6. Implement domain vertical slices: patients/appointments; treatment/insurance; receipts/installments/ledger; accounting/payroll; inventory/settings/workday; reports/documents.
7. Migrate Electron UI to typed Host API only after each command contract and integration tests pass.
8. Implement permission editor, role presets and explicit old-grant migration mapping.
9. Finish Host/client installers, device/security operations, daily backup and recovery.
10. Rehearse migration on a copy, multi-PC test, restore, security and performance suites; owner accepts report before production cutover.

No production migration or application implementation is authorized by this document alone.

## 10. Explicit non-scope

No source/test code, package file, SQLite or PostgreSQL database, Windows service, installer, account grant or clinic data was changed.
