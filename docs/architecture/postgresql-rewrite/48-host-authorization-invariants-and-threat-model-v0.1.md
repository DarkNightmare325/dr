# 48 — Host Authorization Invariants and Threat Model v0.1

**Status:** foundational security contract for the PostgreSQL Host replacement. This document does not claim that all operations or UI workflows are implemented or fully tested.

## Security priority

Authorization is a release-blocking foundation, not a finishing feature. The Host must enforce permissions independently of renderer visibility, role labels, client state, or user-supplied identity. Any operation without an explicit, reviewed authorization path is denied by default.

## Canonical operation model

- The canonical matrix contains **162 user-invokable operations**. Every operation has one exact operation ID and one permission ID; command/query and permission IDs must match.
- Host routes resolve operations from a trusted server-side registry. Renderer input cannot select SQL, handler functions, permissions, actor identity, roles, grants, or resource scope.
- No generic page/table/module permission may silently authorize a different operation.
- Read, create, edit, archive, reverse, approve, export, print, and preview are distinct authorities when represented as distinct canonical operations.
- Manager has the reviewed full clinic authority, but fixed security invariants still apply: retain at least one active Manager, protect enrollment/recovery/restore workflows, preserve audit history, enforce data confidentiality, and require independent proof where the workflow specifies it.
- The eight fixed account-security operations remain Manager-only and cannot be granted to ordinary accounts.
- Role presets are initial grant sets only. They do not imply dynamic inheritance; per-account grants are evaluated from trusted database state.

## Required authorization order

For every command or query:

1. Validate the request envelope and operation ID.
2. Authenticate an active account, enrolled active device, and unrevoked unexpired session bound to the account/device and current authentication version.
3. Resolve the exact operation in the trusted Host registry and canonical permission catalogue.
4. Enforce the exact permission. Ordinary users require an assignable permission and an exact active grant; unknown, non-assignable, or absent grants fail closed.
5. Evaluate the operation's mandatory server-side resource scope. Missing scope evaluators are configuration errors, not permissive defaults.
6. Apply independent domain invariants that cannot be bypassed by granting a permission (for example Mode D confidentiality, immutable ledger rules, last-Manager protection, recovery and restore safeguards).
7. Validate typed criteria, field allowlists, projections, page bounds and business constraints.
8. Execute only parameterized trusted SQL. Mutations commit business data, ledger/events, audit and idempotency atomically; reads use bounded read-only transactions.
9. Return only the operation's declared result projection. Never return secrets or fields merely because the caller can access a related screen.

## Resource scope and projections

- Patient, staff, doctor, appointment, treatment, financial, insurance, payroll and inventory scopes are evaluated server-side per operation and per resource.
- A permission does not imply clinic-wide access if the operation's scope is patient-, doctor-, date-, account- or assigned-resource-limited.
- Query criteria are filters, not authority. A client cannot widen scope by changing patient IDs, doctor IDs, date ranges, fields, cursor values or export options.
- Export, print and preview operations authorize only their own bounded output projection; they do not grant general browsing.
- Sensitive clinical, financial, HR, national-ID, credential, session and device fields are returned only by explicitly approved projections.

## Grant and revocation concurrency

Mutation authorization reads the exact grant row with a PostgreSQL shared row lock (FOR SHARE) held through the transaction. A concurrent grant deletion/update must wait for an already-authorized mutation to commit or roll back. Once revocation commits, subsequent mutation transactions must deny the operation.

Read queries execute in a read-only repeatable-read transaction. Their authorization is evaluated against that transaction's consistent database snapshot; a query begun after a revocation commits must not observe the revoked grant.

Account deactivation, session revocation, device revocation and authentication-version changes must likewise prevent new operations. Lock order must remain consistent to avoid deadlocks.

## Security tests required before closure

For each of the **162 operation IDs**, item 55 requires:

- allow for each intended role/account grant and deny for missing or non-assignable grants;
- Manager-only and fixed security-operation enforcement;
- scope allow/deny, cross-patient/cross-doctor/cross-date attempts and resource-ID tampering;
- projection/field allowlist and export/print/preview isolation;
- permission revocation, account deactivation, session/device revocation and replay/idempotency behavior;
- audit and transaction atomicity, including failure and concurrency cases;
- independent domain invariants that remain enforced even for Manager or a mistakenly granted account.

Tests must assert that denied requests never invoke the business handler and never commit business effects. PostgreSQL integration tests are required for row-lock/revocation ordering and runtime database privileges. Test coverage is not complete merely because a permission catalogue or role preset exists.

## Current implementation evidence and open work

- The command and query authorization transaction boundaries already resolve account/device/session from PostgreSQL, require an explicit scope evaluator, enforce exact operation/permission IDs, check assignable grants, and fail closed on denial.
- This increment adds FOR SHARE locking for an ordinary account's exact command grant and a regression test asserting that the grant lock is acquired before the trusted mutation handler.
- The matrix/checklist count discrepancy is corrected to 162 operations.
- Item 55 remains open until exhaustive operation-level allow/deny, scope, projection, revocation, runtime privilege and PostgreSQL concurrency coverage is completed. This is not a claim of complete authorization security or owner acceptance.


## Resource-scope implementation increment — 2026-11-28

The Host now has an executable first slice for independent per-account resource scope:
- PostgreSQL stores direct patient assignments, assigned doctor/staff IDs and selected insurer IDs in separate FK-backed relations. A separate scope-set version prevents stale Manager edits; a shared/exclusive advisory lock serializes scope reads and edits with permission changes.
- The existing Manager-only `user.permissions.edit` operation applies grants and resource scopes atomically with one reasoned audit record. The database independently validates the active Manager issuer and forbids scope mutation by UPDATE.
- `user.permissions.view` includes the target account's current scope rows and version in bounded metadata.
- Queries for patient profile/clinical/dental/treatment history/finance, patient directory/referrals, appointment schedule, insurer directory and insurer receivables now apply explicit row/resource scope rules. Empty ordinary scope sets fail closed; Manager access remains implicit.
- Role presets do not create scopes, and no ordinary clinic-wide scope has been inferred. Remaining work includes command-side scope enforcement for writes, complete 162-operation scope coverage, query/UI integration, owner review of R-07 workflow policy and PostgreSQL concurrency/privilege verification.
- Unit tests were written/updated but not executed. This increment is implementation evidence only, not a validated acceptance milestone.

- The doctor commission read query is scope-bound for ordinary accounts: it requires an exact doctor scope matching the account's linked `staff_id`, and applies the same predicate to accrual, rate-history and payment-history rows. A doctor cannot use a filter to inspect another doctor's commission or payroll history. Manager remains able to view the clinic-wide projection.

- Initial write-side guards are also present in patient profile edit (including primary-doctor reassignment), medical-history and dental-chart edits, treatment creation/clinical edits, appointment create/edit/cancel/archive/link, treatment posting and patient/insurer payments, and insurer contract/tariff/referral changes. These are handler-level checks inside the authorized Host transaction; the 162-operation scope audit remains incomplete.

- Canonical commission settings, payout, reversal and accrual-generation operations are assignable at the permission layer, but ordinary execution is bounded to explicitly assigned doctor-staff IDs. Accrual candidate SQL applies the doctor-scope predicate to all four source branches (free, franchise, full-claim insurance, collected-insurance) rather than filtering only the final display projection.
- Insurer settlement date reconciliation is assignable but reads the target settlement's insurer ID inside the transaction and requires that insurer to be explicitly scoped to the actor. Patient and insurer scope grants remain independent.
- Shared account permission/scope transaction locking remains held during each authorized command transaction, so concurrent Manager revocation cannot race a write using a stale scope snapshot.


## HR resource-scope hardening (2026-11-28)

- Staff grants are a fourth independent resource type, stored in `user_staff_scope_grants` and protected by the same immutable-row triggers, active-Manager issuer checks, monotonic scope-set version and shared/exclusive account permission lock.
- Ordinary staff directory and payroll queries include a row-level `EXISTS` predicate tied to the trusted actor user ID; caller-supplied staff filters never replace this predicate.
- Payroll/compensation/shift mutation handlers load the target staff/shift row and re-check the exact staff scope inside the command transaction before any business write. Shift doctor assignments separately require doctor scope.
- Doctor performance aggregate and detail projections both apply the actor's explicit doctor scope, avoiding aggregate leakage when the caller omits a doctor filter.
- Staff profile edit/deactivate are assignable only after exact target-row scope checks; create remains fixed Manager-only. Period-wide payroll issue remains Manager-only because it snapshots all active employees in one operation.

- `staff.compensation.view` and `shift.roster.view` each have a distinct operation/permission ID and a dedicated bounded projection. Ordinary Query SQL applies `user_staff_scope_grants` to every returned row; Jalali date windows and cursors are validated before SQL. Assigned-doctor names in roster are limited to the shift assignment snapshots needed to interpret that scoped staff roster.

- Payroll period creation and period-wide issuance are explicitly non-assignable and Manager-only. Issuance reads and snapshots every active employee, so it cannot be safely exposed under one employee scope.

- Payroll employee-payment and shift-void lookups apply the staff-scope predicate in the initial `SELECT ... FOR UPDATE`; an ordinary account receives the same not-found result for an unknown and an out-of-scope statement/shift, avoiding identifier-existence probing before the write path.


## Inventory ledger and projection invariants (2026-11-28)

- Inventory catalogue, immutable movements and rebuildable balance projection are separate relations. The runtime role can read all three, create items/movements/projections, update only allowlisted item metadata/status and update only projection quantity/version/time.
- Movement UPDATE/DELETE is blocked by an append-only trigger. Runtime cannot directly update the ledger.
- Item create with nonzero opening quantity inserts the item, zero projection, opening movement and initial projection quantity within the same Host command transaction.
- Movement command locks item then projection in a stable order. Exact thousandth arithmetic validates quantity/overflow; outbound checks available stock in application logic and again in the SQL UPDATE predicate.
- Item deactivation is blocked while stock is nonzero. Reconciliation/rebuild and race-condition verification remain outstanding.
- Correction/reversal movement, workday-close policy, user interface and export file generation are not yet implemented. The current Host route does not infer the legacy renderer's closed-workday restriction because no authoritative Host workday policy is available.


## Dashboard aggregate disclosure controls (2026-11-28)

- Dashboard appointment counts filter raw appointment rows by the actor's explicit doctor or patient scope before aggregation. Supplying a doctor filter requires that exact doctor scope.
- Dashboard treatment counts apply the row predicate before aggregation; all non-Manager output excludes Mode D and `hidden_from_reception` rows pending final product policy. Manager can view the full aggregate.
- Inventory dashboard summary is a count-only projection. It cannot be used to infer individual item quantities or movement details.


## Insurance contract and tariff protection (2026-11-28)

- Contract edit locks the contract row, evaluates the exact insurer scope in the same SELECT, compares the client-supplied expected `updated_at_utc`, and appends a complete contract terms snapshot. Stale edits are rejected; prior snapshots cannot be updated or deleted.
- Contract status changes are versioned. Deactivation is blocked while a linked tariff version remains active. Activation is blocked when the insurer is inactive.
- The insurer directory query is intentionally limited to insurer/contract fields. Tariff prices and shares are returned only by the separately authorized, insurer-scoped `insurance.tariff.view` query.
- Tariff-line update locks the line and parent version and rejects non-draft versions and any line referenced by a treatment. The migration adds a database trigger that repeats these invariants while locking the parent tariff-version row; treatment creation already takes shared locks on the insurer, version and line.
- Tariff create/edit/deactivate operations are independently registered and apply insurer scope inside target-row SQL. Historical treatment snapshots remain unchanged.
- Claim workflows and insurer receipt reconciliation remain separate unimplemented operation families; no claim or receivable state is inferred from tariff management.

- Tariff state lock order is contract (shared) → insurer (shared) → tariff version (exclusive) for activation. Contract state changes take an exclusive contract lock and inspect active linked versions; treatment creation takes shared locks on insurer/version/line. The database draft-line trigger takes an exclusive version lock before checking treatment usage, so activation, line edit and treatment snapshot creation serialize instead of observing stale catalogue state.


- Mode D treatment creation now validates the selected tariff's contract date range against the treatment service date while holding the contract shared lock. Its lock order is contract → insurer → tariff version → line, matching the insurer/contract workflow's creation and activation order.
- Treatment snapshots remain immutable; changing a contract or tariff later cannot rewrite the terms captured by existing treatment events.
