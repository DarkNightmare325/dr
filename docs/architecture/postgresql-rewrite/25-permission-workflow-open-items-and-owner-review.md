# 25 — Final Permission / Workflow Open Items and Owner Review

## Status and source baseline

This document consolidates decisions still required before the permission model and PostgreSQL/LAN implementation checklist can be frozen.

- Audited application branch: `feature/treatment-picker-per-user-permissions-currentbase-20261125`
- Audited application commit: `6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50`
- Analysis branch: `architecture/postgresql-relational-rewrite-20261126`
- Current permission catalogue: document 22 v0.2 (159 unique permission IDs)
- Current Host command map: document 23 v0.1 (159 mapped IDs)
- Role defaults: document 24 v0.1

No implementation, grant migration, schema migration, installer change, account change or clinic-data mutation has been performed.

## 1. Decisions already settled — do not ask again

The following are owner-confirmed and must be treated as fixed requirements:

1. Replace the fragmented permission tree and guards end-to-end; do not patch the old tree.
2. Each meaningful user command has one unique permission. No hidden parent/page/collection grant or late second grant for one visible action.
3. If a form mixes independent actions, split visible commands/commit boundaries or define one named composite command with its own permission.
4. One command's data scope and internal supporting lookups are part of its command contract; they must not demand a second unrelated permission. The command does not thereby give general browse access.
5. All related business rows, immutable ledger events, projections, counters and audit entries commit together or roll back. Success is returned only after commit.
6. Permission denial, validation, business-rule rejection, scope/conflict and database/network failure are distinct typed outcomes.
7. Patient national ID is ordinary profile data. No separate permission or redaction; format and uniqueness validation remain. This rule does not automatically change employee HR NID.
8. Role templates are starting presets only; Manager can add/remove any assignable command for each non-manager account regardless of role label. Role-label changes do not alter grants; applying a preset is explicit with a before/after preview.
9. At least one active Manager always remains. Manager authority cannot be assigned through an ordinary grant.
10. Reception must never receive Mode D insurance-only treatment data through any list, search, count, report, document, export, print, or API path, even if it has an accidental ordinary grant.
11. No insurer or tariff rows are pre-seeded in source, installer, migration or fresh database.
12. Jalali business-date semantics, UUID durable IDs, separately allocated human numbers and immutable-ledger-authoritative financial balances remain the design basis.

## 2. Permission and role choices that still need owner confirmation

The defaults in document 24 are deliberately conservative. The choices below are not inferred from role names.

### R-01 — Reception financial-counter workflow

The source workflow and owner requirements establish treatment registration, patient-file work, referrals and appointments. They do not conclusively settle every payment/credit feature. Confirm which commands belong in the Reception default:

| Command | Conservative default | Question to settle |
|---|---|---|
| `patient.balance.view` | Off | May Reception see the selected patient's current debt/credit? |
| `payment.receipts.view_patient` | Off | May Reception inspect the selected patient's past receipts, or only record new payments? |
| `payment.receipt.create` | Off | May Reception register ordinary cash/card receipts? |
| `payment.receipt.create_with_discount` | Off | May Reception register receipts with a positive discount? |
| `payment.zero_receipt.create` | Off | May Reception issue a full-discount zero receipt? |
| `installment.patient.view` | Off | May Reception see patient installment details? |
| `installment.plan.create` | Off | May Reception create an installment plan, including its optional down-payment? |
| `installment.payment.record` | Off | May Reception record a partial/full installment payment? |
| `patient.referral.edit` | Off | May Reception edit a saved referral's insurer, expiry, franchise or cap? |

Do not group these into one generic “financial access” switch. Each approved command remains separately assignable under D-016.

### R-02 — Reception and Mode D creation

The confirmed prohibition is that Reception cannot set/change the hidden-from-Reception marker. That is not automatically the same as permission to create an insurance-only Mode D treatment.

- Default today: `treatment.insurance_only.create` is not assigned to Reception.
- Open choice: may Reception register a Mode D insurance-only clinical event, knowing it will then be invisible to Reception, while a doctor/Manager can see it?
- The non-overridable rule remains: Reception cannot subsequently read that Mode D record through any route.

Do not silently treat “can register treatment” as either blanket Mode D approval or blanket Mode D prohibition.

### R-03 — Doctor preset

The conservative preset grants clinical record and ordinary treatment operations within the doctor's assigned patient/schedule scope. Confirm:
- all clinic patients versus only patients assigned to the doctor;
- whether the doctor may create Mode D (`treatment.insurance_only.create`);
- whether the doctor may view their own commission/payable calculation (`payroll.doctor_commission.view`, own-doctor scope only);
- whether the doctor may create/edit/cancel/archive/link appointments or only view the schedule;
- whether the doctor may edit medical history, or only view it.

The doctor is explicitly allowed to see Mode D clinical rows under D-005. This does not imply insurer financial access.

### R-04 — Assistant preset

The conservative preset limits patient/treatment scope to assigned doctor(s), excludes Mode D for now, and allows read-only clinical workflow. Confirm:
- whether Assistant is part of the clinician group allowed to see Mode D treatment rows;
- whether the assistant can edit dental chart and/or clinical treatment notes;
- whether the assistant records attendance (`shift.attendance.change`) or only sees shifts;
- whether the assistant may see their own payroll/shift payment details;
- whether scope follows one or more assigned doctors and who maintains that assignment.

Reception's Mode D prohibition must not be copied onto Assistant without this decision.

### R-05 — Insurance manager preset

Default currently permits referral view/create/edit and claim worklist/submission, but not final decision or money receipt. Confirm which account is responsible for:
- claim review/accepted-rejected amounts (`insurance.claim.review`);
- actual insurer receipt posting (`insurance.receipt.record`);
- claim closure (`insurance.claim.close`);
- insurer receipt reconciliation (`insurance.receipt.reconciliation.view`);
- referral-term edits after treatments have used the referral.

The claim worklist may return only the minimum patient/treatment/referral projection needed for its task; it must not imply full patient-profile or clinical-history access.

### R-06 — Accountant preset

The baseline includes finance read/report/export, expenses and payroll calculation views, but no posting powers by default. Confirm separately:
- ordinary receipt create/edit/reverse and discounted/zero receipt rights;
- installment plan create/edit/void and installment-payment/reversal rights;
- claim review, insurer receipt and reconciliation rights;
- staff salary and doctor commission payment;
- payroll adjustments/deduction decisions and compensation/commission-setting changes;
- which report print operations are needed in addition to existing view/export defaults.

Accounting does not imply patient-profile, NID, medical-history or dental-chart access.

### R-07 — Data scope customization beyond permissions

D-016 explicitly approves custom per-account command grants. It does not yet explicitly define whether the Manager can also adjust each user's data scope independently of the role preset.

Recommended model:
- separate account scope settings for patient, appointment, treatment, payroll, insurance and accounting resources;
- selectable scopes such as clinic-wide, assigned doctor(s), selected patient, own employee record, selected insurer(s), and date range;
- role templates propose initial scopes, but do not create hidden scope rules that are impossible to inspect or change;
- command authorization checks both its single permission and the declared resource scope.

Confirm whether the Manager should be able to customize these scope dimensions per user, or whether a simpler fixed set of scope presets is preferred.

### R-08 — Number of Manager accounts

Confirmed: at least one active Manager remains and an ordinary user cannot be promoted by granting a permission. Not yet confirmed: exactly one Manager account versus multiple independently authenticated Managers.

Recommended: allow multiple Manager accounts only through an explicit Manager-authorized owner-management flow with strong authentication/audit; never via ordinary role editing.

## 3. Workflow questions affecting schema and transactions

### W-01 — Employee discount deduction

The source has a flag on an employee-linked discount indicating whether it should be deducted from salary. The catalogue currently treats changing that flag as a separate command.

Before implementation, settle whether:
- the flag is a later standalone action, so `payment.employee_discount_deduction.change` remains a separate command; or
- it is simply an option selected while creating the discounted receipt, in which case it belongs inside that receipt command and the separate permission should be removed.

Also define whether marking it creates an immediate payroll adjustment or only makes it eligible for a later authorized payroll posting. Do not post a second deduction silently or twice.

### W-02 — Claim review and insurer receipt

Recommended final UI: two independent user actions:
1. Save accepted/rejected amounts and the responsibility decision.
2. Record actual cash received from the insurer.

Each has its own permission and commit response. The current source combines both in one Context call; it must be split in the new Host. If the owner requires a single indivisible button, create one composite command and one permission, rather than requiring both independent grants.

### W-03 — Appointment prospect linking

D-013 already confirms later linking while preserving identity, creator, creation time, original contact snapshot and schedule. The remaining edge is whether terminal historical appointments (Done/Cancelled) may be linked. Conservative default: deny linking terminal appointments; allow only an explicit later correction workflow if needed.

### W-04 — Treatment correction/reversal

No general `treatment.archive_or_reverse` permission is exposed in catalogue v0.2. Current source protects some claim-linked treatments from deletion but does not define a complete safe reversal path for submitted claims, financial allocations, commission, referral caps and clinical history.

Do not enable destructive edit/delete of historic treatment rows. Design a separate correcting event/credit-debit workflow and obtain approval before adding its permission.

### W-05 — Commission and payroll-period semantics

Source has newer doctor commission buckets (free/franchise/insurance), effective-dated rates, insurance basis (receipts/services), and monthly/quarterly settlement schedules, plus a legacy single-rate payment path.

Settle:
- whether monthly/quarterly is accrual period, payment eligibility, or only payout cadence;
- whether insurance commission uses receipt date or treatment/service date;
- how late insurer receipts, rejected/revised claims, and backdated rate changes affect closed periods;
- whether salary and commission payments may be partial/multiple per period;
- whether a correction/reversal command is needed for salary/commission payments.

Host must calculate liability from authoritative source rows, not a renderer-displayed outstanding figure.

### W-06 — Installment/down-payment and credit

Current source restricts a new installment plan total to current positive patient debt. The owner separately confirmed that ordinary payments may exceed debt and create credit/prepayment. Confirm how these interact:
- may a plan be created only against positive debt;
- may a patient voluntarily schedule installments before the treatment is performed;
- can credit/prepayment be applied to a plan or future treatment automatically;
- can multiple plans remain active for one patient.

The plan, down-payment receipt and balance transfers must remain atomic regardless of the policy.

### W-07 — Initial inventory quantity

Current item creation form accepts an initial quantity without creating a formal movement. Recommended: item creation plus an opening-stock movement in the same transaction under `inventory.item.create`, so the immutable movement ledger is complete from day one. This is a technical consistency recommendation; no additional stock-entry grant should be required for that inseparable opening entry.

### W-08 — Staff creation with login account

The current form can create a staff record and optionally link a login. Recommended new boundaries:
- create staff profile;
- create login account (Manager-only);
- a login can only link to a valid active staff record and role/identity consistency is checked transactionally.

If the owner requires one combined button, it needs one explicit composite command and preflight before writes. Never partially create the staff record when login creation fails.

## 4. PostgreSQL/LAN deployment decisions

These do not alter the chosen PostgreSQL direction; they define installation and operational guarantees.

### A-01 — Host and client installation

Recommended topology:
- one clinic Host PC runs PostgreSQL and the DR Host API/service;
- all PCs, including the Host PC desktop, use the same authenticated Host API and command path;
- client installs contain no PostgreSQL credentials and never initialize their own clinic database;
- PostgreSQL listens only on Host loopback; the authenticated Host API is the only intended LAN service;
- Host service runs independently of whether a desktop user is logged in.

Confirm whether the clinic expects the Host to be a normal desktop PC or a dedicated/server-grade PC. Do not assume extra hardware if the clinic has not approved it.

### A-02 — Client enrollment and sessions

Choose an enrollment flow (one-time QR/code, Manager approval, or another secure mechanism) that binds each client to clinic identity and Host certificate. Discovery is not authentication.

Confirm:
- one account may have simultaneous sessions on multiple PCs, or only one active session;
- whether a Manager can revoke one device/session independently;
- whether all login attempts and device enroll/revoke events are audited;
- local Host-PC login must use the same Host authentication/authorization path as other clients (recommended yes).

### A-03 — Host outage behavior

Recommended default: no local offline write queue. If the Host or network is unavailable, show an explicit connection failure and keep the clinic identity selected; never create a second local clinic database or accept writes that may conflict on reconnection.

Confirm whether viewing a deliberately cached read-only snapshot during an outage is needed. Any cached data must show its last-sync time and must not be represented as live.

### A-04 — Backup, retention and recovery objectives

Previously requested daily backups and seven-day local retention remain the baseline. The current app also has automatic encrypted backup, but same-device copies do not protect against device loss.

Confirm:
- whether to require a second encrypted copy on a separate physical device/off-site location;
- who may create a manual backup (Manager-only default, or a specifically trusted delegate);
- restore and clinic transfer remain Manager-only plus independent backup password/recovery/device/clinic-identity checks (recommended yes);
- acceptable recovery point objective (maximum data loss, e.g. since last scheduled backup) and recovery time objective;
- whether a standby Host is required.

A successful restore must never delete/empty live clinic data until the source package is fully validated and a recoverable pre-restore snapshot/rollback path is verified.

## 5. Technical decisions still pending an evidence-based design comparison

These are to be solved by engineering analysis and presented as one recommendation, not handed to the owner as a long questionnaire:

1. Physical PostgreSQL representation of Jalali business dates. PostgreSQL has no native Jalali DATE. Compare strict canonical Jalali-date storage/domain with Gregorian DATE plus validated central Jalali mapping, preserving D-003 semantics.
2. Fully relational schema: first-class tables/FKs/unique/check constraints for patients, appointments, treatment episodes, performed treatments, insurer claim lines, referrals, payments, ledger entries, installment plans/payments, payroll, shifts, inventory, tariffs/versions, users/sessions/devices and audit. Do not keep the old whole-domain JSON collection as the primary data model.
3. Transaction/locking design for concurrent appointment interval conflicts, patient and receipt number allocation, national-ID uniqueness, referral cap consumption, payment outstanding amounts, insurer receipt limits, shift overlap, stock and payroll allocations.
4. Migration from the currently encrypted SQLite data to PostgreSQL: preflight report, immutable source snapshot, mapping table, dry run, row/amount/count reconciliation, blocked records report, repeatable/idempotent migration, atomic cutover and verified rollback. A failed migration must leave the existing clinic dataset usable.
5. Host service packaging, Windows service identity, secure database credentials, schema migration ordering, service health checks, installer upgrade and client-only install behavior.
6. Secure audit/backup strategy for relational database + encrypted external backup, including recovery code/key rotation and host replacement.

## 6. Items intentionally not added as permissions

Do not add permission IDs merely because an old registry entry exists. Current catalogue v0.2 intentionally excludes:
- patient national-ID view/edit;
- appointment approval (no distinct workflow);
- shift approval/delete (no distinct command);
- ordinary expense edit/approval/reversal (no verified approved workflow);
- general treatment reversal/archive (no complete safe correction workflow);
- generic report export/print (use report-specific commands);
- generic page entry and module management;
- system scheduled backup/day rollover/internal audit insertion;
- Manager password recovery and temporary support recovery as checkbox grants.

## 7. Next gate

1. Finish source-to-command implementation trace for any candidate that remains conditional.
2. Resolve only the owner choices required for the final role/scope/financial workflows.
3. Finalize the role matrix and permission schema version/migration mapping.
4. Complete the PostgreSQL relational model, data migration design and Host/service security architecture.
5. Produce one final implementation checklist, with dependencies, migration/rollback plan and tests.
6. Wait for explicit owner approval before modifying application code or production clinic data.

No implementation is authorized by this document alone.
