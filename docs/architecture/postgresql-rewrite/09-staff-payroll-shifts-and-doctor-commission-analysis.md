# 09 — Staff, Payroll, Assistant Shifts, and Doctor Commission Source Analysis

## Scope and source

Source audited: \`feature/treatment-picker-per-user-permissions-currentbase-20261125\`, commit \`6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50\`.

This is an analysis-only report. It does not change application code, accounts, permissions, or clinic data.

## 1. Staff profile operations

Current staff operations include:
- Create a staff profile and optionally link a login account.
- Edit staff profile information.
- Change pay model, base rate, overtime rate, doctor commission rates/history/schedules, insurance commission basis, and bank information.
- Deactivate a staff profile.
- Prevent deactivation while the linked login account is still active; prevent changing the role or name independently while a linked account exists.

Current permission checks are split by field group:
- Staff creation: \`create_staff\` or \`manage_staff\`.
- Ordinary profile edits: \`edit_staff\` or \`manage_staff\`.
- Payroll/compensation fields: \`edit_payroll\`.
- Deactivation: \`delete_staff\` or \`manage_staff\`.

A single staff edit form can submit both ordinary profile fields and pay-related fields. That operation therefore crosses two permission families and the storage merger checks them separately. The new design should define the command boundary explicitly: either a combined staff-update command preflights both declared permissions before writing, or the UI separates ordinary-profile and compensation changes into distinct commands. The user should not fill a combined form only to have one nested collection rule reject the save.

Staff national ID is separately projected and redacted in the existing staff directory code. The owner's latest national-ID rule was stated specifically for patient profiles. This report does not presume that staff HR national IDs should lose their confidentiality treatment; that is a separate policy decision if the owner later wants it changed.

## 2. Staff payroll operations

### 2.1 Payroll profile and adjustments

Current operations:
- Change a staff member's pay model/rates: \`edit_payroll\`.
- Add a payroll adjustment (bonus, fine, personal/family service, other): \`manage_payroll_adjustments\` (or manager).
- Approve or revoke whether a deduction is applied to salary: \`approve_payroll\`.
- View payroll calculations and history: a number of grants can open the page, including \`view_payroll\`, \`settle_doctors\`, \`manage_payroll_adjustments\`, \`create_payroll_payments\`, \`edit_payroll\`, or \`approve_payroll\`.

The view rule is overly broad: permissions that primarily describe a write/approval action also grant access to payroll views. In the redesigned catalogue, payroll read access and every write/decision command should be independently named.

Payroll adjustments are append-only in the trusted storage merger. A posted adjustment cannot be physically removed; an existing deduction can only have its \`deductFromSalary\` decision changed by the approval path. This is a useful accounting-history rule to preserve, but the command names and transition policy should make the distinction explicit.

### 2.2 Staff salary payment

The current workflow:
1. The page calculates fixed, shift, hourly, or fixed-plus-overtime salary.
2. It calculates additions, approved deductions, and employee-treatment discounts.
3. The UI checks that the entered payment is positive and no greater than the displayed outstanding salary.
4. \`addStaffPayrollPayment\` requires \`create_payroll_payments\`, an active staff member, an open workday, an allowed payment method, and an allowed payroll period.
5. The workflow appends a payment to the staff member's \`payrollPayments\` and creates a matching expense record under the payroll expense category.

The storage layer checks the payment record shape, immutability of previous payments, actor identity, category, payment method, and workday through the expense path. The staff payment validator does not itself recompute the current payroll liability or independently compare the amount with the remaining balance. The upper-bound check is in the renderer. The PostgreSQL Host command must lock/read the authoritative payroll balance, calculate the remaining payable amount, and validate the payment inside the same transaction that creates the payment and financial ledger entry.

The employee payment and matching expense are submitted together through the current batched persistence path; they are not conceptually two separate user actions. Preserve them as one business command and one atomic commit.

## 3. Doctor commission / payroll

### 3.1 Current user-facing workflow

The current Accounting page uses a newer, bucket-based doctor payroll flow:
- Separate rates for free services, franchise, and insurance.
- A rate-history timeline with effective Jalali month.
- Insurance commission basis: actual insurer receipts or performed services.
- Separate monthly/quarterly schedule settings for the three buckets.
- Monthly base and discount calculations, accepted-claim write-offs, previous unpaid carry, and previous payments.
- Payment allocations by bucket, payment method, and mandatory purpose.
- The UI prevents entering an allocation above its displayed outstanding amount.

The current save action calls \`addDoctorPayrollPayment\`. That Context command checks \`settle_doctors\`, active doctor, open workday, next allowed period, active payment method, positive safe allocation amounts, valid allocation buckets, and required purpose. It appends a \`doctor_payroll_payments\` record and a corresponding expense record for doctor salary/commission payment.

### 3.2 Permission mismatch that can reject a fully completed form

The same payment is checked under different permission IDs at different layers:
- Context command entry: \`settle_doctors\`.
- Generic storage form policy for creating \`doctor_payroll_payments\`: \`create_payroll_payments\`.
- The matching payroll expense category is accepted by the expense merger only for \`settle_doctors\`.

As a result, a non-manager holding only \`settle_doctors\` passes the Context check but can fail the Host form-operation preflight, which expects \`create_payroll_payments\`. A user holding only \`create_payroll_payments\` fails earlier at the Context entry point, which expects \`settle_doctors\`. In practice, the user may need both grants for one visible action, even though the screen presents a single “ثبت پرداخت” operation. This is a verified example of the exact permission collision the owner wants removed.

The future command must have one authoritative permission contract, checked once at the trusted Host boundary before any side effect. A matching expense ledger entry is an internal part of that one command, not a second permissioned user action.

### 3.3 Commission history and schedule semantics need further specification

The current page reads the historical rate applicable to each month and accrues amounts per month. It stores and displays monthly/quarterly schedule values, but the visible accumulation loop accrues by month and does not visibly gate accrual/payment availability based on each bucket's selected schedule. The schedule fields therefore need a specific business definition and implementation test before the new schema is designed.

The legacy \`doctorCommissionPayments\` path is still present in the Context and storage model, and the Accounting page includes historical legacy payments when calculating paid-to-date totals and displaying old slips. However, the current page's new payment button calls \`addDoctorPayrollPayment\`, not the old \`addDoctorCommissionPayment\` path. The old path uses a single legacy commission rate/default 50% and a patient-month or insurance-quarter payment type; it should be treated as compatibility/history until the migration strategy is defined, not as a second new workflow.

The doctor compensation editor stores separate bucket rates, history, schedules, and insurance basis. The newer Accounting page consumes rate history and the insurance basis in its calculations. The old commission settlement function still uses the legacy single rate. This is another reason to migrate the complete commission model, not just permission IDs.

## 4. Assistant shifts

Current shift commands exposed by the Context include:
- Create shift: \`create_shifts\` or \`manage_shifts\`.
- Change presence (present, absent, leave, delay): \`edit_shifts\` or \`manage_shifts\`.
- Change shift date: \`edit_shifts\` or \`manage_shifts\`.
- There is no exposed Context command for deleting a shift or approving a shift, despite \`delete_shifts\` and \`approve_shifts\` appearing in permission definitions and contributing to tab visibility.

The create form permits one assistant to cover one or two doctors; \`shiftUnits\` equals the number of selected doctors. The Context creation function validates assistant and doctor status, Jalali date, time format/range, duplicate doctor IDs, shift-unit consistency, same-assistant time overlap, and overtime range. The salary calculation uses present shifts, worked hours, overtime, and shift units.

Important enforcement gap: the Host storage-write handler has generic create/update permission mapping for \`shifts\`, but no matching domain merger equivalent to the staff, inventory, or appointment domain validators. The business validation described above resides in the renderer Context. A future LAN client must not be trusted to enforce those rules. The Host must own shift validation and concurrency checks, including overlap detection under transaction/lock.

The current data shape stores multiple doctor IDs on one shift and counts each coverage as one shift unit. The owner's previously stated pay rule—one assistant covering two doctors counts as two units—matches this current representation. Preserve that rule in the payroll model.

## 5. Persistence and transaction behavior

The current renderer groups state changes into a batched \`setMany\` request. The Electron SQLite store wraps the records supplied in one \`setMany\` call in a single SQLite transaction. This means that when the related staff/payroll/expense or inventory/stock-movement changes reach one batch, the database layer can commit them together or roll the batch back.

However, the user-facing Context commands currently return a boolean/success result immediately after updating React state; actual persistence occurs asynchronously in a later effect and through IPC. The UI can therefore display its local success alert before the main process has confirmed the database commit. A rejected batch is surfaced later through a global storage-write error event. This is not a true “command succeeded only after commit” contract.

The future client SDK should call a named Host business command and receive its definitive result only after authorization, business validation, all database writes, and audit entries have committed. No success toast, receipt number, or completed workflow state should be published before that response. A failure must leave no partial database state and must return a typed reason (permission denied, business rule conflict, validation, or storage failure).

## 6. Permission-redesign inventory suggested by this source trace

These are operation families to model in the final catalogue, not proposed final permission IDs:
- View staff directory / staff details.
- Create staff profile.
- Edit staff profile.
- Deactivate staff profile.
- Change staff compensation terms.
- View payroll calculations and employee payroll history.
- Add a payroll adjustment.
- Decide whether a deduction applies to salary.
- Record staff salary payment.
- View assistant shifts.
- Create an assistant shift.
- Edit a shift date.
- Change attendance status.
- View doctor commission calculations and history.
- Change doctor commission rates/history/basis/schedules.
- Record doctor commission/payroll payment.
- Print payroll/slips, if retained as a distinct operation.

Do not create delete-shift or approve-shift permissions unless those are real, approved business commands. If the business needs either operation, define its exact effect and audit/history behavior first.

## Open design items (not owner assumptions)

- Whether schedule settings actually mean “accrue monthly but pay monthly/quarterly”, or whether accrual itself is periodized.
- Whether a quarterly insurance commission based on receipts is assigned by receipt date or service date, and how late receipts/restatements affect an already closed period.
- Whether staff salary payments may be multiple partial payments per period, and whether an authorized correction/reversal operation is needed.
- Whether shifts need a distinct approve/reject lifecycle, or attendance editing is sufficient.
- Whether staff identity changes with an attached login should be a single manager-only operation or be prohibited permanently.
- Which data scopes each payroll role may see (all staff, selected staff, doctors only, own profile).
- Exact print permissions and what payroll documents each print operation covers.

These remain for owner review during the final requirements pass; they are not questions that block continuing the analysis.

## Explicit non-scope

No implementation, permission migration, or database changes were performed.
