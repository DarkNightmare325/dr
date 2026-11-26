# 34 — SQLite v26 Source-to-PostgreSQL Migration Map v0.1

## Status and evidence

This mapping is based on the audited application source:

- Branch: feature/treatment-picker-per-user-permissions-currentbase-20261125
- Commit: 6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50
- TypeScript domain interfaces: src/types/index.ts
- SQLite storage registry/schema: electron/sqlite-store.cjs
- SQLite schema version: 26
- Legacy primary collections: 20, plus settings, counters, referral table and migration metadata

This is a source-to-target migration contract for review. It is not a running migration, a PostgreSQL DDL file or permission to connect to the clinic's live database.

The goal is to migrate actual data, including nested child arrays and history, without re-importing copied display fields as new entities, silently losing malformed records, changing financial amounts, or inventing business history.

No application code, SQLite database, PostgreSQL database, account, installer, permission grant or clinic data has been changed.

## 1. Non-negotiable migration invariants

1. The original encrypted SQLite database, its key/recovery material and a verified backup remain untouched and recoverable.
2. Extraction runs only from a frozen, verified, read-only copy; never from a live writable database.
3. Only supported source schema v26 and a proven contiguous migration history are accepted. A newer/unknown schema blocks the process.
4. Currency metadata must explicitly prove Rial. Do not multiply/divide historical amounts by ten.
5. A source record maps to exactly one target record or to an explicitly approved split into parent/child business entities. No silent drops.
6. Nested rows receive stable target UUIDs recorded in migration_source_map. Re-running the same batch must not duplicate them.
7. Foreign keys resolve from stable IDs wherever available. Human file numbers are lookup/migration keys only; target relationships use UUID foreign keys.
8. Patient balance, installment due, insurer receivable, payroll due and stock quantity are recomputed from approved authoritative source events and reconciled against stored source projections.
9. Every conflict, invalid value, duplicate identity, missing reference or unexplained amount difference becomes a migration issue with a source locator.
10. No unresolved blocking issue passes cutover. An owner/Manager-approved correction is recorded as an explicit migration decision, never as an unlogged transform.
11. No insurer, contract, tariff, patient, user, role, permission grant, clinic identity or default dropdown business row is invented merely because the new schema requires one. Only static permission catalogue/system metadata may be inserted from the versioned product definition.
12. The migration job is repeatable and idempotent, but production cutover is a single controlled operation. There is no dual-write mode.

## 2. Source collection map

The legacy registry in electron/sqlite-store.cjs names these 20 primary collections. The target destination below is the normalized business root; child arrays are expanded according to section 3. Separate source state also includes SETTINGS keys identity and workday, clinic_settings, collection_state/collection_counters, financial_currency_metadata, schema_migrations and the patient_referrals table added at schema v18. They must be extracted and reconciled separately; they are not extra entries in the 20-collection registry.

| Legacy collection | Normalized target root(s) | Migration rule |
|---|---|---|
| users | user_accounts; user_permission_grants; user preferences | Preserve full name, normalized username, password hash, active state, role label/title, must-change-password, optional staff link, tooth-number display preference, lastLoginJalali as legacy metadata, permission-schema version evidence and supported avatar representation. Convert permissions array using explicit legacy permission IDs and reviewed mapping, not Persian labels. Account IDs generated as prefixed IDs are mapped through migration_source_map. |
| patients | patients; patient_medical_profiles; child medical/dental/policy/referral rows; patient balance reconciliation | Preserve patient UUID/file number, organizationName, acquaintance, all demographic/contact/job/education/marital/referrer fields, primaryDoctorId, insuranceNumber/insuranceExpiry and notes. National ID is normalized ordinary profile data, validated and unique; no separate NID permission/redaction is migrated. Preserve imagingHandedToReception as a current state; do not invent past handover events. Recompute lastVisit/balance/installmentBalance and compare to source projections. |
| appointments | appointments; appointment_events if source state transitions exist | Resolve patient only from an explicit source fileNumber and one unique patient match; otherwise keep a prospect snapshot with patient_id NULL. Preserve patientName/phone, doctor ID/name, date/time/duration, reason/amount, status, followUp/followUpBy, cancelReason, isDeleted, creator label and createdAtJalali. Historical creator/doctor/patient labels remain snapshots. |
| treatments | treatment_events; treatment_surfaces; treatment_financial_snapshots; treatment_tariff_snapshots; insurance_claims | Preserve every source clinical/financial flag and snapshot: isInsuranceOnly, isFreeByZeroFranchise, isHiddenFromReception, isFullDiscount, referralCapOverrunConfirmed, tariff/referral/policy/letter-of-intro details, gross/insurance/patient/discount/net amounts and insurer-only service code/name/base/version. Split serviceRole=performed from serviceRole=insurance_claim billing rows; billing-only rows link to their performed treatment and never become a second clinical treatment. Treat isFullySettled as a source projection to reconcile, not authoritative target state. Ambiguous or orphan rows block reconciliation. |
| payments | payment_receipts; receipt_discount_lines; receipt_allocations; patient_ledger_entries | Preserve receipt UUID/number, amounts, date/time, method, tracking, note, discount category/reason, discount doctor/employee IDs and names, legacy discountDeductFromSalary flag as a migration-only fact, isFullDiscountZeroReceipt, installmentPlanId/installmentId/installmentPaymentKind, and creator label. Resolve patient by the source file number and preserve overpayment/credit. No cash is inferred for zero receipts; the salary flag is not proof a payroll adjustment was posted. |
| installment_plans | installment_plans; installment_schedule_items; installment_payment_allocations; patient ledger transfers | Expand installments[] to independent rows. Preserve plan UUID/number, patient name snapshot, total/downpayment/count/first due date/status, balanceTransferred flag, createdBy/createdAtJalali/notes, and each child's UUID/index/due date/amount/paid amount/status/paid date. Resolve patient by the one unique matching file number. The legacy balanceTransferred flag must reconcile with actual ledger reclassification; do not count installment debt twice. |
| insurers | insurers; legacy insurance_contracts | Preserve insurer UUID/name/status/notes/capAmount and convert the single legacy contract number/validity fields to one contract row. Keep capAmount as an unresolved legacy field; do not combine it with patient referral cap or apply it to treatment pricing unless its semantics are approved. Do not seed missing insurers or add terms not present in source. |
| tariffs | tariff_versions; tariff_lines | Group rows by exact insurer identity, tariff type and legacy version key. Preserve tariff UUID, code/name/prices/static share fields, valid-from date and each legacy line isActive value. Preserve version-level active state separately. In the target, inactive parent version blocks every child line; the legacy per-line value remains migration provenance and does not create a new per-line active/inactive UI control. Keep legacy static split fields as marked legacy facts; never use them to recalculate old treatment snapshots. |
| claims | insurance_claims; claim batches/items; insurance_claim_decisions; submission snapshots | Preserve claim UUID, treatment/referral/insurer links, patient identity/contact snapshots, insurer/service details, all evidence flags, isImplant, submissionStatus/date/batch/submittedBy, expected/gross/claimed/accepted/rejected amounts, managerDecision, decisionAppliedToPatient, decisionDate/notes, isClosed/closedAt/closedBy. Reconcile applied-to-patient flags against patient ledger and decision history. |
| insurance_receipts | insurance_receipts; insurance_receipt_allocations; insurer_ledger_entries | Preserve receipt UUID, claim/treatment/insurer links, amount, date, method, tracking and creator. Resolve treatment/patient/doctor by claim/treatment FK; do not create duplicate identities from copied name fields. |
| expenses | expenses | Preserve expense UUID, Jalali date, category, Rial amount, method, description and creator. If payroll-linked, preserve the explicit source relationship; do not double-post as an unrelated expense. |
| staff | staff_members; staff_compensation_terms; doctor_commission_rate_history; migration staging facts; payroll adjustments/payments | Preserve staff UUID/source identity, full name, HR NID, position, status, employment start date, notes and bank details under restricted access. Preserve payModel/baseRate/overtimeRate, legacy doctorCommissionRate, current doctorCommissionRates, insurance basis and payout schedules as exact source facts. Expand dated rate history, payroll adjustments and payments separately. Compare current rates with the latest dated history row; if they conflict, block and report. Do not invent an effective date from startDateJalali; activate a prospective target term only after Manager approval of the effective date. Do not create a login for every staff row. |
| shifts | staff_shifts; shift_doctor_assignments | Preserve shift UUID, staff link, Jalali date, start/end, attendance/presence, overtime, notes and creator. Expand doctorIds array into assignment rows; recompute shift units from assignments and report source mismatch. |
| doctor_commission_payments | doctor_commission_payments (payment_model=legacy_single_rate) | Preserve legacy periodType, periodKey, amount, paid date/paidBy label, method, doctor-name snapshot and notes. Keep separate from the newer bucket/allocation model until a reconciled equivalence is approved. |
| doctor_payroll_payments | doctor_commission_payments (payment_model=bucket_allocated); doctor_commission_payment_allocations | Preserve payment UUID, doctor ID/name, period, paid date/paidBy label, method, purpose and each free/franchise/insurance bucket allocation as child rows, not a JSON array. Do not merge with legacy commission payments or count the same payout twice. |
| inventory | inventory_items; inventory balance projection | Preserve item UUID, name, category/categoryLabel, unit, alertThreshold, active state and source status/quantity/lastRestockedJalali for reconciliation. Rebuild quantity/status and last restock from target movement history; source values are comparison facts, not editable truth. |
| inventory_tx | inventory_movements | Preserve movement UUID, item FK, direction, positive quantity, date, description/reason and actor. Item names are snapshots only where required for history; resolve current item by UUID. |
| options | configurable_options | Preserve option UUID, category key, label, sort order and active state. Normalize values for unique active option constraints without changing the displayed label. |
| features | feature_flags; feature_lock_events | Preserve stable feature key, name/module/description, isLocked/isPermanent, modifiedBy label and modifiedAtJalali. Create a history event only where source audit proves the transition; do not fabricate past lock events. |
| audit | audit_events | Preserve actorId and actorName separately: map actorId to user FK only through the exact account source map; retain actorName as actor_name_snapshot. Preserve module, action, target, details/reason, outcome, changed fields and bounded prior/new values. Preserve source Jalali time as legacy event metadata and use source UTC instant where present; never invent a UTC instant from an ambiguous date-only string. |

## 3. Nested arrays and copied-field expansion

The following child structures must be traversed individually. A parent payload is not considered fully migrated until every child path is mapped or explicitly reported.

| Source path | Target rows | Deterministic identity / rule |
|---|---|---|
| users[].permissions[] | user_permission_grants | Resolve by exact legacy permission ID and approved mapping version. Duplicate IDs collapse only when identical; unknown/ambiguous IDs are issues, not auto-grants. |
| patients[].dentalChart[] / surfaces[] | patient_dental_chart_surfaces | Key by patient UUID + validated tooth number + surface code. Persian/Latin display settings do not change canonical tooth identity. |
| patients[].referralLetters[] | patient_referral_letters; referral_evidence | Preserve referral UUID, insurer, number, issue date, franchise, cap and received evidence flags. Reconcile against separate patient_referrals source table before insertion. |
| patients[].medical fields | patient_medical_profiles and typed child rows | Map drugAllergies, chronicDiseases and currentMedications without inventing coded clinical concepts absent from the source. |
| patients[].imagingHandedToReception | patients.current_image_handover_state | Preserve the boolean state. Create new patient_image_handover_events only for future changes; do not fabricate a legacy event timestamp or actor. |
| patients[].balance / installmentBalance / lastVisitJalali | Rebuilt patient and installment projections; derived latest qualifying treatment date | Preserve each source value for reconciliation, but rebuild from the target ledgers/treatments. Any difference is a blocking issue until explained. |
| installment_plans[].installments[] | installment_schedule_items | Preserve installment UUID, index, due Jalali date, amount, paid amount/status and paid date. Validate sum and paid total; do not regenerate schedule silently. |
| staff[].payrollAdjustments[] | payroll_adjustments; payroll_deduction_decisions | Preserve adjustment UUID, category/direction/date/amount/reason/creator label/source payment and deductFromSalary value. Do not auto-create a second adjustment from a receipt discount flag. |
| staff[].payrollPayments[] | employee_payroll_payments | Preserve payment UUID, period, amount, paid date/actor, method and note. Link to expense only when an actual source relationship is proven. |
| staff[].doctorCommissionRateHistory[] | doctor_commission_rate_history | Preserve effective-from Jalali date and exact free/franchise/insurance rates, insurance basis and schedules. Validate effective-date ordering and overlaps. |
| shifts[].doctorIds[] / doctorNames[] | shift_doctor_assignments | Use doctor IDs as references; display names are snapshots only if needed. Derive shift units as assignment count and flag any stored shiftUnits mismatch. |
| doctor_payroll_payments[].allocations[] | doctor commission payment allocations | One row per free/franchise/insurance bucket allocation. Sum must equal payment amount where source semantics require full allocation; report unexplained residuals. |
| treatments[].surfaces[] | treatment_surfaces | Expand only from the performed clinical treatment. An insurance-claim child must not duplicate clinical tooth/surface rows. |
| audit[].previousValues / newValues | bounded audit JSONB snapshots | Preserve only supported primitive values and approved size limits. They are audit evidence, not operational business entities. |
| identity.logoDataUrl | attachment object + clinic_brand_assets reference | Validate MIME, decoded size and content hash; store binary in protected Host attachment storage. Never replicate a large data URL into clinic_settings updates. |
| workday.snapshot | workday_close_totals typed rows | Preserve appointmentsCount, treatmentsCount, grossRevenue, optional insuranceCollected, cashCollected, posCollected, expensesTotal and inventoryChanges as the source snapshot values with their correct amount/count units. Unknown or missing categories remain migration issues or documented legacy metadata; do not infer cash/card/insurance amounts from gross totals. |

## 4. Important legacy relationship resolution

### 4.1 Business-number high-water marks — critical migration gate

The audited source does not have one durable counter table for patient file numbers, receipts and installment plans:

- Patient creation currently asks SQLite for `MAX(patients.file_number) + 1` (or the equivalent maximum from the loaded list). The source has no separate patient-number high-water counter.
- Receipt creation asks SQLite for `MAX(payments.receipt_number)` with a baseline of 5000, then compares it with `lastReceiptNumber`, which is only a process-local variable initialized to 5000. That process-local value is not a durable counter.
- Installment plan creation compares against the maximum planNumber in the loaded plans and `lastInstallmentPlanNumber`, a process-local variable initialized to 200. There is no dedicated durable plan-number counter in the SQLite schema.
- `collection_counters` stores record counts for collections such as audit and inventory_tx; it is not a business-number sequence table.

Consequently, deleted highest-number records or numbers reserved only in a previous running process may not be represented by the current maximum stored row. Do not seed the new business_number_counters from a simple `MAX + 1` and claim that number reuse is impossible.

Migration must calculate a candidate high-water mark from all surviving patient/receipt/plan rows and inspect available audit/backup evidence for prior issued/deleted numbers. Free-text audit parsing is supporting evidence only, never authoritative by itself. If the highest ever issued/reserved value cannot be proven, create a blocking `sequence_high_water_unknown` migration issue and obtain an explicit Manager/owner-approved starting number for that sequence. Record the evidence and approval in migration_approvals. The target Host then owns a durable counter that advances atomically with each insert and never decreases/recycles on delete, archive, void or correction.

### 4.2 Patient identity and file numbers

- Preserve the legacy patient UUID as patients.id when valid and unique.
- fileNumber remains a unique human business identifier; it is not a target FK.
- Resolve any legacy appointment/treatment/payment/claim/plan record using a patient UUID when present. If only fileNumber exists, resolve only when exactly one patient has that file number.
- Missing, duplicate or reused file numbers are blocking migration issues.
- Normalize Persian and Arabic digits only for comparison/search identifiers. Preserve the user-visible value according to approved profile formatting.
- Patient NID is normalized to ASCII digits and unique when present. Invalid or duplicate values must be reported; do not redact, erase or silently choose a winner.
- D-015 overrides the legacy print helper maskIranianNationalId: do not migrate a special patient-NID redaction/reveal permission. Where the authorized patient/document projection includes NID, return the ordinary profile value. Employee HR NID remains a separate restricted data class.

### 4.3 Treatment and insurer-claim split

- serviceRole=performed is the performed clinical event source.
- serviceRole=insurance_claim is the insurer billing-only child source; use parentTreatmentId to resolve its parent.
- The separate claims collection is mapped to claim workflow/decision and batch records, not another performed treatment.
- A parent treatment may have zero or more insurer lines according to source data and valid treatment mode.
- Do not infer Mode D from patientShare=0, a name, or a claim status. Preserve the explicit isInsuranceOnly value; missing/contradictory mode is an issue.
- Preserve isHiddenFromReception separately from Mode D. Reception filtering is enforced after migration by Host query contracts, not by deleting rows.

### 4.4 Referrals

The source has both Patient.referralLetters[] and a separate patient_referrals table introduced in SQLite schema v18.

- Extract both streams into separate staging sources.
- Compare using referral UUID first; then compare parent patient, insurer, referral number, issue date and terms.
- Exact duplicate representations are one logical referral and are imported once with both source locators recorded.
- Same UUID with conflicting values, or plausible duplicate records without reliable identity, block cutover for owner review.
- Evidence flags are migrated to the corresponding evidence records without manufacturing missing attachment files.

### 4.5 Payments and installment links

- Preserve receipt number and UUID independently.
- Resolve installmentPlanId and installmentId to target plan/schedule UUIDs; never use array index as a durable FK.
- Validate that a receipt's installment linkage is consistent with its source payment kind (installment/downpayment).
- Reconcile gross, discount, net, cash and card arithmetic; any historical exception must be documented and approved, not normalized by changing the amount.
- Ordinary receipt overpayment stays patient credit. A full-discount zero receipt has zero net/cash/card collection and cannot produce credit.
- Build allocations and patient ledger rows from source facts only; do not replay the same receipt both from payments and an embedded plan array.

### 4.6 Insurance catalogue and claim links

- The old insurer row's contract number and validity become one historical/current contract row linked to that insurer; missing contract values stay null where allowed, not fabricated.
- Tariff version keys are strings in the legacy source. Preserve the exact label and assign a stable ordering value deterministically only when a source ordering is present; otherwise use an explicit reviewed ordering rule and retain label as the tie-breaker.
- Legacy tariff lines may lack a true contract FK. Attach them to a contract only if one unambiguous insurer contract is evidenced; otherwise retain an explicitly marked legacy-contract association pending Manager review.
- Tariff deactivation at target version level must preserve all tariff line history. Do not re-seed built-in INITIAL_INSURERS or INITIAL_TARIFFS.
- Keep legacy static tariff share fields as history. Do not use them to recalculate saved treatment calculations.
- Insurance receipt copied names are not new patient/doctor/insurer rows; resolve source FKs and keep an immutable external receipt snapshot only where legally/operationally required.

### 4.7 Staff and commission

Legacy `staff.payModel`, `baseRate`, `overtimeRate`, current commission fields and payout schedules do not, by themselves, establish when those current terms became effective. Retain them as structured migration facts, compare the commission fields with the last dated history entry, and obtain explicit approval for the effective-from date of the first prospective target term. Do not use `staff.startDateJalali` as a substitute. The legacy `doctorCommissionRate` single rate remains distinct from the current three-bucket rate model.

A legacy `PaymentRecord.discountDeductFromSalary` boolean is migrated as a legacy decision-state fact attached to the receipt discount line. It has no reliable actor/time event identity in the source type and is not by itself proof of a posted payroll adjustment. Preserve it for reconciliation and owner review; do not synthesize a payroll adjustment or a fabricated decision audit event from it.

- A staff record does not imply a user login. Create user_accounts only for actual source users.
- Staff.nationalId remains HR data and is not affected by patient NID's ordinary-profile decision.
- doctorCommissionRate (legacy single percentage/payment model) remains distinct from doctorCommissionRates/RateHistory and doctor_payroll_payments allocations.
- Never merge legacy doctor_commission_payments and newer doctor_payroll_payments solely because doctor and Jalali period match.
- Bank information is migrated to restricted staff_payment_details and must not leak into a directory projection.
- StaffAdvance exists as a TypeScript interface but is not in the audited 20-collection registry; do not create or import imaginary advance rows. If the actual SQLite file contains a separate unregistered table/key, report it and add a source-traced revision.

### 4.8 Inventory opening reconciliation

The source inventory item holds a current quantity while inventory_tx records movements. The source may have items whose initial quantity was entered without a corresponding opening movement.

- Import all actual inventory_tx rows as historical movements.
- Compare the sum of those movements with each stored source current quantity.
- If they reconcile, rebuild inventory_balance_projections from movements.
- If they do not reconcile, stop and report the exact item UUID, source quantity, movement-derived quantity and difference.
- Do not quietly invent an inbound movement or overwrite the projection. The owner may approve an explicit legacy_opening_balance event dated at the migration opening boundary, with source snapshot reference and a clear label that it is an opening reconciliation—not a historical purchase.
- A missing/inactive item reference or negative source quantity is a blocking issue.

## 5. Required staging and control tables

These are migration-only or Host-internal structures and do not create user-facing business permissions.

| Staging/control table | Key columns | Purpose |
|---|---|---|
| migration_batches | batch UUID; source version; source file hash; start/end UTC; status; extractor version | Identifies one immutable extraction and transformation attempt. |
| migration_source_map | source schema/collection/exact legacy record ID TEXT/nested path; target table/UUID; batch UUID | Idempotent deterministic source-to-target identity mapping. Legacy IDs are opaque strings and may contain a prefix before their UUID suffix; never strip or reinterpret them. |
| migration_staging_rows | batch UUID; source locator; source payload hash; normalized staging form | Holds validated extraction in protected staging; raw secrets and full medical values must not be copied into ordinary logs. |
| migration_issues | batch UUID; source locator; issue code/severity; redacted detail; resolution; approval reference | Records all invalid, conflicting, orphaned or unreconciled data. |
| migration_approvals | issue/batch UUID; approved resolution; approver user ID; UTC; reason; evidence hash | Separates owner-approved decisions from automated normalization. |
| migration_reconciliation_totals | batch UUID; domain/table; source count/amount; target count/amount; delta; status | Provides count, Rial and projection checks with a signed/hashed report. |

The raw source copy and any supporting evidence package remain encrypted and access-restricted. Do not store the complete source JSON payload as the target operational record or make it available to client queries.

## 6. Transformation rules

### 6.1 Dates and times

- Normalize Persian/Arabic digits and slash/hyphen variants only in staging.
- Parse each field according to its known semantic type. A date-only Jalali field must not be treated as a UTC timestamp.
- Convert valid dates to canonical Jalali YYYY-MM-DD ASCII only after document 28's calendar validator/year range are frozen.
- Keep date and time separate where source fields are separate. Do not infer timezone for a time-only field unless the clinic timezone and semantic meaning are known.
- Parse occurredAtUtc only when the source has a valid absolute UTC instant. Keep timestampJalali as a legacy display value for audit comparison; never manufacture an instant from it.
- Invalid dates, impossible month/day and ambiguous timestamp strings block cutover until resolved.

### 6.2 Numeric values and currency

- Validate stored amount fields as safe integers in Rial according to the source currency marker.
- Preserve signed patient balances only as derived reconciliation comparison values; target balance is rebuilt from the approved ledger.
- Percentages convert to exact decimal precision without binary-float rounding; validate range and retain source raw value in protected migration evidence.
- Never rescale values based on field names like price, amount or old UI labels.
- Overflow, fractional Rial values, NaN/Infinity, negative values in nonnegative amount fields and arithmetic inconsistencies become explicit issues.

### 6.3 Identifiers and strings

- Preserve a legacy ID directly only if the complete source ID is a valid unprefixed UUID and is unique in its target entity namespace. Current application IDs are generated as `<prefix>_<crypto.randomUUID()>`; do not strip prefixes or treat the full string as a UUID. Map every non-UUID/prefixed source ID deterministically to a UUID using a fixed namespace plus exact source collection and legacy ID; store the full original ID in migration_source_map. Resolve every source FK through that mapping table.
- For nested rows without IDs, assign deterministic UUIDs through migration_source_map using stable parent source ID + child kind + a stable natural key or canonical source-row digest; never use array index alone as durable identity. Record source ordinal separately for display order.
- Normalize NID digits and phone search values in dedicated normalized columns. Preserve original display fields if the application needs them.
- Normalize Persian Yeh/Kaf, whitespace and diacritics only for search keys, not by overwriting original display names.
- Usernames get one approved case-folding/normalization rule; conflicting normalized usernames block migration.
- Legacy createdBy, submittedBy, paidBy, closedBy, actorName, doctorName, assistantName, patientName and insurerName fields are historical label snapshots unless a source ID explicitly links the row. Preserve exact source labels in *_label_snapshot fields. The source types store only names for many creator/doctor/assistant fields; do not guess an account or staff FK by name matching. Use a real FK only when stable source ID mapping proves the link. These labels must not create duplicate user/staff/patient/insurer profiles.

## 7. Permission and account migration

1. Read the exact legacy permission registry and every account's saved permissions.
2. Map only by stable legacy permission IDs to the canonical 159 command/query IDs and approved aliases.
3. Do not map by Persian label, role label, module page or string similarity.
4. Do not infer missing permissions from a user's role name.
5. Legacy parent/page/tree permissions do not automatically turn into multiple grants. Each mapping requires an explicit reviewed rule.
6. Fixed Manager-only commands remain non-assignable. A legacy role labelled Manager does not bypass the active Manager invariant or account security migration.
7. Unknown, removed, duplicate or ambiguous grants are not silently carried. Report them for Manager review and leave them unassigned until approved.
8. Password hashes may be retained only when their algorithm/parameters are supported and tested by the Host; otherwise require a controlled password reset without deleting account history or clinic data.
9. Session tokens and per-renderer in-memory sessions are not migrated; all clients re-authenticate and re-enroll under the Host/device model.
10. Audit every applied mapping and permission-schema version. Preserve an export of the before/after grant matrix for sign-off.

## 8. Reconciliation gates

| Domain | Required comparison | Cutover rule |
|---|---|---|
| Source integrity | SQLite integrity_check, foreign_key_check, schema migration chain and source hash | Must pass before extraction. |
| Collection coverage | Each of the 20 registry collections + settings + counters + separate referrals | Source rows = mapped target root/child rows, after explicit split/dedup rules. Every excluded row has an issue disposition. |
| Patient identity | UUID, file number, NID, active/archive, demographics | Exact ID/file-number preservation; normalized NID unique; no unresolved duplicate/missing references. |
| Medical/dental | Medical field counts, allergy/disease/medication values, dental tooth/surface cardinality | All source values present; no invented clinical fields; every tooth/surface passes validator. |
| Referrals | Embedded array vs patient_referrals rows; term/evidence counts | Deduplicated once by verified identity; no conflicting same-UUID terms. |
| Appointments | Counts by status, date, doctor, patient/prospect and archived/deleted state | Creator, schedule, UUID and original contact snapshots preserved. |
| Treatments | Performed count, insurance-only child count, Mode A/B/C/D count, surfaces and tariff/referral snapshots | No duplicate clinical work; all parent references resolved; Mode D remains excluded from patient ledger. |
| Patient finance | Receipt count/number, gross/discount/net/cash/card, debt and credit per patient, ledger source totals | Exact Rial reconciliation. Ordinary overpay/credit and zero receipt invariants pass. |
| Installments | Plan count, item count, due/paid totals, receipt allocations, transferred debt | Each receipt linked once; no double-counted plan debt/downpayment; per-patient balance reconciles. |
| Insurance | Insurer/contracts/tariffs, claim count, claim batch/decision totals, actual receipts and outstanding receivables | No seeded data; submitted snapshots preserved; Mode D rejection remains insurer receivable only. |
| Staff/payroll | Staff count, compensation terms, adjustments, payments, commission rate history, legacy/new payout totals | No double counting between two commission models; confidential fields protected. |
| Shifts | Shift count, doctor assignment count, overtime/presence and shift-unit formula | Recomputed assignment count matches approved source units or has explicit discrepancy decision. |
| Inventory | Item count, movement count, source quantity vs movement-derived quantity | Every difference is resolved by approved opening balance reconciliation; no hidden stock adjustment. |
| Expenses | Count, categories, Rial totals, payroll links | No duplicate payroll-expense posting; exact sums. |
| Options/features | Active option values, sort order, feature locks/permanent status | No duplicate active category/value and no accidental unlock/lock changes. |
| Audit | Count, actor, event kind/outcome, absolute UTC when available, source Jalali metadata | No lost events or fabricated timestamps; sensitive log fields remain protected. |
| Security | Users, staff links, grants, Manager count, device/session reset | At least one active Manager; mapping reviewed; all clients re-enroll/re-authenticate. |
| Workday | Open/closed state, close/reopen actors and every snapshot total | Typed totals reconcile; no invented cash/card/insurance values. |
| Counters | Next file/receipt/plan/batch values vs maximum committed numbers and archived reservations | Next value is safely above every historical value and never reuses a number. |
| identity setting | clinic_instance; clinic_settings; clinic_brand_assets; backup schedule settings | Preserve name, subtitle, phone, address, website, clinic license number, setupCompleted and logo. Map backupAuto and backupTime as preferences only. Store logo bytes as validated attachment data, not a base64 settings value. Treat lastBackupJalali as a source claim to reconcile with verified backup manifests; do not claim a legacy backup is verified or recreate a backup event from that field alone. workingYear remains a typed clinic business setting only if an active source workflow consumes it. |
| workday setting | work_days; workday_close_totals; workday_events only where audit proves them | Preserve current Jalali business date, isOpen, openedAtJalali/closedAtJalali local wall-clock strings, closedBy, reopenedBy, reopenReason and all snapshot totals. Parse local times only when unambiguous; do not fabricate UTC instants or an openedBy actor. Create past transition rows only from matching audit events. |
| Metadata/settings | financial_currency_metadata; collection_state; collection_counters; schema_migrations | Currency marker must prove Rial; collection state/counters and contiguous schema history reconcile. Initialize target counters safely above every source/reserved number; unsupported metadata is reported rather than dropped. |
| Insurer cap | Legacy insurer-level capAmount compared separately from each referral insuranceCapAmount | Preserve both distinct source values. Do not infer that one is a global cap or apply either value to another scope without explicit domain evidence. |

A reconciliation report must show source value, target value, delta and resolution for each total. Do not display only a global “migration successful” result.

## 9. Cutover, abort and rollback

1. Create and verify an independent encrypted source backup and record its cryptographic hash.
2. Freeze writes and create the immutable SQLite source copy.
3. Run extraction, transformation and dry-run migration to a disposable PostgreSQL database.
4. Produce a full issue/reconciliation report and get approval for every blocking issue.
5. Re-run against the frozen source into a new empty PostgreSQL target; migration_source_map and batch identity prevent duplicates on restart.
6. Verify DDL version, permission catalogue version, clinic identity, counters, key constraints and all domain reconciliation totals.
7. Run smoke workflows against the migrated copy: login, patient search/profile, appointments, treatments A/B/C/D, receipt/zero receipt, installments, claim review/receipt, payroll, inventory and reports.
8. Verify backup and restore of the migrated PostgreSQL target and all attachments.
9. Obtain separate production cutover approval.
10. Stop all old desktop processes; freeze SQLite source; execute the approved final migration and repeat reconciliation.
11. Switch Host clients to PostgreSQL-only API. No local SQLite fallback and no dual-write.
12. Retain source SQLite, key/recovery envelope and signed migration evidence read-only for the agreed rollback period.
13. If any gate fails, stop Host writes and return to the original untouched SQLite installation. Never clear or overwrite the source while attempting rollback.

A successful data-copy is not sufficient for cutover. The application/Host, permission grants, device trust, backup/restore and UI command path must also pass acceptance.

## 10. Blocking questions that engineering must not guess

- Can the highest-ever issued patient file, receipt and installment-plan numbers be proven despite deletions/process-local counters? If not, obtain an approved target starting high-water mark for each sequence.

These items should be surfaced in the final migration report and resolved before DDL/cutover when present in actual data:

- Does a legacy appointment fileNumber refer to an existing patient or only an original contact snapshot?
- Are duplicate referrals in patient payload and patient_referrals exact duplicates or amended versions?
- Is a billing-only treatment child missing its performed parent, or does it represent a separately performed service?
- Do any source treatments have contradictory Mode D, hidden marker, serviceRole or financial fields?
- Do stored receipt totals violate gross minus discount equals net or cash plus card equals net?
- Do installment receipt links disagree with plan/schedule parent IDs?
- Does an insurer tariff version refer to a known historic contract?
- Are insurer-level capAmount and referral-level insuranceCapAmount being used for distinct policies?
- Do the old doctor commission paths overlap or represent distinct payment history?
- Do current staff compensation/commission fields conflict with the latest dated rate-history row, and what approved effective-from date should activate those values prospectively?
- Are stored inventory quantities fully represented by inventory_tx?
- Are source audit timestamps absolute UTC or only Jalali wall-clock strings?
- Are old user password hashes supported by the new Host authentication implementation?
- Do any source tables/keys exist that are not in the audited collection registry?

Do not answer these by silently choosing a value. Each discovered conflict becomes a source-specific migration issue and is resolved under the owner-approved policy.

## 11. Approval boundary

This mapping prepares a safe migration implementation. It does not authorize:

- reading or altering the live clinic SQLite database;
- installing or initializing PostgreSQL on the clinic Host;
- generating a production migration file;
- changing the current app storage path;
- creating or changing accounts and permissions;
- deleting, replacing or reseeding any insurer/tariff/clinic data;
- switching a clinic to the new Host.

Only a separately approved disposable-database migration rehearsal may begin next.
