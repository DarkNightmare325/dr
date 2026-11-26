# 32 — Canonical Relational Entity and Constraint Catalogue v0.1

## Status and source baseline

This document consolidates the logical relational model from documents 26 and 29 into a single table/relationship catalogue, and aligns it with the Host transaction contract in documents 30 and 31.

- Audited application source: feature/treatment-picker-per-user-permissions-currentbase-20261125
- Audited source commit: 6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50
- Current SQLite schema at the audited baseline: v26
- Permission baseline: 159 canonical command/query IDs in catalogue v0.3 and command matrix v0.2
- Date semantics: owner decision D-003, with canonical Jalali storage recommendation in document 28

This is a logical schema specification. It is not executable DDL, a PostgreSQL migration, or authorization to change the application. Exact check constraints and unresolved business formulas remain subject to the approval gates at the end.

No application code, SQLite schema, PostgreSQL database, installer, account, permission grant or clinic data has been changed.

## 1. Schema-wide rules

### 1.1 One clinic database

D-001 specifies one clinic database per installation. The database is not a shared multi-tenant database:

- clinic_instance contains exactly one authoritative clinic identity row.
- Business tables do not repeat a redundant clinic_id column unless a concrete cross-instance or isolation need is proven.
- Sessions, device enrollment, idempotency records, backup manifests and migration records bind to the stable clinic_instance_id.
- A client may never create a second clinic identity because the Host is unreachable or an existing database fails to open.

### 1.2 Identifiers, money and dates

- Durable entity identifiers are UUID primary keys. Preserve a valid legacy UUID where possible.
- Human-readable file, receipt, plan and batch numbers are separate business identifiers allocated through business_number_counters; they are never foreign keys and are never calculated with MAX(number)+1.
- Monetary amounts are integer Rial in signed or nonnegative BIGINT columns according to the field's meaning. The database stores no Toman amount and never silently multiplies/divides legacy values by ten.
- Percentages and commission rates use exact NUMERIC, with explicit bounds; never use floating-point types for money or percentages.
- Jalali business dates use canonical fixed-width ASCII YYYY-MM-DD JalaliDate per documents 28 and 36. The current engine recommendation is jalaali-js@2.0.1 (Borkowski); the exact year range and PostgreSQL validator must pass the cross-engine golden tests before DDL freeze. Do not use PostgreSQL DATE as a silent substitute for the owner's Jalali business-date semantics.
- Absolute event, login, audit, backup and security timestamps use TIMESTAMPTZ. Appointment and shift wall-clock values use local time plus the configured clinic timezone; a client PC's timezone is not authoritative.
- Nullability must express a real business state. Avoid empty-string sentinels, Persian digits in stored dates, and duplicated copies of mutable names/balances.

### 1.3 Relational and historical integrity

- Independently created, searched, referenced, reported, permissioned or financially meaningful records are first-class relational rows.
- Child arrays in the current JSON payloads become child tables with explicit foreign keys and uniqueness rules.
- Operational JSONB is not used for patient, treatment, payment, claims, tariffs, payroll, shifts, inventory or permission records.
- JSONB is limited to bounded immutable snapshots (for example, a copy of an external claim submission), bounded before/after audit values, or non-queryable ancillary metadata with a documented schema/version.
- Clinical, financial, claim, payroll, inventory and audit history is never cascade-deleted. Use status/archive/correction events and ON DELETE RESTRICT.
- New commands store actor foreign keys to user_accounts.id and staff/doctor/assistant foreign keys to staff_members.id. Immutable historical records also preserve the display-name snapshot that was true when recorded. For legacy rows whose source has only a creator/submittedBy/paidBy/closedBy name string and no stable user ID, leave the new actor FK null and preserve that exact string in a clearly named *_label_snapshot column. Never guess an account by matching names; never use a display name for authorization or joins.
- Derived amounts, balances, paid status, current stock, last-visit date and current receivable are projections. Their source events remain authoritative.

## 2. Logical relationship map

The main relationship graph is:

    clinic_instance (one row)
      ├── user_accounts ──< user_permission_grants >── permission_catalogue
      │       ├── user_sessions >── client_devices
      │       └── staff_members (optional account link)
      ├── patients
      │    ├── patient_medical_profiles
      │    ├── patient_medical_conditions / allergies / medications
      │    ├── patient_dental_chart_surfaces
      │    ├── patient_insurance_policies
      │    ├── patient_referral_letters ── insurers / insurance_contracts
      │    ├── appointments (nullable patient for prospects)
      │    ├── treatment_events
      │    │    ├── treatment_surfaces
      │    │    ├── treatment_financial_snapshots
      │    │    ├── treatment_tariff_snapshots
      │    │    └── insurance_claims ── claim_batches / decisions / receipts
      │    ├── patient_ledger_entries ── payment_receipts / allocations
      │    └── installment_plans ── schedule_items / payment_allocations
      ├── insurers ── insurance_contracts ── tariff_versions ── tariff_lines
      ├── staff_members ── compensation_terms / shifts / payroll / commission
      ├── inventory_items ── inventory_movements ── inventory_balance_projections
      ├── expenses / work_days / feature_flags / configurable_options
      ├── audit_events / business_number_counters / idempotency_records
      └── backup_manifests / attachments

The graph is logical rather than a literal SQL diagram. The following sections define table ownership and mandatory relationships.

## 3. Host identity, service, migration and audit tables

| Table | Core columns and relationships | Integrity / lifecycle |
|---|---|---|
| clinic_instance | UUID PK; stable clinic identity; license/setup state; IANA timezone; created/updated UTC | Exactly one row per installed clinic DB. Stable ID survives Host replacement and restore. No automatic re-provisioning when an existing DB is missing. |
| clinic_settings | Typed singleton/settings rows for working hours, clinic contact and small configuration values | Only bounded typed settings belong here. Queryable business data, options, holidays, financial state, backup manifests and images belong in their own relations. |
| clinic_brand_assets | UUID PK; clinic FK; asset kind; attachment FK; logo dimensions/content hash; updated actor/time | Logo bytes live in protected attachment storage, not in a base64 data URL in clinic_settings. |
| business_number_counters | PK number_kind; next integer; last allocated value; updated UTC | One counter per number kind. Update-and-return inside the business transaction; unique constraints on each target business number. Never reset on archive or migration retry. |
| idempotency_records | UUID PK; clinic ID; actor user ID; command ID; client idempotency key; request digest; committed result reference; created UTC | Unique (clinic, actor, command, idempotency key). A repeated key with the same digest returns the original committed result; same key with a different digest returns conflict. Insert/update in the same transaction as the command. |
| financial_source_events | UUID PK; source kind; actor; effective Jalali date; created UTC; correction/reversal link | Stable relational parent for a financial event. Patient and insurer subledger rows reference this FK instead of storing a polymorphic source type/UUID pair. |
| audit_events | UUID PK; optional actor user FK; actor_name_snapshot; UTC instant nullable; source Jalali timestamp/metadata; command ID; target type/UUID; outcome; reason; correlation ID; approved bounded before/after snapshots | Append-only. Successful mutation audit joins the business transaction. Security-denial logging uses a separate append-only path. Preserve legacy actorId only through an exact source-account mapping and actorName as a snapshot; no name-based account matching. Do not invent UTC from Jalali wall time. No clinic-user update/delete. |
| attachments | UUID PK; content hash; encrypted object/file key; media type; byte length; upload actor/UTC; scan/verification state | Binary bytes live in protected Host attachment storage, not as large DB blobs. The API returns authorized attachment content, never raw Host paths. FK RESTRICT from evidence/document records. |
| backup_manifests | UUID PK; clinic ID; UTC/Jalali backup time; schema/catalogue/app/Host/calendar/backup-format versions; object hashes/sizes; verification state; protected key-envelope metadata | Successful backup only after integrity and decryptability verification. Daily local copy with 7-day retention is baseline; second physical/off-site encrypted copy remains owner decision. |
| schema_migrations | version PK; migration name/hash; started/finished UTC; result; Host build | Updated only by the privileged migration identity. Runtime DB role has no DDL or migration-table write permission. |
| migration_source_map | source system/schema; source collection; exact legacy source record ID as TEXT; nested path/source ordinal; target table; target UUID; batch UUID | Unique (source system, source collection, exact source record ID, nested path). Source IDs may be prefixed strings rather than UUIDs; preserve them exactly and map to deterministic target UUIDs. Makes parent/child migration deterministic and retry-safe. |
| migration_issues | batch UUID; source locator; issue code/severity; redacted diagnostic; resolution state/approval reference | Any unresolved blocking issue prevents cutover. Keep raw sensitive values only in the encrypted migration evidence package when essential. |
| work_days | UUID PK; unique Jalali business date; open/closed state; optional opened/closed local TIME; optional UTC instants only when source event supplies a real absolute instant; optional actor FKs; closed_by/reopened_by label snapshots; reopen reason | One row per clinic business date. Host date service and clinic timezone determine the current date. Preserve legacy Jalali wall-clock strings as date + local time where valid; preserve source actor labels; never fabricate UTC instants or an opening actor. |
| workday_events | UUID PK; workday FK; open/close/reopen event; actor FK nullable; UTC instant nullable; Jalali business date/local time; reason | Append-only for future transitions. Migration creates historical events only when source audit rows prove the transition; a legacy current-state snapshot alone does not manufacture a full open/close timeline. Reopen requires reason. |
| workday_close_totals | workday FK; typed total category; currency; integer Rial amount/count; snapshot version | Structured totals, not one opaque JSON snapshot. Unique workday + category + snapshot version. |

The operational PostgreSQL runtime identity must have only required DML/sequence/function permissions. A separate migration identity owns schema changes and is invoked only by the signed Host installer/upgrade path.

## 4. Accounts, staff, permissions and device trust

| Table | Core columns and relationships | Integrity / lifecycle |
|---|---|---|
| staff_members | UUID PK; name; normalized HR national ID; contact; position; employment status; start Jalali date; notes | Employee identity exists independently of a login. HR national-ID protection remains separate from patient NID. Deactivation preserves payroll/shift history. |
| staff_payment_details | UUID PK; unique staff FK; bank/payment details; updated actor/UTC | Separate restricted projection. Never returned by a general staff-directory query. |
| staff_compensation_terms | UUID PK; staff FK; pay model; exact base/overtime rate; pay unit; effective-from/to Jalali dates; creator FK/label snapshot; source/version reference | Effective-dated. New terms require an explicit effective-from date. Legacy current payModel/baseRate/overtimeRate values without their own effective date remain migration facts until the Manager approves a prospective effective date; never substitute the staff employment start date. No overwriting a historical term already used in payroll. First new compensation terms are part of staff creation. |
| user_accounts | UUID PK; normalized unique username; full name; optional avatar/attachment reference; password hash; active state; role label/title; must-change-password; optional unique staff FK; tooth-number display preference; legacy permission-schema version metadata; optional legacy last-login Jalali value; created/updated actor/UTC | Password verification is Host-only. Role label is informational/preset selection, not a security inheritance source. Tooth display is a preference only. Legacy permission-schema version is migration evidence, not a runtime authorization rule. At least one active Manager remains. Multiple Managers require the explicit secured management flow. |
| permission_catalogue | Stable permission ID PK; localized label; description; category; assignable/fixed/system status; catalogue version | Seed only the static 159-command permission catalogue through versioned migration. Fixed Manager-only/security actions are non-assignable. No page-parent permission hierarchy. |
| user_permission_grants | UUID PK; user FK; permission FK; current active grant state; grant/revoke actor/time; unique user + permission | Effective permissions are explicit per-user rows. They are not unioned from role at login. Changes take effect on accepted commands after grant transaction commit. |
| user_permission_grant_events | UUID PK; user FK; permission ID; grant/revoke event; actor; UTC; reason; related batch/audit ID | Append-only history for each permission edit. Batch permission apply/change is atomic. |
| role_templates | UUID PK; role label; template version; display name; active state | Preset source only. Applying a preset is an explicit action with a before/after grant preview. |
| role_template_permissions | Template FK; permission FK; template version | Unique template/version/permission. Never checked as a live inherited grant. |
| user_resource_scopes | User FK; resource family; scope type; optional Jalali date range; updated actor/UTC | Add only after R-07 approval. It records scope mode, not a polymorphic target UUID. Exact targets live in resource-specific tables below. |
| user_scope_patients | User FK + patient FK; optional Jalali from/to range | Unique user + patient. Use for explicit patient allowlists only when scope type requires selected patients. |
| user_scope_doctors | User FK + staff/doctor FK; optional Jalali from/to range | Unique user + doctor. Supports doctors/assistants assigned to one or more doctors. |
| user_scope_insurers | User FK + insurer FK; optional Jalali from/to range | Unique user + insurer. No unvalidated resource ID. |
| user_scope_employees | User FK + staff FK; optional Jalali from/to range | Unique user + employee. Own-record scope can be derived from the authenticated account/staff FK; selected employee scope is stored here. |
| client_devices | UUID PK; clinic ID; device display name; public key/certificate fingerprint; enrolled/revoked state; enrolled actor/time; expiry/rotation data | Device key is generated and held locally. Never copy Host or PostgreSQL private credentials to a client. Revocation invalidates all its sessions. |
| client_device_events | UUID PK; device FK; enrollment/approval/rotation/revoke event; actor/time; old/new fingerprint; reason | Append-only device trust history. Revocation is immediate for subsequent requests and invalidates all device sessions. |
| host_license_state | Stable clinic FK; license product/tier; Host entitlement; device-slot limit; validity/grace state; signed license reference; last verification UTC | One authoritative Host-side license record. Never store license authority only in Electron client state or bind database recovery solely to the old hardware fingerprint. |
| security_guard | Singleton key; security version; updated UTC | Transaction lock target for Manager account creation/deactivation/role boundary and global security changes. Lock before checking active Manager count; never trust a stale cached count. |
| user_sessions | UUID/session ID; user FK; device FK; clinic ID; token hash; created/last-seen/expiry/revoked UTC; auth-strength metadata | Store token hashes, not raw reusable tokens. Sessions are bound to user + device + clinic. Token/session checks occur on each request. |
| account_security_events | UUID PK; account/device FK; event kind; actor; UTC; reason and audit correlation | Append-only security event stream for login, lockout, password reset, account status and session/device revoke. |

Patient national ID is stored as normalized ordinary profile data in patients; it has no separate permission ID and no special redaction. Staff HR national ID is a different data class and retains its own restricted projection.

The permission catalogue and current grant rows must be checked against the 159 command/query IDs in documents 22/23. The Host may enforce fixed security workflows such as Manager recovery/device trust centrally; these are not checkbox grants available to an ordinary account.

## 5. Patient, medical record, referral and appointment tables

| Table | Core columns and relationships | Integrity / lifecycle |
|---|---|---|
| patients | UUID PK; unique file number; normalized unique national ID; first/last/father name; Jalali birth/registration dates; gender; phone/mobile; address; organization name; job/education/marital/acquaintance/referrer fields; primary doctor FK; insurance number/expiry; active/archive state; notes; legacy image-handover state if still used | National ID is unique when present and format-validated. Patient number allocated by counter. No deletion of financial/clinical history. Preserve the source imagingHandedToReception value; if the clinic needs an event history, add a typed patient_image_handover_events relation rather than inventing historic events. |
| patient_medical_profiles | Unique patient FK; medical history summary; known clinical profile metadata; updated actor/UTC | Access is governed by medical-history commands. Keep distinct from the ordinary demographic profile. |
| patient_medical_conditions | UUID PK; patient FK; condition code/text; status; recorded date; actor | One row per independently maintained condition. Preserve source order only when needed for user-entered display. |
| patient_allergies | UUID PK; patient FK; substance/description; reaction/severity if captured; state; recorded actor/date | No invented clinical fields: only add coded subfields that current form/data actually supports. |
| patient_medications | UUID PK; patient FK; medication name; dosage/instructions if captured; start/end Jalali dates; active state | One row per medication rather than an embedded JSON array. |
| patient_dental_chart_surfaces | Patient FK; FDI tooth number; surface code; state/last-change actor/time | Unique patient + tooth + surface; validate FDI number and surface values. Display convention is a user preference, not a second chart. |
| patient_insurance_policies | UUID PK; patient FK; insurer FK; policy/insurance number; expiry Jalali date; status | Supports more than one policy/history without copying policy data into every treatment. Confirm exact source fields and current cardinality before DDL. |
| patient_referral_letters | UUID PK; patient FK; insurer/contract FK; referral number; issue/expiry Jalali date; franchise percentage; cap amount; archive/status; creator/time | Cap use is derived from treatment/claim events and serialized by Host. Preserve expiry and terms used by historic treatments. |
| patient_image_handover_events | UUID PK; patient FK; handed-over state/event; actor/time; related attachment/evidence FK nullable | Create future events only when the current workflow needs an auditable change history. A source boolean is migrated to the current patient state; no old event timestamps are fabricated. |
| referral_term_events | UUID PK; referral FK; old/new terms snapshot; effective Jalali date; actor/time/reason | Append-only history when referral expiry/cap/insurer terms are edited. |
| referral_evidence | UUID PK; referral FK; evidence type (pre/post/CBCT); attachment FK; received state; actor/time | Attachment and evidence lifecycle are separate from referral identity. |
| appointments | UUID PK; nullable patient FK; patient-name/phone snapshots; doctor/staff FK plus doctor-name snapshot; Jalali date; local start time; duration; status; follow-up/follow-up-by snapshot; reason; estimate; cancellation reason; explicit soft-delete/archive state; optional creator user FK plus creator-label snapshot; created Jalali/UTC only where source supports it; immutable prospect contact snapshot | A prospect can be created before a patient exists. Link later without changing appointment UUID, creation time, creator, original snapshot or schedule. Preserve legacy creator/doctor/patient labels as snapshots; do not infer a user or patient FK from a matching name. |
| appointment_events | UUID PK; appointment FK; event kind; prior/new schedule or state; actor/time/reason | Append-only schedule/cancel/archive/link history. Terminal appointment linking is denied by default until W-03 is approved otherwise. |

### Insurer, contract and tariff catalogue

| Table | Core columns and relationships | Integrity / lifecycle |
|---|---|---|
| insurers | UUID PK; normalized unique name; notes; active/inactive state; legacy cap amount Rial nullable; creator/time | Empty on fresh install. No insurer, contract or tariff is seeded by code, installer or migration. Preserve legacy insurer capAmount in a clearly marked legacy field for reconciliation only; do not combine it with referral cap or apply it to treatment pricing until its business meaning is approved. |
| insurance_contracts | UUID PK; insurer FK; contract number; effective-from Jalali date; expiry Jalali date; contract state; created actor/time | Recommended form default: prefill expiry as effective-from plus one Jalali calendar month under document 36's clamp rule; Manager may override before save to match the signed document. If no effective-from field exists in the source workflow, use explicit contract issue/registration Jalali date as fallback; never use created_at_utc. Alert is independently calculated one Jalali month before saved expiry. Renewals are separate historical contracts/term versions, not an overwrite. |
| insurance_contract_term_versions | UUID PK; contract FK; version number; effective dates; terms snapshot; actor/time/reason | Append-only versions preserve the terms used by previous referrals/treatments. No hidden default contract. |
| tariff_versions | UUID PK; insurer/contract FK; version label; version_order/display order; effective-from/to Jalali dates; lifecycle status (draft/active/inactive); created/deactivated actor/time | Multiple named versions may exist and are sortable by explicit order, with stable UUID as a tie-breaker. One version-level deactivate action makes every child line unavailable for future selection by virtue of the parent status; no line-by-line grants/toggles are required. Do not impose one-active-version-only unless an explicit contract rule requires it. |
| tariff_lines | UUID PK; tariff-version FK; tariff type; service code/name; Rial prices/shares; exact percentage values where applicable; legacy source-line active flag for migration provenance only | Unique version + tariff type + normalized service code. Add/edit only while draft; activated/used line facts are immutable. No new user-facing line-level active toggle. A version status of inactive makes every child line unavailable regardless of its legacy source flag.

The treatment form selects a specific insurer and active tariff version, then a line from that version. The selected line/version and exact Rial values are copied into the treatment tariff snapshot. Deactivating the version changes only future selection; historic snapshots and claims remain readable and unchanged.

### Patient and appointment query constraints

- Index normalized patient NID, file number, normalized searchable name fields and normalized phone values.
- Use keyset pagination over a stable (sort_key, id) order; do not hydrate the complete patient collection.
- Before insert/update, validate normalized NID uniqueness inside the Host transaction and rely on a database unique constraint as the final race-safe guard.
- Appointment overlap checks acquire transaction-scoped advisory locks for the doctor/date and (when patient-linked) patient/date in a deterministic sorted order, then query overlapping active intervals. The lock and appointment insert/edit commit together. A lock hash collision may serialize unrelated resources but must never allow an overlap.
- A prospect appointment may have patient_id NULL; it must retain a minimal original contact snapshot for later matching/linking. It is not a fake patient row.

## 6. Treatments, tariff snapshots and insurance claims

| Table | Core columns and relationships | Integrity / lifecycle |
|---|---|---|
| treatment_events | UUID PK; patient/doctor FK; doctor-name snapshot; optional assistant FK + assistant-name snapshot; performed service code/name snapshot; service Jalali date/local time; treatment mode A/B/C/D; explicit is_free_by_zero_franchise state; insurer/referral FK and insurer/referral/policy-number/date snapshots; notes; hidden-from-Reception marker/event; optional creator user FK + creator-label snapshot; created Jalali/UTC only where source supports it; status; current clinical version | Represents real performed clinical work once. Do not duplicate a billing-only insurer replacement as a second clinical event. Preserve treating clinician and recording-user labels separately. |
| treatment_clinical_versions | UUID PK; treatment FK; version number; clinical fields snapshot; changed actor/time/reason; current flag | Append-only clinical revision history. Unique treatment + version and one current version per treatment. A clinical edit creates a new version; it never erases the prior clinical record. This does not authorize financial correction. |
| treatment_surfaces | Treatment FK; tooth number; surface code | Child rows for multi-tooth/multi-surface procedures; validated tooth/surface values. |
| treatment_tariff_snapshots | UUID PK; treatment FK; tariff version/line FK where available; exact code/name and applied amounts/rates | Immutable snapshot of the tariff facts used at treatment time. Deactivating a tariff version never changes historic treatments. |
| treatment_financial_snapshots | UUID PK; treatment FK; gross G; insurer base B; franchise; insurer share before cap; cap/used-before/remaining-before/excess; patient share; discount amount/reason/category; is-full-discount flag; referral-cap-overrun-confirmed flag; net payable; source-settled flag retained only for migration reconciliation; created UTC | Immutable calculation inputs/results in Rial. G/B and Mode A/B/C/D rules from document 02 apply. Corrective events are not ordinary edits. |
| treatment_visibility_events | UUID PK; treatment FK; old/new hidden-from-Reception marker; actor/time/reason | Separate audited marker operation. Reception cannot set/change it. Mode D invisibility is a non-overridable query/domain invariant, not dependent on this marker. |
| insurance_claims | UUID PK; treatment FK; insurer/referral FK; tariff snapshot FK; insurer-name/service-code/service-name/tariff-version snapshots; patient identity/contact submission snapshot as required; submitted/closed user FK nullable plus submitted_by/closed_by label snapshots; submission batch number; requested amount; claim workflow/closed state and receivable state | One insurer claim/service line per valid clinical/insurance line. It is not a duplicate clinical event. Preserve exactly what was submitted externally without treating the snapshot as the live patient profile. |
| claim_batches | UUID PK; insurer FK; batch number; submitted Jalali date/time; state; actor/time | Human batch number is counter-allocated and unique. |
| claim_batch_items | Batch FK; claim FK; immutable submitted order/snapshot reference | Unique batch + claim; state transition and batch assignment are atomic. |
| claim_submission_snapshots | UUID PK; claim FK; version; bounded external submission fields | Store patient/claim fields only when necessary to reproduce what was submitted; never use it as the live patient profile. |
| insurance_claim_decisions | UUID PK; claim FK; accepted/rejected amounts; manager decision/responsibility code; decision notes; legacy decision-applied-to-patient flag for reconciliation; actor FK/label; decision Jalali/UTC time only where evidenced | Append-only. Accepted + rejected cannot exceed the claim base; decision and insurer receipt remain separate commands. |
| claim_evidence | UUID PK; claim FK; evidence type; attachment FK; state; actor/time | Preserve required proof and attachment identity. |
| insurance_receipts | UUID PK; insurer FK + insurer-name snapshot; receipt number/reference; receipt date/time; total actual amount; method/tracking; optional creator user FK + creator-label snapshot; linked claim/treatment references and doctor/patient-name snapshots required to reproduce the recorded receipt | Actual money received from insurer, not accepted amount on a claim decision. Multiple/partial receipts supported. |
| insurance_receipt_allocations | Receipt FK; claim FK; allocated amount; allocation/reversal references | Allocations cannot exceed receipt total or outstanding receivable. Serialize on the claim receivable row. |
| insurer_ledger_entries | UUID PK; claim FK; financial_source_event FK; line number; signed receivable delta Rial; UTC | Append-only insurer subledger, separate from patient debt. Unique (financial source event, line number). Rejected Mode D amounts remain insurer receivable and never become patient debt. |
| insurer_receivable_projections | Claim FK; outstanding amount; accepted/rejected/received summary; version | Transactional/rebuildable projection from claim decision, receipt and ledger events. |

### Treatment invariants

- A/B/C/D mode rules are stored as an explicit mode plus immutable financial/tariff snapshots.
- Mode C keeps the actual clinical service as the treatment event; insurer replacement code/name exists only on the insurer claim/submission side.
- Mode D remains a clinical event visible to doctor/Manager. Its Reception exclusion applies to all query, count, report, print, export and document projections even if an accidental grant exists.
- Mode D never creates patient debt/credit from franchise or cap excess. Its insurer-side claim/receivable history remains independent.
- The hidden-from-Reception marker is distinct from Mode D. The marker has its own permission and audit event; Reception is forbidden from changing it.
- Until treatment-correction semantics W-04 are designed, the original clinical/financial records and snapshots are not destructively edited or deleted.

## 7. Patient payments, ledger and installment tables

| Table | Core columns and relationships | Integrity / lifecycle |
|---|---|---|
| payment_receipts | UUID PK; unique receipt number; patient FK + patient-name snapshot; gross, discount, net, cash, card Rial values; explicit ordinary vs zero-discount receipt type; method/tracking/note; receipt Jalali date/local time; optional installment-plan FK for downpayment; optional creator user FK + creator-label snapshot; state | Validate gross − discount = net and cash + card = net under the approved receipt type. Ordinary overpayment is allowed. Preserve historical patient/creator labels even if a name later changes or the user account is removed. |
| receipt_discount_lines | UUID PK; receipt FK; discount category/reason; optional doctor/employee FK; discount amount Rial; optional legacy salary-deduction flag for migration reconciliation only | Discount fact is separate from any later salary-deduction decision. The legacy flag is evidence only; do not treat it as a posted payroll adjustment or create a duplicate deduction. |
| receipt_allocations | payment_receipt FK; patient_ledger_entry FK; allocated Rial amount; actor/time; reversal reference | References a concrete patient-ledger row. It does not use a polymorphic target type/UUID. Installment payments use the dedicated installment_payment_allocations relation. |
| patient_ledger_entries | UUID PK; patient FK; financial_source_event FK; line number; optional treatment FK; optional installment schedule-item FK; bucket; signed debt delta Rial; effective Jalali date; actor/time | Immutable. Unique (financial source event, line number). Treatment/installment references are real nullable FKs, not a polymorphic target. Positive delta increases patient debt; negative delta reduces debt or creates credit. A row cannot reference both a treatment and installment item. |
| patient_balance_projections | Unique patient FK; signed balance Rial; source ledger version; updated UTC | Positive = debt, negative = patient credit/prepayment. Rebuilt and reconciled from ledger entries. |
| installment_plans | UUID PK; unique plan number; patient FK + patient-name snapshot; plan total; downpayment; schedule parameters; status; optional creator user FK + creator-label snapshot; created Jalali/UTC only where source supports it; notes; source balance-transferred flag used only to reconcile ledger reclassification | All values Rial. Create with optional downpayment is one atomic Host command. |
| installment_schedule_items | UUID PK; plan FK; installment sequence; Jalali due date; amount Rial; current paid/status projection | Unique plan + sequence. Schedule rows are independently queryable; paid history remains when a plan is voided. |
| installment_payment_allocations | payment_receipt FK; schedule-item FK; patient-ledger-entry FK; allocated amount; reversal reference; actor/time | Partial/full payments are supported. All three links are FKs. Lock plan + schedule row against concurrent overpayment. |
| installment_balance_projections | Unique patient FK; amount due on installment plans; source version; updated UTC | Sub-balance of patient debt, not extra debt to add twice to total patient balance. |
| expenses | UUID PK; human expense number if required; category; amount Rial; method; Jalali date/local time; note; optional creator user FK + creator-label snapshot; payroll link nullable | Payroll-linked expense is inserted by the payroll command; do not require a second expense permission for an inseparable internal posting. |

### Patient-ledger semantics that must remain explicit

1. Treatment charges create positive patient debt only for the patient-responsibility amount defined by the treatment mode.
2. Ordinary receipt allocations reduce debt; receipt amounts beyond debt create negative patient balance (credit/prepayment) and remain valid.
3. Zero receipt is a discount/write-off only: zero cash, zero card and zero collected net; its discount cannot exceed the current positive patient debt and cannot create credit.
4. Moving an amount into an installment plan reclassifies the existing debt bucket; it must not add a second copy to total patient debt. A downpayment/receipt reduces the actual liability.
5. Installment due balance is a subset of patient debt, not an additional independent balance.
6. Corrections/reversals append compensating ledger entries. Original receipt, treatment and allocation history remains.
7. Mode D patient-side ledger delta is exactly zero for franchise/cap excess and insurer rejection.

Do not create a full double-entry chart of accounts merely because the target uses PostgreSQL. The audited source does not yet establish a complete chart-of-accounts policy. Keep the patient subledger and insurer receivable subledger explicit; finalize clinic-wide journal entries only after the separate accounting design is reconciled.

## 8. Staff, compensation, shifts and payroll

| Table | Core columns and relationships | Integrity / lifecycle |
|---|---|---|
| doctor_commission_rate_history | UUID PK; doctor/staff FK; effective-from/to Jalali dates; free/franchise/insurance exact rates; insurance basis; payout cadence by bucket; actor FK/label snapshot; source/version reference | Effective-dated. Preserve the source history dates exactly. Current rate fields without an effective date remain legacy migration facts until reviewed; do not infer their effective date from staff start date or silently duplicate the last history row. Exact accrual-period and late-receipt policy W-05 remains to be confirmed. |
| staff_shifts | UUID PK; assistant/staff FK + staff-name snapshot; Jalali date; local start/end; attendance/overtime facts; doctor assignments with doctor-name snapshots; optional creator user FK + creator-label snapshot; state | Validate positive duration and overlap rules. Preserve the source shiftUnits value for reconciliation; authoritative new shift units derive from doctor assignment rows. |
| shift_doctor_assignments | Shift FK; doctor/staff FK; assignment order if display requires | Unique shift + doctor. Shift pay units derive from number of assigned doctors; one assistant covering two doctors counts as two units under owner requirement. |
| payroll_adjustments | UUID PK; employee FK; Jalali payroll period; direction; amount; category/reason; source discount/receipt FK; optional creator user FK + creator-label snapshot; source adjustment ID | Append-only or correction-event based. No silent duplicate deduction from employee discount. |
| payroll_deduction_decisions | UUID PK; receipt_discount_line FK; eligibility/posted decision; optional actor user FK + actor-label snapshot; decision UTC/Jalali time only where evidenced; reason; resulting payroll_adjustment FK | Decision to deduct is not itself a posted payment. At most one posting per eligible source discount unless explicitly reversed. A legacy boolean flag without actor/time migrates as a separate legacy fact and does not fabricate a decision event. |
| employee_payroll_payments | UUID PK; staff FK + staff-name snapshot; Jalali period; amount Rial; method/reference; payment date; optional paying user FK + paid-by label snapshot | Partial/multiple payments only according to approved payroll policy. Linked expense/ledger writes share transaction. |
| doctor_commission_accruals | UUID PK; doctor FK; bucket; accrual period; basis/source version; calculated amount; rate snapshot; state | Preserve effective rate/basis as used. Cannot be recalculated invisibly after rate change. New accruals are Host-calculated; source legacy paid-by labels belong to payment rows, not this projection. |
| doctor_commission_payments | UUID PK; doctor FK + doctor-name snapshot; payment-model discriminator (legacy_single_rate or bucket_allocated); payment date/period; amount Rial; method/reference; optional paying user FK + paid-by label snapshot | Legacy one-rate history and newer bucket-allocated history remain distinguishable even if stored in one payment relation; no merge or double count until equivalence is proven. |
| doctor_commission_payment_allocations | Payment FK; accrual/bucket FK; allocated amount; correction reference | Allocation total cannot exceed the recorded payment or payable outstanding. |
| legacy_commission_payment_mappings | Source mapping to legacy payment; target payment/accrual FK; reconciliation state | Migration-only reconciliation structure; prevents legacy and new commission paths being counted twice. |

Staff creation includes initial compensation terms in one command. A login account is a separate Manager-only command unless a single named atomic staff-plus-account composite is later approved. A staff row can exist without any login.

## 9. Inventory, configurable options and feature locks

| Table | Core columns and relationships | Integrity / lifecycle |
|---|---|---|
| inventory_items | UUID PK; unique normalized code/name under approved rule; typed category and category-label snapshot; unit; reorder threshold; active state; creator/time; last-restocked Jalali source value for reconciliation only | Current quantity is not stored as an independently editable fact. |
| inventory_movements | UUID PK; item FK; movement kind (opening/inbound/outbound/correction); positive quantity; signed effect; Jalali date/time; reason; actor/time; source idempotency key | Append-only. Outbound movement cannot make stock negative. Item row lock serializes concurrent movements. |
| inventory_balance_projections | Unique item FK; current quantity; source movement version; updated UTC | Rebuildable as the sum of opening + inbound − outbound + approved corrections. |
| configurable_options | UUID PK; option type/category; normalized value/label; order; active state; creator/updater | Typed dropdown values. Partial unique index for active normalized value per option type. |
| feature_flags | Stable feature key PK; module; display name/description; current locked state; permanent flag; optional modifier user FK + modified-by label snapshot; legacy modified Jalali date | Permanent core features cannot be locked. Migrate the current state without fabricating prior lock events. |
| feature_lock_events | UUID PK; feature FK; old/new state; reason; actor/time | Append-only. One Manager/technical authorization path as defined in the command catalogue. |

Creating an inventory item with an opening quantity writes the item and its opening movement in one inventory.item.create transaction. A user cannot edit the quantity projection directly.

## 10. Database constraints and index catalogue

The final DDL must include, at minimum, these database-enforced rules:

| Invariant | Database control | Host control |
|---|---|---|
| Patient national-ID uniqueness | Unique index on normalized NID where not null | Normalize Persian/Arabic/Latin digits; strict format validation; clear duplicate error |
| Patient file number | Unique constraint | Allocate from transactional counter; never recycle |
| Username uniqueness | Unique normalized username (case-folded policy fixed before DDL) | Normalize username consistently on create/login |
| One active Manager minimum | Guard row/transaction and restricted security command; no ordinary grant can assign Manager | Lock security guard while deactivating/changing Manager; reject if active count would become zero |
| Permission grant identity | Unique user + permission | One permission per command; no role inheritance or parent grants |
| Receipt arithmetic | CHECK constraints for nonnegative components and permitted amount ranges | Enforce receipt-type-specific rules and patient debt ceiling for zero receipt |
| Claim decision ceiling | CHECK accepted/rejected nonnegative; transactionally compare sum to claim base | Lock claim; enforce accepted + rejected ≤ base and Mode D patient exclusion |
| Installment schedule | Unique plan + sequence; positive amounts | Sum and downpayment policy; no double counting plan debt |
| Stock nonnegative | Projection CHECK current quantity ≥ 0 | Lock item and validate outbound quantity against current projection |
| Tariff line identity | Unique version + service key | Draft-only line create/edit; snapshot selected line on treatment |
| Active dropdown value | Partial unique index on active normalized type + value | Normalize value before insert/update |
| Appointment overlap | Unique day-lock row plus transaction serialization; optional exclusion constraint only if exact range representation is proven | Lock doctor/date and patient/date resources in deterministic order; check time intervals then write |
| Idempotent command retry | Unique clinic + actor + command + key | Verify request digest; return saved committed result |
| Append-only history | Restricted DB grants / triggers where justified | Host provides no mutation endpoint for ledger, decisions, audit, movements or historic snapshots |

### Recommended PostgreSQL logical types

- jalali_date: fixed-width ASCII VARCHAR(10) with C collation, strict Jalali format check, and a versioned immutable calendar validator.
- rial_amount: nonnegative BIGINT domain for amounts that cannot be negative.
- signed_rial: BIGINT for patient balance and ledger delta.
- percentage_0_100: NUMERIC(5,2) with a 0 through 100 check.
- local_time: TIME WITHOUT TIME ZONE interpreted only with the configured clinic timezone.
- event instant: TIMESTAMPTZ.

The custom Jalali validator must be immutable, version-controlled and tested against the one pinned Host calendar authority. Do not deploy a dummy validator or format-only check and call it a valid Jalali database constraint.

### Indexing and pagination

- Use B-tree indexes for equality/range access on canonical Jalali text under fixed C collation.
- Use composite indexes in the order demonstrated by real predicates (for example doctor + Jalali date + start time; patient + Jalali date + UUID; insurer + claim state + submission date).
- Use keyset/cursor pagination with stable deterministic ordering. Offset-only pagination on large clinical/financial tables is not the default.
- Add partial indexes for active tariffs, active dropdown values and non-archived appointments only where query plans demonstrate a benefit.
- Do not add partitioning or a cache before 100k/1m-row performance and query-plan tests show a need.

## 11. Roles, grants, scopes and row visibility are separate dimensions

Authorization must use all of the following as separate predicates:

1. Account state: user is active and authenticated.
2. Device/session trust: enrolled non-revoked device and valid Host session.
3. Action grant: exactly the canonical command/query permission.
4. Resource scope: explicit user-level scope where approved; never inferred from a role label at runtime.
5. Domain invariant: Mode D is always excluded from Reception outputs; patient NID is ordinary patient profile data; Reception cannot change the hidden marker.
6. Field projection: return only the documented result shape for the operation and scope.

The 159 permission IDs are action permissions, not database table grants. A command's internal selector data and supporting lookups are returned as part of that authorized command's scoped projection; they do not require a hidden second permission.

A denial must remain a typed denial. It cannot be converted to an empty list, zero balance, missing row or a false success-shaped fallback.

## 12. SQLite v26 migration mapping and reconciliation

The migration implementation must follow documents 26 and 31. This catalogue adds these target requirements:

- Capture a verified encrypted immutable SQLite source snapshot and preserve its key/recovery package before extraction.
- Extract all 20 principal collections, settings/counters, separate patient_referrals, and every nested array using source collection + source UUID + nested path.
- Treat schema v26 and currency metadata explicitly. Unsupported future SQLite schema versions or missing/ambiguous Rial markers block migration.
- Preserve valid UUIDs. Allocate new UUIDs deterministically or via a saved mapping for legacy nested rows that lacked their own IDs.
- Reconcile patient referrals embedded in patient payloads against the normalized patient_referrals table; never double-import.
- Normalize digits/IDs/dates in staging, retain source values in protected migration evidence, and report every invalid or duplicate normalized NID.
- Migrate treatment clinical events separately from insurer-only service/claim lines; verify Mode D count and zero patient ledger effect.
- Migrate receipts, discount facts, installment rows and ledger entries without changing Rial totals. Preserve overpayment/credit and zero-receipt semantics.
- Keep legacy commission payments distinct from newer doctor-commission accrual/payment buckets until the reconciliation proves equivalence.
- Rebuild patient, installment, insurer receivable, payroll and inventory projections from target event rows; compare each projection with source amounts/counts.
- Map old permissions by explicit source permission IDs and reviewed mapping table, not by Persian labels. Ambiguous legacy grants remain unassigned and are surfaced for Manager review.
- Run all reconciliation gates on the copy before any cutover. Original SQLite data stays unchanged and recoverable.

## 13. Tables intentionally not created yet

Do not add a table merely because a TypeScript interface or speculative future feature exists. These remain excluded until actual storage/use or an owner-approved workflow is verified:

- General treatment archive/reversal tables before W-04 establishes safe correction rules.
- A full double-entry chart of accounts and general ledger before finance policy is reconciled.
- Standalone staff advances until an actual persisted source collection/command is established.
- A separate patient-NID permission or redaction table; expressly prohibited by D-015.
- Default insurers, contracts, tariff versions or tariff lines; all must start empty.
- Offline write queues or client-side writable replicas; expressly excluded from v1.
- Multi-clinic tenant tables/partition keys; D-001 is one clinic DB per installation.
- A second independently editable Gregorian shadow date for Jalali business dates.
- Extra permission rows for internal ledger, counter, projection, audit or child-row side effects.

Where the old database contains real rows for a type that is excluded here, the migration must report it and preserve it in a reviewed compatibility path rather than silently discard it.

## 14. Freeze gates before executable DDL

The logical model is ready for a structured ERD review, but the following must be settled before final PostgreSQL DDL and implementation:

1. Approve and verify the calendar engine/range/validator/clamp contract in documents 28 and 36, including Host/PostgreSQL cross-engine tests.
2. Resolve R-07: whether Manager can customize patient/doctor/insurance/payroll/accounting resource scopes per account, or apply only scope presets.
3. Resolve R-01 through R-06 only where a role default changes a command's available workflow; keep each command individually grantable regardless of role under D-016.
4. Resolve W-01 employee discount eligibility versus actual payroll posting; no duplicate posting.
5. Resolve W-02 claim review and insurer receipt as separate actions (recommended) or one explicit composite.
6. Resolve W-05 commission accrual basis, period, late insurer receipts and correction of closed periods.
7. Resolve W-06 installment/down-payment and prepayment/credit transfer semantics.
8. Confirm whether A-02 permits simultaneous sessions for one account on multiple PCs.
9. Confirm whether A-04 requires a second encrypted off-device backup and set recovery point/time objectives.
10. Approve the exact final ERD, field dictionary, constraints, indexes and migration mapping as one coherent schema package.

These are business/policy boundaries. The technical implementation should use the conservative defaults in documents 24/25 until the owner decides otherwise; it must not block unrelated domain/schema work.

## 15. Non-implementation boundary

This document is analysis only. No source code, tests, PostgreSQL schema/database, SQLite clinic database, installer, Host service, firewall rule, user account, grant or production clinic record has been changed.
