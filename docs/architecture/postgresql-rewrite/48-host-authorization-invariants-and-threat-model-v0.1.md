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
