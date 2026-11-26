# 21 — Supplemental Source-Traced Command Inventory (Settings, Insurance, Users, and Recovery)

## Scope and audited revision

Source branch: feature/treatment-picker-per-user-permissions-currentbase-20261125  
Source commit: 6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50

This supplements report 17. It records user-invokable operations found directly in ClinicContext, page components, and Main-process IPC. It is not yet the final permission catalogue and does not assign grants to roles.

## 1. Patient and referral operations

The current Patient page/Context supports these distinct actions:
- Search patient directory by file number, national ID, phone/mobile and name.
- View patient directory rows and open a full patient record.
- Create a patient profile.
- Edit ordinary demographic/profile fields.
- Archive/deactivate a patient profile (soft archive).
- View/edit medical-history fields.
- View/edit dental chart.
- Add a referral letter.
- Edit a referral letter's insurer, number, date, franchise and cap terms subject to history/cap validation.
- Remove a referral letter from the active patient record (current code permits list removal in constrained conditions; the new design must make this history-safe, likely archive rather than physical delete).
- Update referral-letter document/photo status (pre-op, post-op, CBCT).
- Print referral letter.

The current code sometimes uses whole-patient update payloads to represent several of these separate operations. The new Host must expose distinct named commands so one operation does not implicitly authorize the others.

## 2. Appointment operations

The actual Context commands are:
- Search/list appointments by date range, doctor, patient and status.
- Read appointment counts for a calendar.
- Create appointment (may initially be a prospect without patient FK).
- Edit appointment details/time/doctor/patient association.
- Link an existing prospect appointment to a patient profile (owner decision D-013).
- Cancel appointment with reason.
- Soft-delete/archive appointment from active list.

A separate approval operation was not found in the inspected command path. Do not add an approval grant unless a real clinic workflow is confirmed.

## 3. Treatment operations

Actual Context commands include:
- Read treatment history/latest treatment/patient treatment page.
- Read treatment overview (tooth numbers and referral cap usage).
- Create treatment, including free, insured, replacement claim item and insurance-only modes.
- Edit permitted clinical/service fields.
- Edit treatment amount/discount fields, subject to current additional discount/financial checks.
- Set/clear hidden-from-reception state.
- Delete/void a treatment, subject to insurer/claim protections.

The final permission catalogue must decide how to treat different creation modes. In particular:
- ordinary treatment registration;
- registration with discount;
- insurance-only mode;
- hidden-from-reception flag.

Each actual user-visible action must have one clear permission ID. If one form offers a higher-authority variant, model that variant as a separate named command/permission or a separately authorized explicit action. Do not demand an undocumented second grant for one button. Internal insurance-claim child records and balance/audit effects remain part of the treatment command.

## 4. Payments, discounts and installments

Actual commands and queries include:
- View patient payment history.
- View payment register/history according to allowed date scope.
- Create ordinary receipt.
- Create discounted receipt (currently an extra discount check is nested in the command).
- Create full-discount zero receipt.
- Edit receipt.
- Delete existing receipt (future design should choose reversal/void semantics rather than destructive deletion where history must be retained).
- Mark employee discount as salary deduction or not.
- Create installment plan.
- Create installment plan with optional down-payment as one composite workflow.
- Record partial/full installment payment.
- Void installment plan and reverse only the unpaid transferred balance.
- Read patient-scoped installment data.
- View organization installment dues/report.

No permission should be demanded for a receipt/expense/projection/audit row that is an internal inseparable effect of one installment or payroll command.

## 5. Insurance, insurers, tariffs and claims

Actual commands include:
- Add insurer/company contract.
- Edit insurer/company contract fields.
- Activate/reactivate/deactivate insurer status (current implementation reuses approval/delete semantics; the final catalogue should give the exact action a dedicated name).
- Read insurer directory, active insurer selectors and contract details.
- Add tariff item/version.
- Edit tariff item/version, with restrictions if already used in a treatment.
- Deactivate tariff/version; prior treatment and claim history remains intact.
- Read tariff catalogue/history and treatment-history use check.
- Edit claim accepted/rejected amounts.
- Change claim decision (transfer to patient, discount, or remain insurer receivable; insurance-only treatment forces remain-receivable rule).
- Review claim and optionally record insurer receipt (currently combined in one command; decide to split it or define one composite permission).
- Close claim.
- Update claim evidence/photo flags.
- Update referral-letter evidence/photo flags.
- Submit a batch of claims with a batch number.
- Query insurer receipts and claim receipt totals.
- View claim's treatment rows for the insurance worklist.

A contract's end-date alert and tariff/referral expiry are system/business rules, not permissions. Deactivating a tariff version is a user operation; an expired referral is a Host business validation that blocks new treatment after its valid-through date.

## 6. Expenses and staff/payroll

Actual Context commands include:
- Create expense.
- Create/edit/deactivate staff profile.
- Update compensation/payroll configuration (may currently share a staff update form with ordinary profile changes).
- Add payroll adjustment.
- Approve/unapprove payroll deduction application.
- Record staff salary payment (creates matching expense).
- Create assistant shift.
- Change shift attendance/presence.
- Change shift date.
- Record doctor payroll payment with allocation buckets (creates matching expense).
- Legacy doctor commission payment path retained for history/compatibility; not the active new Accounting-page payment action.
- Update doctor commission rates/history/insurance basis/schedules via staff compensation edit.

No current exposed command for shift approval or shift deletion was identified. Do not create corresponding grants until those are real, approved workflows.

## 7. Inventory and workday

Actual operations include:
- View inventory catalogue.
- Create inventory item (currently allows an initial quantity directly in the item record).
- Edit item name/category/unit/alert threshold.
- Deactivate item.
- Record inbound stock movement.
- Record outbound stock movement.
- View/search inventory movement history.
- Export inventory data and movement history.
- Close current workday and persist a derived daily snapshot.
- Reopen workday with mandatory reason.

Initial quantity currently does not create a formal opening movement. That is a ledger-model decision, not an extra permission. Inbound/outbound movement and correction/reversal must be separately named commands if the final product supports them.

## 8. Clinic settings, base-data package, and feature locks

Actual commands include:
- View clinic identity/settings.
- Edit clinic identity/branding.
- Add configurable dropdown value.
- Rename/reactivate/deactivate configurable dropdown value.
- Export base-data package.
- Import base-data package in merge mode.
- Import base-data package in replacement mode.
- View feature lock state.
- Lock/unlock a feature with a reason.

Merge and replacement import have different impact. Replacement is destructive for the selected reference-data scope and must not share an indistinct “import data” label with merge. The replacement command must preflight and validate the full payload, preserve an export/rollback path, and commit atomically.

Feature-lock authority is an assignable business/admin operation for an individually selected account per D-016. The technical-administrator role is a default preset, not an invisible role-only ceiling. Security-sensitive recovery/restore/device-trust operations remain subject to their additional independent safeguards.

## 9. User/account and security operations

Actual commands/IPC include:
- Initialize the first Manager account.
- Login/logout.
- View users directory (redacted projection).
- View a user's effective permissions.
- Create user account linked to a matching active staff record.
- Activate/deactivate user account.
- Change user's assigned permissions.
- Reset another user's password (Manager-only).
- Change own password.
- Change own tooth-number display preference (local/UI setting).
- Get pending recovery code for a staged rotation.
- Export recovery file.
- Confirm recovery code.
- Start recovery-code rotation.
- Export/import clinic transfer package.
- Export support-recovery request.
- Recover Manager password using the separate support recovery process.
- Recover Manager password through the owner/credential recovery route.

Account permission changes are independently customizable per user under D-016. Changing a role label must not silently add/remove grants. Applying a role template is a separate explicit Manager action.

## 10. Reports, documents, audit and exports

Queries/actions include:
- Query appointment report rows.
- Query expense report rows.
- Query insurer receipt report rows.
- Query debtor patients.
- Query doctor performance/commission summary.
- Query date-range summary.
- Query dashboard financial summary.
- Query audit log.
- Export audit log.
- Export financial/report data.
- Preview/print supported document templates.
- Print patient/treatment/insurance/appointment/payroll/expense/installment documents.

Report read, export and print must remain distinct capabilities. Do not infer any report-read permission from the ability to create or edit the underlying business record.

## 11. Explicit system-owned tasks (not user permissions)

The source also contains operations that should remain system tasks rather than checkboxes:
- Scheduled daily encrypted local backup.
- Backup retry/health checks.
- Automatic workday rollover at the Jalali day boundary.
- Internal audit event creation for every successful command.
- Session expiration/revocation enforcement.
- Recovery-state integrity checks.

## 12. Catalogue completeness gate

Before the final permission list is approved, every command above must map to:
- one stable unique permission ID (or be explicitly identified as a system-only/security-factor flow);
- a clear Persian label and description;
- allowed user roles only as initial templates, with arbitrary per-account grant customization under D-016;
- exact query/data scope and returned field projection where it reads data;
- trusted Host enforcement point;
- business validation and conflict rules;
- atomic write and audit boundary;
- a success/denial/validation/conflict/storage failure result;
- positive, negative, scope, concurrency, retry and rollback tests as applicable.

No current permission ID should be carried forward automatically simply because it exists in the old registry. No new permission should be created just to protect an internal database row written as part of another command.

## Explicit non-scope

No production code, grant assignment, account, database, installer or clinic data was changed.
