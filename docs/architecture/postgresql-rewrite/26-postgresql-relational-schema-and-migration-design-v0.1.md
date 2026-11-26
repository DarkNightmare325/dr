# 26 — PostgreSQL Relational Schema and Safe Migration Design v0.1

## Status and evidence

This is a source-grounded target design proposal. It is not a frozen ERD, schema migration, or implementation authorization.

Audited application source:
- Branch: feature/treatment-picker-per-user-permissions-currentbase-20261125
- Commit: 6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50
- Current storage implementation: electron/sqlite-store.cjs
- Domain types: src/types/index.ts
- Current SQLite schema version: 26

The current SQLite store has 20 principal collection tables, plus settings/counter/schema metadata and a separate referral table. Most principal tables still store each complete entity in payload_json; a limited set of searchable/relationship attributes are duplicated into ordinary columns. Several indexes extract values from JSON using json_extract. The getItem(collection) path reads every row in a collection, parses every payload and returns a full array. The referral migration (schema v18) is a partial normalization step, not a complete relational domain model.

The PostgreSQL rewrite must not merely move these collection payloads into PostgreSQL JSONB. Business entities and relationships must become first-class relational rows with constraints and purpose-specific queries. JSON/JSONB may be used only for bounded auxiliary metadata or deliberate immutable snapshots where a stable relational schema is not the right representation; it must not be the primary storage model for patients, appointments, treatments, receipts, claims, payroll, inventory or permissions.

## 1. What the current database actually stores

### 1.1 Principal SQLite collections

Current COLLECTIONS registry:
1. users
2. patients
3. appointments
4. treatments
5. payments
6. installment_plans
7. insurers
8. tariffs
9. claims
10. insurance_receipts
11. expenses
12. staff
13. shifts
14. doctor_commission_payments
15. doctor_payroll_payments
16. inventory
17. inventory_tx
18. options
19. features
20. audit

Additional storage objects include:
- clinic_settings for identity and workday;
- patient_referrals added at schema migration v18;
- collection_state and collection_counters;
- financial_currency_metadata;
- schema_migrations.

The schema version is 26. It has a history of additive migrations from v1–v26, including many JSON-expression indexes. New relational tables should not inherit the old collection/ordinal/whole-payload design.

### 1.2 Current field placement risks

Examples directly visible in the audited code:
- Patient profile and medical fields are combined in a large Patient object; dental chart and referral letters started as nested arrays.
- Appointment records store optional file number plus copied patient/doctor names and contact details.
- One TreatmentRecord shape stores both performed clinical work and a non-financial insurance billing child using serviceRole/parent ID.
- InstallmentPlan embeds all installment rows; payment receipts point to plan/installment IDs.
- InsuranceClaim includes copied patient/insurer/treatment display data and decision/submission workflow fields.
- Staff records embed payroll adjustments, salary payments and doctor commission rate history.
- StaffShift holds multiple doctor IDs and names in arrays plus a shift-unit count.
- Doctor commission payments (legacy single model) and doctor payroll payments (new bucket/allocation model) coexist.
- InventoryItem stores current quantity; InventoryTransaction is a separate append-only list. New item creation can initialize quantity without a matching opening movement.
- Audit payload contains a mix of Jalali timestamp, optional UTC timestamp, actor, target, outcome, changed fields and previous/new values.

These shapes are not all wrong as UI types, but they should not be copied into the database as one nested JSON object per entity.

## 2. Recommended relational subject areas and table inventory

Names are conceptual. Final column types, nullable constraints, unique constraints and cardinality must be checked against all current workflows before ERD approval.

### 2.1 Clinic identity, users, devices and permissions

| Proposed table | Purpose and important relationships |
|---|---|
| clinic_instance | One row for stable clinic_instance_id, clinic identity, configured timezone, setup/installation state and schema identity. |
| staff_members | Staff identity and employment status; exists independently from login account. |
| user_accounts | Username, password hash, active state, role label, must-change-password and optional FK to staff. Password hashes only; never plaintext. |
| permission_catalogue | Versioned stable permission ID, unique Persian label, description, category, assignable/fixed/system status. |
| user_permission_grants | One row per user/permission grant; unique(user_id, permission_id), with actor/time and grant/revoke history. |
| role_templates | Role label and template version; not dynamically inherited at authorization time. |
| role_template_permissions | Versioned permission set used only when explicitly applying/previewing a preset. |
| user_resource_scopes | Optional explicit user-level patient/doctor/insurer/payroll/date scopes, only if approved under R-07. Do not bury data scopes in role-specific code. |
| user_sessions | Server-issued session ID/hash, user, expiry, revocation, device, authentication metadata. |
| client_devices | Enrolled client/device identity, Host certificate binding, clinic identity, enrollment/revocation state. |
| feature_flags, feature_lock_events | Current lock state plus append-only actor/reason history. |
| configurable_options | Typed clinic dropdown values and ordering/active state. |
| clinic_settings | Small typed singleton settings not belonging to an operational entity. Large/structured values should be normalized if they become queryable business data. |

D-016 should be represented by saved per-user grant rows. Do not calculate a user's effective grants by unioning the role template at login. The role label and effective grants are separate concepts. Fixed Manager-only commands must be marked non-assignable in the catalogue and enforced in Host command policy.

### 2.2 Patient, referral, clinical and appointment records

| Proposed table | Purpose and relationships |
|---|---|
| patients | Ordinary identity/demographics, unique file number, normalized unique national ID, primary-doctor FK, active/archive state and registration date. |
| patient_medical_profiles | Medical-history fields if separation is useful for access control; one-to-one patient FK. |
| patient_dental_chart_surfaces | One row per patient + FDI tooth + surface (unique key); avoid an unvalidated nested chart object. |
| patient_referral_letters | First-class referral ID, patient FK, insurer FK, referral number, issue/expiry Jalali dates, franchise/cap terms and status. |
| referral_evidence | Pre/post/CBCT evidence status and optional attachment metadata linked to referral; only if separate lifecycle is needed. |
| appointments | UUID, nullable patient FK for prospect, doctor FK, Jalali date, local time, duration, status, cancellation/archive fields and original visitor snapshot. |
| appointment_events | Optional immutable history of reschedule, cancellation, link/unlink corrections and state transitions. |
| treatment_events | Clinical performed-service event: patient, doctor, assistant, tooth/surfaces, service description, clinical date/time, notes, creator, hidden flag and Mode D domain flag. |
| treatment_financial_snapshots | Immutable per-treatment calculation inputs/results: gross G, insurer base B, franchise, pre-cap share, cap snapshot, patient share, discounts and net payable; amounts are integer Rial. |
| treatment_tariff_snapshots | Exact tariff code/name/version/amounts used at treatment time. Historic treatment results cannot change when tariff rows are edited/deactivated. |
| treatment_corrections | Future history-preserving correction events, only after W-04 correction policy is approved. Do not implement as UPDATE/DELETE on the original treatment. |

**Important treatment normalization:** Do not model the current performed row and its insurance billing-only child as two independent clinical treatments. Model one performed clinical event and one or more related insurer claim/service lines. This avoids duplicating tooth/clinical history and makes the financial exclusion rules explicit.

Mode D remains a real clinical treatment event, with patient responsibility exactly zero and insurer-side capped claim amounts only. Reception-filtering is a domain invariant enforced in Host query/projection services, not a user-editable field-level grant.

### 2.3 Insurers, contracts, tariff versions and claims

| Proposed table | Purpose and relationships |
|---|---|
| insurers | Insurer identity only; separate from contract/version lifecycle. |
| insurance_contracts | Insurer FK, contract number, effective dates, expiry, terms, active state and immutable history. |
| tariff_versions | Insurer/contract FK, version label, validity dates and lifecycle (draft/active/inactive). No built-in default rows. |
| tariff_lines | Version FK, service code/name and integer Rial price/share values; unique within the approved version identity. |
| claim_batches | Insurer, batch number, submitted date, actor and state. |
| insurance_claims | Claim linked to performed treatment, referral, insurer and tariff snapshot, with submitted/accepted/rejected/decision/closure workflow. |
| insurance_claim_decisions | Append-only decision history, accepted/rejected amounts, choice, actor, date and reason. |
| insurance_receipts | Append-only insurer cash receipt rows linked to claim and insurer; multiple partial receipts allowed under claim limits. |
| claim_evidence | Required claim/referral photo/evidence status and attachment metadata. |

The target model must separate the claim's workflow state from its financial receivable state. Closing a claim-worklist item must not erase an unresolved insurer receivable. Mode D rejected amounts remain insurer receivable and never become patient debt.

Fresh database and upgrade migrations must not add insurer, contract, tariff version, or tariff line rows. Tariff deactivation affects new treatment selection only and never changes the exact tariff snapshot already referenced by historic treatment/claim records.

### 2.4 Payments, patient balances, ledger and installments

| Proposed table | Purpose and relationships |
|---|---|
| payment_receipts | One receipt record with allocated human receipt number, patient FK, gross/discount/net/cash/card, payment method, tracking, date/time and trusted actor. |
| receipt_discounts | Optional normalized discount detail: type/category/reason, employee/doctor attribution and approved salary-deduction metadata. |
| receipt_allocations | Explicit relation from money/discount event to patient obligation, treatment, installment or down-payment where applicable. Exact semantics need financial reconciliation first. |
| patient_ledger_entries | Append-only patient subledger for treatment charges, credits, receipts, discounts, installment transfers, insurer-decision transfers and corrections. Unique source-event relation prevents duplicate posting. |
| financial_journal_entries / financial_journal_lines | Clinic-wide double-entry accounting only if the audited accounting rules support a fully reconciled chart of accounts; do not invent accounting postings before the finance audit. |
| patient_balance_projections | Transactionally updated summary for fast reads; rebuildable from immutable ledger. Not an independent editable source of truth. |
| installment_plans | Patient FK, plan number, principal/total, down-payment, status, created actor/time, transfer state. |
| installment_schedule_items | One row per due item: sequence, due Jalali date, amount, paid amount and derived status. |
| installment_payment_links | Link one receipt to one or more installment item allocations; supports partial payments and reversal trace. |
| installment_balance_projections | Patient installment due summary, updated with plan and receipt transactions. |

All amounts remain integer Rial. Positive patient balance means debt; negative means patient credit/prepayment. Ordinary overpayment must remain valid. Zero receipt is a discount/write-off event with no cash/card received and cannot create patient credit.

The financial subledger and projection update belong to the originating command's transaction. The projection must be re-buildable and periodically reconciled. A receipt reversal appends a compensating posting; it does not delete the original receipt.

**Do not finalize the journal design yet.** The current app is a patient-balance and operational accounting model, not evidence that every financial category already has a complete double-entry chart of accounts. First trace expenses, insurer receivables, payroll, cash/card and adjustments, then present a validated ledger/journal design.

### 2.5 Staff, shifts and payroll

| Proposed table | Purpose and relationships |
|---|---|
| staff_compensation_terms | Effective-dated salary model, base/overtime rates and bank/payment configuration; no overwriting historical terms. |
| doctor_commission_rate_history | Effective-dated free/franchise/insurance rates, insurance basis and payout cadence per doctor. |
| staff_shifts | Assistant, Jalali date, time window, attendance, overtime and creator. |
| shift_doctor_assignments | One row per covered doctor; shift units equal assignment count. One assistant covering two doctors produces two pay units. |
| payroll_adjustments | Append-only additions/deductions and explicit decision about whether deduction applies to salary. |
| employee_payroll_payments | Salary period/payment rows; payment-to-expense/ledger relation is atomic. |
| doctor_commission_period_accruals | Calculated historical accrual per doctor/bucket/period, built from approved basis and effective rate. |
| doctor_commission_payment_allocations | Payment allocation by free/franchise/insurance bucket and purpose. |
| payroll_expense_links | Link payroll payment to its matching expense/journal event; internal to the payroll command. |

Do not treat the embedded arrays in current Staff records as the authoritative relational model. Preserve legacy payment history during migration, but map legacy doctor commission payments separately from the newer bucket-based doctor payroll flow until a reconciled consolidation policy is approved.

### 2.6 Inventory, expenses, workday and audit

| Proposed table | Purpose and relationships |
|---|---|
| inventory_items | Item metadata, unit, threshold and active status. |
| inventory_movements | Immutable opening, inbound, outbound and (after approval) correction entries with actor/reason. |
| inventory_balance_projections | Current quantity by item, updated with movement in the same transaction and rebuildable from movement ledger. |
| expenses | Ordinary expense identity, amount, category, date, method and actor. Payroll-linked expenses are referenced from payroll events, not independently permissioned child writes. |
| work_days | One row per clinic-local Jalali business date and open/closed status. |
| workday_close_snapshots | Immutable close snapshot and reopen history; one close/reopen command writes snapshot and audit atomically. |
| audit_events | Append-only actor/command/target/outcome/reason/time and approved before/after metadata. No end-user update/delete. |
| idempotency_records | Clinic + actor + command + idempotency key, request digest and committed result reference for retry-safe commands. |
| business_number_counters | Transactional per-clinic counters for patient file, receipt, installment plan, claim batch and any other sequential human number. |
| backup_manifests | Backup identity, clinic ID, schema version, timestamp, encryption/integrity metadata and verification result. |

An item created with nonzero opening quantity must create its opening movement within the same item-create transaction. Inventory quantity is a projection, not a separately editable truth.

## 3. Data type and constraint decisions

### 3.1 Identifiers and money

- Durable entity primary keys: UUID.
- Business numbers: separately allocated integer sequences/counters; never use MAX(number)+1.
- Amounts: integer Rial in BIGINT, with CHECK constraints for domain-specific nonnegative/positive amounts; signed patient balance is permitted for credit.
- Percentage values: exact numeric precision (for example NUMERIC(5,2) for 0–100 with range validation), not binary float.
- Counts/durations: bounded integers.
- Foreign keys: ON DELETE RESTRICT for clinical/financial/history-bearing records; use soft status/archive fields or explicit correction events. Do not cascade-delete a patient's history.

### 3.2 Jalali business date — conflict requiring technical resolution

Owner decision D-003 explicitly chooses Jalali dates as the primary business-date semantics and says not to silently convert the decision to Gregorian-only storage. The previous architecture charter currently recommends PostgreSQL DATE storage plus Jalali UI conversion. That is not yet reconciled with D-003 and must not be treated as approved.

Options to compare:
1. **Canonical Jalali domain:** a PostgreSQL domain over fixed-width YYYY-MM-DD text, with a strict immutable validator for Jalali month/day/leap-year rules. Fixed-width zero-padded values sort lexically and support B-tree range indexes. All day/month arithmetic (10-day warnings, one-month expiry, next-day block, Jalali month/year boundaries) must use one tested calendar library/service; do not approximate one Jalali month with 30 days.
2. **Gregorian DATE as physical canonical:** store a PostgreSQL DATE and convert all user Jalali input through one validated library. This has native date functions/indexes but contradicts the owner's stated preference for Jalali as primary storage semantics unless the owner explicitly approves the technical interpretation.
3. **Dual stored date columns:** keep Jalali and Gregorian values. This risks drift unless one is generated/validated automatically; do not use two independently editable sources of truth.

Recommendation for the next technical review: prefer option 1 to respect D-003, prove correct sorting/range filtering/leap-year arithmetic in PostgreSQL tests, and use Gregorian conversion only at integration boundaries that require it. If a proven DB/library implementation cannot safely support the required arithmetic, present the trade-off to the owner before changing the canonical decision.

Store absolute event/security timestamps as UTC TIMESTAMPTZ. Store clinic-local business time as local TIME or a fully qualified instant only where the workflow requires an actual instant; bind conversions to the clinic's configured timezone, not the Windows/client machine timezone.

### 3.3 Constraints and indexes

Required relational constraints include:
- unique normalized patient national ID and patient file number;
- unique username (case-insensitive normalization);
- valid active staff link for user account, according to approved role/link policy;
- explicit FKs for doctor, assistant, referral, insurer, tariff version, performed treatment, claim, receipt, installment and inventory item;
- tariff version and line uniqueness within approved insurer/version/service key;
- payment and insurer receipt limits checked in transaction, not only UI;
- appointment time interval conflicts for same doctor and linked patient under concurrency;
- no negative stock after outbound movement;
- accepted + rejected claim amount cannot exceed the approved claim base;
- no Mode D patient debt/discount/credit posting from franchise or cap excess;
- append-only constraints/Host policy for financial, clinical audit and inventory history.

Index actual query paths after EXPLAIN/benchmark:
- patient national ID/file number/normalized names/phone;
- patient + Jalali date for treatment/payment/referral history;
- doctor + Jalali date + start time for appointments;
- insurer + version + service code for tariff selection;
- claim status/insurer/batch/referral;
- patient ledger + date/source event;
- payroll doctor/employee + period;
- inventory item + movement date;
- audit actor/command/target/UTC timestamp.

Do not add table partitioning on day one. Benchmark realistic clinic volumes and queries first. Prevent whole-table React/Context hydration with keyset pagination, indexed bounded queries and typed projections.

## 4. Safe SQLite-to-PostgreSQL migration

### Stage 0 — Preserve and freeze source

1. Identify the exact clinic database, running app version, SQLite schema migration version (expected current max 26 at the audited branch), currency marker and clinic identity.
2. Stop concurrent writes for the migration window.
3. Create and verify an encrypted, portable, independent pre-migration backup and retain the original SQLite database/key/recovery artifacts untouched.
4. Run SQLite integrity and foreign-key checks; record collection counts, counters and financial totals.
5. Re-open the copied source in read-only mode for extraction; never migrate from a live mutable file.

### Stage 1 — Preflight and staging

1. Validate schema history is contiguous and not newer than the migrator.
2. Validate financial_currency_metadata is IRR; never infer or rescale تومان/Rial values.
3. Extract each collection and every nested array into deterministic staging rows; include source collection, source record ID, nested path and source order for traceability.
4. Normalize Persian/Arabic digits and patient national-ID strings consistently. Detect duplicate/invalid normalized IDs; do not silently pick one.
5. Resolve references by stable UUID where present. Map legacy file numbers only as business identifiers, not as target foreign keys.
6. Record missing patient/insurer/doctor/tariff/referral/claim/installment/shift references in a migration issue table; do not silently fabricate parent rows.
7. Detect duplicate or conflicting referral data because schema v18 added a separate patient_referrals projection while the Patient payload may also still contain referralLetters. Choose one canonical source after comparing content; do not double-import the same referral.
8. Convert embedded plans/installments, staff payroll arrays, commission history and shift doctor arrays into related target rows with stable migration source IDs.

### Stage 2 — Transform and insert

1. Migrate clinic identity/settings and schema metadata.
2. Insert users/staff and resolve account-staff FKs without creating default user accounts.
3. Insert insurers/contracts/tariff versions/lines with their existing IDs/relationships; do not seed missing insurers or tariffs.
4. Insert patients, medical profiles, dental surfaces, referrals and prospect/linked appointments.
5. Insert performed treatment events, financial/tariff snapshots, claim lines/batches/decisions and insurer receipts. Preserve Mode D flags and historic amounts exactly.
6. Insert payment receipts, discount facts, installment plans/items/receipt links and immutable patient-ledger postings.
7. Insert expenses, payroll adjustments/payments, commission history/legacy payments, shifts/doctor assignments and inventory items/movements.
8. Insert audit events and permission grants using explicit legacy-to-new mapping. Do not map permissions by Persian label alone and do not auto-grant an ambiguous replacement.
9. Rebuild balance/stock projections from authoritative events; compare to source projections and report any mismatch.

Use a migration batch ID and a unique source mapping on source system + source collection + source record ID + nested path so the job is idempotent. A retry must resume or reproduce the same target rows rather than duplicate them.

### Stage 3 — Reconciliation gates (must pass before cutover)

| Domain | Reconciliation evidence |
|---|---|
| Patients | source/target counts; file-number equality; normalized national-ID uniqueness; active/archive counts |
| Referrals | embedded and separate source rows reconciled once; patient/insurer FK validity; issue/expiry terms |
| Appointments | row counts/statuses; prospect vs patient-linked counts; original snapshot/creator/date preserved |
| Treatments | performed clinical count vs insurer billing-line count; Mode D count; all original amounts/flags/tariff/referral snapshots preserved |
| Patient finance | per-patient debt and credit balances; treatment charges, discounts, receipts, reversals and installment transfers reconcile to the Rial |
| Receipts | receipt count/number uniqueness; gross = net + discount; cash + card = net; zero receipts contain no collection; installment links preserved |
| Claims | submitted/accepted/rejected/received totals; accepted + rejected limits; unresolved receivables preserved; Mode D rejections never charged to patient |
| Payroll | employee/doctor payment totals and allocations; legacy/new commission records mapped without double-counting; shift units match assigned doctors |
| Inventory | item count/status; opening quantity and movement ledger reconciliation; current quantity = sum of opening + in/out/correction movements |
| Audit | row count/order; actor/time/action/outcome/target; no lost or synthetic success event |
| Users/permissions | account count and staff link; each old grant mapped explicitly, ambiguous grants remain absent and are surfaced for Manager review |

A reconciliation mismatch blocks cutover. Never fix financial differences by changing patient balance manually or scaling all data by 10.

### Stage 4 — Cutover and rollback

1. Complete a full dry run on a copy and produce a signed/hashed migration report.
2. Obtain owner/Manager approval of the migration report and permission mapping.
3. Stop all app processes and freeze the SQLite source.
4. Apply the final deterministic migration to PostgreSQL; run all reconciliation gates again.
5. Verify Host health, database constraints, login, role projections, patient/treatment/receipt workflows, backup and restore on the migrated copy.
6. Switch Host/client configuration to PostgreSQL only after all gates pass. There is no production SQLite/PostgreSQL dual-write mode.
7. Retain the original encrypted SQLite snapshot read-only until the owner accepts the migrated release and the rollback window expires.
8. If any cutover validation fails, stop the Host and return to the untouched source snapshot/previous version. Do not start a partially populated clinic database or silently create a fresh clinic.

## 5. Scale and performance acceptance

The rewrite is not scalable merely because PostgreSQL is installed. Required acceptance:
- no full-collection hydration at login or module entry;
- indexed keyset pagination and bounded filters for patients, appointments, treatments, payments, claims, payroll, stock and audit;
- query plans tested with realistic 100k/1m-row synthetic datasets where applicable;
- concurrency tests for two receptionists creating patients/appointments/receipts simultaneously;
- transaction tests for stock, payment, claim receipt, referral cap and payroll allocation conflicts;
- connection pool, statement timeout, transaction timeout, bounded API payloads and cancellation of abandoned queries;
- operational monitoring for DB size, slow queries, lock waits, disk space, backup age, host heartbeat and migration version;
- measured performance budgets for common searches and record opening, set before the release test cycle.

Do not introduce partitioning, caches or asynchronous write queues without benchmark evidence and explicit consistency design.

## 6. Approval gate

Before PostgreSQL schema migrations or production data migration:
1. finish the financial correction/reversal semantics and ledger reconciliation;
2. resolve the Jalali physical date representation under D-003;
3. freeze the ERD and field dictionary against all current domain types and actual writes;
4. approve command/permission and per-account scope matrix;
5. approve the migration rehearsal report, rollback path and Host/client installer plan;
6. run migration and scale tests on a copy only.

No source code, PostgreSQL schema, installer, user grant, existing SQLite database or clinic data was changed in this document.
