# 23 — Canonical Host Command / Permission Contract Matrix v0.2

## Status and source baseline

This matrix reconciles the permission catalogue v0.3 with the source-traced command inventory. It is a target design contract, not an implementation report.

- Application source audited: `feature/treatment-picker-per-user-permissions-currentbase-20261125`
- Audited source commit: `6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50`
- Analysis branch: `architecture/postgresql-relational-rewrite-20261126`
- Catalogue source: [22 — Canonical permission catalogue v0.2](22-canonical-permission-catalogue-v0.3.md)
- Command IDs intentionally match their permission IDs. The Host must not maintain a second, differently named permission map.

The matrix contains **159 unique business-command permission IDs** plus two separate non-permission security workflows. Eight account-administration operations are fixed Manager-only operations and are not ordinary assignable staff grants. All other assignable business permissions can be granted or revoked per account regardless of role label under D-016.

No application code, schema, local clinic database, account grant, installer, or production data was changed.

## 1. Canonical command rules

1. **One command, one permission ID.** Every user-invokable operation has one stable Host operation ID and exactly one corresponding permission ID. No hidden page-entry grant, parent grant, collection-write grant, or nested domain permission may be demanded later.
2. **The permission owns its data scope.** The command contract includes the resource, allowed fields, query filters and data projection. A print/export command can read the rows it is authorized to print/export without also requiring the matching screen-view permission. It does not thereby grant general browsing access.
3. **No action permission implies another action.** Create does not imply list, read, edit, reverse, export, or print. View does not imply write. A separate query permission is used only when it is a distinct user-invokable query.
4. **Form support data is not a hidden command.** Minimal lookups needed only to execute an already-authorized command (active insurer IDs/names, doctor selector rows, available tariff lines, an installment's current balance, or current stock) are returned as that command's scoped input projection. They do not require a second grant. A standalone directory/history screen remains independently authorized.
5. **Composite actions are explicit.** If a button performs two independent business actions, split it into two buttons/commands/commit boundaries. If the owner deliberately requires an indivisible composite, expose a new command and one new permission for that composite. Do not silently AND two existing permissions.
6. **Host is authoritative.** Actor, role, current grants, account status and session are derived by the Host. A renderer/LAN client cannot submit trusted actor IDs, role names, permission arrays, creator names, receipt numbers, balances or audit timestamps.
7. **Preflight before mutation.** Authentication, the single command permission, input shape, resource scope, domain validations and concurrency checks must pass before the first persistent side effect. Any write is inside the same database transaction.
8. **Atomic success.** All business rows, ledger movements, balance/stock projections, linked claim/receipt rows, counters and audit event for one mutation commit or roll back together. The client receives success only after COMMIT.
9. **Retry safety.** Retryable mutations use an idempotency key scoped to clinic + actor + command. A retry after an uncertain network outcome returns the original committed result rather than duplicating a patient, receipt, treatment, claim batch, payroll payment or stock movement.
10. **Typed errors.** Return distinct `PERMISSION_DENIED`, `VALIDATION_ERROR`, `BUSINESS_RULE_VIOLATION`, `CONFLICT`, `NOT_FOUND/OUT_OF_SCOPE`, `SESSION_EXPIRED/HOST_UNAVAILABLE`, and `DATABASE_FAILURE/COMMIT_FAILED`. An unauthorized read must never be returned as a successful empty list or numeric zero.

## 2. Complete permission-to-Host-operation mapping

The Host operation ID below is deliberately identical to the permission ID. The suffix determines the operation category; domain sections later in this document define the data scope, validation, transaction and test contracts. A row does not imply access to the rest of its module.

| Permission ID | Host command/query ID | Kind | UI surface | Scope contract |
|---|---|---|---|---|
| `patient.directory.search` | `patient.directory.search` | Query | Patients / patient record | P |
| `patient.profile.view` | `patient.profile.view` | Query | Patients / patient record | P |
| `patient.profile.create` | `patient.profile.create` | Mutation command | Patients / patient record | P |
| `patient.profile.edit` | `patient.profile.edit` | Mutation command | Patients / patient record | P |
| `patient.profile.archive` | `patient.profile.archive` | Mutation command | Patients / patient record | P |
| `patient.balance.view` | `patient.balance.view` | Query | Patients / patient record | P |
| `patient.medical_history.view` | `patient.medical_history.view` | Query | Patients / patient record | P |
| `patient.medical_history.edit` | `patient.medical_history.edit` | Mutation command | Patients / patient record | P |
| `patient.dental_chart.view` | `patient.dental_chart.view` | Query | Patients / patient record | P |
| `patient.dental_chart.edit` | `patient.dental_chart.edit` | Mutation command | Patients / patient record | P |
| `patient.referral.view` | `patient.referral.view` | Query | Patients / patient record | P |
| `patient.referral.create` | `patient.referral.create` | Mutation command | Patients / patient record | P |
| `patient.referral.edit` | `patient.referral.edit` | Mutation command | Patients / patient record | P |
| `patient.referral.archive` | `patient.referral.archive` | Mutation command | Patients / patient record | P |
| `patient.referral.materials.update` | `patient.referral.materials.update` | Mutation command | Patients / patient record | P |
| `appointment.schedule.view` | `appointment.schedule.view` | Query | Appointments / calendar | A |
| `appointment.create` | `appointment.create` | Mutation command | Appointments / calendar | A |
| `appointment.edit` | `appointment.edit` | Mutation command | Appointments / calendar | A |
| `appointment.cancel` | `appointment.cancel` | Mutation command | Appointments / calendar | A |
| `appointment.archive` | `appointment.archive` | Mutation command | Appointments / calendar | A |
| `appointment.patient_link` | `appointment.patient_link` | Mutation command | Appointments / calendar | A |
| `treatment.history.view_today` | `treatment.history.view_today` | Query | Treatments / patient clinical history | T |
| `treatment.history.view_all` | `treatment.history.view_all` | Query | Treatments / patient clinical history | T |
| `treatment.patient_history.view` | `treatment.patient_history.view` | Query | Treatments / patient clinical history | T |
| `treatment.create` | `treatment.create` | Mutation command | Treatments / patient clinical history | T |
| `treatment.create_with_discount` | `treatment.create_with_discount` | Mutation command | Treatments / patient clinical history | T |
| `treatment.insurance_only.create` | `treatment.insurance_only.create` | Mutation command | Treatments / patient clinical history | T |
| `treatment.clinical.edit` | `treatment.clinical.edit` | Mutation command | Treatments / patient clinical history | T |
| `treatment.financial.edit` | `treatment.financial.edit` | Mutation command | Treatments / patient clinical history | T |
| `treatment.hidden_visibility.change` | `treatment.hidden_visibility.change` | Mutation command | Treatments / patient clinical history | T |
| `payment.receipts.view_patient` | `payment.receipts.view_patient` | Query | Payments / patient account | PAY |
| `payment.register.view_today` | `payment.register.view_today` | Query | Payments / patient account | PAY |
| `payment.history.view_all` | `payment.history.view_all` | Query | Payments / patient account | PAY |
| `payment.receipt.create` | `payment.receipt.create` | Mutation command | Payments / patient account | PAY |
| `payment.receipt.create_with_discount` | `payment.receipt.create_with_discount` | Mutation command | Payments / patient account | PAY |
| `payment.zero_receipt.create` | `payment.zero_receipt.create` | Mutation command | Payments / patient account | PAY |
| `payment.receipt.edit` | `payment.receipt.edit` | Mutation command | Payments / patient account | PAY |
| `payment.receipt.reverse` | `payment.receipt.reverse` | Mutation command | Payments / patient account | PAY |
| `payment.employee_discount_deduction.change` | `payment.employee_discount_deduction.change` | Mutation command | Payments / patient account | PAY |
| `payment.receipt.print` | `payment.receipt.print` | Print command | Payments / patient account | PAY |
| `installment.patient.view` | `installment.patient.view` | Query | Installments / patient account | INS |
| `installment.register.view_all` | `installment.register.view_all` | Query | Installments / patient account | INS |
| `installment.plan.create` | `installment.plan.create` | Mutation command | Installments / patient account | INS |
| `installment.plan.edit` | `installment.plan.edit` | Mutation command | Installments / patient account | INS |
| `installment.plan.void` | `installment.plan.void` | Mutation command | Installments / patient account | INS |
| `installment.payment.record` | `installment.payment.record` | Mutation command | Installments / patient account | INS |
| `installment.payment.reverse` | `installment.payment.reverse` | Mutation command | Installments / patient account | INS |
| `insurance.directory.view` | `insurance.directory.view` | Query | Insurance workspace / treatment form | IC |
| `insurance.contract.create` | `insurance.contract.create` | Mutation command | Insurance workspace / treatment form | IC |
| `insurance.contract.edit` | `insurance.contract.edit` | Mutation command | Insurance workspace / treatment form | IC |
| `insurance.contract.activate` | `insurance.contract.activate` | Mutation command | Insurance workspace / treatment form | IC |
| `insurance.contract.deactivate` | `insurance.contract.deactivate` | Mutation command | Insurance workspace / treatment form | IC |
| `insurance.tariff.view` | `insurance.tariff.view` | Query | Insurance workspace / treatment form | IC |
| `insurance.tariff_version.create` | `insurance.tariff_version.create` | Mutation command | Insurance workspace / treatment form | IC |
| `insurance.tariff_line.create` | `insurance.tariff_line.create` | Mutation command | Insurance workspace / treatment form | IC |
| `insurance.tariff_line.edit` | `insurance.tariff_line.edit` | Mutation command | Insurance workspace / treatment form | IC |
| `insurance.tariff_version.activate` | `insurance.tariff_version.activate` | Mutation command | Insurance workspace / treatment form | IC |
| `insurance.tariff_version.deactivate` | `insurance.tariff_version.deactivate` | Mutation command | Insurance workspace / treatment form | IC |
| `insurance.claims.view` | `insurance.claims.view` | Query | Insurance workspace / treatment form | IC |
| `insurance.claim.batch.submit` | `insurance.claim.batch.submit` | Mutation command | Insurance workspace / treatment form | IC |
| `insurance.claim.review` | `insurance.claim.review` | Mutation command | Insurance workspace / treatment form | IC |
| `insurance.claim.close` | `insurance.claim.close` | Mutation command | Insurance workspace / treatment form | IC |
| `insurance.receipt.record` | `insurance.receipt.record` | Mutation command | Insurance workspace / treatment form | IC |
| `insurance.claim.materials.update` | `insurance.claim.materials.update` | Mutation command | Insurance workspace / treatment form | IC |
| `insurance.receipt.reconciliation.view` | `insurance.receipt.reconciliation.view` | Query | Insurance workspace / treatment form | IC |
| `accounting.summary.view` | `accounting.summary.view` | Query | Accounting | FIN |
| `accounting.ledger.view` | `accounting.ledger.view` | Query | Accounting | FIN |
| `accounting.data.export` | `accounting.data.export` | Export command | Accounting | FIN |
| `expense.register.view` | `expense.register.view` | Query | Accounting | FIN |
| `expense.create` | `expense.create` | Mutation command | Accounting | FIN |
| `staff.directory.view` | `staff.directory.view` | Query | Staff / Accounting payroll | HR |
| `staff.profile.create` | `staff.profile.create` | Mutation command | Staff / Accounting payroll | HR |
| `staff.profile.edit` | `staff.profile.edit` | Mutation command | Staff / Accounting payroll | HR |
| `staff.profile.deactivate` | `staff.profile.deactivate` | Mutation command | Staff / Accounting payroll | HR |
| `staff.compensation.view` | `staff.compensation.view` | Query | Staff / Accounting payroll | HR |
| `staff.compensation.edit` | `staff.compensation.edit` | Mutation command | Staff / Accounting payroll | HR |
| `shift.roster.view` | `shift.roster.view` | Query | Staff / Accounting payroll | HR |
| `shift.create` | `shift.create` | Mutation command | Staff / Accounting payroll | HR |
| `shift.schedule.edit` | `shift.schedule.edit` | Mutation command | Staff / Accounting payroll | HR |
| `shift.attendance.change` | `shift.attendance.change` | Mutation command | Staff / Accounting payroll | HR |
| `payroll.employee.view` | `payroll.employee.view` | Query | Staff / Accounting payroll | HR |
| `payroll.adjustment.create` | `payroll.adjustment.create` | Mutation command | Staff / Accounting payroll | HR |
| `payroll.deduction.decision` | `payroll.deduction.decision` | Mutation command | Staff / Accounting payroll | HR |
| `payroll.employee_payment.record` | `payroll.employee_payment.record` | Mutation command | Staff / Accounting payroll | HR |
| `payroll.doctor_commission.view` | `payroll.doctor_commission.view` | Query | Staff / Accounting payroll | HR |
| `payroll.doctor_commission.settings.edit` | `payroll.doctor_commission.settings.edit` | Mutation command | Staff / Accounting payroll | HR |
| `payroll.doctor_commission_payment.record` | `payroll.doctor_commission_payment.record` | Mutation command | Staff / Accounting payroll | HR |
| `inventory.catalog.view` | `inventory.catalog.view` | Query | Inventory | INV |
| `inventory.item.create` | `inventory.item.create` | Mutation command | Inventory | INV |
| `inventory.item.edit` | `inventory.item.edit` | Mutation command | Inventory | INV |
| `inventory.item.deactivate` | `inventory.item.deactivate` | Mutation command | Inventory | INV |
| `inventory.movement.view` | `inventory.movement.view` | Query | Inventory | INV |
| `inventory.stock.movement.record` | `inventory.stock.movement.record` | Mutation command | Inventory | INV |
| `inventory.catalog.export` | `inventory.catalog.export` | Export command | Inventory | INV |
| `inventory.movement.export` | `inventory.movement.export` | Export command | Inventory | INV |
| `dashboard.appointment_counts.view` | `dashboard.appointment_counts.view` | Query | Dashboard widget | DASH |
| `dashboard.treatment_counts.view` | `dashboard.treatment_counts.view` | Query | Dashboard widget | DASH |
| `dashboard.inventory_summary.view` | `dashboard.inventory_summary.view` | Query | Dashboard widget | DASH |
| `dashboard.financial_summary.view` | `dashboard.financial_summary.view` | Query | Dashboard widget | DASH |
| `dashboard.patient_debt_summary.view` | `dashboard.patient_debt_summary.view` | Query | Dashboard widget | DASH |
| `dashboard.backup_status.view` | `dashboard.backup_status.view` | Query | Dashboard widget | DASH |
| `report.appointments.view` | `report.appointments.view` | Query | Reports | RPT |
| `report.expenses.view` | `report.expenses.view` | Query | Reports | RPT |
| `report.insurance_receipts.view` | `report.insurance_receipts.view` | Query | Reports | RPT |
| `report.debtors.view` | `report.debtors.view` | Query | Reports | RPT |
| `report.doctor_performance.view` | `report.doctor_performance.view` | Query | Reports | RPT |
| `report.period_financials.view` | `report.period_financials.view` | Query | Reports | RPT |
| `report.appointments.export` | `report.appointments.export` | Export command | Reports | RPT |
| `report.expenses.export` | `report.expenses.export` | Export command | Reports | RPT |
| `report.insurance_receipts.export` | `report.insurance_receipts.export` | Export command | Reports | RPT |
| `report.debtors.export` | `report.debtors.export` | Export command | Reports | RPT |
| `report.doctor_performance.export` | `report.doctor_performance.export` | Export command | Reports | RPT |
| `report.period_financials.export` | `report.period_financials.export` | Export command | Reports | RPT |
| `report.appointments.print` | `report.appointments.print` | Print command | Reports | RPT |
| `report.expenses.print` | `report.expenses.print` | Print command | Reports | RPT |
| `report.insurance_receipts.print` | `report.insurance_receipts.print` | Print command | Reports | RPT |
| `report.debtors.print` | `report.debtors.print` | Print command | Reports | RPT |
| `report.doctor_performance.print` | `report.doctor_performance.print` | Print command | Reports | RPT |
| `report.period_financials.print` | `report.period_financials.print` | Print command | Reports | RPT |
| `document.patient_treatment.preview` | `document.patient_treatment.preview` | Preview command | Documents / print | DOC |
| `document.insurance_claim.preview` | `document.insurance_claim.preview` | Preview command | Documents / print | DOC |
| `document.appointment.preview` | `document.appointment.preview` | Preview command | Documents / print | DOC |
| `document.referral.preview` | `document.referral.preview` | Preview command | Documents / print | DOC |
| `document.installment.preview` | `document.installment.preview` | Preview command | Documents / print | DOC |
| `document.payroll.preview` | `document.payroll.preview` | Preview command | Documents / print | DOC |
| `document.expense.preview` | `document.expense.preview` | Preview command | Documents / print | DOC |
| `document.patient_treatment.print` | `document.patient_treatment.print` | Print command | Documents / print | DOC |
| `document.insurance_claim.print` | `document.insurance_claim.print` | Print command | Documents / print | DOC |
| `document.appointment.print` | `document.appointment.print` | Print command | Documents / print | DOC |
| `document.referral.print` | `document.referral.print` | Print command | Documents / print | DOC |
| `document.installment.print` | `document.installment.print` | Print command | Documents / print | DOC |
| `document.payroll.print` | `document.payroll.print` | Print command | Documents / print | DOC |
| `document.expense.print` | `document.expense.print` | Print command | Documents / print | DOC |
| `user.directory.view` | `user.directory.view` | Query | Settings / user administration | ADM |
| `user.account.create` | `user.account.create` | Mutation command | Settings / user administration | ADM |
| `user.account.status.change` | `user.account.status.change` | Mutation command | Settings / user administration | ADM |
| `user.permissions.view` | `user.permissions.view` | Query | Settings / user administration | ADM |
| `user.permissions.edit` | `user.permissions.edit` | Mutation command | Settings / user administration | ADM |
| `user.role.label.change` | `user.role.label.change` | Mutation command | Settings / user administration | ADM |
| `user.role_preset.apply` | `user.role_preset.apply` | Mutation command | Settings / user administration | ADM |
| `user.password.reset` | `user.password.reset` | Mutation command | Settings / user administration | ADM |
| `user.password.change_own` | `user.password.change_own` | Mutation command | Settings / user administration | ADM |
| `audit.events.view` | `audit.events.view` | Query | Audit log | ADM |
| `audit.events.export` | `audit.events.export` | Export command | Audit log | ADM |
| `clinic.identity.edit` | `clinic.identity.edit` | Mutation command | Clinic settings | ADM |
| `clinic.options.add` | `clinic.options.add` | Mutation command | Clinic settings | ADM |
| `clinic.options.edit` | `clinic.options.edit` | Mutation command | Clinic settings | ADM |
| `clinic.feature_lock.view` | `clinic.feature_lock.view` | Query | Clinic settings | ADM |
| `clinic.feature_lock.change` | `clinic.feature_lock.change` | Mutation command | Clinic settings | ADM |
| `clinic.base_data.export` | `clinic.base_data.export` | Export command | Clinic settings | ADM |
| `clinic.base_data.merge_import` | `clinic.base_data.merge_import` | Mutation command | Clinic settings | ADM |
| `clinic.base_data.replace_import` | `clinic.base_data.replace_import` | Mutation command | Clinic settings | ADM |
| `backup.manual.create` | `backup.manual.create` | Mutation command | Backup / restore | SEC |
| `backup.restore` | `backup.restore` | Mutation command | Backup / restore | SEC |
| `clinic.transfer.export` | `clinic.transfer.export` | Export command | Clinic settings | ADM |
| `clinic.transfer.import` | `clinic.transfer.import` | Mutation command | Clinic settings | ADM |
| `clinic.recovery.rotate` | `clinic.recovery.rotate` | Mutation command | Clinic settings | ADM |
| `workday.close` | `workday.close` | Mutation command | Workday controls | WD |
| `workday.reopen` | `workday.reopen` | Mutation command | Workday controls | WD |

## 3. Query and output scopes

Each scope code below is part of the matching command contract, not a second permission.

### P — Patients, profile and referrals

- `patient.directory.search`: bounded, paginated patient-directory projection only. Search by file number, national ID, landline/mobile, first/last name under the selected index/search semantics. Do not return the full clinical or financial record as a side effect of directory search.
- `patient.profile.view`: the ordinary patient profile projection. National ID is included like name, phone and address; no patient-NID-specific grant or redaction exists.
- `patient.balance.view`: only the selected patient's current debt/credit summary. It does not expose receipt rows, insurer claim rows or the accounting ledger.
- `patient.medical_history.view`, `patient.dental_chart.view`, and `patient.referral.view`: each returns only its own selected-patient subresource projection. The patient page may render available sections independently; one section's grant must not become an undocumented prerequisite for another.
- Supporting patient lookup for an authorized command is minimal and scoped. Patient creation allocates UUID and human-readable file number separately, using a transaction-safe counter/sequence rather than MAX+1.

### A — Appointments

- `appointment.schedule.view`: calendar/list/count query in the user's assigned date/doctor/resource scope. It may accept a patient filter for a patient-history view; no duplicate `patient.appointment_history.view` grant is needed for the same query.
- `appointment.create`: creates either a prospect appointment (no patient FK) or an appointment linked to an existing patient. The visitor contact snapshot is retained.
- `appointment.edit`: changes allowed schedule details (date, time, doctor, duration and ordinary editable fields). It does **not** link or unlink a patient; linking is a separate `appointment.patient_link` command.
- `appointment.cancel`: requires a reason and performs a state transition, not archive.
- `appointment.archive`: soft-removes an appointment from active lists while preserving history; it does not mean cancellation.
- `appointment.patient_link`: preserves appointment UUID, original scheduled time, creation timestamp, creator and visitor snapshot. Host verifies active target patient, allowed non-terminal state, doctor conflict and patient conflict in the same transaction. The exact handling of historical terminal appointments remains an open policy item; default is deny.

### T — Treatments and clinical history

- `treatment.history.view_today`, `treatment.history.view_all`, and `treatment.patient_history.view` are three distinct queries: current Jalali business day, all authorized dates, and the currently selected patient. No create/edit grant implies any of these.
- Every treatment read applies both hidden-from-reception filtering and the non-overridable Mode D confidentiality rule. Reception never receives a Mode D row through counts, recent lists, search, exports, reports, documents, print or another API route. A permission accidentally granted to reception cannot override this rule.
- `treatment.create` covers ordinary no-discount treatments, including the supported free, insured-actual-service and replacement-claim-item modes. It validates active patient/doctor, service/tariff, valid referral, expiry, tariff base B ≤ actual gross G, franchise/cap math and any required confirmation. Mode C keeps actual clinical service distinct from the insurer-facing replacement code.
- `treatment.create_with_discount` is an explicitly higher-authority variant with required reason and validated discount ceiling. It is not a hidden second grant on `treatment.create`.
- `treatment.insurance_only.create` is Mode D: preserve the real clinical event for doctor/manager history; create only the capped insurer claim amount; franchise and cap excess have no patient or clinic financial effect; no patient debt, credit, discount, income or commission posting is created for those discarded amounts.
- `treatment.clinical.edit` and `treatment.financial.edit` accept disjoint field allow-lists. Clinical edits cannot smuggle in prices/discounts; financial edits cannot change clinical service/doctor/tooth/note fields. Any financial recalculation and projection updates commit atomically.
- No general treatment archive/reversal permission is exposed yet. The current delete path blocks certain claim-linked treatments, and the safe correction trail for billed/submitted treatment still needs an owner-approved contract.

### PAY — Patient receipts and payments

- `payment.receipts.view_patient`, `payment.register.view_today`, and `payment.history.view_all` have separate selected-patient, current-Jalali-day and clinic-history scopes.
- `payment.receipt.create` accepts ordinary cash/card receipts, including payments that exceed current debt and create patient credit/prepayment. Card tracking/payment-channel validation is performed by the Host.
- `payment.receipt.create_with_discount` is a separate command; validates discount amount/category/reason and the positive patient debt available to waive. It must not require both the normal receipt grant and a separate discount grant.
- `payment.zero_receipt.create` records a full-discount zero receipt: positive discount, zero cash/card/net received, and discount no greater than positive patient debt. It cannot create credit or represent collected money.
- `payment.receipt.edit` changes only the allowed mutable receipt fields; receipt identity, patient, creator, receipt number and discount-authority fields remain immutable unless an explicitly designed correction workflow says otherwise.
- `payment.receipt.reverse` replaces destructive ordinary-receipt deletion. It preserves the original receipt and appends the compensating financial effect. It cannot be used to reverse an installment-linked or insurer receipt.
- `payment.employee_discount_deduction.change` is a distinct flag-change command only if the UI exposes it as a later standalone action. If the flag is merely an option in the original discounted-receipt form, it must be incorporated into that receipt command instead of asking the user for a second permission. Its payroll posting semantics remain unresolved.

### INS — Installment plans and installment receipts

- `installment.patient.view`: selected-patient plan/installment projection. `installment.register.view_all`: clinic-wide due register.
- `installment.plan.create`: creates plan, rows, optional down-payment receipt, normal-balance transfer, installment-balance projection and audit atomically. The down-payment is an internal effect; no generic receipt-create permission is required.
- `installment.plan.edit`: edits only plan terms still editable after any payment has been recorded. Already-paid amounts/dates and receipt identity cannot be silently rewritten.
- `installment.plan.void`: preserves paid receipts and transfers only unpaid scheduled amount back to ordinary patient debt; never erases the plan or past receipts.
- `installment.payment.record`: records partial/full payment, its linked receipt, plan/installment paid amount, recalculated status and installment-balance change in one transaction.
- `installment.payment.reverse`: target behavior is a history-preserving reversal of one installment receipt and exact paid-amount/balance effects. The current source has a special delete path; migration must turn it into a compensating operation and preserve the original receipt.
- Current source rejects a plan total above positive patient debt. That is a current-code rule, not an owner-confirmed invariant for every future plan/prepayment case; preserve the broader owner requirement that ordinary patient payments may create credit and resolve any plan/debt interaction separately before schema approval.

### IC — Insurers, contracts, tariffs and claims

- `insurance.directory.view`: insurer directory/contract projection. A treatment form may receive a smaller active-insurer selector as supporting input to an already-authorized treatment command without requiring this directory permission.
- `insurance.contract.create/edit/activate/deactivate`: explicit insurer/contract lifecycle operations. Fresh installations contain no seeded insurers/contracts. Contract edits/renewals must not overwrite historic terms copied into tariff versions or claims.
- `insurance.tariff.view`: catalogue/version history. The active selector used by an authorized treatment form is only a supporting projection.
- `insurance.tariff_version.create`, `insurance.tariff_line.create`, `insurance.tariff_line.edit`, `insurance.tariff_version.activate`, and `insurance.tariff_version.deactivate` are separate commands. Version header metadata is fixed at creation; line create/edit apply only to a draft version. Deactivation affects every tariff line in the selected version for future treatment selection and never deletes or recalculates historical data. No default tariff rows are allowed.
- Contract expiry warning is one Jalali calendar month before end date. Referral expiry warning is 10 Jalali days before expiry; the referral is usable through its expiry date and new treatments are blocked starting the next Jalali date. These are business/system rules, not permissions.
- `insurance.claims.view`: claim worklist and approved linked treatment projection. `insurance.claim.batch.submit`: selected eligible claims are submitted with a unique batch number, preserving immutable claim identity and batch history.
- `insurance.claim.review`: writes accepted/rejected amounts and responsibility decision. Mode D rejection remains insurer-side receivable; it never transfers to patient debt. `insurance.receipt.record` records actual insurer cash separately and may be partial across multiple receipts.
- Current source allows one review method to also optionally record an insurer receipt. The new UI must split review and receipt into separate visible commands. If the owner explicitly retains one combined button, it needs one new composite permission such as `insurance.claim.review_and_receive`, with full preflight before writes; never a hidden AND of the two existing permissions.
- `insurance.claim.close` removes a claim from the active worklist but does not erase receivable/history. `insurance.receipt.reconciliation.view` returns only the insurer-receipt/claim totals required for reconciliation.

### FIN — Accounting and expenses

- `accounting.summary.view`: aggregate accounting figures only. `accounting.ledger.view`: detailed transaction rows in its own date/accounting scope.
- `accounting.data.export`: exports only its defined financial projection. It does not require `accounting.ledger.view` and does not make the user a general ledger browser.
- `expense.register.view`: expense register rows. `expense.create`: creates expense + ledger + audit as one transaction.
- No expense edit, approval or reversal permission is included because no separately approved/verified command and correction lifecycle was found in the audited source.

### HR — Staff, shifts and payroll

- `staff.directory.view`: HR-approved staff projection. Staff HR national-ID protection remains separate and is not changed by D-015.
- `staff.profile.create`: creates the staff identity and its initial salary model/base compensation terms in one transaction, matching the current addStaff create form. Doctor commission rates/schedules are configured separately through payroll.doctor_commission.settings.edit. `staff.profile.edit` and `staff.profile.deactivate` operate on ordinary identity/contact/role fields only; later pay-term changes require staff.compensation.edit. Deactivation must not orphan an active login or erase payroll history.
- `staff.compensation.view/edit`: salary model, effective-dated base/overtime terms and non-doctor-commission compensation. Doctor commission rates/buckets/schedules are separate.
- `shift.roster.view`: authorized assistant/doctor shift projection. `shift.create` records assistant, multiple doctor coverage IDs, date/time and computed shift units; one assistant covering two doctors counts as two pay units. `shift.schedule.edit` changes schedule fields; `shift.attendance.change` changes attendance state.
- Host validates Jalali date, time range, overlap, duplicate doctor IDs, assistant/doctor active state and shift-unit consistency under concurrency-safe locks. Current source has important shift validation in the renderer; this must move to the Host.
- `payroll.employee.view`: calculation/history projection only. `payroll.adjustment.create`: append-only bonus/fine/adjustment. `payroll.deduction.decision`: approves/revokes application of an eligible deduction.
- `payroll.employee_payment.record`: Host recalculates authoritative outstanding salary, validates the amount and period, writes payment and matching expense/ledger/audit atomically. A renderer-displayed due amount is not authoritative.
- `payroll.doctor_commission.view`, `settings.edit`, and `payment.record` are separate. Commission payment writes allocation buckets and matching expense in one transaction. The Host validates due allocations from authoritative rate history and receipts, not client totals.
- Staff creation with a new login account must be either two explicit commands or a separate approved composite command. `staff.profile.create` alone does not silently create a login account.

### INV — Inventory

- `inventory.catalog.view`: item catalogue and current quantity projection. `inventory.movement.view`: immutable movement history.
- `inventory.item.create`: creates the item. If the create form accepts initial quantity, the same transaction must append an opening-stock movement; no silent quantity-only update.
- `inventory.item.edit`: metadata only (name/category/unit/alert level), not quantity. `inventory.item.deactivate`: preserve all stock/movement history and reject unsafe deactivation when outstanding stock/use makes it invalid.
- `inventory.stock.movement.record`: one command takes a direction field (inbound/outbound), quantity and description. The current UI uses one form and one submit action for both directions. It updates the quantity projection and appends the immutable movement + audit in one transaction. For outbound, validate sufficient stock after acquiring the relevant lock; concurrent movements serialize or conflict safely.
- `inventory.catalog.export` and `inventory.movement.export` each define their own export projection and do not require the corresponding view permission.

### DASH — Dashboard

Each of the six `dashboard.*.view` IDs is a separate query. Appointment counts, treatment counts, inventory aggregate, financial aggregate, patient debt aggregate and backup status are never bundled under a generic dashboard grant. An unauthorized widget is explicitly marked unavailable/hidden, not shown as a numeric zero. Aggregate debt cannot reveal debtor patient rows; Mode D and hidden treatment filters apply to treatment counts.

### RPT — Reports

- Each report has a distinct `.view`, `.export`, and `.print` command: appointments, expenses, insurance receipts, debtors, doctor performance and period financials.
- A matching view grant is **not** required for export or print. Each output command is independently authorized and returns only its own report projection, filters, date range and fields. This allows print-only/export-only grants without general report browsing.
- `audit.events.view/export` are the sole audit read/export commands. No duplicate audit-activity report permission is included until a genuinely different report query is source-verified.
- Report permissions do not derive from treatment, payment, expense, payroll or tariff write permissions. Mode D filtering applies to any treatment-derived report/export/print payload.

### DOC — Documents

Each `document.*.preview` and `document.*.print` operation is independently authorized for its exact document type: patient/treatment, insurance claim, appointment, referral, installment, payroll, or expense. The command itself supplies only the permitted record payload; it does not need a second patient, treatment, insurance, payroll or page-view permission. Preview does not imply print, and print does not imply general list access. Mode D and patient/staff field-projection constraints still apply.

### ADM — User accounts, role presets, audit and clinic settings

- Fixed Manager-only commands: `user.directory.view`, `user.account.create`, `user.account.status.change`, `user.permissions.view`, `user.permissions.edit`, `user.password.reset`, `user.role.label.change`, and `user.role_preset.apply`. These are not checkboxes ordinary users may receive. Manager must remain active; an ordinary user can never be promoted to Manager by granting a permission.
- `user.permissions.edit` lets Manager add/remove any assignable business permission for any non-manager account, independent of its role name. Module groups are visual only. Bulk module grant/revoke is a Manager operation with a before/after summary and an exact audit diff.
- `user.role.label.change` changes only the role label and leaves all current grants unchanged. `user.role_preset.apply` is separate: Manager previews the exact grants to add/remove, confirms, and the Host applies the chosen preset atomically. No silent role inheritance.
- `user.password.change_own` is self-scoped; verifies the current password and revokes/refreshes sessions according to the approved session policy.
- `audit.events.view/export`: read and export audit events. Export itself must be audited. Permission edits/template applications log actor, target, exact IDs, before/after, timestamp and outcome.
- `clinic.identity.edit`, options add/edit and feature-lock view/change are distinct commands. Feature locks require a reason. D-016 makes eligible business permissions individually assignable; the technical-administrator role is a starting preset, not a hidden role ceiling.
- `clinic.base_data.export`, merge import and replace import are distinct. Replacement must fully pre-validate, show impact, provide rollback/backup and commit atomically. It does not import pre-seeded insurers/tariffs on fresh install or upgrade.

### SEC — Backup, transfer and recovery

- `backup.manual.create`: create an encrypted backup and report success only after file integrity/finalization succeeds.
- `backup.restore`: destructive restore command with a single business permission plus independent Manager/device/password/recovery checks, verified target clinic identity, pre-restore backup, complete validation and an atomic swap/recovery strategy. It must never partially empty or initialize a replacement clinic on failure.
- `clinic.transfer.export/import`: preserve clinic identity and use explicit recovery/manager/device validation on import. Import is fully pre-validated and transactionally committed.
- `clinic.recovery.rotate`: a staged security workflow (start, export, verify and confirm) protected by current recovery proof. The two special recovery flows in the catalogue — Manager password recovery and temporary support recovery — are not ordinary permission IDs and must never appear as assignable checkboxes.
- Automatic scheduled backups, retries, retention cleanup, session expiry and security-state integrity checks are system tasks, not user commands.

### WD — Workday

- `workday.close`: one transaction records the close decision, immutable snapshot and audit; all summary reads needed to build the snapshot are internal to the command and do not require `accounting.summary.view`.
- `workday.reopen`: requires a reason, retains the original close snapshot/audit and reopens only the specified Jalali business day under concurrency control.

## 4. Source reconciliation decisions and unresolved candidates

| Item | Resolution in v0.2 / required design |
|---|---|
| Patient NID view/edit | No special permission. Ordinary patient profile projection/edit; format + uniqueness only. |
| Appointment patient-history query | Use `appointment.schedule.view` with patient filter; no second duplicate permission unless a genuinely different query is implemented. |
| Treatment overview/tooth/referral-cap support data | Supporting projection for an authorized treatment form/command; no additional user grant unless made a separately navigable screen. |
| Insurer/doctor/tariff selector inputs | Minimal supporting projection of the authorized command; not a hidden directory permission. |
| Report print/export | Split into one command permission per report type. No generic print/export grant and no required matching report-view grant. |
| Document preview/print | Each document-type operation carries its own scope. No generic print grant and no second underlying view grant. |
| Claim review + insurer receipt | Split into two visible commands/commit boundaries. A combined control, if retained, requires a new explicit composite permission. |
| Salary/doctor-commission matching expense | Internal side effect; no `expense.create` grant. |
| Installment-linked receipt | Internal side effect of installment payment/plan creation; no generic receipt-create grant. |
| Normal receipt reversal | Retain `payment.receipt.reverse` as a history-preserving replacement for current delete behavior. |
| Installment receipt reversal | Retain `installment.payment.reverse` as a history-preserving replacement for the current special delete path. |
| Treatment archive/reversal | Excluded for now; safe treatment correction and linked claim/financial treatment need owner-approved workflow. |
| Expense edit/approval/reversal | Excluded; no distinct verified/approved command. |
| Appointment approval; shift approval/delete | Excluded; no distinct current workflow found. |
| Audit activity report | Use `audit.events.view/export`; add another report permission only if a separate query is proven. |
| Staff create + login creation | Split into staff command and manager-only account command, unless a composite is deliberately approved. |
| Employee-discount salary flag | Keep as a candidate separate command only if the flag is changed after receipt creation; if it is just an input on one receipt form, merge it into that receipt command. Payroll posting remains open. |
| Role label vs preset application | Separate Manager-only commands. Changing label preserves grants; applying a preset is explicit and previewed. |

## 5. Common test contract

For **every** command/query ID in the mapping table:

- Positive: exact declared grant succeeds for an in-scope account.
- Negative: missing grant returns `PERMISSION_DENIED` before the first business mutation. A different page/action permission cannot substitute.
- Scope: out-of-scope patient/doctor/date/record returns `OUT_OF_SCOPE` or not-found without leaking hidden fields.
- Projection: no extra data fields or rows beyond that command's contract.
- Actor: actor/creator/audit identity comes from the Host session, never request body.
- Permission freshness: permission edits affect commands accepted after the grant-change transaction commits; already accepted in-flight commands follow one documented rule.
- Domain validation: malformed identifiers, dates, amounts, status transitions, and missing prerequisites return typed validation/business-rule errors, not permission denial.
- Audit: every successful mutation and each permission/export/restore operation writes the required audit event in the same transaction or a defined secure append-only audit boundary.
- Atomicity: inject a failure after every write stage (including linked rows, financial/stock projections, counters and audit) and prove the whole command rolls back.
- Commit response: no success toast, closed form, receipt/plan number or authoritative balance is published before the Host commit result.
- Idempotency/concurrency: repeated requests with the same idempotency key produce one durable operation; simultaneous conflicting appointment, stock, balance, cap and receipt requests serialize or return a deterministic conflict.

Additional mandatory invariant tests:
- Mode D row never reaches Reception through any query/count/search/report/export/preview/print/API, even with an accidental grant.
- Patient national ID is returned/updated through ordinary patient profile permissions and is never separately redacted or separately authorized.
- No patient payment overpayment is rejected merely because it exceeds current debt; resulting credit is supported.
- Zero receipt is discount only: no cash/card inflow and no credit creation.
- Contract/referral expiry uses Jalali calendar rules.
- Tariff version deactivation applies to every line in that version for new treatment selection without modifying historic rows.
- No fresh install/upgrade inserts insurer or tariff defaults.
- At least one active Manager always remains; ordinary accounts cannot become Manager.
- One assistant covering two doctors produces two shift pay units.

## 6. Migration and implementation gate

Do not copy old grants by matching labels or legacy IDs. Build an explicit mapping from old IDs to new command IDs, preserving only unambiguous least-privilege equivalence. Missing/ambiguous old grants stay absent pending Manager review. Migration must be versioned, transactional, idempotent, and must not mutate clinic business data. Back up the current database before any live grant migration.

This mapping is the next analysis baseline for role presets and the final implementation checklist. It is not permission to implement or run production migrations.

## Explicit non-scope

No source code, application schema, user grant, installer, production database, or clinic data was modified.
