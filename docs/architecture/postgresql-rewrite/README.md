# DR PostgreSQL and Domain Rewrite — Analysis Index

## Current status

- Analysis branch: architecture/postgresql-relational-rewrite-20261126
- Audited application branch: feature/treatment-picker-per-user-permissions-currentbase-20261125
- Audited application commit: 6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50
- Status: analysis CLOSED FOR A DISPOSABLE TECHNICAL POC; the disposable Host foundation now has local PostgreSQL 18.7 execution evidence (see document 38). Production rewrite and live-clinic migration remain unauthorized.
- Application code, clinic database, user accounts and production permissions have not been changed.

Implementation evidence is recorded only against the dedicated POC branch and disposable environment. Owner-dependent policies, full domain implementation, installers, clean-machine Windows service lifecycle, and live migration remain open.

## Read in this order

| Document | Focus |
|---|---|
| [00 — Architecture charter](00-architecture-charter.md) | Product scope and target PostgreSQL/LAN architecture |
| [01 — Domain inventory draft](01-domain-inventory-draft.md) | Domain areas and entities |
| [DECISIONS — Owner decision log](DECISIONS.md) | Decisions D-001 onward confirmed by the owner |
| [02 — Treatment and insurance finance](02-financial-treatment-insurance-analysis.md) | Treatment modes, claim calculations and patient/insurer balances |
| [03 — Financial workflow source trace](03-financial-workflow-code-trace.md) | Actual current code paths for finance workflows |
| [04 — Owner-confirmed treatment and zero receipt rules](04-owner-confirmed-treatment-and-zero-receipt-rules.md) | Confirmed business behavior for insurance-only and zero receipts |
| [05 — Tariffs and referral expiry](05-tariff-versioning-and-catalogue-analysis.md) | Empty-by-default tariff catalogue, version deactivation, expiry |
| [06 — Patients and appointments](06-patient-and-appointments-analysis.md) | Patient profile, referral links, appointment behavior |
| [07 — Existing roles and permissions](07-roles-and-permissions-analysis.md) | Current roles, templates, permission gaps and conflicts |
| [08 — Authorization redesign requirements](08-authorization-redesign-requirements.md) | Owner's requirements for a clean-slate permission model |
| [09 — Payroll, shifts and commissions](09-staff-payroll-shifts-and-doctor-commission-analysis.md) | Staff compensation, assistant shifts, doctor commission |
| [10 — Inventory and stock movements](10-inventory-and-stock-movement-analysis.md) | Catalogue, inbound/outbound stock, inventory transaction history |
| [11 — Administration, backups and recovery](11-administration-backup-recovery-and-workday-analysis.md) | User administration, backups, recovery and workday close |
| [12 — Reports, documents and printing](12-reports-documents-printing-and-export-authorization-analysis.md) | Read/report/print/export scopes and patient NID output |
| [13 — Authorization pipeline and transaction atomicity](13-current-authorization-pipeline-and-command-atomicity-analysis.md) | Current policy layers, generic writes, SQLite atomicity and async UI result |
| [14 — Composite operations and late denials](14-composite-operations-and-late-denial-traces.md) | Concrete examples of hidden second permissions and multi-record operations |
| [15 — Current single-PC boundary and LAN Host gap](15-current-single-pc-boundary-and-lan-host-gap.md) | Current Electron/SQLite topology versus target multi-PC Host |
| [16 — Role data scopes and projections](16-role-data-scopes-and-safe-projections-analysis.md) | Record/field-level data scope separate from action permissions |
| [17 — Draft business-command inventory](17-draft-business-command-inventory-and-permission-model.md) | Preliminary list of meaningful business operations; not yet approved or assigned to roles |
| [18 — Existing test coverage audit](18-existing-authorization-and-persistence-test-coverage-audit.md) | 434 tests in six key files; existing guarantees and tests to rewrite |
| [19 — Dashboard authorization](19-dashboard-and-cross-module-summary-authorization-analysis.md) | Dashboard widgets and independent data-source permissions |
| [20 — Role workflow and matrix review](20-role-workflow-baseline-and-matrix-review.md) | Owner-stated receptionist workflow, role presets and per-user customization |
| [21 — Supplemental source-traced command inventory](21-supplemental-source-traced-command-inventory.md) | Additional operations found in Context/Main: insurance, tariffs, settings, user security and data imports |
| [22 — Canonical permission catalogue v0.1](22-canonical-permission-catalogue-v0.1.md) | Superseded first draft; retained as analysis history |
| [22 — Canonical permission catalogue v0.2](22-canonical-permission-catalogue-v0.2.md) | Superseded source-reconciliation draft; retained as history |
| [22 — Canonical permission catalogue v0.3](22-canonical-permission-catalogue-v0.3.md) | Current 159-command catalogue with tariff-line commands and one stock-movement action |
| [23 — Host command / permission contract matrix v0.1](23-canonical-host-command-contract-matrix-v0.1.md) | Superseded first command map; retained as history |
| [23 — Host command / permission contract matrix v0.2](23-canonical-host-command-contract-matrix-v0.2.md) | Current one-to-one command/scope/validation/transaction/test map |
| [24 — Role-to-command default presets](24-role-command-preset-baseline-v0.1.md) | Conservative default grants per role, explicit account scopes, and the remaining owner-review boundaries |
| [25 — Permission/workflow open items and owner review](25-permission-workflow-open-items-and-owner-review.md) | Compact decision register for remaining permission, workflow, PostgreSQL/LAN, backup and migration decisions |
| [26 — PostgreSQL relational schema and migration design](26-postgresql-relational-schema-and-migration-design-v0.1.md) | Source-grounded relational table proposal, Jalali-date analysis, and staged SQLite-to-PostgreSQL migration/reconciliation plan |
| [27 — Source-to-command call-site crosswalk v0.1](27-source-to-command-callsite-crosswalk-v0.1.md) | Initial current Context/UI crosswalk; retained as history |
| [27 — Source-to-command call-site crosswalk v0.2](27-source-to-command-callsite-crosswalk-v0.2.md) | Current audited call-site map with corrections for tariff lines, stock form, settings options and staff creation |
| [28 — Jalali business-date storage and calendar review](28-jalali-business-date-storage-and-calendar-review-v0.1.md) | Evaluates canonical Jalali storage, date arithmetic, timezone separation, holiday coverage and migration validation |
| [29 — Relational field dictionary and legacy type mapping](29-relational-field-dictionary-and-legacy-type-mapping-v0.1.md) | Maps legacy TypeScript fields into normalized target tables, derived projections, constraints and migration transformations |
| [30 — LAN Host service and client security architecture](30-lan-host-service-and-client-security-architecture-v0.1.md) | Defines the separate Windows Host service, PostgreSQL network isolation, TLS/device enrollment, session model, outage behavior, backups and client installers |
| [31 — PostgreSQL transaction boundaries and verification plan](31-postgresql-transaction-boundaries-and-verification-plan-v0.1.md) | Specifies atomic write sets, concurrency locks, failure injection, 159-command permission tests, migration coverage and phased implementation gates |
| [32 — Canonical relational entity and constraint catalogue](32-canonical-relational-entity-and-constraint-catalogue-v0.1.md) | Consolidates the logical ERD, table ownership, foreign-key relationships, Jalali/Rial types, ledger projections, constraints and SQLite v26 migration requirements |
| [33 — Owner decision proposal and conservative defaults](33-owner-decision-proposal-and-conservative-defaults-v0.1.md) | Recommends safe starting role scopes, workflow defaults, Host/backup policy and a compact list of owner confirmations needed before final DDL |
| [34 — SQLite v26 source-to-PostgreSQL migration map](34-sqlite-v26-source-to-postgresql-migration-map-v0.1.md) | Maps all 20 legacy collections and nested arrays to relational targets, with duplicate/orphan handling, Rial/date transforms, reconciliation gates and rollback rules |
| [35 — PostgreSQL rewrite implementation and release checklist](35-postgresql-rewrite-implementation-and-release-checklist-v0.1.md) | Orders approval, schema, Host, command, client, migration, verification and release gates; defines evidence-based status and a no-repeat test strategy |
| [36 — Jalali calendar engine and business arithmetic decision](36-jalali-calendar-engine-and-business-arithmetic-decision-v0.1.md) | Recommends one pinned Borkowski engine, canonical Jalali storage, exact month clamping, contract/referral arithmetic, cross-engine tests and links to the primary official 1405/1406 calendar PDFs |
| [37 — Analysis closure and disposable POC contract](37-analysis-closure-and-poc-execution-contract-v0.1.md) | Freezes the correct source baseline, records confirmed/deferred requirements, defines technical risks and the bounded PostgreSQL/Host POC exit criteria |
| [38 — PostgreSQL Host POC foundation execution log](38-poc-host-foundation-execution-log-v0.1.md) | Records the committed Host foundation, local test evidence, blocked Actions runner attempt and remaining PostgreSQL verification gates |
| [40 — Live PostgreSQL rewrite execution checklist](40-live-execution-checklist-v0.1.md) | One 60-item, evidence-backed status board for implementation batches, verified work and sale-readiness gates |
| [39 — Three deployment profiles and installer contract](39-three-deployment-profiles-and-installer-contract-v0.1.md) | Formalizes Standalone, Host + Client on the primary laptop, and Dedicated Host + remote Clients, including profile transitions and install acceptance tests |
| [41 — Canonical PostgreSQL schema and complete field dictionary v0.2](41-canonical-postgresql-schema-and-field-dictionary-v0.2.md) | Full relational table/column dictionary, keys, types, nullability, security metadata and credential separation. |
| [42 — Canonical Host query/command and access matrix v0.1](42-canonical-host-query-command-access-matrix-v0.1.md) | All 159 Host operations, one exact permission each, read/write table sets, data scopes and default role presets. |
| [43 — PostgreSQL query and transaction patterns v0.1](43-postgresql-query-and-transaction-patterns-v0.1.md) | Parameterized SQL patterns for patients, appointments, treatment, finance, insurance, payroll, inventory, reports and administration. |

## Confirmed authorization decisions

- D-014: Replace the permission system end-to-end around explicit business commands. Default to one unique permission ID per user-visible command; if a form combines independent actions, split them or define a named composite command with its own permission. Internal rows/projections/audit are part of that command and require no separate grants. One business operation commits all related changes or rolls back; the client reports success only after Host confirms commit.
- D-015: Patient national ID is ordinary patient profile data. It has no separate permission for viewing or editing. Keep only format validation and uniqueness. Remove patient-NID-specific redaction and checks across queries, profile, print, reports, exports and Host responses. This does not automatically change staff HR NID protection.
- D-016: Role templates are starting presets only. The Manager can individually add/remove any assignable business permission for any non-manager account regardless of role label. Role changes do not silently rewrite grants; applying another preset requires an explicit, previewed action.

## Analysis disposition

Document 37 closes the analysis phase for a disposable PostgreSQL/Host proof-of-concept. The remaining work is execution and evidence collection, not another broad discovery pass. Owner-dependent workflow policies remain explicitly deferred with conservative defaults; they must be resolved before final production DDL or live-data cutover.

See document 37 for the canonical baseline, POC milestones, non-negotiable constraints and exit criteria.

## Non-scope

This index and the architecture documents are specification/history. The dedicated implementation branch also contains an isolated disposable POC under `host/`; that POC is not production application code and must not be merged into a release branch as a completed rewrite. The current app branch, production installer, live clinic database, accounts and production permissions remain untouched.
