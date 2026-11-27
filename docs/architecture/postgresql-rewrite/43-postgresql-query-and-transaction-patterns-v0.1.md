# 43 — PostgreSQL Query and Transaction Patterns v0.1

**Status:** SQL reference templates for the 159 operations in document 42. They are design SQL, not executable migrations. Every operation must have a separately registered Host handler, request schema, parameterized statement and tests. The Renderer never gets direct SQL access.

## 1. Security and execution

1. Verify device signature/nonce, active session, clinic identity and active account.
2. Resolve actor from the Host session. Ignore actor, role, permissions, balance, number, timestamp or clinic ID supplied by the client.
3. Check exactly one permission matching the operation ID, then its explicit resource scope and fixed confidentiality rules.
4. Only then execute the operation's registered parameterized SQL. User data is always bound as parameters. Dynamic column/order names are selected from a fixed allowlist.
5. For mutations: BEGIN; acquire deterministic locks; validate authoritative rows; write business rows; append immutable event/ledger rows; update projections/counters; insert audit and idempotency result; COMMIT; return the committed result.
6. Use READ COMMITTED and explicit row locks/constraints by default. Never keep a transaction open while a user chooses a file, confirms a dialog, prints or waits for a network call.
7. A same-key/same-digest retry returns the original result. Same key with a different digest returns CONFLICT.

## 2. Session and permission preflight

Token is hashed before lookup; the device signature is validated before these queries.

~~~sql
SELECT u.id AS user_id, u.confidentiality_profile_code,
       s.id AS session_id, d.id AS device_id
FROM dr.user_accounts u
JOIN dr.user_sessions s ON s.user_id = u.id
JOIN dr.client_devices d ON d.id = s.device_id
WHERE s.access_token_hash = $1
  AND s.clinic_instance_id = $2
  AND s.revoked_at_utc IS NULL
  AND s.expires_at_utc > clock_timestamp()
  AND u.is_active = TRUE AND d.status = 'active';
~~~

~~~sql
SELECT 1
FROM dr.user_permission_grants g
JOIN dr.permission_catalogue p ON p.permission_id = g.permission_id
WHERE g.user_id = $1 AND g.permission_id = $2
  AND g.is_active = TRUE AND p.assignable = TRUE;
~~~

Fixed Manager-only operations use the trusted Manager security flow, not ordinary assignable grants. Permission and scope must be checked before reading protected business rows. Grant/revoke obtains an exclusive user security lock; accepted commands hold the matching shared lock until commit.

## 3. Patient queries

### 3.1 Bounded search by file number, NID, phone or name

Normalize Persian/Arabic/Latin digits and Arabic character variants in the Host. Parameters are $1 exact identifier/phone candidate, $2 normalized name term, $3/$4 cursor pair, $5 page-size-plus-one. A null $1 and $2 means list first page only when that action's policy allows it.

~~~sql
SELECT p.id, p.file_number, p.first_name, p.last_name,
       p.mobile, p.phone, p.registration_date_jalali, p.status,
       sm.full_name AS primary_doctor_name
FROM dr.patients p
LEFT JOIN dr.staff_members sm ON sm.id = p.primary_doctor_id
WHERE p.status <> 'archived'
  AND (($1::text IS NOT NULL AND (
       p.file_number::text = $1 OR p.national_id_normalized = $1
       OR p.phone_normalized = $1 OR p.mobile_normalized = $1))
    OR ($2::text IS NOT NULL AND (
       p.first_name_normalized LIKE '%' || $2 || '%'
       OR p.last_name_normalized LIKE '%' || $2 || '%'
       OR (p.first_name_normalized || ' ' || p.last_name_normalized)
             LIKE '%' || $2 || '%')))
  AND ($3::bigint IS NULL OR (p.file_number, p.id) > ($3, $4::uuid))
ORDER BY p.file_number, p.id LIMIT $5;
~~~

Directory response is deliberately limited. It does not return national ID, address, medical history, treatment notes, debt, receipts or attachment paths. NID may be used as the search predicate.

### 3.2 Full ordinary profile

~~~sql
SELECT p.id, p.file_number, p.national_id_normalized,
       p.first_name, p.last_name, p.father_name,
       p.birth_date_jalali, p.gender_code, p.phone, p.mobile,
       p.address, p.organization_name, p.job,
       p.education_option_id, p.marital_status_option_id,
       p.acquaintance_option_id, p.referrer_option_id,
       p.primary_doctor_id, sm.full_name AS primary_doctor_name,
       p.registration_date_jalali, p.status, p.notes
FROM dr.patients p
LEFT JOIN dr.staff_members sm ON sm.id = p.primary_doctor_id
WHERE p.id = $1;
~~~

Medical history, dental chart, referral list and balance are separate queries/permissions. Full profile does not implicitly include them.

### 3.3 Create patient with unique file number

~~~sql
BEGIN;
SELECT next_number FROM dr.business_number_counters
WHERE number_kind = 'patient_file' FOR UPDATE;
UPDATE dr.business_number_counters
SET last_allocated_number = next_number, next_number = next_number + 1,
    updated_at_utc = clock_timestamp()
WHERE number_kind = 'patient_file'
RETURNING last_allocated_number;
INSERT INTO dr.patients
 (id, file_number, national_id_normalized, first_name, first_name_normalized,
  last_name, last_name_normalized, registration_date_jalali,
  status, created_by_user_id, created_at_utc, updated_at_utc)
VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'active',$9,clock_timestamp(),clock_timestamp())
RETURNING id, file_number, registration_date_jalali;
-- Add audit_events and idempotency_records using trusted Host context.
COMMIT;
~~~

National ID is required for every new patient by the Host, normalized and uniqueness-checked. It stays nullable in the target column only to preserve legacy imported rows where a value is absent; a partial unique index prevents duplicate non-null values. The DB unique constraint is the final race-safe guard.

### 3.4 Patient balance

~~~sql
SELECT patient_id, signed_balance_rial, source_ledger_version, updated_at_utc
FROM dr.patient_balance_projections WHERE patient_id = $1;
~~~

Positive is debt; negative is patient credit/prepayment. This is not a receipt list or accounting ledger.

## 4. Appointments

### 4.1 Calendar

~~~sql
SELECT a.id, a.patient_id, a.prospect_name_snapshot, a.prospect_phone_snapshot,
       a.doctor_staff_id, d.full_name AS doctor_name,
       a.appointment_date_jalali, a.start_time_local, a.duration_minutes,
       a.status, a.follow_up_text, a.reason
FROM dr.appointments a
JOIN dr.staff_members d ON d.id = a.doctor_staff_id
WHERE a.appointment_date_jalali BETWEEN $1 AND $2
  AND ($3::uuid IS NULL OR a.doctor_staff_id = $3)
  AND a.archived_at_utc IS NULL
ORDER BY a.appointment_date_jalali, a.start_time_local, a.id LIMIT $4;
~~~

### 4.2 Conflict check

First lock doctor/date and patient/date resource keys in sorted order. Then, in the same transaction, run the overlap check:

~~~sql
SELECT a.id
FROM dr.appointments a
WHERE a.appointment_date_jalali = $1
  AND a.status NOT IN ('cancelled','completed')
  AND a.archived_at_utc IS NULL
  AND (a.doctor_staff_id = $2 OR ($3::uuid IS NOT NULL AND a.patient_id = $3))
  AND a.start_time_local < ($4::time + ($5::integer * INTERVAL '1 minute'))
  AND (a.start_time_local + a.duration_minutes * INTERVAL '1 minute') > $4::time
FOR UPDATE;
~~~

A prospect appointment has patient_id NULL and an immutable name/phone snapshot. Linking later does not replace its UUID, creation time, creator or original snapshot.

## 5. Treatment, referral cap and Mode D confidentiality

### 5.1 Treatment history

~~~sql
SELECT t.id, t.patient_id, t.doctor_staff_id, t.assistant_staff_id,
       t.performed_service_code, t.performed_service_name_snapshot,
       t.service_date_jalali, t.local_time, t.treatment_mode,
       t.clinical_notes, t.hidden_from_reception
FROM dr.treatment_events t
JOIN dr.user_accounts actor ON actor.id = $1
WHERE t.patient_id = $2
  AND ($3::jalali_date IS NULL OR t.service_date_jalali >= $3)
  AND ($4::jalali_date IS NULL OR t.service_date_jalali <= $4)
  AND NOT (actor.confidentiality_profile_code = 'reception'
           AND (t.treatment_mode = 'D' OR t.hidden_from_reception = TRUE))
ORDER BY t.service_date_jalali DESC, t.created_at_utc DESC, t.id LIMIT $5;
~~~

The confidentiality profile is a Host-owned security classification, not a mutable role label or permission checkbox. The same non-overridable predicate applies to every treatment count, report, search, export, preview, print and API route.

### 5.2 Lock referral terms before calculating cap

~~~sql
SELECT id, patient_id, insurer_id, expiry_date_jalali,
       franchise_percent, insurance_cap_rial, status
FROM dr.patient_referral_letters
WHERE id = $1 AND patient_id = $2 FOR UPDATE;
~~~

The Host calculates cap consumption from committed linked claim/treatment events while the referral lock is held. Renderer-supplied used-cap, remaining-cap and patient-share values are ignored.

## 6. Patient receipts and installments

### 6.1 Lock balance and allocate receipt number

~~~sql
SELECT patient_id, signed_balance_rial, source_ledger_version
FROM dr.patient_balance_projections WHERE patient_id = $1 FOR UPDATE;

UPDATE dr.business_number_counters
SET last_allocated_number = next_number, next_number = next_number + 1,
    updated_at_utc = clock_timestamp()
WHERE number_kind = 'patient_receipt'
RETURNING last_allocated_number;
~~~

Receipt insertion, discount line, financial_source_event, patient_ledger_entries, receipt_allocations, new balance projection, audit and idempotency row share one transaction. Ordinary overpayment is allowed and yields a negative balance (credit). A zero receipt requires net/cash/card = 0 and cannot create credit.

### 6.2 Receipt register

~~~sql
SELECT r.id, r.receipt_number, r.patient_id, r.patient_name_snapshot,
       r.receipt_type, r.gross_amount_rial, r.discount_amount_rial,
       r.net_amount_rial, r.cash_amount_rial, r.card_amount_rial,
       r.method_code, r.tracking_number, r.receipt_date_jalali,
       r.local_time, r.creator_label_snapshot, r.state
FROM dr.payment_receipts r
WHERE r.patient_id = $1
ORDER BY r.receipt_date_jalali DESC, r.receipt_number DESC LIMIT $2;
~~~

### 6.3 Installment payment

~~~sql
SELECT si.id, si.plan_id, si.amount_rial, si.paid_amount_rial,
       p.patient_id, p.status
FROM dr.installment_schedule_items si
JOIN dr.installment_plans p ON p.id = si.plan_id
WHERE si.id = $1 FOR UPDATE OF p, si;
~~~

After the lock, validate requested amount against remaining schedule balance. Insert linked receipt and installment allocation, financial source/ledger entries, update paid projection and installment balance, and write audit/idempotency atomically. Partial payments are supported; reversal appends compensating entries and never deletes the original.

## 7. Insurance, tariffs and claims

### 7.1 Active tariff selector

~~~sql
SELECT v.id AS tariff_version_id, v.version_label, v.version_order,
       l.id AS tariff_line_id, l.service_code, l.service_name,
       l.tariff_type, l.free_price_rial, l.contract_price_rial,
       l.insurer_share_rial, l.insurer_share_percent,
       l.patient_share_rial, l.patient_share_percent
FROM dr.tariff_versions v
JOIN dr.tariff_lines l ON l.tariff_version_id = v.id
WHERE v.insurer_id = $1 AND v.status = 'active'
  AND (v.effective_from_jalali IS NULL OR v.effective_from_jalali <= $2)
  AND (v.effective_to_jalali IS NULL OR v.effective_to_jalali >= $2)
ORDER BY v.version_order, v.version_label, l.service_code, l.id;
~~~

This minimal selector is part of an authorized treatment form; it is not a hidden second permission. Deactivation affects new selection only. Historic tariff snapshots remain unchanged.

### 7.2 Claim worklist

~~~sql
SELECT c.id, c.insurer_id, c.treatment_id, c.referral_id,
       c.requested_amount_rial, c.workflow_state, c.receivable_state,
       t.patient_id, t.service_date_jalali, t.performed_service_name_snapshot
FROM dr.insurance_claims c
JOIN dr.treatment_events t ON t.id = c.treatment_id
WHERE c.insurer_id = $1
  AND ($2::text IS NULL OR c.workflow_state = $2)
ORDER BY t.service_date_jalali, c.id LIMIT $3;
~~~

Claim decision and actual insurer receipt are separate commands. Review appends accepted/rejected decision and updates receivable projection. Receipt records actual money with allocation and insurer ledger rows. Accepted amount is not cash received. Mode D rejection/excess never becomes patient debt.

## 8. HR, payroll and inventory

### 8.1 Staff directory safe projection

~~~sql
SELECT id, full_name, phone, mobile, position_code,
       employment_status, start_date_jalali
FROM dr.staff_members
WHERE employment_status = 'active'
ORDER BY full_name, id LIMIT $1;
~~~

General staff directory never exposes HR national ID, bank details or compensation terms.

### 8.2 Shift roster

~~~sql
SELECT s.id, s.staff_id, s.staff_name_snapshot, s.work_date_jalali,
       s.start_time_local, s.end_time_local, s.attendance_state,
       s.overtime_minutes, count(a.doctor_staff_id)::integer AS shift_units
FROM dr.staff_shifts s
LEFT JOIN dr.shift_doctor_assignments a ON a.shift_id = s.id
WHERE s.work_date_jalali BETWEEN $1 AND $2
GROUP BY s.id
ORDER BY s.work_date_jalali, s.start_time_local, s.id;
~~~

Shift units derive from doctor assignments; one assistant covering two doctors means two pay units. Client-supplied shiftUnits is never accepted.

### 8.3 Inventory

~~~sql
SELECT i.id, i.item_code, i.name, i.category_code, i.unit_code,
       i.reorder_threshold, i.is_active,
       COALESCE(b.current_quantity, 0) AS current_quantity
FROM dr.inventory_items i
LEFT JOIN dr.inventory_balance_projections b ON b.item_id = i.id
WHERE i.is_active = TRUE ORDER BY i.name, i.id LIMIT $1;
~~~

Stock movement locks item + balance projection, validates direction and quantity, appends an immutable movement and updates projection atomically. Outbound cannot make stock negative. An item's opening quantity is an opening movement in the same create transaction.

## 9. Dashboard, report and document queries

Every dashboard widget, report view/export/print and document preview/print has its own ID and output projection in document 42. Implement each as a dedicated SELECT/aggregate over only the listed source tables in that matrix. Apply row scope and Mode D confidentiality in SQL before aggregation and pagination; do not fetch broad rows and filter in Electron.

- Appointment counts: aggregate appointments for allowed Jalali date/doctor scope.
- Treatment counts: aggregate only after confidentiality predicate.
- Inventory summary: aggregate catalogue and current-quantity projection; no movement detail.
- Financial summary: approved aggregate projections; no receipt detail unless separately authorized.
- Patient debt summary: aggregate patient balance only; no debtor identity list.
- Backup status: latest verified manifest only, never recovery keys or passwords.
- Reports: each report type and each view/export/print operation has independent authorization and filter/column allowlist.
- Documents: typed handler reads one document's allowed source rows. Print subsystem receives only Host-built payload; it cannot query database.

## 10. Account, permissions, audit, backup and workday

- Permission edit: lock target user security row exclusively; read grant diff; update all grants + append grant events + audit atomically; invalidate/reload sessions after commit.
- Password reset/deactivation: lock target user and security guard; update account status/hash, revoke sessions, append account_security_events and audit.
- Audit read/export: bounded UTC/Jalali time, actor, operation and entity filters. Never return credentials, session tokens, device private keys, raw connection strings or unnecessary clinical request bodies.
- Backup manifest: insert only after backup files complete, hash-verify and decryptability test pass. Restore is a separate staged operation with verified rollback, not an ordinary SQL DELETE/TRUNCATE/reinsert command.
- Workday close: lock current work_days row; calculate authoritative totals; insert typed workday_close_totals and workday_events; set closed state; commit together. No hidden accounting.summary.view requirement for internal calculation.
- Workday reopen: lock same row; require reason; append reopen event; preserve old close totals.

## 11. Indexes and constraints required before executable DDL

1. Unique file number, non-null normalized patient NID, normalized username, receipt number, plan number, claim-batch number and operation ID.
2. Unique user+permission, plan+installment sequence, patient+tooth+surface, shift+doctor, claim-batch+claim and source-event+ledger-line.
3. Idempotency unique key is clinic+actor+command+idempotency key.
4. B-tree indexes for patient NID/file/name/phone; appointment doctor/date/time and patient/date/time; treatment patient/date and doctor/date; claim insurer/state/date; receipt patient/date; ledger patient/date; shift staff/date; inventory movement item/date.
5. Partial indexes for active patient, appointment, insurer, tariff and dropdown values only where the matching predicates use them.
6. No negative stock; valid Jalali domain; receipt arithmetic; claim decision ceiling; nonnegative installment due; at least one active Manager.
7. Audit, financial ledger, claim decisions, grant events, stock movements, snapshots and historic allocations are append-only to application users. Corrections append compensating events.
8. Every projection has a source version and a rebuild/reconciliation procedure.

## 12. Mandatory test per operation

For each of the 159 operations in document 42: exact grant success; missing/unrelated grant denial before mutation; out-of-scope denial without existence leakage; projection field allowlist; trusted actor; typed failure; atomic rollback after every write stage; same-key idempotent retry; same-key/different-payload conflict; and applicable concurrency tests. Global regressions include Mode D non-disclosure, patient overpayment credit, zero receipt without credit, no tariff defaults, and no credential exposure.

These statements are reviewed patterns. They must be finalized against the frozen DDL/field types and PostgreSQL EXPLAIN/constraint tests before production use.

### 9.1 Dashboard aggregate queries

Appointment and treatment dashboard queries must include the same resource-scope and confidentiality predicates as their underlying row families before applying COUNT/SUM/GROUP BY. Do not query a broad aggregate and then attempt to subtract or hide disallowed rows in Electron. Inventory summary may use `inventory_items` plus `inventory_balance_projections`, but it returns aggregate counts only and never movement detail.
