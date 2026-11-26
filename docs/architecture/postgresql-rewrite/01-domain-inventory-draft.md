# PostgreSQL Rewrite — Domain Inventory & Relational Mapping (Draft)

Status: **Draft for source reconciliation; not an approved final ERD**
Source: `feature/treatment-picker-per-user-permissions-currentbase-20261125`
Source commit: `6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50`

This document maps the current TypeScript domain and SQLite collection registry into relational subject areas. Names below are conceptual. Final table names, cardinalities, deletion rules, and financial semantics must be verified against all write validators and calculation paths before migrations are authored.

## A. Identity, access, clinic configuration

| Current source | Relational target candidate | Notes to verify |
|---|---|---|
| `User` | `user_accounts` | Password hash, active state, must-change-password, login timestamps; never store plaintext |
| `User.role`, permission registry | `roles`, `permissions`, `role_permissions`, `user_permission_grants` | Preserve custom per-user grants and schema-version migration |
| `Staff` | `staff_members` | User account may link to staff, but staff identity must exist independently |
| `ClinicIdentity` | `clinic_settings` / `clinic_profile` | Stable clinic instance ID; branding/logo separate from operational settings |
| `ConfigurableOption` | `configurable_options` | Unique active label per category where business rules allow |
| `FeatureFlag` | `feature_flags`, `feature_lock_events` | Technical-manager locks and reason/history |
| `WorkDay` | `work_days`, `workday_close_snapshots` | One row per clinic-local business date; close/reopen actor and reason |
| `AuditLog` | `audit_events` | Append-only, UTC timestamp, actor, target, outcome, reason, financial before/after metadata |

## B. Patient and clinical records

| Current source | Relational target candidate | Notes to verify |
|---|---|---|
| `Patient` | `patients` | Stable UUID; unique file number; national ID normalization/uniqueness; doctor FK |
| Patient clinical fields | `patient_medical_profiles` or patient columns | Allergies, chronic diseases, medications, notes, and visibility permissions |
| `Patient.dentalChart` / `ToothSurfaceSelection` | `patient_tooth_surfaces` | Unique patient + tooth + surface; canonical FDI numbering |
| `PatientReferralLetter` | `patient_referral_letters` | Patient/insurer FK, unique letter number scope, cap/franchise snapshot, material checklist |
| `Appointment` | `appointments` | Patient nullable for non-file appointments; doctor FK; date/time/duration; status; soft delete/cancel metadata |
| `TreatmentRecord` | `treatments` / `treatment_service_lines` | Must distinguish performed service from insurance billing-only line; link patient, doctor, assistant, tariff snapshot, referral |
| Treatment notes/flags | treatment columns + `treatment_audit_events` | Hidden-from-reception and insurance-only are server-side access flags, not UI-only |
| `InsuranceClaim` | `insurance_claims`, `insurance_claim_lines`, `claim_batches` | Status/decision/accepted/rejected amounts, submission batch, photos, closure |
| `InsuranceReceiptRecord` | `insurance_receipts` | Claim/treatment/insurer relationships; amount, date, method, tracking |

## C. Tariffs and insurance contracts

| Current source | Relational target candidate | Notes to verify |
|---|---|---|
| `InsuranceCompany` | `insurers` | Company identity should not be conflated with a contract version |
| Current insurer contract fields | `insurance_contracts` | Contract number, validity, cap, active state, insurer FK |
| `TariffItem` | `tariff_versions`, `tariff_items` | Versioned tariff; service code; effective date; free/contract/insurance/patient shares |
| Treatment tariff snapshot | `treatment_tariff_snapshots` or immutable copied tariff fields | Historical treatment price must not change when a tariff is edited/deactivated |

## D. Payments, debt, discounts and installments

| Current source | Relational target candidate | Notes to verify |
|---|---|---|
| `PaymentRecord` | `payment_receipts` | Receipt number, gross/discount/net, cash/card, payment channel, actor, date/time |
| Payment receipt allocation | `payment_allocations` | Explicitly allocate receipt to patient debt, treatment, installment, or downpayment; verify current rules |
| Discount fields | `discounts` or receipt discount columns + audit | Discount category, reason, authority, doctor/employee attribution, payroll deduction |
| `InstallmentPlan` | `installment_plans` | Patient FK, plan number, total/downpayment/status/actor |
| `InstallmentItem` | `installments` | Plan FK, sequence, due date, principal, paid/remaining status |
| Installment payment | `installment_payment_allocations` | Link payment receipt to exact installment; partial payment and downpayment rules |
| Patient `balance`, `installmentBalance` | Derived financial projection/summary | Do not treat duplicated mutable numbers as the ledger. Define authoritative postings and reconciliation before implementation |

**Financial schema cannot be finalized from interfaces alone.** Must trace every mutation in `storage-authorization.cjs`, `storage-write-handler.cjs`, and financial calculation utilities. Preserve all historical rules and audit amounts before changing the ledger model.

## E. Staff, payroll and clinic operations

| Current source | Relational target candidate | Notes to verify |
|---|---|---|
| `StaffShift` | `staff_shifts`, `shift_doctor_assignments` | One assistant may cover multiple doctors; shift units must preserve current payroll semantics |
| `StaffPayrollAdjustment` | `staff_payroll_adjustments` | Additions/deductions, source receipt, salary deduction flag |
| `StaffPayrollPayment` | `staff_payroll_payments` | Period, amount, payment method, actor |
| `StaffAdvance` | `staff_advances` | Verify whether currently persisted in staff payload or separate collection |
| `DoctorCommissionRateHistory` | `doctor_commission_rate_history` | Effective dates, free/franchise/insurance rates, basis, cadence |
| `DoctorCommissionPayment` | `doctor_commission_payments` | Doctor, period, amount, paid by |
| `DoctorPayrollPayment` | `doctor_payroll_payments`, `doctor_payroll_allocations` | Separate bucket allocations (free/franchise/insurance) |
| `ExpenseRecord` | `expenses` | Date, category, amount, method, description, creator |

## F. Inventory

| Current source | Relational target candidate | Notes to verify |
|---|---|---|
| `InventoryItem` | `inventory_items` | Name/category/unit/threshold/active |
| `InventoryTransaction` | `inventory_transactions` | Append-only in/out movement, quantity, actor, reason |
| Current stock quantity | derived balance or transaction-backed stock summary | Ensure transaction and stock update commit atomically; reconciliation required |

## G. Query and API boundary inventory

Current preload/Main expose both generic collection operations and specialized queries. The new API must remove generic `getItem(collection)` / `setMany(collection snapshot)` as business APIs.

Required query families include:
- patient directory search, patient detail, patient creation metadata, and patient-specific history;
- appointment range/calendar queries and counts;
- clinic latest treatments/payments with role-specific hard limits;
- patient treatments/payments/installments;
- treatment overview and claim-treatment lookup;
- insurance referrals, claims, claim accounting, claim receipts;
- tariff catalog/version/history checks;
- accounting summaries, expenses, debtor reports, and date-range reports;
- payroll and doctor commission summaries;
- inventory items and cursor-paginated transactions;
- audit query;
- workday open/close/reopen and daily summary;
- backup, restore, transfer, recovery, user/permission management, and clinic setup.

Each query/command requires an explicit request/response schema, permission, validation, transaction boundary, and audit policy. No UI-hidden control is a security boundary.

## H. Verification checklist before schema approval

- [ ] Reconcile every interface field against actual read/write paths.
- [ ] Locate every nested array and determine whether it is an entity, value object, or immutable snapshot.
- [ ] Determine all foreign-key relationships and orphan/legacy cases.
- [ ] Trace receipt numbering, plan numbering, patient file numbering, and concurrency behavior.
- [ ] Trace all balance calculations, discounts, insurance decisions, write-offs, credits, and installment transfers.
- [ ] Confirm physical delete vs soft delete vs immutable history for every entity.
- [ ] Confirm exact permission rules for each query and mutation.
- [ ] Produce field-by-field legacy-to-target migration map and reconciliation SQL.
- [ ] Freeze ERD only after review; then create versioned PostgreSQL migrations.

