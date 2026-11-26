# 29 — Relational Field Dictionary and Legacy Type Mapping v0.1

## Status and evidence

This is a first relational field dictionary derived from src/types/index.ts and electron/sqlite-store.cjs on the audited application commit 6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50. It supplements documents 26 and 28; it is not yet a frozen ERD or executable DDL.

Evidence:
- src/types/index.ts contains the legacy entity interfaces mapped below.
- electron/sqlite-store.cjs has 20 principal collection tables and a separate patient_referrals table at schema v18; current schema version is 26.
- Most collection records are still stored as JSON payloads with a few duplicated searchable columns.
- Owner decisions D-001 through D-016 remain controlling. This document does not change them.

## 1. Relational mapping principles

1. Each independently created, updated, listed, referenced, audited or financially meaningful entity becomes a first-class relational row.
2. Arrays of child business entities become child tables and foreign keys, not JSON arrays embedded in the parent.
3. Actor fields store user IDs, not display names. Display names are joined from the account/staff identity or retained as immutable snapshots only when a legal/business document needs its original text.
4. Patient file number, receipt number and installment-plan number are business identifiers, not foreign keys. Relationships use UUID primary keys.
5. Amounts are integer Rial. Percentages and rates use exact numeric precision, never binary floating point.
6. Current balances, quantities, calculated status and latest-date fields are projections or derived values. They cannot become a second independently editable source of truth.
7. Use foreign keys and explicit status/archive/correction events. Never cascade-delete clinical, financial, claim, payroll, inventory or audit history.
8. JSONB is not a substitute for relational tables. It may be used for bounded audit before/after snapshots, versioned external payloads or non-queryable ancillary metadata.
9. The source entity ID is retained where valid. Nested records receive their own stable UUID and a migration mapping keyed by source collection, parent ID and nested path.
10. Do not add a target table just because an unused TypeScript interface exists. A record type must have an actual storage/UI/command call site.

## 2. Account, staff and permission data

### 2.1 User account

Source: User interface, src/types/index.ts:13–32.

| Legacy field | Target representation | Rule |
|---|---|---|
| id | user_accounts.id UUID | Preserve valid existing ID. |
| username | user_accounts.username | Unique under normalized/case-insensitive policy. |
| fullName | Display projection or account display field | Canonical name belongs to staff_members when linked; keep account override only if workflow requires it. |
| role | user_accounts.role_label | Display/template label only; never dynamically grants permissions. |
| roleTitle | user_accounts.role_title | User-facing label, not a security boundary. |
| permissions[] | user_permission_grants rows | One grant row per stable permission ID; no JSON array and no runtime role union. |
| isActive | user_accounts.status | Inactive account cannot authenticate; revoke sessions on deactivation. |
| lastLoginJalali | last_login_at_utc TIMESTAMPTZ | Store actual instant; derive clinic-local Jalali display. |
| passwordHash | user_accounts.password_hash | Required secure password hash; never plaintext or renderer-visible. |
| mustChangePassword | user_accounts.must_change_password | Security state. |
| staffId | user_accounts.staff_id FK nullable | Restrict deletion of linked staff; validate active staff and account-position policy. |
| permissionSchemaVersion | permission migration metadata | Schema version belongs to the permission migration/catalogue, not an independently editable user field. |
| toothNumberDisplay | user_preferences | Self-service display setting, not a clinical permission. |

Related tables:
- permission_catalogue: stable permission ID, localized unique label, description, category, assignability and fixed/system classification.
- user_permission_grants: user_id, permission_id, granted_by, granted_at, revoked_by, revoked_at, grant state and audit link.
- role_templates and role_template_permissions: versioned presets, used only by explicit preview/apply.
- user_sessions and client_devices: Host-issued sessions, device trust, expiry/revocation.
- user_resource_scopes: only after R-07 is decided; explicit inspectable data scopes separate from role name.

### 2.2 Staff identity and compensation

Source: Staff, StaffPayrollAdjustment, StaffPayrollPayment and DoctorCommissionRateHistory; src/types/index.ts:339–403.

| Legacy fields | Target table/columns | Normalization |
|---|---|---|
| Staff.id, fullName, nationalId, phone, status, startDateJalali, notes | staff_members | Employee identity/employment status; normalize national ID and preserve staff HR privacy rules. |
| Staff.role | staff_members.position_code | Job/clinic position, not the account's grant set. |
| Staff.bankInfo | staff_payment_details | Restrict access; never expose in general staff directory projection. |
| Staff.payModel, baseRate, overtimeRate | staff_compensation_terms | Effective-dated compensation terms. Store exact Rial amount/rate and pay unit (monthly/shift/hour/etc.). Initial terms are part of staff.profile.create; later changes are staff.compensation.edit. |
| doctorCommissionRate (legacy) | legacy_doctor_commission_terms | Preserve legacy historical semantics; do not silently convert to the newer bucket model. |
| doctorCommissionRates, insuranceCommissionBasis, doctorCommissionSchedules | doctor_commission_rate_history | Effective-dated rate row with free/franchise/insurance rates, receipts/services basis and separate monthly/quarterly cadence per bucket. |
| doctorCommissionRateHistory[] | doctor_commission_rate_history child rows | One row per effective-from date; no embedded JSON list. |
| payrollAdjustments[] | payroll_adjustments | Each adjustment is an append-only row with direction, amount, date, reason, category, creator and optional source payment. |
| payrollPayments[] | employee_payroll_payments | Each salary payment is a separate immutable row linked to period and actor. |
| sourcePaymentId | payroll_adjustments.source_payment_id FK | Optional link to employee receipt/discount event that generated the payroll adjustment. |
| StaffShift | staff_shifts | One shift row with assistant, date/time, presence, overtime, creator and notes. |
| doctorIds[] / doctorNames[] | shift_doctor_assignments | One child row per covered doctor; preserve original assignment order only if UI requires it. |
| shiftUnits | Derived count of shift_doctor_assignments | Do not let clients set a second authoritative count. Two assigned doctors = two pay units per owner requirement. |
| StaffAdvance interface | No target table until use is verified | This type is not in the audited SQLite collection registry and no current command/collection use was established. Do not create a staff_advances table or migrate imaginary rows. If an actual stored collection is discovered, add it through a source-traced revision. |

Staff role label, account role label and effective grants are separate concepts. A staff row can exist without a login account. Creating the login is a separate Manager-only command unless the owner explicitly chooses one atomic create-staff-with-account composite.

## 3. Patient and clinical data

### 3.1 Patient

Source: Patient interface, src/types/index.ts:51–85.

| Legacy field | Target representation | Rule |
|---|---|---|
| id | patients.id UUID | Preserve valid ID. |
| fileNumber | patients.file_number | Unique, sequential, never recycled; allocated through a transactional counter. |
| nationalId | patients.national_id_normalized | Unique normalized 10-digit value. Ordinary profile data; no special view/edit permission or redaction. |
| firstName, lastName, fatherName, birthDateJalali, gender | patients | Ordinary profile columns; birth date uses the JalaliDate domain. |
| phone, mobile, address | patients | Normalize phone/mobile for search; keep formatted presentation separately only if required. |
| organizationName, job, education, maritalStatus, acquaintance, referrer | patients / patient_profile_details | Typed columns, or a normalized patient_profile_details extension if field governance warrants it. Do not store the entire profile as JSON. |
| primaryDoctorId | patients.primary_doctor_id FK to staff_members | Store ID only. |
| primaryDoctorName | Query projection or immutable event snapshot | Avoid duplicated mutable names as a second source of truth. |
| insuranceNumber, insuranceExpiry | patient_insurance_policies | If more than one policy/history is possible, use a child table; otherwise a typed one-to-one extension. Expiry uses JalaliDate. |
| referralLetters[] | patient_referral_letters | One independent referral row per letter; preserve referral UUID and used-cap relationship. |
| drugAllergies, chronicDiseases, currentMedications | patient_medical_profiles | One-to-one protected medical-history record; query/edit through separate commands. |
| dentalChart[] | patient_dental_chart_surfaces | One row per patient/tooth/surface with unique composite key; validate FDI tooth and surface codes. |
| imagingHandedToReception | Patient image/evidence workflow state | Clarify whether this is a patient-level image-transfer flag or a referral-specific evidence flag. Keep typed state in the relevant entity, not a generic JSON field. |
| registrationDateJalali | patients.registration_date_jalali | Immutable Jalali business date. |
| lastVisitJalali | Derived patient summary | Derive from qualifying clinical treatment events; if cached, update transactionally and rebuild from source rows. |
| balance | patient_balance_projections | Not editable source of truth; calculate from immutable ledger. Positive = debt; negative = credit. |
| installmentBalance | installment_balance_projections | Sum of unpaid amounts transferred to installment plans; update atomically with plan/receipt ledger events. |
| isActive | patients.status/archive fields | Soft archive; patient history and finance remain. |
| notes | patients.notes or patient_notes | Structured note lifecycle only if note history/access rules require it; otherwise bounded typed text column. |

### 3.2 Referrals

Source: PatientReferralLetter interface, src/types/index.ts:35–49.

Proposed patient_referral_letters columns:
- id UUID, patient_id FK, insurer_id FK, referral_number;
- issue_date_jalali, expiry_date_jalali;
- franchise_percent exact numeric, insurance_cap_amount BIGINT nullable;
- status/archive fields;
- created_at_utc and created_by_user_id;
- term history or referral_term_events where cap/expiry/insurer terms may change.

Pre-op/post-op/CBCT evidence becomes referral_evidence rows with type, received state, attachment_id, timestamp and actor. Referral archive must be soft/history-preserving. Cap usage is derived/locked from linked treatment/claim rows, not stored as a renderer-submitted value.

### 3.3 Dental chart

ToothSurfaceSelection contains toothNumber plus an array of surfaces. Normalize into one patient_dental_chart_surfaces row for each selected tooth/surface pair:
- patient_id, tooth_number, surface_code;
- unique(patient_id, tooth_number, surface_code);
- validated tooth-number convention and surface enum;
- optional last_changed_at/by and audit event.

The selected FDI/Palmer display preference belongs to user_preferences, not the persisted chart itself.

## 4. Appointments, treatments and insurance claims

### 4.1 Appointments

Source: Appointment interface, src/types/index.ts:90–109.

Target appointments:
- id UUID;
- patient_id nullable for prospect records;
- doctor_id FK to staff_members;
- appointment_date_jalali, start_time_local, duration_minutes;
- status enum, follow_up text/status, follow_up_by_user_id;
- reason and optional estimate amount;
- cancellation_reason, archived_at, archived_by;
- created_by_user_id, created_at_utc;
- original_contact_name/phone snapshot for prospect/link preservation.

Do not copy patientName, patientPhone or doctorName as mutable duplicates. The original visitor/contact snapshot remains immutable when the prospect is later linked. A dedicated appointment_events table records reschedule, cancel, archive and later patient linking when full state history is required. Add concurrency-safe overlap validation for same doctor and linked patient.

### 4.2 Performed treatment

Source: TreatmentRecord interface, src/types/index.ts:117–171.

Target treatment_events represent real clinical work:
- id UUID, patient_id, doctor_id, optional assistant_id;
- performed_service_code/name snapshot;
- tooth_number and treatment_surfaces child rows;
- service_date_jalali and local_time;
- clinical notes, treatment creator and created_at_utc;
- treatment_mode enum representing the approved A/B/C/D business mode;
- hidden_from_reception state/event;
- immutable tariff/referral/financial calculation snapshot references.

Move clinical tooth/surface data into a child table if one performed action covers multiple teeth/surfaces. Do not duplicate a billing-only insurer replacement as a second clinical treatment row.

### 4.3 Treatment financial and tariff snapshots

Source fields: grossAmount, insuranceShare, patientShare, discount, netPayable, franchisePercent/Amount, insuranceShareBeforeCap, cap/excess and tariff snapshot fields.

Use treatment_financial_snapshots and treatment_tariff_snapshots:
- actual gross amount G;
- insurer base amount B with B <= G;
- insurer share before cap;
- referral franchise percentage/amount;
- cap amount, used amount before, remaining amount before, cap excess;
- patient share/net payable;
- discount value/reason/type where permitted;
- selected tariff line/version/service code/name and exact Rial values at treatment time.

All amounts are integers in Rial. Percentage values are exact numeric. Historic calculations remain stable if a tariff version is later deactivated or a contract is renewed.

Fields that should be derived or event-backed rather than freely edited:
- isFullySettled: derived from authoritative ledger/allocations.
- referralInsuranceUsedBefore/RemainingBefore: calculation snapshot, not current referral balance.
- referralCapOverrunConfirmed: confirmation evidence event, not unrestricted client boolean.
- isInsuranceOnly: immutable treatment-mode classification after create until an approved correction workflow exists.
- isHiddenFromReception: separate audited state change, not a hidden side effect of normal create.

### 4.4 Insurance claim lines and batches

Source: InsuranceClaim interface, src/types/index.ts:255–296.

Proposed insurance_claims/claim_batches/claim_decisions:
- insurance_claims: id, treatment_id, insurer_id, referral_id, tariff_snapshot_id, claim amount, workflow state and receivable state.
- claim_batches: batch number, insurer, submitted Jalali date, actor, current state.
- claim_decisions: append-only review decision, accepted/rejected amounts, responsibility outcome, reason, actor and timestamp.
- claim_evidence: evidence requirements and attachment references.
- claim_submission_snapshots: explicit immutable fields sent externally (patient name, national ID, phone, policy/referral details and insurer service code/name) only where needed to reconstruct the submitted claim.

Do not put patientNationalId or copied patient/doctor data in every claim row without a documented snapshot purpose. Mode D remains insurer-side receivable if rejected; it never becomes patient debt.

Separate clinical treatment identity from insurer-facing replacement code/name. The current serviceRole/parentTreatmentId pair is a migration hint for that split, not the final schema.

### 4.5 Insurance receipts

Source: InsuranceReceiptRecord interface, src/types/index.ts:298–302.

Target insurance_receipts:
- id UUID, claim_id FK, insurer_id FK;
- amount_rial BIGINT, receipt_date_jalali, local_time, method, tracking_number, note;
- created_by_user_id, created_at_utc.

Doctor/treatment/patient identity should be derived from claim and treatment relationships; retain immutable insurer receipt/document snapshots only when required for reconciliation. Multiple partial receipts are allowed and are not the same as claim acceptance/review.

## 5. Patient payments, ledger and installments

### 5.1 Payment receipts

Source: PaymentRecord interface, src/types/index.ts:174–200.

Target payment_receipts:
- id UUID, receipt_number unique and transactionally allocated;
- patient_id FK;
- gross_amount_rial, discount_amount_rial, net_amount_rial, cash_amount_rial, card_amount_rial;
- method_code, tracking_number, note;
- receipt_date_jalali, local_time;
- created_by_user_id, created_at_utc;
- optional installment_payment/downpayment link through explicit allocation tables, not by embedding all installment state in the receipt.

Validation:
- gross - discount = net under the approved receipt model;
- cash + card = net;
- amounts use integer Rial;
- ordinary overpayment may create credit;
- zero receipt is discount-only with net/cash/card all zero and discount no greater than positive patient debt;
- reversal appends a correcting ledger posting and preserves the original receipt.

### 5.2 Discount facts

Discount category (doctor/clinic/employee), reason and attribution should be typed:
- receipt_discounts: receipt_id, category, reason, optional doctor_id/employee_id, discount amount;
- employee salary-deduction decision is a separately auditable flag/event or payroll eligibility relation, linked to receipt discount;
- discountDeductFromSalary is not itself proof that a payroll deduction was posted; prevent duplicate deductions.

### 5.3 Ledger and projections

patient_ledger_entries is immutable and records the source event and signed debt/credit impact. Every source event has a unique posting key so retries cannot double-post. Patient balance projection and installment balance projection update in the same transaction and can be rebuilt/reconciled.

Do not also maintain editable balances on patients, treatment rows, payment rows and installment plans. Each source amount is stored once; totals are derived or projected.

### 5.4 Installments

Source: InstallmentPlan and InstallmentItem interfaces, src/types/index.ts:202–226.

Target:
- installment_plans: patient_id, plan_number, total_amount, downpayment_amount, count, first_due_date_jalali, status, creator/time, notes.
- installment_schedule_items: one row per due item with installment_index, due_date_jalali, amount and derived current paid/status projection.
- installment_payment_allocations: payment_receipt_id, schedule_item_id, amount applied, reversal linkage.
- installment_balance_projections: patient_id and current unpaid installment total.

The current embedded installments[] becomes independent rows. A create plan with downpayment remains one Host command and one transaction even though it writes a receipt and projections. Voiding a plan preserves paid rows/receipts and transfers unpaid amount back to ordinary debt according to approved finance semantics.

## 6. Insurers, contracts and tariff versions

Source: InsuranceCompany and TariffItem interfaces, src/types/index.ts:229–253.

### Insurers/contracts

- insurers: id, name, notes, state.
- insurance_contracts: id, insurer_id, contract_number, effective_from_jalali, expiry_date_jalali, optional cap/terms, state and created/updated actor/time.
- contract_term_events or immutable version rows preserve changes and renewals.
- The current combined create form maps to one Host command that inserts insurer and initial contract atomically.
- Fresh schema, installer and migrations seed no insurer or contract rows.

### Tariff versions/lines

- tariff_versions: id, insurer_id/contract_id, version label, effective date, lifecycle status, created actor/time.
- tariff_lines: id, tariff_version_id, tariff_type, service_code, service_name, free_price_rial, contract_price_rial, insurer_share_rial/percent and patient_share_rial/percent as appropriate.
- Version activation/deactivation controls all its lines for new treatment selection.
- Line add/edit is restricted to draft versions; once a version is activated/used, historic line facts are immutable and a new version is created.
- No code/installer/database predefines tariffs.

The old TariffItem insuranceId optional and version string is not a sufficient normalized version model. Preserve legacy version string and validFromJalali in the migration map; normalize insurer and version identity explicitly.

## 7. Accounting, payroll and inventory

### 7.1 Expenses

Source ExpenseRecord, src/types/index.ts:329–337.

Target expenses:
- id, category_code, amount_rial, expense_date_jalali, method_code, description, created_by_user_id, created_at_utc;
- links to payroll/commission payment when generated by those commands;
- source linkage prevents the same payroll payment from creating duplicate expenses.

No expense edit/reversal lifecycle is added until its correction policy is approved.

### 7.2 Payroll records

Source payroll types, src/types/index.ts:304–387.

- payroll_adjustments: staff_id, category, direction, amount_rial, date_jalali, reason, actor, optional source payment/receipt.
- employee_payroll_payments: staff_id, period_key_jalali, amount_rial, paid_at_utc, method, note, paid_by.
- doctor_commission_rate_history: doctor_id, effective_from_jalali, free/franchise/insurance rates, insurance basis and cadence.
- doctor_commission_accruals or period-calculation snapshots: doctor_id, period key, bucket, basis amount and exact applied rate.
- doctor_commission_payments: doctor_id, period, paid_at, paid_by, method, purpose.
- doctor_commission_payment_allocations: payment_id, bucket (free/franchise/insurance), amount_rial, optional source accrual links.
- legacy doctor commission payments are stored in a separate legacy history table during migration. Do not merge the old single-rate model into bucket allocations until period/amount reconciliation proves equivalent.

The current arrays inside Staff become related rows. Salary/commission payment plus its generated expense/ledger rows remains one Host command and one transaction.

### 7.3 Shifts

staff_shifts:
- id, staff_id, work_date_jalali, start_time_local, end_time_local;
- presence, overtime_hours, notes, created_by_user_id, created_at_utc.

shift_doctor_assignments:
- shift_id, doctor_id, assignment_order;
- unique(shift_id, doctor_id);
- paid shift units derive from number of assigned doctors. Do not accept shiftUnits from renderer as a trusted amount.

### 7.4 Inventory

- inventory_items: id, name, category, unit, alert_threshold, is_active.
- inventory_movements: id, item_id, direction (in/out/opening/correction only when approved), quantity, date_jalali, description/reason, created_by_user_id, created_at_utc.
- inventory_balance_projections: item_id, current_quantity, updated_at.

InventoryItem.quantity/status/lastRestockedJalali are derived/projections from movement history and threshold. Item creation with opening quantity must add an opening movement in the same transaction. Outbound movement locks or serializes item balance to prevent negative stock.

## 8. Configuration, audit, workday and backup

### 8.1 Configurable options

Source ConfigurableOption, src/types/index.ts:441–454.

Target configurable_options:
- id, option_type/category, value/label, sort_order, is_active;
- unique active value by option_type according to approved case/normalization rules;
- add and edit commands; edit may include active state because the current update form saves label and isActive together.

### 8.2 Feature locks

Source FeatureFlag, src/types/index.ts:456–466.

- feature_flags: stable feature key, name, module, is_locked, is_permanent.
- feature_lock_events: feature_id, previous/new state, reason, actor and time.
- Permanent core features cannot be locked. Every mutation needs a reason and append-only event.

### 8.3 Audit

Source AuditLog, src/types/index.ts:468–484.

audit_events columns:
- id UUID, occurred_at_utc TIMESTAMPTZ, actor_user_id, command_id, module/category, action, target_type/target_id, outcome, reason;
- changed_fields and previous/new values as bounded JSONB snapshots only where required;
- correlation/idempotency ID for command tracing.

Do not store UTC and Jalali timestamp as separately editable truth. Derive the display Jalali timestamp from occurred_at_utc and the clinic timezone. Audit event inserts are not ordinary user commands and cannot be updated/deleted by clinic users.

### 8.4 Workday

Source WorkDay, src/types/index.ts:487–505.

- work_days: work_date_jalali, state/open/close state, current open state.
- workday_events: open/close/reopen events with actor, timestamp, reason.
- workday_close_snapshots: typed appointment/treatment/inventory counts, cash/card/insurance/expense totals and snapshot version.
- No whole JSON snapshot as the only record; retain only bounded additional metadata where absolutely necessary.
- Close and reopen are atomic Host commands.

### 8.5 Clinic identity and backups

Source ClinicIdentity, src/types/index.ts:507–521.

Split operational settings:
- clinic_instance/clinic_settings: clinic identity, license/contact, timezone, setup state, working-year preference.
- clinic_brand_assets: logo file reference/hash; do not store a large data URL in every settings update.
- backup_policy: automatic enablement, local backup time, retention.
- backup_runs/backup_manifests: result, path/object reference, hash, encryption metadata, schema/catalogue version and UTC timestamps.
- lastBackupJalali is derived from the most recent verified backup run.
- backupTime is local clinic wall time; scheduled worker resolves it using the configured timezone.

## 9. Fields and data structures not to copy verbatim

| Legacy property | Target rule |
|---|---|
| User.permissions[] | Normalize into user_permission_grants. |
| copied patientName/doctorName/staffName | Use FK + join; keep immutable snapshot only if a legal/external document needs historical text. |
| patient balance / installmentBalance | Rebuildable projections from ledger and plan/payment allocations. |
| isFullySettled / inventory status | Derived or cached projections, never independent authority. |
| referralLetters[] / dentalChart[] / installments[] | Independent child tables. |
| Staff payroll arrays / commission history | Child tables with effective dates and stable source IDs. |
| doctorIds[] / doctorNames[] / shiftUnits | shift_doctor_assignments; calculate units. |
| serviceRole='insurance_claim' and parentTreatmentId | Normalize performed clinical event vs insurer claim line. |
| insurance tariff version strings | tariff_versions FK plus immutable tariff line snapshot. |
| lastVisitJalali | Derived/projection from treatment history. |
| audit timestampJalali | Derive from UTC event instant and clinic timezone. |
| WorkDay.snapshot JSON | Typed close snapshot rows/columns. |
| logoDataUrl | Asset reference/hash in local protected file/object store. |
| StaffAdvance interface | No table unless an actual persisted collection/command is found. |

## 10. Constraint and migration checklist for the field dictionary

- [ ] All money fields are integer Rial; no decimal float or implicit toman conversion.
- [ ] All business-date columns use the canonical JalaliDate domain from document 28.
- [ ] All actor columns reference user_accounts; all staff/doctor/assistant columns reference staff_members.
- [ ] Every child row has parent FK and documented delete/archive policy.
- [ ] Patient NID normalized and unique; no special permission/redaction.
- [ ] Receipt gross/discount/net/cash/card arithmetic is enforced by Host and suitable database constraints.
- [ ] Patient and installment balances rebuild from immutable ledger/allocation rows.
- [ ] Treatment clinical row and insurer claim lines are not duplicated as two separate clinical services.
- [ ] Tariff version and line snapshots preserve the exact historic price.
- [ ] Claim decisions and insurer receipts retain independent histories.
- [ ] Payroll legacy and new commission records reconcile without duplicate posting.
- [ ] Shift unit count is consistent with doctor assignments.
- [ ] Inventory quantities rebuild from opening/inbound/outbound movement rows.
- [ ] Audit actor/time/outcome is append-only and traceable.
- [ ] Every target field has source type, source path, migration transform and test owner in the final ERD/field dictionary.

## 11. Approval boundary

This dictionary is a complete first-pass mapping of the current principal TypeScript entity shapes, not a final executable schema. Exact nullable rules, enum values, ownership of patient insurance data, referral photo storage, dental surface cardinality, payroll accrual formula, and whether any dormant legacy interface has real persisted rows must be resolved against all source writes and owner rules before DDL is written.

No source code, production database, SQLite schema, PostgreSQL schema, account grants, installer or clinic data was changed.
