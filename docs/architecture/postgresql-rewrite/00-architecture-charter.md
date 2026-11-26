# PostgreSQL Rewrite — Architecture Charter & Source Inventory

Status: **Discovery / architecture baseline (not final schema)**
Date: 2026-11-26
Source branch: `feature/treatment-picker-per-user-permissions-currentbase-20261125`
Source commit: `6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50`
Working branch: `architecture/postgresql-relational-rewrite-20261126`

## 1. Non-negotiable product requirements

- One PostgreSQL database per clinic installation, shared by all clinic workstations.
- The host is one of the clinic's existing Windows computers; no separate server hardware is required.
- The installer ships the pinned PostgreSQL installer/runtime and configures it automatically. Setup must offer **Host** and **Client** roles.
- A client must reconnect after host IP changes without requiring the receptionist to edit configuration manually.
- PostgreSQL is the only operational source of truth after cutover. No SQLite/JSON dual-write production mode.
- Existing SQLite data is preserved read-only during migration until verification and explicit cutover.
- Clinic data survives app uninstall/reinstall/upgrade; data is not stored under the application install directory.
- Persian UI, RTL, Jalali date presentation, Rial amounts, clinic roles/permissions, audit history, backups/recovery, and all current workflows must be preserved.
- No unbounded collection loads; all list/detail access uses purpose-specific queries, pagination, and bounded result sets.
- Fresh clinic databases contain no pre-defined insurer or tariff records. These are clinic-managed data, created by authorized users or imported explicitly from an approved package; migrations/upgrades must never seed or reset them.
- The database schema must be relational and constraint-backed; JSON is allowed only for bounded metadata/configuration or deliberate snapshots, not as the primary storage for business entities.

## 2. Correct network topology

**Do not expose PostgreSQL directly to clinic workstations.** A direct DB connection from every Electron client would expose database credentials and make authorization, IP discovery, version compatibility, and migration control harder.

Target:

```
Electron Renderer
  -> Electron Main / typed IPC
  -> Clinic Client SDK
  -> LAN HTTPS API (host service)
  -> Domain services + authorization + audit
  -> PostgreSQL (localhost only on host)
```

Host workstation runs:
- PostgreSQL Windows service, bound to loopback only.
- DR Clinic Host Service (Windows service), bound to clinic LAN interfaces.
- DR desktop app (normal UI).

Other workstations run the DR desktop client and connect to the Host Service, not to PostgreSQL.

### Host discovery and IP changes

- Every installation has a stable, random `clinic_instance_id`; every host service has a stable `host_instance_id`.
- Discovery advertises only service identity/version and LAN endpoint; it must not broadcast patient data or secrets.
- Client validates that the discovered endpoint belongs to the previously enrolled clinic instance before trusting it.
- Client remembers last successful endpoint, performs discovery when unreachable, and reconnects with bounded exponential backoff.
- Optional DHCP reservation / local DNS hostname is a convenience, not the only recovery mechanism.
- If discovery fails, show a clear host-offline/network diagnostic and allow a safe admin recovery flow; never silently create a second local clinic database.

## 3. Installer and Windows service model

- Bundle a tested, pinned PostgreSQL 18.x Windows installer/runtime in the DR installer; do not depend on internet access at clinic installation time.
- Host installation silently installs/configures PostgreSQL, creates a dedicated OS service identity, initializes the cluster, creates the clinic database and least-privilege DB roles, applies migrations, and installs/starts the DR Host Service.
- Client installation does not install or initialize a local database.
- Database cluster/data directory belongs under a protected ProgramData location, not Program Files and not Electron userData.
- Installer upgrades must detect existing host data and never reinitialize/drop a cluster.
- Uninstall must default to preserving clinic data and backups; data removal requires a separate explicit, high-friction admin action.
- Host API uses TLS on LAN, device enrollment/identity, session authentication, and server-side permission checks. PostgreSQL port is not LAN-open.
- Secrets must not be shipped in Renderer, plain config files, source, or logs. Host DB credentials are protected by Windows ACL + DPAPI/service identity.

## 4. Source-of-truth findings from current code

Current source has an encrypted SQLite implementation, but its model is still substantially collection/payload based:

- `electron/sqlite-store.cjs` defines 20 collections and a `payload_json` column for most records.
- Indexed columns are selectively duplicated from JSON payloads; some important patient fields are not first-class columns.
- The store's generic `getItem(key)` reads every row in a collection, orders by ordinal, parses each payload and returns a full JSON array.
- `src/context/ClinicContext.tsx` initializes large application collections as React state and uses a generic `saveManyToStorage` path. This is a migration risk for scale: a relational DB alone will not fix performance unless UI/context changes to query pages and individual records.
- `electron/main.cjs` owns SQLite initialization and IPC; `electron/preload.cjs` exposes storage methods. These boundaries must be replaced with typed API commands/queries, not copied wholesale as generic collection IPC.
- Current `package.json` uses `better-sqlite3-multiple-ciphers`; current build config packages Electron/SQLite native files. PostgreSQL host/client packaging must be designed separately.
- Current source documentation identifies IPC session/authorization enforcement, reproducible dependency lock, Windows recovery/upgrade tests, and E2E acceptance as open risks. The rewrite must address them rather than carrying them forward.

## 5. Existing persisted collection inventory

The current SQLite `COLLECTIONS` registry contains:

1. `users`
2. `patients`
3. `appointments`
4. `treatments`
5. `payments`
6. `installment_plans`
7. `insurers`
8. `tariffs`
9. `claims`
10. `insurance_receipts`
11. `expenses`
12. `staff`
13. `shifts`
14. `doctor_commission_payments`
15. `doctor_payroll_payments`
16. `inventory`
17. `inventory_tx`
18. `options`
19. `features`
20. `audit`

Separate settings currently include `identity` and `workday`.

The TypeScript domain also contains nested/related records that require explicit relational modeling rather than one large JSON payload, including:
- patient referral letters and dental chart surfaces;
- installment items and payments allocated to installments;
- tariff versions and insurer/service tariff lines;
- claim batches, claim decisions and insurer receipts;
- staff payroll adjustments/payments, advances and commission rate history;
- inventory transactions;
- clinic configuration, workday close snapshots, and feature-lock metadata;
- permission definitions, role templates, user permission grants, and audit metadata.

This is a source inventory, not a complete ERD. All types, IPC operations, calculations, and UI workflows must be cross-checked before the schema is frozen.

## 6. Data modeling rules for the new schema

- Use UUID primary keys for durable entity identity; never use a patient file number as a foreign key.
- Patient file number and receipt/plan numbers are human-facing sequence values. Allocate them transactionally from per-clinic counters; never use `MAX(number)+1`.
- Store foreign keys between normalized tables; define explicit ON DELETE rules. Clinical, financial, audit, and identity records must not be physically cascaded away.
- Store money as integer Rial (`BIGINT`) with range/nonnegative constraints where business rules require; define explicit rules for signed balances and credits.
- Store actual dates as PostgreSQL `DATE`, times as `TIME`, and event timestamps as `TIMESTAMPTZ`; display/accept Jalali at the UI boundary and convert/validate centrally.
- Every mutable business entity has created/updated metadata; financial and security changes have append-only audit events with actor, UTC timestamp, reason, and before/after values where appropriate.
- Treatment service, insurance claim/billing line, tariff version, referral letter, and payment allocation must be distinct entities with explicit relationships.
- Payment/receipt, installment schedule, and payment allocation must be modeled separately; updates to balances must be transactionally derived from ledger entries, not manually synchronized duplicated fields.
- Define idempotency keys for retryable network mutations (payments, treatment registration, installment payments, inventory transactions).
- Use explicit status enums/check constraints and unique constraints for national ID, file number, receipt number, active tariff identity/version, and other verified business invariants.
- Query APIs return typed projections and bounded pages; large detail collections use cursor/keyset pagination.
- Partitioning is not an initial default. Use measured query plans and workload benchmarks before introducing partitions.

## 7. Required deliverables before implementation

1. Complete domain/field inventory from TypeScript types, SQLite schema/migrations, every IPC handler, all storage-write validation and financial calculations.
2. ERD and table/column dictionary, including nullable/optional semantics and deletion/retention rules.
3. Authorization matrix for every API command/query, including receptionist rules and hard server-side limits.
4. Migration map from each legacy collection and nested record to target tables; reconciliation checks and rollback plan.
5. API contract and transaction boundaries for all writes.
6. Host/client installer and service lifecycle design.
7. Test matrix for schema constraints, permissions, concurrency, network loss/IP changes, backups, restore, upgrades, and large data.

**No production schema migration or data replacement begins until deliverables 1–4 are reviewed.**
