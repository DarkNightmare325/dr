# 42 — Canonical Host Query/Command and Access Matrix v0.1

**Status:** complete logical authorization map for the 182 user-invokable Host operations; implementation is partial. Source: permission catalogue 22-v0.3, command matrix 23-v0.2, role presets 24-v0.1, and schema 41-v0.2.

## 1. Non-negotiable authorization model

- Operation ID equals its one permission ID. There is no generic page permission, table permission, parent permission, or hidden second permission.
- Host derives actor/user/device/session/current grants from trusted state. Renderer-supplied actor, role, permission arrays, created-by labels, balance, business number and timestamps are ignored.
- Order: authenticate active user + enrolled device/session; check exactly one operation permission; check per-user resource scope; check non-overridable domain rules; validate request/projection; then run registered parameterized SQL.
- Every mutation writes business rows, relevant immutable event/ledger, counters/projections, success audit and idempotency result in one transaction. Return success only after COMMIT.
- Read/export/print/preview permission authorizes only its own result projection. Export/print/preview do not require a matching screen-view permission and do not grant general browsing.
- Internal form selectors/lookup rows needed to complete an authorized operation are part of that operation's input projection; no hidden second grant.
- Patient national ID is part of normal patient profile view/edit; no separate permission. Staff HR national ID remains restricted by its own projection.
- Reception Mode D exclusion is a non-overridable domain predicate applied to every route/output, regardless of a mistakenly granted permission.

## 2. Default role access

Manager = all 182 operations and all approved scopes, subject to independent recovery/device proofs for restore/transfer/recovery. Eight account-security commands are fixed Manager-only and cannot be added to ordinary users. The separate appointment workday policy command and both workday close/reopen commands are fixed Manager-only and cannot be assigned to ordinary accounts. The six role presets below are defaults only; Manager may add/remove any assignable business permission per account regardless of role label (D-016). No role inherits permissions dynamically.

| Role preset | Default access |
|---|---|
| Manager | All operations; cannot be disabled as last active Manager. |
| پذیرش | patient.directory.search, patient.profile.view, patient.profile.create, patient.profile.edit, patient.referral.view, patient.referral.create, appointment.schedule.view, appointment.create, appointment.edit, appointment.cancel, appointment.archive, appointment.patient_link, treatment.create |
| پزشک | patient.directory.search, patient.profile.view, patient.medical_history.view, patient.dental_chart.view, patient.dental_chart.edit, appointment.schedule.view, treatment.history.view_today, treatment.history.view_all, treatment.patient_history.view, treatment.create, treatment.clinical.edit |
| دستیار | patient.directory.search, patient.profile.view, patient.medical_history.view, patient.dental_chart.view, appointment.schedule.view, treatment.history.view_today, treatment.patient_history.view, shift.roster.view |
| مسئول بیمه | patient.referral.view, patient.referral.create, patient.referral.edit, insurance.directory.view, insurance.claims.view, insurance.claim.batch.submit |
| حسابدار | payment.receipts.view_patient, payment.register.view_today, payment.history.view_all, payment.receipt.print, installment.patient.view, installment.register.view_all, accounting.summary.view, accounting.ledger.view, accounting.data.export, expense.register.view, expense.create, payroll.employee.view, payroll.doctor_commission.view, dashboard.financial_summary.view, dashboard.patient_debt_summary.view, report.appointments.view, report.expenses.view, report.insurance_receipts.view, report.debtors.view, report.doctor_performance.view, report.period_financials.view, report.appointments.export, report.expenses.export, report.insurance_receipts.export, report.debtors.export, report.doctor_performance.export, report.period_financials.export, document.installment.preview, document.installment.print, document.payroll.preview, document.payroll.print, document.expense.preview, document.expense.print |
| مسئول فنی | clinic.feature_lock.view, clinic.feature_lock.change |
| Software support | No ordinary account and no persistent grants; only separately approved, single-use, challenge-bound recovery workflow. |

### Fixed Manager-only operations (not grantable checkboxes)

- `expense.reverse` — only an active Manager may issue a reasoned partial or full expense reversal; the database caps cumulative reversals at the original amount.

- `user.directory.view`
- `user.account.create`
- `user.account.status.change`
- `user.permissions.view`
- `user.permissions.edit`
- `user.role.label.change`
- `user.role_preset.apply`
- `user.password.reset`
- `clinic.options.add` — add one patient-profile dropdown option; fixed Manager-only and non-assignable.
- `clinic.options.edit` — replace active education, marital-status and acquaintance choices; inactive historical values are retained; fixed Manager-only and non-assignable.
- `appointment.schedule_policy.update`

### Extra security conditions

- `backup.restore`, `clinic.transfer.import` and `clinic.recovery.rotate` require the appropriate Manager/clinic identity/recovery/device/integrity checks in addition to the operation grant. A normal permission cannot bypass them.
- Manager password recovery and temporary support recovery are separate trust workflows, not among the 160 permissions.
- `dr_host_runtime` is the only application runtime database role and receives required SQL privileges only. `dr_host_migrator` is used only by installer/upgrade. Neither is a person/role permission. Ordinary clinic accounts never connect directly to PostgreSQL.

## 3. Full 182-operation access map

Table lists are the minimum relations read for preflight/query and the intended relations changed by the operation. Every mutation additionally writes `audit_events` and `idempotency_records`; financial mutations also write `financial_source_events` and the listed ledger/projection relations where required. Internal counter/permission/audit/ledger rows do not get independent permissions.

| # | Host operation ID | Kind | Permission required | Scope | Default role presets | Read tables / projection source | Write tables |
|---:|---|---|---|---|---|---|---|
| 1 | `patient.directory.search` | Query | `patient.directory.search` | P | Manager; پذیرش, پزشک, دستیار | patients | none |
| 2 | `patient.profile.view` | Query | `patient.profile.view` | P | Manager; پذیرش, پزشک, دستیار | patients, staff_members | none |
| 3 | `patient.profile.create` | Mutation command | `patient.profile.create` | P | Manager; پذیرش | patients, business_number_counters | patients, business_number_counters |
| 4 | `patient.profile.edit` | Mutation command | `patient.profile.edit` | P | Manager; پذیرش | patients | patients |
| 5 | `patient.profile.archive` | Mutation command | `patient.profile.archive` | P | Manager; no preset (per-account grant only) | patients | patients |
| 6 | `patient.balance.view` | Query | `patient.balance.view` | P | Manager; no preset (per-account grant only) | patient_balance_projections | none |
| 7 | `patient.medical_history.view` | Query | `patient.medical_history.view` | P | Manager; پزشک, دستیار | patient_medical_profiles, patient_medical_conditions, patient_allergies, patient_medications | none |
| 8 | `patient.medical_history.edit` | Mutation command | `patient.medical_history.edit` | P | Manager; no preset (per-account grant only) | patient_medical_profiles, patient_medical_conditions, patient_allergies, patient_medications | patient_medical_profiles, patient_medical_conditions, patient_allergies, patient_medications |
| 9 | `patient.dental_chart.view` | Query | `patient.dental_chart.view` | P | Manager; پزشک, دستیار | patient_dental_chart_surfaces | none |
| 10 | `patient.dental_chart.edit` | Mutation command | `patient.dental_chart.edit` | P | Manager; پزشک | patient_dental_chart_surfaces | patient_dental_chart_surfaces |
| 11 | `patient.referral.view` | Query | `patient.referral.view` | P | Manager; پذیرش, مسئول بیمه | patient_referral_letters, insurers, insurance_contracts | none |
| 12 | `patient.referral.create` | Mutation command | `patient.referral.create` | P | Manager; پذیرش, مسئول بیمه | patients, insurers, insurance_contracts | patient_referral_letters |
| 13 | `patient.referral.edit` | Mutation command | `patient.referral.edit` | P | Manager; مسئول بیمه | patient_referral_letters | patient_referral_letters, referral_term_events |
| 14 | `patient.referral.archive` | Mutation command | `patient.referral.archive` | P | Manager; no preset (per-account grant only) | patient_referral_letters | patient_referral_letters |
| 15 | `patient.referral.materials.update` | Mutation command | `patient.referral.materials.update` | P | Manager; no preset (per-account grant only) | patient_referral_letters, referral_evidence | referral_evidence |
| 16 | `appointment.schedule.view` | Query | `appointment.schedule.view` | A | Manager; پذیرش, پزشک, دستیار | appointments, appointment_events, patients, staff_members | none |
| 17 | `appointment.create` | Mutation command | `appointment.create` | A | Manager; پذیرش | appointments, appointment_events, patients, staff_members | appointments, appointment_events |
| 18 | `appointment.edit` | Mutation command | `appointment.edit` | A | Manager; پذیرش | appointments, appointment_events, patients, staff_members | appointments, appointment_events |
| 19 | `appointment.cancel` | Mutation command | `appointment.cancel` | A | Manager; پذیرش | appointments, appointment_events, patients, staff_members | appointments, appointment_events |
| 20 | `appointment.archive` | Mutation command | `appointment.archive` | A | Manager; پذیرش | appointments, appointment_events, patients, staff_members | appointments, appointment_events |
| 21 | `appointment.patient_link` | Mutation command | `appointment.patient_link` | A | Manager; پذیرش | appointments, appointment_events, patients, staff_members | appointments, appointment_events |
| 22 | `treatment.history.view_today` | Query | `treatment.history.view_today` | T | Manager; پزشک, دستیار | treatment_events, treatment_clinical_versions, treatment_surfaces, treatment_tariff_snapshots, treatment_financial_snapshots, patients, staff_members, patient_referral_letters, insurers, tariff_versions, tariff_lines | none |
| 23 | `treatment.history.view_all` | Query | `treatment.history.view_all` | T | Manager; پزشک | treatment_events, treatment_clinical_versions, treatment_surfaces, treatment_tariff_snapshots, treatment_financial_snapshots, patients, staff_members, patient_referral_letters, insurers, tariff_versions, tariff_lines | none |
| 24 | `treatment.patient_history.view` | Query | `treatment.patient_history.view` | T | Manager; پزشک, دستیار | treatment_events, treatment_clinical_versions, treatment_surfaces, treatment_tariff_snapshots, treatment_financial_snapshots, patients, staff_members, patient_referral_letters, insurers, tariff_versions, tariff_lines | none |
| 25 | `treatment.create` | Mutation command | `treatment.create` | T | Manager; پذیرش, پزشک | treatment_events, treatment_clinical_versions, treatment_surfaces, treatment_tariff_snapshots, treatment_financial_snapshots, patients, staff_members, patient_referral_letters, insurers, tariff_versions, tariff_lines | treatment_events, treatment_surfaces, treatment_tariff_snapshots, treatment_financial_snapshots, insurance_claims, financial_source_events, patient_ledger_entries, patient_balance_projections, insurer_ledger_entries, insurer_receivable_projections |
| 26 | `treatment.create_with_discount` | Mutation command | `treatment.create_with_discount` | T | Manager; no preset (per-account grant only) | treatment_events, treatment_clinical_versions, treatment_surfaces, treatment_tariff_snapshots, treatment_financial_snapshots, patients, staff_members, patient_referral_letters, insurers, tariff_versions, tariff_lines | treatment_events, treatment_surfaces, treatment_tariff_snapshots, treatment_financial_snapshots, insurance_claims, financial_source_events, patient_ledger_entries, patient_balance_projections, insurer_ledger_entries, insurer_receivable_projections |
| 27 | `treatment.insurance_only.create` | Mutation command | `treatment.insurance_only.create` | T | Manager; no preset (per-account grant only) | treatment_events, treatment_clinical_versions, treatment_surfaces, treatment_tariff_snapshots, treatment_financial_snapshots, patients, staff_members, patient_referral_letters, insurers, tariff_versions, tariff_lines | treatment_events, treatment_surfaces, treatment_tariff_snapshots, treatment_financial_snapshots, insurance_claims, financial_source_events, insurer_ledger_entries, insurer_receivable_projections |
| 28 | `treatment.clinical.edit` | Mutation command | `treatment.clinical.edit` | T | Manager; پزشک | treatment_events, treatment_clinical_versions, treatment_surfaces, treatment_tariff_snapshots, treatment_financial_snapshots, patients, staff_members, patient_referral_letters, insurers, tariff_versions, tariff_lines | treatment_clinical_versions, treatment_events |
| 29 | `treatment.financial.edit` | Mutation command | `treatment.financial.edit` | T | Manager; no preset (per-account grant only) | treatment_events, treatment_clinical_versions, treatment_surfaces, treatment_tariff_snapshots, treatment_financial_snapshots, patients, staff_members, patient_referral_letters, insurers, tariff_versions, tariff_lines | treatment_financial_snapshots, financial_source_events, patient_ledger_entries, patient_balance_projections, insurer_ledger_entries, insurer_receivable_projections |
| 30 | `treatment.hidden_visibility.change` | Mutation command | `treatment.hidden_visibility.change` | T | Manager; no preset (per-account grant only) | treatment_events, treatment_clinical_versions, treatment_surfaces, treatment_tariff_snapshots, treatment_financial_snapshots, patients, staff_members, patient_referral_letters, insurers, tariff_versions, tariff_lines | treatment_events, treatment_visibility_events |
| 31 | `payment.receipts.view_patient` | Query | `payment.receipts.view_patient` | PAY | Manager; حسابدار | payment_receipts, receipt_discount_lines, receipt_allocations, patients, patient_balance_projections | none |
| 32 | `payment.register.view_today` | Query | `payment.register.view_today` | PAY | Manager; حسابدار | payment_receipts, receipt_discount_lines, receipt_allocations, patients, patient_balance_projections | none |
| 33 | `payment.history.view_all` | Query | `payment.history.view_all` | PAY | Manager; حسابدار | payment_receipts, receipt_discount_lines, receipt_allocations, patients, patient_balance_projections | none |
| 34 | `payment.receipt.create` | Mutation command | `payment.receipt.create` | PAY | Manager; no preset (per-account grant only) | payment_receipts, receipt_discount_lines, receipt_allocations, patients, patient_balance_projections | payment_receipts, receipt_discount_lines, receipt_allocations, financial_source_events, patient_ledger_entries, patient_balance_projections, business_number_counters |
| 35 | `payment.receipt.create_with_discount` | Mutation command | `payment.receipt.create_with_discount` | PAY | Manager; no preset (per-account grant only) | payment_receipts, receipt_discount_lines, receipt_allocations, patients, patient_balance_projections | payment_receipts, receipt_discount_lines, receipt_allocations, financial_source_events, patient_ledger_entries, patient_balance_projections, business_number_counters |
| 36 | `payment.zero_receipt.create` | Mutation command | `payment.zero_receipt.create` | PAY | Manager; no preset (per-account grant only) | payment_receipts, receipt_discount_lines, receipt_allocations, patients, patient_balance_projections | payment_receipts, receipt_discount_lines, receipt_allocations, financial_source_events, patient_ledger_entries, patient_balance_projections, business_number_counters |
| 37 | `payment.receipt.edit` | Mutation command | `payment.receipt.edit` | PAY | Manager; no preset (per-account grant only) | payment_receipts, receipt_discount_lines, receipt_allocations, patients, patient_balance_projections | payment_receipts |
| 38 | `payment.receipt.reverse` | Mutation command | `payment.receipt.reverse` | PAY | Manager; no preset (per-account grant only) | payment_receipts, receipt_discount_lines, receipt_allocations, patients, patient_balance_projections | financial_source_events, patient_ledger_entries, patient_balance_projections, receipt_allocations |
| 39 | `payment.employee_discount_deduction.change` | Mutation command | `payment.employee_discount_deduction.change` | PAY | Manager; no preset (per-account grant only) | payment_receipts, receipt_discount_lines, receipt_allocations, patients, patient_balance_projections | payroll_deduction_decisions, payroll_adjustments |
| 40 | `payment.receipt.print` | Print command | `payment.receipt.print` | PAY | Manager; حسابدار | payment_receipts, receipt_discount_lines, receipt_allocations, patients, patient_balance_projections | none |
| 41 | `installment.patient.view` | Query | `installment.patient.view` | INS | Manager; حسابدار | installment_plans, installment_schedule_items, installment_payment_allocations, payment_receipts, patients, installment_balance_projections, patient_balance_projections | none |
| 42 | `installment.register.view_all` | Query | `installment.register.view_all` | INS | Manager; حسابدار | installment_plans, installment_schedule_items, installment_payment_allocations, payment_receipts, patients, installment_balance_projections, patient_balance_projections | none |
| 43 | `installment.plan.create` | Mutation command | `installment.plan.create` | INS | Manager; no preset (per-account grant only) | installment_plans, installment_schedule_items, installment_payment_allocations, payment_receipts, patients, installment_balance_projections, patient_balance_projections | installment_plans, installment_schedule_items, payment_receipts, receipt_allocations, installment_payment_allocations, financial_source_events, patient_ledger_entries, patient_balance_projections, installment_balance_projections, business_number_counters |
| 44 | `installment.plan.edit` | Mutation command | `installment.plan.edit` | INS | Manager; no preset (per-account grant only) | installment_plans, installment_schedule_items, installment_payment_allocations, payment_receipts, patients, installment_balance_projections, patient_balance_projections | installment_plans, installment_schedule_items |
| 45 | `installment.plan.void` | Mutation command | `installment.plan.void` | INS | Manager; no preset (per-account grant only) | installment_plans, installment_schedule_items, installment_payment_allocations, payment_receipts, patients, installment_balance_projections, patient_balance_projections | installment_plans, financial_source_events, patient_ledger_entries, patient_balance_projections, installment_balance_projections |
| 46 | `installment.payment.record` | Mutation command | `installment.payment.record` | INS | Manager; no preset (per-account grant only) | installment_plans, installment_schedule_items, installment_payment_allocations, payment_receipts, patients, installment_balance_projections, patient_balance_projections | payment_receipts, installment_payment_allocations, installment_schedule_items, financial_source_events, patient_ledger_entries, patient_balance_projections, installment_balance_projections, business_number_counters |
| 47 | `installment.payment.reverse` | Mutation command | `installment.payment.reverse` | INS | Manager; no preset (per-account grant only) | installment_plans, installment_schedule_items, installment_payment_allocations, payment_receipts, patients, installment_balance_projections, patient_balance_projections | installment_payment_allocations, installment_schedule_items, financial_source_events, patient_ledger_entries, patient_balance_projections, installment_balance_projections |
| 48 | `insurance.directory.view` | Query | `insurance.directory.view` | IC | Manager; مسئول بیمه | insurers, insurance_contracts, insurance_contract_term_versions, tariff_versions, tariff_lines, insurance_claims, claim_batches, claim_batch_items, insurance_claim_decisions, insurance_receipts, insurance_receipt_allocations, insurer_ledger_entries, insurer_receivable_projections, patient_referral_letters, treatment_events | none |
| 49 | `insurance.contract.create` | Mutation command | `insurance.contract.create` | IC | Manager; no preset (per-account grant only) | insurers, insurance_contracts | insurance_contracts, insurance_contract_term_versions |
| 50 | `insurance.contract.edit` | Mutation command | `insurance.contract.edit` | IC | Manager; no preset (per-account grant only) | insurers, insurance_contracts, insurance_contract_term_versions | insurance_contracts, insurance_contract_term_versions |
| 51 | `insurance.contract.activate` | Mutation command | `insurance.contract.activate` | IC | Manager; no preset (per-account grant only) | insurers, insurance_contracts | insurance_contracts, insurance_contract_term_versions |
| 52 | `insurance.contract.deactivate` | Mutation command | `insurance.contract.deactivate` | IC | Manager; no preset (per-account grant only) | insurance_contracts, tariff_versions | insurance_contracts, insurance_contract_term_versions |
| 53 | `insurance.tariff.view` | Query | `insurance.tariff.view` | IC | Manager; no preset (per-account grant only) | insurers, insurance_contracts, tariff_versions, tariff_lines, user_insurer_scope_grants | none |
| 54 | `insurance.tariff_version.create` | Mutation command | `insurance.tariff_version.create` | IC | Manager; no preset (per-account grant only) | insurers, insurance_contracts | tariff_versions |
| 55 | `insurance.tariff_line.create` | Mutation command | `insurance.tariff_line.create` | IC | Manager; no preset (per-account grant only) | insurers, insurance_contracts, tariff_versions | tariff_lines |
| 56 | `insurance.tariff_line.edit` | Mutation command | `insurance.tariff_line.edit` | IC | Manager; no preset (per-account grant only) | insurers, tariff_versions, tariff_lines, treatment_events | tariff_lines |
| 57 | `insurance.tariff_version.activate` | Mutation command | `insurance.tariff_version.activate` | IC | Manager; no preset (per-account grant only) | insurers, insurance_contracts, tariff_versions, tariff_lines | tariff_versions |
| 58 | `insurance.tariff_version.deactivate` | Mutation command | `insurance.tariff_version.deactivate` | IC | Manager; no preset (per-account grant only) | tariff_versions, user_insurer_scope_grants | tariff_versions |
| 59 | `insurance.claims.view` | Query | `insurance.claims.view` | IC | Manager; مسئول بیمه | insurers, insurance_contracts, insurance_contract_term_versions, tariff_versions, tariff_lines, insurance_claims, claim_batches, claim_batch_items, insurance_claim_decisions, insurance_receipts, insurance_receipt_allocations, insurer_ledger_entries, insurer_receivable_projections, patient_referral_letters, treatment_events | none |
| 60 | `insurance.claim.batch.submit` | Mutation command | `insurance.claim.batch.submit` | IC | Manager; مسئول بیمه | insurers, insurance_contracts, insurance_contract_term_versions, tariff_versions, tariff_lines, insurance_claims, claim_batches, claim_batch_items, insurance_claim_decisions, insurance_receipts, insurance_receipt_allocations, insurer_ledger_entries, insurer_receivable_projections, patient_referral_letters, treatment_events | claim_batches, claim_batch_items, claim_submission_snapshots, insurance_claims, business_number_counters |
| 61 | `insurance.claim.review` | Mutation command | `insurance.claim.review` | IC | Manager; no preset (per-account grant only) | insurers, insurance_contracts, insurance_contract_term_versions, tariff_versions, tariff_lines, insurance_claims, claim_batches, claim_batch_items, insurance_claim_decisions, insurance_receipts, insurance_receipt_allocations, insurer_ledger_entries, insurer_receivable_projections, patient_referral_letters, treatment_events | insurance_claim_decisions, financial_source_events, insurer_ledger_entries, insurer_receivable_projections, patient_ledger_entries, patient_balance_projections |
| 62 | `insurance.claim.close` | Mutation command | `insurance.claim.close` | IC | Manager; no preset (per-account grant only) | insurers, insurance_contracts, insurance_contract_term_versions, tariff_versions, tariff_lines, insurance_claims, claim_batches, claim_batch_items, insurance_claim_decisions, insurance_receipts, insurance_receipt_allocations, insurer_ledger_entries, insurer_receivable_projections, patient_referral_letters, treatment_events | insurance_claims |
| 63 | `insurance.receipt.record` | Mutation command | `insurance.receipt.record` | IC | Manager; no preset (per-account grant only) | insurers, insurance_contracts, insurance_contract_term_versions, tariff_versions, tariff_lines, insurance_claims, claim_batches, claim_batch_items, insurance_claim_decisions, insurance_receipts, insurance_receipt_allocations, insurer_ledger_entries, insurer_receivable_projections, patient_referral_letters, treatment_events | insurance_receipts, insurance_receipt_allocations, financial_source_events, insurer_ledger_entries, insurer_receivable_projections |
| 64 | `insurance.claim.materials.update` | Mutation command | `insurance.claim.materials.update` | IC | Manager; no preset (per-account grant only) | insurers, insurance_contracts, insurance_contract_term_versions, tariff_versions, tariff_lines, insurance_claims, claim_batches, claim_batch_items, insurance_claim_decisions, insurance_receipts, insurance_receipt_allocations, insurer_ledger_entries, insurer_receivable_projections, patient_referral_letters, treatment_events | claim_evidence |
| 65 | `insurance.receipt.reconciliation.view` | Query | `insurance.receipt.reconciliation.view` | IC | Manager; no preset (per-account grant only) | insurers, insurance_contracts, insurance_contract_term_versions, tariff_versions, tariff_lines, insurance_claims, claim_batches, claim_batch_items, insurance_claim_decisions, insurance_receipts, insurance_receipt_allocations, insurer_ledger_entries, insurer_receivable_projections, patient_referral_letters, treatment_events | none |
| 66 | `accounting.summary.view` | Query | `accounting.summary.view` | FIN | Manager; حسابدار | financial_source_events, patient_ledger_entries, patient_balance_projections, insurer_ledger_entries, insurer_receivable_projections, payment_receipts, insurance_receipts, expenses, employee_payroll_payments, doctor_commission_payments | none |
| 67 | `accounting.ledger.view` | Query | `accounting.ledger.view` | FIN | Manager; حسابدار | financial_source_events, patient_ledger_entries, patient_balance_projections, insurer_ledger_entries, insurer_receivable_projections, payment_receipts, insurance_receipts, expenses, employee_payroll_payments, doctor_commission_payments | none |
| 68 | `accounting.data.export` | Export command | `accounting.data.export` | FIN | Manager; حسابدار | financial_source_events, patient_ledger_entries, patient_balance_projections, insurer_ledger_entries, insurer_receivable_projections, payment_receipts, insurance_receipts, expenses, employee_payroll_payments, doctor_commission_payments | none |
| 69 | `expense.register.view` | Query | `expense.register.view` | FIN | Manager; حسابدار | financial_source_events, patient_ledger_entries, patient_balance_projections, insurer_ledger_entries, insurer_receivable_projections, payment_receipts, insurance_receipts, expenses, employee_payroll_payments, doctor_commission_payments | none |
| 70 | `expense.create` | Mutation command | `expense.create` | FIN | Manager; حسابدار | financial_source_events, patient_ledger_entries, patient_balance_projections, insurer_ledger_entries, insurer_receivable_projections, payment_receipts, insurance_receipts, expenses, employee_payroll_payments, doctor_commission_payments | expenses, financial_source_events |
| 71 | `staff.directory.view` | Query | `staff.directory.view` | HR | Manager; no preset (per-account grant only) | staff_members, staff_compensation_terms, staff_payment_details, staff_shifts, shift_doctor_assignments, payroll_adjustments, payroll_deduction_decisions, employee_payroll_payments, doctor_commission_rate_history, doctor_commission_accruals, doctor_commission_payments, doctor_commission_payment_allocations, expenses | none |
| 72 | `staff.profile.create` | Mutation command | `staff.profile.create` | HR | Manager only (fixed, non-assignable; new staff records have no existing row scope) | staff_members, staff_compensation_terms, staff_payment_details, staff_shifts, shift_doctor_assignments, payroll_adjustments, payroll_deduction_decisions, employee_payroll_payments, doctor_commission_rate_history, doctor_commission_accruals, doctor_commission_payments, doctor_commission_payment_allocations, expenses | staff_members, staff_compensation_terms |
| 73 | `staff.profile.edit` | Mutation command | `staff.profile.edit` | HR | Manager; no preset (per-account grant only), requires explicit staff scope | staff_members, staff_compensation_terms, staff_payment_details, staff_shifts, shift_doctor_assignments, payroll_adjustments, payroll_deduction_decisions, employee_payroll_payments, doctor_commission_rate_history, doctor_commission_accruals, doctor_commission_payments, doctor_commission_payment_allocations, expenses | staff_members |
| 74 | `staff.profile.deactivate` | Mutation command | `staff.profile.deactivate` | HR | Manager; no preset (per-account grant only), requires explicit staff scope | staff_members, staff_compensation_terms, staff_payment_details, staff_shifts, shift_doctor_assignments, payroll_adjustments, payroll_deduction_decisions, employee_payroll_payments, doctor_commission_rate_history, doctor_commission_accruals, doctor_commission_payments, doctor_commission_payment_allocations, expenses | staff_members |
| 75 | `staff.compensation.view` | Query | `staff.compensation.view` | HR | Manager; no preset (per-account grant only) | staff_members, staff_compensation_terms, staff_payment_details, staff_shifts, shift_doctor_assignments, payroll_adjustments, payroll_deduction_decisions, employee_payroll_payments, doctor_commission_rate_history, doctor_commission_accruals, doctor_commission_payments, doctor_commission_payment_allocations, expenses | none |
| 76 | `staff.compensation.edit` | Mutation command | `staff.compensation.edit` | HR | Manager; no preset (per-account grant only) | staff_members, staff_compensation_terms, staff_payment_details, staff_shifts, shift_doctor_assignments, payroll_adjustments, payroll_deduction_decisions, employee_payroll_payments, doctor_commission_rate_history, doctor_commission_accruals, doctor_commission_payments, doctor_commission_payment_allocations, expenses | staff_compensation_terms |
| 77 | `shift.roster.view` | Query | `shift.roster.view` | HR | Manager; دستیار | staff_members, staff_compensation_terms, staff_payment_details, staff_shifts, shift_doctor_assignments, payroll_adjustments, payroll_deduction_decisions, employee_payroll_payments, doctor_commission_rate_history, doctor_commission_accruals, doctor_commission_payments, doctor_commission_payment_allocations, expenses | none |
| 78 | `shift.create` | Mutation command | `shift.create` | HR | Manager; no preset (per-account grant only) | staff_members, staff_compensation_terms, staff_payment_details, staff_shifts, shift_doctor_assignments, payroll_adjustments, payroll_deduction_decisions, employee_payroll_payments, doctor_commission_rate_history, doctor_commission_accruals, doctor_commission_payments, doctor_commission_payment_allocations, expenses | staff_shifts, shift_doctor_assignments |
| 79 | `shift.schedule.edit` | Mutation command | `shift.schedule.edit` | HR | Manager; no preset (per-account grant only) | staff_members, staff_compensation_terms, staff_payment_details, staff_shifts, shift_doctor_assignments, payroll_adjustments, payroll_deduction_decisions, employee_payroll_payments, doctor_commission_rate_history, doctor_commission_accruals, doctor_commission_payments, doctor_commission_payment_allocations, expenses | staff_shifts, shift_doctor_assignments |
| 80 | `shift.attendance.change` | Mutation command | `shift.attendance.change` | HR | Manager; no preset (per-account grant only) | staff_members, staff_compensation_terms, staff_payment_details, staff_shifts, shift_doctor_assignments, payroll_adjustments, payroll_deduction_decisions, employee_payroll_payments, doctor_commission_rate_history, doctor_commission_accruals, doctor_commission_payments, doctor_commission_payment_allocations, expenses | staff_shifts |
| 81 | `payroll.employee.view` | Query | `payroll.employee.view` | HR | Manager; حسابدار | staff_members, staff_compensation_terms, staff_payment_details, staff_shifts, shift_doctor_assignments, payroll_adjustments, payroll_deduction_decisions, employee_payroll_payments, doctor_commission_rate_history, doctor_commission_accruals, doctor_commission_payments, doctor_commission_payment_allocations, expenses | none |
| 82 | `payroll.adjustment.create` | Mutation command | `payroll.adjustment.create` | HR | Manager; no preset (per-account grant only) | staff_members, staff_compensation_terms, staff_payment_details, staff_shifts, shift_doctor_assignments, payroll_adjustments, payroll_deduction_decisions, employee_payroll_payments, doctor_commission_rate_history, doctor_commission_accruals, doctor_commission_payments, doctor_commission_payment_allocations, expenses | payroll_adjustments |
| 83 | `payroll.deduction.decision` | Mutation command | `payroll.deduction.decision` | HR | Manager; no preset (per-account grant only) | staff_members, staff_compensation_terms, staff_payment_details, staff_shifts, shift_doctor_assignments, payroll_adjustments, payroll_deduction_decisions, employee_payroll_payments, doctor_commission_rate_history, doctor_commission_accruals, doctor_commission_payments, doctor_commission_payment_allocations, expenses | payroll_deduction_decisions, payroll_adjustments |
| 84 | `payroll.employee_payment.record` | Mutation command | `payroll.employee_payment.record` | HR | Manager; no preset (per-account grant only) | staff_members, staff_compensation_terms, staff_payment_details, staff_shifts, shift_doctor_assignments, payroll_adjustments, payroll_deduction_decisions, employee_payroll_payments, doctor_commission_rate_history, doctor_commission_accruals, doctor_commission_payments, doctor_commission_payment_allocations, expenses | employee_payroll_payments, expenses, financial_source_events |
| 85 | `payroll.doctor_commission.view` | Query | `payroll.doctor_commission.view` | HR | Manager; حسابدار | staff_members, staff_compensation_terms, staff_payment_details, staff_shifts, shift_doctor_assignments, payroll_adjustments, payroll_deduction_decisions, employee_payroll_payments, doctor_commission_rate_history, doctor_commission_accruals, doctor_commission_payments, doctor_commission_payment_allocations, expenses | none |
| 86 | `payroll.doctor_commission.settings.edit` | Mutation command | `payroll.doctor_commission.settings.edit` | HR | Manager; no preset (per-account grant only) | staff_members, staff_compensation_terms, staff_payment_details, staff_shifts, shift_doctor_assignments, payroll_adjustments, payroll_deduction_decisions, employee_payroll_payments, doctor_commission_rate_history, doctor_commission_accruals, doctor_commission_payments, doctor_commission_payment_allocations, expenses | doctor_commission_rate_history |
| 87 | `payroll.doctor_commission_payment.record` | Mutation command | `payroll.doctor_commission_payment.record` | HR | Manager; no preset (per-account grant only) | staff_members, staff_compensation_terms, staff_payment_details, staff_shifts, shift_doctor_assignments, payroll_adjustments, payroll_deduction_decisions, employee_payroll_payments, doctor_commission_rate_history, doctor_commission_accruals, doctor_commission_payments, doctor_commission_payment_allocations, expenses | doctor_commission_payments, doctor_commission_payment_allocations, expenses, financial_source_events |
| 88 | `inventory.catalog.view` | Query | `inventory.catalog.view` | INV | Manager; no preset (per-account grant only) | inventory_items, inventory_balance_projections | none |
| 89 | `inventory.item.create` | Mutation command | `inventory.item.create` | INV | Manager; no preset (per-account grant only) | inventory_items, inventory_balance_projections | inventory_items, inventory_movements, inventory_balance_projections |
| 90 | `inventory.item.edit` | Mutation command | `inventory.item.edit` | INV | Manager; no preset (per-account grant only) | inventory_items | inventory_items |
| 91 | `inventory.item.deactivate` | Mutation command | `inventory.item.deactivate` | INV | Manager; no preset (per-account grant only) | inventory_items, inventory_balance_projections | inventory_items |
| 92 | `inventory.movement.view` | Query | `inventory.movement.view` | INV | Manager; no preset (per-account grant only) | inventory_movements, inventory_items | none |
| 93 | `inventory.stock.movement.record` | Mutation command | `inventory.stock.movement.record` | INV | Manager; no preset (per-account grant only) | inventory_items, inventory_balance_projections | inventory_movements, inventory_balance_projections |
| 94 | `inventory.catalog.export` | Export command | `inventory.catalog.export` | INV | Manager; no preset (per-account grant only) | inventory_items, inventory_balance_projections | none |
| 95 | `inventory.movement.export` | Export command | `inventory.movement.export` | INV | Manager; no preset (per-account grant only) | inventory_movements, inventory_items | none |
| 96 | `dashboard.appointment_counts.view` | Query | `dashboard.appointment_counts.view` | DASH | Manager; no preset (per-account grant only) | appointments, patients, staff_members, user_patient_scope_grants, user_doctor_scope_grants | none |
| 97 | `dashboard.treatment_counts.view` | Query | `dashboard.treatment_counts.view` | DASH | Manager; no preset (per-account grant only) | treatment_events, patients, user_patient_scope_grants, user_doctor_scope_grants | none |
| 98 | `dashboard.inventory_summary.view` | Query | `dashboard.inventory_summary.view` | DASH | Manager; no preset (per-account grant only) | inventory_items, inventory_balance_projections | none |
| 99 | `dashboard.financial_summary.view` | Query | `dashboard.financial_summary.view` | DASH | Manager; حسابدار | patient_balance_projections, insurer_receivable_projections, payment_receipts, expenses | none |
| 100 | `dashboard.patient_debt_summary.view` | Query | `dashboard.patient_debt_summary.view` | DASH | Manager; حسابدار | patient_balance_projections | none |
| 101 | `dashboard.backup_status.view` | Query | `dashboard.backup_status.view` | DASH | Manager; no preset (per-account grant only) | backup_manifests | none |
| 102 | `report.appointments.view` | Query | `report.appointments.view` | RPT | Manager; حسابدار | appointments, appointment_events | none |
| 103 | `report.expenses.view` | Query | `report.expenses.view` | RPT | Manager; حسابدار | expenses | none |
| 104 | `report.insurance_receipts.view` | Query | `report.insurance_receipts.view` | RPT | Manager; حسابدار | insurance_receipts, insurance_receipt_allocations, insurance_claims, insurer_receivable_projections | none |
| 105 | `report.debtors.view` | Query | `report.debtors.view` | RPT | Manager; حسابدار | patients, patient_balance_projections | none |
| 106 | `report.doctor_performance.view` | Query | `report.doctor_performance.view` | RPT | Manager; حسابدار | staff_members, treatment_events, treatment_financial_snapshots, doctor_commission_rate_history, doctor_commission_accruals, doctor_commission_payments | none |
| 107 | `report.period_financials.view` | Query | `report.period_financials.view` | RPT | Manager; حسابدار | payment_receipts, patient_ledger_entries, insurer_ledger_entries, insurance_receipts, expenses, employee_payroll_payments, doctor_commission_payments | none |
| 108 | `report.appointments.export` | Export command | `report.appointments.export` | RPT | Manager; حسابدار | appointments, appointment_events | none |
| 109 | `report.expenses.export` | Export command | `report.expenses.export` | RPT | Manager; حسابدار | expenses | none |
| 110 | `report.insurance_receipts.export` | Export command | `report.insurance_receipts.export` | RPT | Manager; حسابدار | insurance_receipts, insurance_receipt_allocations, insurance_claims, insurer_receivable_projections | none |
| 111 | `report.debtors.export` | Export command | `report.debtors.export` | RPT | Manager; حسابدار | patients, patient_balance_projections | none |
| 112 | `report.doctor_performance.export` | Export command | `report.doctor_performance.export` | RPT | Manager; حسابدار | staff_members, treatment_events, treatment_financial_snapshots, doctor_commission_rate_history, doctor_commission_accruals, doctor_commission_payments | none |
| 113 | `report.period_financials.export` | Export command | `report.period_financials.export` | RPT | Manager; حسابدار | payment_receipts, patient_ledger_entries, insurer_ledger_entries, insurance_receipts, expenses, employee_payroll_payments, doctor_commission_payments | none |
| 114 | `report.appointments.print` | Print command | `report.appointments.print` | RPT | Manager; no preset (per-account grant only) | appointments, appointment_events | none |
| 115 | `report.expenses.print` | Print command | `report.expenses.print` | RPT | Manager; no preset (per-account grant only) | expenses | none |
| 116 | `report.insurance_receipts.print` | Print command | `report.insurance_receipts.print` | RPT | Manager; no preset (per-account grant only) | insurance_receipts, insurance_receipt_allocations, insurance_claims, insurer_receivable_projections | none |
| 117 | `report.debtors.print` | Print command | `report.debtors.print` | RPT | Manager; no preset (per-account grant only) | patients, patient_balance_projections | none |
| 118 | `report.doctor_performance.print` | Print command | `report.doctor_performance.print` | RPT | Manager; no preset (per-account grant only) | staff_members, treatment_events, treatment_financial_snapshots, doctor_commission_rate_history, doctor_commission_accruals, doctor_commission_payments | none |
| 119 | `report.period_financials.print` | Print command | `report.period_financials.print` | RPT | Manager; no preset (per-account grant only) | payment_receipts, patient_ledger_entries, insurer_ledger_entries, insurance_receipts, expenses, employee_payroll_payments, doctor_commission_payments | none |
| 120 | `document.patient_treatment.preview` | Preview command | `document.patient_treatment.preview` | DOC | Manager; no preset (per-account grant only) | patients, treatment_events, treatment_surfaces, treatment_tariff_snapshots, treatment_financial_snapshots | none |
| 121 | `document.insurance_claim.preview` | Preview command | `document.insurance_claim.preview` | DOC | Manager; no preset (per-account grant only) | insurance_claims, claim_submission_snapshots, insurance_claim_decisions, claim_evidence | none |
| 122 | `document.appointment.preview` | Preview command | `document.appointment.preview` | DOC | Manager; no preset (per-account grant only) | appointments, patients, staff_members | none |
| 123 | `document.referral.preview` | Preview command | `document.referral.preview` | DOC | Manager; no preset (per-account grant only) | patient_referral_letters, insurers, insurance_contracts, referral_evidence | none |
| 124 | `document.installment.preview` | Preview command | `document.installment.preview` | DOC | Manager; حسابدار | installment_plans, installment_schedule_items, installment_payment_allocations, payment_receipts, patients | none |
| 125 | `document.payroll.preview` | Preview command | `document.payroll.preview` | DOC | Manager; حسابدار | staff_members, staff_compensation_terms, payroll_adjustments, employee_payroll_payments, doctor_commission_payments, doctor_commission_payment_allocations | none |
| 126 | `document.expense.preview` | Preview command | `document.expense.preview` | DOC | Manager; حسابدار | expenses | none |
| 127 | `document.patient_treatment.print` | Print command | `document.patient_treatment.print` | DOC | Manager; no preset (per-account grant only) | patients, treatment_events, treatment_surfaces, treatment_tariff_snapshots, treatment_financial_snapshots | none |
| 128 | `document.insurance_claim.print` | Print command | `document.insurance_claim.print` | DOC | Manager; no preset (per-account grant only) | insurance_claims, claim_submission_snapshots, insurance_claim_decisions, claim_evidence | none |
| 129 | `document.appointment.print` | Print command | `document.appointment.print` | DOC | Manager; no preset (per-account grant only) | appointments, patients, staff_members | none |
| 130 | `document.referral.print` | Print command | `document.referral.print` | DOC | Manager; no preset (per-account grant only) | patient_referral_letters, insurers, insurance_contracts, referral_evidence | none |
| 131 | `document.installment.print` | Print command | `document.installment.print` | DOC | Manager; حسابدار | installment_plans, installment_schedule_items, installment_payment_allocations, payment_receipts, patients | none |
| 132 | `document.payroll.print` | Print command | `document.payroll.print` | DOC | Manager; حسابدار | staff_members, staff_compensation_terms, payroll_adjustments, employee_payroll_payments, doctor_commission_payments, doctor_commission_payment_allocations | none |
| 133 | `document.expense.print` | Print command | `document.expense.print` | DOC | Manager; حسابدار | expenses | none |
| 134 | `user.directory.view` | Query | `user.directory.view` | ADM | Manager only (fixed) | user_accounts, staff_members | none |
| 135 | `user.account.create` | Mutation command | `user.account.create` | ADM | Manager only (fixed) | none (policy/system check) | user_accounts, staff_members |
| 136 | `user.account.status.change` | Mutation command | `user.account.status.change` | ADM | Manager only (fixed) | none (policy/system check) | user_accounts, user_sessions, security_guard |
| 137 | `user.permissions.view` | Query | `user.permissions.view` | ADM | Manager only (fixed) | user_accounts, user_permission_grants, permission_catalogue | none |
| 138 | `user.permissions.edit` | Mutation command | `user.permissions.edit` | ADM | Manager only (fixed) | none (policy/system check) | user_permission_grants, user_permission_grant_events, user_resource_scope_set_versions, user_patient_scope_grants, user_doctor_scope_grants, user_insurer_scope_grants, user_sessions |
| 139 | `user.role.label.change` | Mutation command | `user.role.label.change` | ADM | Manager only (fixed) | none (policy/system check) | user_accounts |
| 140 | `user.role_preset.apply` | Mutation command | `user.role_preset.apply` | ADM | Manager only (fixed) | none (policy/system check) | user_permission_grants, user_permission_grant_events, user_sessions |
| 141 | `user.password.reset` | Mutation command | `user.password.reset` | ADM | Manager only (fixed) | none (policy/system check) | user_accounts, user_sessions, account_security_events |
| 142 | `user.password.change_own` | Mutation command | `user.password.change_own` | ADM | Manager; no preset (per-account grant only) | none (policy/system check) | user_accounts, user_sessions, account_security_events |
| 143 | `audit.events.view` | Query | `audit.events.view` | ADM | Manager; no preset (per-account grant only) | audit_events | none |
| 144 | `audit.events.export` | Export command | `audit.events.export` | ADM | Manager; no preset (per-account grant only) | audit_events | none |
| 145 | `clinic.identity.edit` | Mutation command | `clinic.identity.edit` | ADM | Manager; no preset (per-account grant only) | none (policy/system check) | clinic_instance, clinic_settings, clinic_brand_assets |
| 146 | `clinic.options.add` | Mutation command | `clinic.options.add` | ADM | Manager only (fixed, non-assignable) | none (policy/system check) | configurable_options |
| 147 | `clinic.options.edit` | Mutation command | `clinic.options.edit` | ADM | Manager only (fixed, non-assignable) | none (policy/system check) | configurable_options |
| 148 | `clinic.feature_lock.view` | Query | `clinic.feature_lock.view` | ADM | Manager; مسئول فنی | feature_flags | none |
| 149 | `clinic.feature_lock.change` | Mutation command | `clinic.feature_lock.change` | ADM | Manager; مسئول فنی | none (policy/system check) | feature_flags, feature_lock_events |
| 150 | `clinic.base_data.export` | Export command | `clinic.base_data.export` | ADM | Manager; no preset (per-account grant only) | configurable_options, insurers, insurance_contracts, tariff_versions, tariff_lines | none |
| 151 | `clinic.base_data.merge_import` | Mutation command | `clinic.base_data.merge_import` | ADM | Manager; no preset (per-account grant only) | none (policy/system check) | insurers, insurance_contracts, tariff_versions, tariff_lines, configurable_options |
| 152 | `clinic.base_data.replace_import` | Mutation command | `clinic.base_data.replace_import` | ADM | Manager; no preset (per-account grant only) | none (policy/system check) | insurers, insurance_contracts, tariff_versions, tariff_lines, configurable_options |
| 153 | `backup.manual.create` | Mutation command | `backup.manual.create` | SEC | Manager; no preset (per-account grant only) | backup_manifests, clinic_instance, installation_security_metadata | backup_manifests |
| 154 | `backup.restore` | Mutation command | `backup.restore` | SEC | Manager; no preset (per-account grant only) | backup_manifests, clinic_instance, installation_security_metadata | backup_manifests, installation_security_metadata, recovery_operations |
| 155 | `clinic.transfer.export` | Export command | `clinic.transfer.export` | ADM | Manager; no preset (per-account grant only) | clinic_instance, clinic_settings, backup_manifests | none |
| 156 | `clinic.transfer.import` | Mutation command | `clinic.transfer.import` | ADM | Manager; no preset (per-account grant only) | none (policy/system check) | clinic_instance, clinic_settings, migration_source_map, migration_issues |
| 157 | `clinic.recovery.rotate` | Mutation command | `clinic.recovery.rotate` | ADM | Manager; no preset (per-account grant only) | none (policy/system check) | installation_security_metadata, recovery_operations |
| 158 | `workday.close` | Mutation command | `workday.close` | WD | Manager only (fixed, non-assignable) | work_days, appointments, treatment_events, treatment_financial_snapshots, finance_ledger_entries, insurer_settlements, expenses, inventory_movements | work_days, workday_events, workday_close_totals |
| 159 | `workday.reopen` | Mutation command | `workday.reopen` | WD | Manager only (fixed, non-assignable; mandatory reason) | work_days, workday_close_totals | work_days, workday_events |
| 160 | `payroll.doctor.commission.accrual.generate` | Mutation command | `payroll.doctor.commission.accrual.generate` | ADM | Manager; no preset (per-account grant only) | treatment_events, treatment_financial_snapshots, finance_ledger_entries, insurer_settlements, insurer_settlement_allocations, doctor_commission_rate_history | doctor_commission_accruals |
| 161 | `payroll.doctor.commission.reverse` | Mutation command | `payroll.doctor.commission.reverse` | ADM | Manager; no preset (per-account grant only) | doctor_commission_payments, doctor_commission_payment_allocations | doctor_commission_payments, doctor_commission_payment_allocations |
| 162 | `finance.insurer_payment.date.reconcile` | Mutation command | `finance.insurer_payment.date.reconcile` | ADM | Manager; no preset (per-account grant only) | insurer_settlements, insurer_settlement_date_reconciliations | insurer_settlement_date_reconciliations |

## 4. Scope code and row-level filter

| Code | Resource scope contract |
|---|---|
| CAL | Signed clinic-local Jalali calendar event lookup and controlled dataset refresh. Dataset refresh is Manager-only and integrity-checked. |
| CL | Clinic-owned service catalogue and immutable tariff versions/prices. |
| P | Selected patient / patient directory. Directory search is bounded and paginated. Full profile includes NID. Medical history, dental chart, referral and balance are separate projections. |
| A | Calendar schedule in approved Jalali date and doctor scope. Appointment operations preserve prospect snapshot and enforce doctor/patient overlap locks. |
| T | Treatment history for current Jalali day, selected patient or all explicitly authorized dates. Always apply Mode D/hidden Reception exclusion before counts, filters, pages, reports and output rendering. |
| PAY | Selected patient, current Jalali day or clinic-wide history depending on command. Receipt history does not expose the general accounting ledger unless separately authorized. |
| INS | Selected-patient plan/schedule or clinic-wide installment register; enforce partial-payment and schedule overpayment constraints. |
| IC | Selected insurer, contract, tariff version, claim or claim batch; claim worklist includes only minimum linked patient/treatment data required to submit/reconcile. |
| FIN | Financial aggregates and detailed ledger are distinct projections. Expense register, ledger and export have separate access contracts. |
| HR | Staff directory, compensation, payroll statements, shifts and individual employee writes are bounded by explicit per-account staff IDs. Doctor assignments within shifts additionally require the relevant doctor scope. Bank details/HR NID are never in the general staff projection. Period-wide payroll issuance remains Manager-only. |
| INV | Inventory catalogue or movement history; current quantity comes from a projection. Movement command locks item and validates outbound quantity. |
| DASH | One aggregate widget per permission. Unauthorized widget is unavailable/hidden, never numeric zero. Mode D rows are excluded from Reception treatment aggregates. |
| RPT | Each report type and each view/export/print action has its own operation and exact filters/columns. Export/print does not imply general screen browsing. |
| DOC | One exact document type and selected record. Preview and print are separate grants. Hidden Mode D data must not leak into Reception documents. |
| ADM | Redacted account, grant, settings, feature-lock, base-data or audit projection only. Account-security commands fixed Manager-only. |
| SEC | Backup/restore/recovery/transfer payloads. File-integrity, clinic ID, recovery bundle and Manager/device checks are independent of ordinary grants. |
| WD | One clinic-local Jalali workday. Close snapshot uses authoritative database rows; reopen requires reason and retains prior close history. |

## 5. Fixed result shapes by read family

| Query family | Allowed result fields (high level) | Explicitly excluded from this projection |
|---|---|---|
| patient.directory.search | Patient UUID, file number, first/last name, primary-doctor display, phone match fields needed by the directory, registration date and status | Medical history, dental chart, treatment notes, receipts, balances and raw attachment paths |
| patient.profile.view | Demographic/profile fields including national ID, father name, birth date, contact, address, options, registration and primary doctor | Medical history/dental chart/balance/receipts unless separately queried |
| patient.balance.view | Selected patient's signed balance, debt/credit label and source version | Receipt line history, general accounting ledger and insurer receivable |
| patient.medical_history.view | Medical summary, conditions, allergies and medications | Financial records and other patients |
| patient.dental_chart.view | Tooth/surface entries and FDI values | Other patients and financial/insurance details |
| patient.referral.view | Referral number, insurer/contract, issue/expiry, franchise/cap terms and evidence states | Claim receivables and unrelated patient/medical data |
| appointment.schedule.view | Appointment/date/time/duration/status, doctor, patient or prospect contact snapshot, follow-up fields | Patient full profile, medical history and balance |
| treatment history queries | Performed service, clinician/assistant, tooth/surfaces, Jalali date/time, notes and permitted tariff/financial summaries | Mode D and hidden treatment rows for Reception; unrelated patients outside scope |
| payment receipt queries | Receipt number/date/time, gross/discount/net/cash/card/method/tracking, patient and actor snapshots | Full patient profile, staff bank info and insurer claims |
| installment queries | Plan number/status, schedule/due/paid amounts and permitted patient identity | All patient receipts and accounting ledger unless separately authorized |
| insurance claims/reconciliation | Insurer, claim/batch number, submitted service snapshot, requested/accepted/rejected/received/outstanding, evidence state | Patient medical history/dental chart and unrelated insurer/patient rows |
| HR/payroll queries | Staff HR projection within scope, compensation terms or requested period calculations | Bank data and HR national ID unless a separately approved projection authorizes it |
| inventory queries | Item code/name/category/unit/reorder threshold/current quantity and/or movements | Patient, finance and payroll information |
| audit.events.view | Event ID, UTC instant, actor snapshot, command, target, outcome, reason and permitted bounded diffs | Raw credentials, tokens, private keys and full sensitive request bodies |

## 6. Common SQL/authorization execution pattern

1. Authenticate the signed request and device/session; fetch the active user and current permission grants from PostgreSQL.
2. Compare operation ID with its one canonical permission ID. Deny before a business read/write if the grant is absent or IDs mismatch.
3. Apply explicit per-user resource scope and non-overridable confidentiality rules (especially Mode D for Reception).
4. Execute only parameterized SQL owned by the registered Host handler. Never concatenate user input into SQL identifiers or predicates.
5. Mutation: BEGIN; acquire deterministic row locks; validate; write business rows + immutable events/ledger/projections + counters + audit + idempotency; COMMIT; then return success.
6. Repeated idempotency key: same request digest returns saved result; different digest returns CONFLICT.

## 7. Status and implementation mapping

- The 182 rows above define the complete target contract; not every operation is implemented as a Host handler yet.
- Current implementation/owner-tested scope is migrations 0001–0010 and the first patient directory/create slice. Every other table/operation remains pending executable migration, handler, SQL least-privilege grant, tests and UI integration.
- Do not create permission IDs for internal counters, audit insertion, projection refreshes, linked receipts, inventory movements or generated expenses. They are atomic side effects of the operation listed above.
- Role presets are starting grants. Manager can customize every assignable command per account; role label does not become a security ceiling.

### Commission accrual generation

`payroll.doctor.commission.accrual.generate` is a Manager-only, idempotent monthly calculation command. It creates separate free, franchise and insurance accrual rows using effective-dated doctor rates and immutable treatment financial snapshots. Free basis is gross value of full-discount treatments; franchise basis is patient share after treatment discount; insurance basis is either the full insurer receivable or actual settlement allocations according to the effective-dated `insurance_payout_basis`. For collected-only insurance, the receipt's explicit Jalali business month determines the accrual month, while the commission rate is selected using the treatment service date. Unique source versions prevent duplicate accruals on reruns.

### Commission payout cadence and reversals

Each generated accrual stores the effective cadence. Monthly/manual payouts are month-bound; quarterly payouts use the first month of a Jalali quarter as the payment period and cannot be recorded until the next quarter begins. A payout batch cannot mix cadence types. The Manager-only `payroll.doctor.commission.reverse` command appends a reasoned reversal payment and links each reversed amount to its original allocation. Partial reversals are allowed; cumulative reversals cannot exceed the original allocation. The original payment/accrual history remains immutable.

### Insurer settlement date reconciliation

`finance.insurer_payment.date.reconcile` is Manager-only. It appends a reasoned date event for a settlement; later corrections append another event rather than mutating history. Commission accrual generation uses the latest event's Jalali business month, falling back to the original settlement date only when no reconciliation exists.

### Permission-set locking and Manager-controlled grant edits

Ordinary-account commands hold a shared transaction advisory lock for the actor's permission set until commit/rollback. Read-only queries acquire the matching shared session-level lock before opening the repeatable-read snapshot, revalidate the session inside that transaction, and release the lock in a finally path. A connection whose session lock cannot be released is destroyed rather than returned to the pool.

The Manager-only `user.permissions.edit` command locks the target account row and then the matching exclusive transaction advisory lock before checking the grant-set version or changing rows. Grant changes are explicit add/remove diffs, require the version read from `user.permissions.view`, reject stale versions and non-assignable catalogue entries, and require a reason. Database triggers independently validate assignability, ordinary-account targets and the active-Manager issuer snapshot. Runtime receives insert/delete but not update rights on grant rows.

The Manager-only `user.permissions.view` query returns the canonical permission catalogue in bounded pages, including assignability, current grant state, grant actor/time and monotonic grant-set version. Role labels/presets do not override exact grants and are not security ceilings.

Focused unit tests are authored. PostgreSQL lock interleavings and the complete 182-operation allow/deny matrix remain open.
Audit implementation detail: the permission-edit handler returns a private typed command-output envelope containing the public result and bounded audit metadata. The common command transaction writes exactly one audit event with the reason, before/after grant-set versions and exact granted/revoked IDs; audit metadata is not returned to the Renderer or stored in the idempotency response snapshot. Grant rows are immutable: only append/revoke operations are permitted, and the Runtime role has no UPDATE privilege.

### User account lifecycle

The Manager-only \`user.account.create\` command creates only ordinary accounts, requires one active staff member and stores a scrypt password hash. A staff member can be linked to at most one login account. New accounts receive no permissions automatically; the Manager must grant each assignable operation explicitly through the versioned permission editor. The database requires an active staff link for ordinary accounts, prevents changing that link after creation, and prevents deactivating a staff member while their linked account remains active.

The Manager-only \`user.account.status.change\` command refuses Manager targets, increments \`auth_version\`, and revokes all active sessions whenever an ordinary account is activated/deactivated. Reactivation is allowed only while the linked staff record is active. \`user.role.label.change\` changes descriptive text only; a label such as “مسئول فنی” never grants permissions or bypasses the exact operation grant. Password reset, own-password change and role-preset application are still open.


### Password lifecycle

The Manager-only \`user.password.reset\` command can reset only an ordinary account, requires a reason, increments \`auth_version\`, and revokes every active session of the target. The assignable \`user.password.change_own\` command verifies the current scrypt hash, rejects reuse of the current password, increments \`auth_version\`, advances the current verified session's version snapshot, and revokes every other session. Passwords and hashes are never included in audit metadata or command results. Runtime column grants are limited to password hash/version fields and the session snapshot field needed by these flows.

Role presets remain deliberately unimplemented: the legacy \`roleTemplates\` still contain legacy UI permission IDs (for example \`access_patients_page\`) rather than the canonical Host catalogue IDs (for example \`patient.profile.create\`). Applying them without an explicit reviewed mapping could silently grant the wrong permissions. Keep every new account unprivileged until a complete, reviewed mapping and before/after diff UI exist.


### Reviewed role presets

The Host exposes six conservative ordinary-account presets: receptionist, doctor, assistant, insurance manager, accountant and technical administrator. Manager and internal software-support presets are deliberately excluded. Preset application is Manager-only, uses the canonical operation IDs (never the legacy UI permission names), requires an expected grant-set version and a reason. The `preview` mode returns the exact before/after diff without changing grants; a separate `replace` or `add` request applies it under the same exclusive permission-set lock as manual grant editing. \`replace\` mode makes the grant set exactly match the reviewed preset; \`add\` mode adds the preset without removing existing grants. Every target permission is checked against the live catalogue and must be assignable. The response and audit record enumerate all additions and removals.


## 2026-11-28 — Explicit per-account resource-scope implementation increment

- Migration `0057_user_resource_scopes.sql` adds foreign-key-backed patient, doctor-staff and insurer scope grant tables plus an independent monotonic scope-set version per account.
- The Manager-only `user.permissions.edit` command now supports version-checked grant/revoke operations for these three resource types in the same transaction as permission edits. Every scope row records the active Manager issuer and reason; database triggers independently reject Manager targets, non-Manager issuers and in-place updates.
- `user.permissions.view` returns a bounded resource-scope summary in response metadata (up to 200 IDs per resource type with truncation flags) and the independent scope version.
- Empty ordinary-account scope sets deny patient/doctor/insurer records. Patient access is the union of an explicit patient assignment and a patient whose primary doctor is explicitly assigned to that account. No implicit clinic-wide ordinary-user scope is created.
- Row-level scope restrictions are wired into patient directory, full profile, medical history, dental chart, treatment patient history, appointment schedule, patient finance, patient insurance referrals, insurer directory and insurer receivables queries. Appointment and directory SQL apply the scope predicate to each returned row rather than trusting client-supplied filter values.
- The six role presets still assign operations only; they do not silently create resource scopes. Manager must explicitly assign resource scope after reviewing each account.
- **Validation:** unit tests were authored/updated; no unit tests, source checks, migrations or PostgreSQL integration were executed in this increment. R-07's broader workflow defaults and the Manager UI remain open. Item 55 remains IN PROGRESS.

- Initial write-side guards are also present in patient profile edit (including primary-doctor reassignment), medical-history and dental-chart edits, treatment creation/clinical edits, appointment create/edit/cancel/archive/link, treatment posting and patient/insurer payments, and insurer contract/tariff/referral changes. These are handler-level checks inside the authorized Host transaction; the 182-operation scope audit remains incomplete.


## 8. Additional Host operations implemented after the initial 162-row model

| # | Host operation ID | Kind | Permission required | Scope | Default role presets | Read tables / projection source | Write tables |
|---:|---|---|---|---|---|---|---|
| 163 | `calendar.events.view` | Query | `calendar.events.view` | CAL | Manager; no preset (per-account grant only) | calendar_dataset_versions, calendar_events | none |
| 164 | `calendar.dataset.refresh` | Mutation command | `calendar.dataset.refresh` | CAL | Manager only (fixed, non-assignable) | calendar_dataset_versions, calendar_events | calendar_dataset_versions, calendar_events |
| 165 | `clinic_service.directory.view` | Query | `clinic_service.directory.view` | CL | Manager; no preset (per-account grant only) | clinic_services, clinic_service_tariff_versions, clinic_service_tariff_prices, clinic_service_tariff_events | none |
| 166 | `clinic_service.create` | Mutation command | `clinic_service.create` | CL | Manager; no preset (per-account grant only) | clinic_services | clinic_services |
| 167 | `clinic_service.update` | Mutation command | `clinic_service.update` | CL | Manager; no preset (per-account grant only) | clinic_services | clinic_services |
| 168 | `clinic_service.tariff_version.create` | Mutation command | `clinic_service.tariff_version.create` | CL | Manager; no preset (per-account grant only) | clinic_services, clinic_service_tariff_versions | clinic_service_tariff_versions |
| 169 | `clinic_service.tariff_price.create` | Mutation command | `clinic_service.tariff_price.create` | CL | Manager; no preset (per-account grant only) | clinic_service_tariff_versions, clinic_service_tariff_prices | clinic_service_tariff_prices |
| 170 | `clinic_service.tariff_version.activate` | Mutation command | `clinic_service.tariff_version.activate` | CL | Manager; no preset (per-account grant only) | clinic_service_tariff_versions, clinic_service_tariff_prices | clinic_service_tariff_versions, clinic_service_tariff_events |
| 171 | `finance.patient_ledger.view` | Query | `finance.patient_ledger.view` | FIN | Manager; no preset (per-account grant only) | patients, finance_ledger_entries, finance_payment_allocations | none |
| 172 | `finance.insurer_receivables.view` | Query | `finance.insurer_receivables.view` | FIN | Manager; no preset (per-account grant only) | insurers, treatment_events, finance_ledger_entries, insurer_settlements, insurer_settlement_allocations | none |
| 173 | `finance.treatment.post` | Mutation command | `finance.treatment.post` | FIN | Manager; no preset (per-account grant only) | treatment_events, patients, treatment_financial_snapshots, finance_ledger_entries, finance_payment_allocations | treatment_financial_snapshots, finance_ledger_entries, finance_payment_allocations |
| 174 | `finance.patient_payment.record` | Mutation command | `finance.patient_payment.record` | FIN | Manager; no preset (per-account grant only) | patients, finance_ledger_entries, finance_payment_allocations | finance_ledger_entries, finance_payment_allocations |
| 175 | `finance.insurer_payment.record` | Mutation command | `finance.insurer_payment.record` | FIN | Manager; no preset (per-account grant only) | insurers, finance_ledger_entries, insurer_settlements, insurer_settlement_allocations | insurer_settlements, insurer_settlement_allocations |
| 176 | `insurance.insurer.create` | Mutation command | `insurance.insurer.create` | IC | Manager; no preset (per-account grant only) | insurers | insurers |
| 177 | `payroll.period.create` | Mutation command | `payroll.period.create` | HR | Manager only (fixed, non-assignable; clinic-wide payroll operation) | payroll_periods | payroll_periods |
| 178 | `payroll.period.manage` | Mutation command | `payroll.period.manage` | HR | Manager only (fixed, non-assignable; clinic-wide payroll operation) | payroll_periods, staff_members, staff_compensation_terms, staff_shifts, shift_doctor_assignments, payroll_adjustments | payroll_statements, payroll_periods |
| 179 | `appointment.schedule_policy.update` | Mutation command | `appointment.schedule_policy.update` | A | Manager only (fixed) | appointment_schedule_policy, appointment_weekly_schedule, appointment_weekly_hours, appointment_schedule_exceptions, appointment_schedule_exception_hours | none |
| 180 | `workday.date.view` | Query | `workday.date.view` | WD | Manager only (fixed, non-assignable; aggregate date preview and last close snapshot, no row-level ledger browsing) | clinic_instance, work_days, workday_events, workday_close_totals, appointments, treatment_events, treatment_financial_snapshots, finance_ledger_entries, insurer_settlements, insurer_settlement_date_reconciliations, expenses, inventory_movements | none |
| 181 | `expense.reverse` | Mutation command | `expense.reverse` | FIN | Manager only (fixed, non-assignable; reasoned expense reversal) | expenses | expense_reversals |
| 182 | `patient.form_options.view` | Query | `patient.form_options.view` | ADM | Manager; پذیرش, پزشک, دستیار | patient_profile_options (active choices only) | none |


## 9. Legacy permission alias retirement

Migration `0058_retire_legacy_permission_aliases.sql` marks old permission names non-assignable while retaining their catalogue rows and existing grant history for Manager review. The retired aliases include the old referral-query ID, dotted doctor-report and doctor-commission IDs, monolithic staff-directory command, and pre-canonical payroll command names. Current Host registries expose only the canonical IDs listed in rows 1–182. This prevents a stale alias from being re-granted after a screen/command moved to its exact canonical permission.

- HR write safety: `staff.profile.create`, `staff.profile.edit` and `staff.profile.deactivate` are temporarily fixed Manager-only (non-assignable by migration 0059). The generic staff directory projection remains separately grantable. These write permissions can be reopened only after per-staff scope grants and Manager assignment/review UI exist.


## 10. Resource-scope constraints on assignable finance/commission operations

- `payroll.doctor_commission.settings.edit`, `payroll.doctor_commission_payment.record`, `payroll.doctor.commission.reverse` and `payroll.doctor.commission.accrual.generate` remain individually assignable. An ordinary account must also hold an explicit doctor-staff scope for each affected doctor; accrual generation filters every candidate source to the actor's assigned doctor IDs. Manager is the only clinic-wide bypass.
- `finance.insurer_payment.date.reconcile` remains individually assignable, but an ordinary account must also hold an explicit scope for the settlement's insurer. The reconciliation handler loads the settlement's insurer inside the authorized transaction and denies an out-of-scope reconciliation.
- `finance.insurer_payment.record` follows the same insurer-scope rule; patient finance commands follow patient scope. These are independent scope types and do not imply one another.
- Because command authorization acquires the account's shared permission/scope-set transaction lock before operation execution, a Manager's concurrent scope revocation waits for these operations to finish; the operation cannot proceed using a stale unlocked grant snapshot.


## 11. Per-account staff resource scopes

Migration `0060_user_staff_resource_scopes.sql` adds immutable FK-backed `user_staff_scope_grants` rows to the shared resource-scope version/locking system. Manager scope assignment uses `user.permissions.edit` with `grantStaffIds` / `revokeStaffIds`, the same expected scope-set version and reasoned audit as patient, doctor and insurer scopes. The permission-view response includes bounded staff IDs and a truncation flag.

- `staff.directory.view` returns only explicitly scoped staff rows for ordinary users; Manager retains the clinic-wide projection.
- `staff.compensation.view` exposes effective-dated compensation history only for scoped staff IDs.
- `shift.roster.view` exposes approved shift/attendance and assigned-doctor snapshots only for scoped staff IDs; Jalali date ranges are bounded to at most 367 inclusive days.
- `payroll.employee.view` filters every statement row to scoped staff; the Manager remains the only clinic-wide view.
- `staff.compensation.edit`, `payroll.adjustment.create`, `payroll.employee_payment.record`, `shift.create` and `shift.attendance.change` are separately assignable, but each command verifies the exact staff row inside the authorized transaction.
- Shift assignments also require doctor scope for every doctor ID supplied by an ordinary account.
- Doctor-performance report summary and detail SQL both filter to the account's assigned doctors.
- `staff.profile.edit` and `staff.profile.deactivate` became assignable only after the per-staff scope guard was implemented (migration `0061_enable_scoped_staff_profile_writes.sql`). `staff.profile.create` remains fixed Manager-only because a new employee has no existing resource-scope row to authorize against.
- No permission or scope row is auto-created by role presets. Manager must explicitly assign each staff/doctor scope; empty scope sets fail closed.

- Payroll period creation and period-wide issuance are fixed Manager-only operations (migration `0062_payroll_period_operations_manager_only.sql`). Issuance snapshots every active employee and is therefore intentionally not delegable through a per-staff scope.


## Inventory implementation boundary (Host PostgreSQL POC)

Migration `0063_inventory_ledger_and_balance_projection.sql` adds `inventory_items`, immutable `inventory_movements` and rebuildable `inventory_balance_projections`. Migration `0069_inventory_projection_guard.sql` makes PostgreSQL derive the balance and movement version from the append-only ledger. Current quantity exists only in the projection, never as an editable item field; Runtime can create a zero-valued projection row but cannot directly seed or update its quantity.

- Initial stock during item creation creates a formal `opening` movement atomically.
- Ordinary stock movement exposes inbound/outbound only. A database correction guard rejects non-Manager actors, but no correction/reversal command is exposed until its approval policy is confirmed.
- A database trigger serializes concurrent movements with a lock compatible with the inventory item's foreign-key check, rejects duplicate opening movements, negative results and numeric overflow, and prevents inactive-item movements.
- Item deactivation requires zero projected quantity; it does not delete the ledger.
- Export operations return bounded (5,000-row maximum) allowlisted payloads under their own permissions; UI file generation remains pending.
- Positive opening movements and dated stock movements now use the authoritative clinic-local workday guard from migration `0067_workday_lifecycle.sql`; writes to a closed day fail closed. Zero-opening catalogue creation does not take a workday write lock.
- Unit and PostgreSQL regression coverage now includes opening/inbound/outbound, negative-stock rejection, duplicate opening, direct projection-write denial and concurrent outbound contention. These tests are authored but **not yet executed**; projection rebuild/reconciliation, UI file generation and owner acceptance remain open.


## Dashboard aggregate authorization boundaries

- `dashboard.appointment_counts.view` applies doctor-scope OR patient-scope predicates in SQL before status/prospect/patient aggregates. A supplied doctor filter requires that exact doctor scope.
- `dashboard.treatment_counts.view` applies row scope before aggregation. Until the ordinary-user Mode D visibility policy is explicitly resolved and enforced consistently across all clinical routes, all non-Manager aggregates exclude Mode D and `hidden_from_reception` rows. Manager aggregates may include them.
- `dashboard.inventory_summary.view` returns only aggregate item counts (active, inactive, low stock, out of stock) from the item and balance projection; it does not expose item identities or movement history.


## Insurance contract and tariff command implementation boundary

Migration `0064_insurance_contract_and_tariff_edit_privileges.sql` adds exact runtime update grants, makes contract-term snapshot rows append-only, and installs a database-side guard on tariff-line UPDATE:

- `insurance.contract.create` stores the initial contract terms as version 1 in `insurance_contract_term_versions`.
- `insurance.contract.edit` requires the current `updated_at_utc` token and a reason, then appends a new full terms snapshot. Stale edits fail with a conflict rather than overwriting a newer change.
- Contract activate/deactivate are separate operations and append status snapshots. Contract deactivation is blocked until active tariff versions linked to that contract are deactivated; a contract cannot be activated under an inactive insurer.
- `insurance.tariff.view` is a separate insurer-scoped Query. `insurance.directory.view` now returns insurer/contract directory fields only and no tariff prices or shares.
- `insurance.tariff_line.edit` locks its parent version, permits only draft versions and rejects any line already used by a treatment. PostgreSQL enforces the same invariant in a BEFORE UPDATE trigger.
- Tariff line create/edit locks the parent version; tariff-version activation locks the draft version and requires an active insurer/contract. Version deactivation is a separate scoped command.
- Historical treatment snapshots are not recalculated by editing tariff catalogue rows. Used tariff lines are immutable through the Host command and database trigger.
- Claims, batch submission, claim review, claim evidence and insurer receipt allocation are not implemented in this increment.


## Manager-controlled appointment workday policy

- `appointment.schedule_policy.update` is a fixed Manager-only command and is not assignable to ordinary accounts.
- The weekly policy explicitly defines all seven weekday indexes (PostgreSQL DOW: Sunday 0 through Saturday 6) with open/closed state and up to four non-overlapping local-time intervals for each open day.
- A dated exception explicitly overrides the weekly policy for one Jalali/Gregorian paired date: `closed` blocks the full day; `open` supplies its own intervals. Both changes and removal require a reason and are audited in the same Host transaction.
- Booking and rescheduling acquire a shared transaction lock on the clinic schedule policy before reading it; a policy update takes the matching exclusive transaction lock. This prevents a booking from being validated against a stale policy while it changes.
- Until all seven weekdays are configured, active appointment creation/rescheduling fails closed. Official calendar holidays remain informational warnings and never silently define clinic closure.


## Authoritative workday lifecycle implementation boundary

Migration `0067_workday_lifecycle.sql` implements the existing fixed Manager-only `workday.close` and `workday.reopen` operation IDs. Closing uses database-derived totals from appointments, performed treatments and their financial snapshots, patient payment entries by clinic-local creation date, insurer receipts by their explicit Jalali business date, expenses and inventory movements. The API accepts no client-supplied totals.

The Host creates a date row idempotently when a new clinic-local Jalali day is first used. Daily operational writes use a shared row lock; close/reopen use an exclusive row lock. The guarded daily mutations are treatment creation, financial posting, patient payment, insurer remittance, expense creation and inbound/outbound stock movement. Appointment management, catalogue metadata, payroll and retrospective settlement-date corrections are not globally blocked by this policy. Close snapshots and state events cannot be updated/deleted by Runtime.
