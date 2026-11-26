# 24 — Role-to-Command Default Presets v0.1

## Status

This is the next-step role baseline built from the reconciled Host command matrix (document 23). It is a starting-template specification, not an authorization ceiling and not an application implementation.

Owner-approved foundations:
- Manager is the clinic owner/superuser.
- Reception has the expressly stated patient, referral, appointment and ordinary treatment-registration workflow.
- Technical administrator's baseline is feature lock/unlock only.
- Role templates are defaults only; every assignable command may be added/removed for a specific account regardless of role label (D-016).
- Manager-only account administration and the non-overridable Mode D confidentiality rule remain fixed.

For doctor, assistant, insurance-manager and accountant presets, the lists below are conservative defaults based on the earlier workflow review/current templates. Their exact data scopes and a few workflow edges still need final owner confirmation. Nothing in this document changes live user grants.

## 1. How the preset works

1. New account creation may suggest the selected role's default command grants.
2. The saved account grant set is authoritative. The role label does not dynamically add grants and does not impose a hidden permission ceiling.
3. The Manager can add/remove any assignable command on any non-manager account, independent of its role name.
4. Changing a role label alone preserves the exact grant set.
5. Applying a different preset is a separate Manager-only command. Before confirmation it shows each permission to be added and removed; after confirmation the whole update and its audit record commit atomically.
6. Module headings are visual grouping only. There is no ancestor/parent grant inheritance.
7. Data scope is not silently derived from a role label. Any scope restriction (clinic-wide, selected doctor, selected patient, own employee record, date range) must be an explicit account scope setting visible to the Manager. The proposed default scope for each role is listed below. Whether the Manager must be able to customize every scope dimension separately is an architectural requirement for final confirmation; do not bury it in code branches such as `if role === doctor`.

## 2. Role presets

### Manager

The Manager has full clinic authority, including all business commands, all data scopes and all account/configuration administration. This is a fixed owner role, not a bundle that can be assigned to an ordinary account.

Fixed safeguards:
- at least one active Manager account must remain;
- an ordinary account cannot become Manager by editing a role label or granting permissions;
- recovery/restore/device enrollment may require independent proof beyond Manager login;
- Mode D remains invisible to Reception regardless of any grant.

### Receptionist


**Default grants**

```text
patient.directory.search
patient.profile.view
patient.profile.create
patient.profile.edit
patient.referral.view
patient.referral.create
appointment.schedule.view
appointment.create
appointment.edit
appointment.cancel
appointment.archive
appointment.patient_link
treatment.create
```

**Default scope**
- Patient directory and ordinary profile: clinic-wide.
- Referral view/create: referrals belonging to the selected patient; only the minimal insurer selector fields required to create a referral are included in the command's supporting projection.
- Appointment schedule and operations: clinic-wide schedule, with patient/doctor conflict validation in the Host.
- Treatment creation: ordinary treatment registration without discount. The separate Mode D insurance-only creation permission is not included in the default until its Reception workflow is explicitly confirmed; this is not the same as the confirmed rule that Reception cannot set the hidden-from-Reception flag.
- No treatment history or hidden treatment visibility by default.

**Explicitly not granted by default**
- `treatment.hidden_visibility.change`
- `treatment.insurance_only.create`
- `treatment.create_with_discount`
- any treatment edit/financial edit/archive operation;
- medical history, dental chart edit, patient balance, patient receipt history, receipt/discount creation, installment management, accounting, payroll, insurance claim review/receipt, user administration or backups.

**Owner-review items**
- Whether Reception may create Mode D insurance-only treatments (`treatment.insurance_only.create`) while remaining unable to view those records later. This is separate from the confirmed prohibition on changing the hidden-from-Reception flag.
- Whether Reception may view current patient debt/credit (`patient.balance.view`).
- Whether Reception may register ordinary/discounted/zero receipts (`payment.receipt.create`, `payment.receipt.create_with_discount`, `payment.zero_receipt.create`).
- Whether Reception may create/pay installment plans.
- Whether Reception may edit existing referral terms after creation.

These remain off by default; the Manager can grant them individually after the clinic decides the workflow. This does not block the approved ordinary treatment-registration permission.

### Doctor

**Default grants**

```text
patient.directory.search
patient.profile.view
patient.medical_history.view
patient.dental_chart.view
patient.dental_chart.edit
appointment.schedule.view
treatment.history.view_today
treatment.history.view_all
treatment.patient_history.view
treatment.create
treatment.clinical.edit
```

**Default scope**
- Patient and treatment rows limited to the doctor account's explicitly assigned/authorized patient scope.
- Appointment schedule limited to that doctor's schedule.
- Clinical history includes Mode D insurance-only treatment rows. This is explicitly required for clinical continuity.
- Patient profile view is ordinary demographic data including national ID; it does not include patient balance, receipts, insurer accounting, or payroll.
- Clinical editing is limited to clinical fields; no treatment financial edit or discount authority by default.

**Not granted by default**
- patient profile edit/archive, medical-history edit, referral administration;
- treatment discount creation, Mode D creation, hidden-visibility control, financial edits or reversals;
- patient balance, payments, installments, accounting, insurer receipt/review;
- staff/other-doctor payroll or commission configuration.

**Owner-review items**
- Whether a doctor may see the commission/payable calculation for their own doctor ID (`payroll.doctor_commission.view`) and, if so, an own-only scope.
- Whether the doctor may create Mode D treatments or only see them in clinical history.
- Whether a doctor can edit appointments or only view their schedule.

### Assistant

**Default grants**

```text
patient.directory.search
patient.profile.view
patient.medical_history.view
patient.dental_chart.view
appointment.schedule.view
treatment.history.view_today
treatment.patient_history.view
shift.roster.view
```

**Default scope**
- Patient/treatment visibility limited to patients of the doctor(s) to whom the assistant is explicitly assigned.
- Appointment/shift views limited to assigned doctor(s) and the assistant's own scheduled shifts.
- Mode D remains visible to the treating doctor and Manager; assistant visibility is not assumed automatically. The assistant default treatment queries must exclude Mode D until the owner confirms whether assistants are part of the clinical team authorized to see it. This is a deliberate unresolved boundary, not a renderer-only filter.
- Patient profile view includes ordinary demographic fields including national ID, but not financial or full clinical/insurance accounting data beyond the separately granted medical-history projection.

**Not granted by default**
- patient profile create/edit/archive; medical-history edit; dental-chart edit;
- treatment creation, clinical/financial editing, discount/insurance-only creation or hidden flag control;
- appointment create/edit/cancel/archive/link;
- shift create/schedule edit/attendance change;
- payroll calculations, payments or compensation settings.

**Owner-review items**
- Whether the assistant may view Mode D clinical rows.
- Whether the assistant may edit the dental chart or clinical treatment notes.
- Whether assistants record their own attendance (`shift.attendance.change`) or only a manager/receptionist records it.
- Whether assistants may view their own payroll information.

### Insurance manager

**Default grants**

```text
patient.referral.view
patient.referral.create
patient.referral.edit
insurance.directory.view
insurance.claims.view
insurance.claim.batch.submit
```

**Default scope**
- Referral commands are limited to the selected patient/referral and the allowed insurer fields.
- Claim worklist is limited to insurer claims and the minimal linked patient/treatment/referral projection required to prepare and submit the claim.
- No general patient directory or full patient-profile grant is implied by claim access.
- Insurer directory/contract reads do not grant tariff editing or contract lifecycle authority.

**Not granted by default**
- insurance contract create/edit/activate/deactivate;
- tariff version create/edit/activate/deactivate;
- claim review/accepted-rejected decisions, claim closure, insurer receipt entry or reconciliation;
- general patient medical history/dental chart;
- accounting ledger, patient receipt, payroll or user administration.

**Owner-review items**
- Whether the insurance manager should receive `insurance.receipt.reconciliation.view`.
- Whether the role may review claim decisions (`insurance.claim.review`) or only prepare/submit them.
- Whether the role may record actual insurer receipts (`insurance.receipt.record`).
- Whether referral edit includes expiry, franchise and cap changes after a treatment has already used the referral.

### Accountant

**Default grants**

```text
payment.receipts.view_patient
payment.register.view_today
payment.history.view_all
payment.receipt.print
installment.patient.view
installment.register.view_all
accounting.summary.view
accounting.ledger.view
accounting.data.export
expense.register.view
expense.create
payroll.employee.view
payroll.doctor_commission.view
dashboard.financial_summary.view
dashboard.patient_debt_summary.view
report.appointments.view
report.expenses.view
report.insurance_receipts.view
report.debtors.view
report.doctor_performance.view
report.period_financials.view
report.appointments.export
report.expenses.export
report.insurance_receipts.export
report.debtors.export
report.doctor_performance.export
report.period_financials.export
document.installment.preview
document.installment.print
document.payroll.preview
document.payroll.print
document.expense.preview
document.expense.print
```

**Default scope**
- Clinic-wide financial, payment, installment, expense, report and payroll projections.
- Debtor report returns only the identity/balance fields defined by that report; it does not grant ordinary patient-profile, clinical-history or dental-chart access.
- Payroll view is calculation/history only. It does not grant compensation-rate editing or staff-account administration.
- Print/export permissions carry their own data scopes; no extra report-view or page-entry grants are required for one print/export action.

**Not granted by default**
- patient profile/clinical history or dental chart;
- receipt creation/edit/reversal or discount/zero-receipt approval;
- installment plan create/edit/void or installment payment/reversal;
- insurer claim review, insurer receipt entry or claim closure;
- staff compensation edit, payroll adjustments, salary/commission payment, or doctor commission settings;
- user/clinic administration, restore or recovery.

**Owner-review items**
- Whether the accountant may record ordinary patient receipts and/or installment payments.
- Whether the accountant may create/edit/void installment plans.
- Whether the accountant may record employee salary and doctor commission payments.
- Whether insurer reconciliation/receipt entry belongs to Accountant, Insurance Manager or Manager.
- Whether report print permissions should be included by default; exports and views are currently included, prints remain absent except for the listed document types.

### Technical administrator

**Default grants**

```text
clinic.feature_lock.view
clinic.feature_lock.change
```

**Default scope**
- Eligible application feature lock states only.
- Every lock/unlock requires a reason and an audit entry.
- No patient, clinical, payment, insurance, accounting, payroll, user, backup or recovery data access by default.

This role is only a preset. Under D-016, the Manager may add any other assignable business command to this account independently. The role label itself is not a hidden restriction.

### Software support

No ordinary clinic-user account and no permanent permission grants. Temporary support access, if ever used, is a one-time challenge-bound, time-limited and audited security flow. It is not a normal role preset and cannot inherit Manager authority.

## 3. Permission assignment invariants

- The Manager permission editor lists every assignable ID exactly once with a unique Persian name, plain-language description and scope note.
- The eight fixed Manager-only operations in catalogue v0.2 are not exposed as assignable checkboxes.
- All other assignable business command IDs may be added/removed for any non-manager account regardless of role.
- A role preset is applied only on explicit Manager confirmation with a before/after permission diff.
- Changing the role label preserves the existing grant set exactly.
- Grant/revoke of several commands is one Manager operation with a single atomic audit diff; no partial save.
- A user may have an unusual role/grant combination by design; the UI should show it clearly rather than silently normalizing the account back to its role template.
- Scope settings are visible separately from permission grants. Do not implement scope via undocumented role conditionals.
- Mode D confidentiality and separate recovery/device verification remain non-overridable system/domain rules.

## 4. Role-scope settings that still require confirmation

Recommended account-scope dimensions:
- patient scope: clinic-wide / assigned doctor(s) / selected patient only / own record only;
- appointment scope: clinic-wide / selected doctor(s) / date range;
- treatment scope: clinic-wide / selected doctor(s) / current patient / Jalali day;
- payroll scope: clinic-wide / selected staff / own employee record;
- insurance scope: all insurers / selected insurers / claim batch;
- financial scope: clinic-wide / selected account/date range.

These should be explicit settings on the individual account or explicit presets applied to the account. They must not be hidden consequences of a role label. The Manager must be able to review the effective scope when granting a command whose resource access depends on it.

## 5. Final role-matrix acceptance gate

Before implementation, the owner should see only the compact differences/open boundaries, not be asked to review every repeated permission row:
1. Reception's balance, receipts, discounts and installments.
2. Doctor commission visibility and Mode D creation rights.
3. Assistant Mode D visibility, dental-chart editing and shift attendance.
4. Insurance Manager review/receipt/reconciliation rights.
5. Accountant write/payment roles and scope.
6. Whether account data scopes are independently editable per user in addition to permission grants.

Once these are confirmed, the role presets can be frozen as defaults. D-016 continues to permit later per-account customization without reopening the role design.

## Explicit non-scope

No production role assignment, application code, database schema, installer, account or clinic data was changed.
