# PostgreSQL Rewrite — Decision Log

Status: Active decision register
Date opened: 2026-11-26
Working branch: `architecture/postgresql-relational-rewrite-20261126`

This log records decisions explicitly confirmed by the product owner. Do not reinterpret or silently replace them. Any proposed change must be presented for approval and recorded here.

## D-001 — Clinic tenancy model
- **Decision:** Single clinic per installation/database (`single`).
- **Meaning:** Each clinic installation has its own PostgreSQL database and clinic identity. The product is not required to host multiple clinics in one database.
- **Implementation note:** Keep a stable `clinic_instance_id` for host discovery, backup identity, migration safety, and installation enrollment. Do not add shared multi-tenant data access as a requirement for this rewrite.
- **Status:** Confirmed.

## D-002 — Durable record identifiers
- **Decision:** UUID identifiers for durable domain entities (`uuid`).
- **Meaning:** Relationships use UUID primary/foreign keys. Human-facing file numbers, receipt numbers, installment-plan numbers, and other sequential references remain separate business numbers.
- **Implementation note:** Generate UUIDs safely; allocate human-facing sequential numbers transactionally. Never derive next numbers with `MAX(number)+1`.
- **Status:** Confirmed.

## D-003 — Date representation
- **Decision:** Jalali dates are the selected business-date representation (`jalali`).
- **Meaning:** The product owner prefers Jalali dates as the stored/primary date model, not merely a display conversion. This decision must be respected in schema design.
- **Technical design still required:** PostgreSQL has no native Jalali `DATE` type. Before schema approval, compare a validated Jalali date type/domain (for example, canonical `YYYY-MM-DD` text with strict validation and ordering rules) against storing a Gregorian `DATE` plus a centrally derived Jalali representation. Present trade-offs and ask for approval; do not silently convert this decision to Gregorian-only storage.
- **Separate technical timestamps:** Security/audit/event timestamps should use UTC `TIMESTAMPTZ` for reliable ordering and cross-device consistency; this does not change the user's Jalali business-date choice. User-entered clinic-local time and Jalali date must retain correct clinic timezone semantics.
- **Status:** User choice confirmed; exact physical encoding pending technical review.

## D-004 — Financial balance model
- **Decision:** Hybrid (`hybrid`).
- **Meaning:** Financial ledger/transactions are the authoritative source. Frequently needed patient balances may also be stored as transactionally maintained summaries/materialized projections for fast reads.
- **Required safeguards:** Summary updates must occur in the same database transaction as the underlying financial posting; reconciliation jobs/tests must detect drift; summaries must be rebuildable from authoritative records; never allow independent manual balance edits to become a second source of truth.
- **Status:** Confirmed.

## Decision capture protocol
- User-confirmed choices are added here with a stable decision ID.
- Open technical questions are recorded as pending, with options and consequences.
- Do not mark a decision as implemented merely because it is documented.
- The final implementation checklist is created only after analysis and decision capture are complete.


## D-005 — Clinical visibility of insurance-only treatments
- **Decision:** Keep the real performed service in the patient's clinical treatment history for the doctor and manager, but never expose it to reception.
- **Meaning:** Mode D is still a real clinical event. It must not disappear from the clinician/manager history merely because it is insurance-only.
- **Security requirement:** Reception must not receive the record through patient history, clinic lists, search, export, print, summaries, or alternate IPC/API queries. Enforce this at the trusted host/data boundary; renderer-only hiding is insufficient.
- **Status:** Confirmed as a business rule; end-to-end implementation/audit pending.

## D-006 — Mode D franchise has no patient or clinic financial effect
- **Decision:** Deduct the franchise from the insurer-facing base to calculate the insurer claim, but discard the franchise amount for all patient and clinic financial purposes.
- **Example:** 10,000 Rial insurer base with 10% franchise = 9,000 Rial insurer claim; 1,000 Rial franchise is not charged to the patient and is not posted as clinic income, discount, payment, credit, doctor commission, or another ledger movement.
- **Meaning:** Mode D patient responsibility is exactly zero. The franchise amount may be retained only as a non-posting calculation/audit snapshot; it must not be reported as a patient share or influence financial totals.
- **Status:** Confirmed as a business rule; implementation pending.


## D-007 — Mode D referral ceiling and non-claimable excess
- **Decision:** Apply the remaining referral-letter ceiling after deducting the contractual franchise from the insurer-facing tariff/base.
- **Formula:** `insurance_claim = min(insurer_base - franchise, max(0, referral_cap - already_used))`.
- **Meaning:** The franchise and any amount above the remaining referral ceiling are both discarded for patient and clinic accounting purposes. Neither becomes patient debt, clinic income, a discount, payment, credit, doctor commission, or insurer receivable. Only the final capped amount is submitted as the claim.
- **Example:** 10,000 Rial base at 10% franchise gives 9,000 Rial before the cap. With 7,000 Rial remaining on the referral, submit 7,000 Rial; the 1,000 Rial franchise and 2,000 Rial cap excess have no patient or accounting effect.
- **Status:** Confirmed as a business rule; implementation pending.

## D-008 — No pre-seeded insurers or tariffs
- **Decision:** A fresh installation must not contain any pre-defined insurer or tariff records.
- **Meaning:** The clinic starts with empty insurer and tariff catalogues. A manager creates the clinic's insurers/contracts and tariff versions, or explicitly imports an owner-approved data package. The application source, installer, database migrations, and upgrade process must not silently inject public, sample, or vendor-default insurer/tariff rows.
- **Upgrade safety:** Software upgrades must never re-add, overwrite, or replace the clinic's insurer/tariff data. A future optional import must be explicit, versioned, validated, and audited.
- **Status:** Confirmed.

## D-009 — Insurer-specific tariff versions and bulk version deactivation
- **Decision:** Tariff catalogues are organized by insurer and explicit tariff version. A user with the relevant permission can deactivate an entire version with one action.
- **Meaning:** The insurer's versions must be easy to list, sort, inspect, activate, and deactivate. Deactivating a version makes all tariff lines in that version unavailable for new treatment registration. It does not delete tariff lines, historical treatments, claims, or receipts, and it does not recalculate any earlier financial result.
- **History rule:** Version and tariff rows referenced by past treatments/claims remain retained. Reactivation, if permitted, affects future selection only.
- **Status:** Business rule confirmed; exact permission, version status transitions, and whether a version can be reactivated remain subject to the authorization/workflow design.

## D-010 — Insurer contract expiry warning
- **Decision:** Each insurer contract records an explicit end date. The clinic must be warned one calendar month before the contract expires.
- **Meaning:** The warning is based on the Jalali calendar month, not a fixed 30-day approximation. The alert remains visible as an unresolved task until the contract is renewed or the manager resolves it. Renewal must not overwrite the contract terms used for historical tariff versions or claims.
- **Status:** Warning deadline confirmed; contract history/version structure and alert recipients are part of the detailed workflow design.

## D-011 — Patient referral-letter expiry
- **Decision:** Each patient referral letter records an expiry/end date. Its end date cannot precede its issue date. A warning must appear 10 calendar days before expiry. No new treatment may be registered against the referral after its end date has passed.
- **Date boundary:** The referral remains usable through its stated end date; new treatment registration is blocked starting the following Jalali date. This must be enforced both in the UI and in the trusted host/domain transaction.
- **Expiry behavior:** The required behavior is limited to the warning and the block on new treatment after expiry. The system must not automatically close the referral, automatically close the patient's insurance file, or introduce a separate mandatory closure/checklist workflow.
- **History preservation:** Existing treatments, submitted claims, receipts, and outstanding insurer balances remain accessible after expiry. Expiry must not erase, alter, or automatically settle pending insurance work.
- **Status:** Confirmed.

## D-012 — Insurer tariff base cannot exceed performed-service price
- **Decision:** The insurer-facing tariff/base amount must never be greater than the actual performed-service price.
- **Meaning:** The existing B <= G guard is a valid business rule and must be preserved in domain validation and authoritative host/database transaction checks, not only in the UI.
- **Status:** Confirmed.


## D-013 — Appointments may begin without a patient file and be linked later
- **Decision:** The clinic may register an appointment for a prospective/new visitor without an existing patient file. The appointment initially stores the visitor's name and contact information without a patient foreign key. After a patient file is created, an authorized user can link the existing appointment to that patient record.
- **History preservation:** Linking must update the appointment's patient relationship without creating a second appointment, changing its original appointment ID, original scheduled date/time, creation timestamp, or creator. The originally entered visitor name/contact should remain available as an audit snapshot; the linked patient record becomes the canonical relationship for future patient-history navigation and conflict checks.
- **Validation:** The Host transaction must verify that the target patient exists and is active, that the acting user has permission to link appointments, and that the appointment is not in a terminal state unless a separate explicit policy permits linking historical records. The transaction must prevent the appointment from being linked to a different patient later without an authorized correction workflow.
- **Conflict rule:** Before linking, re-check patient-level time conflicts against the target patient's other appointments in the same transaction. Existing doctor-level conflict rules remain in force.
- **Status:** Confirmed; exact permission naming and treatment of linking completed/cancelled historical appointments belong to the detailed authorization/workflow design.


## D-014 — Rebuild authorization around explicit business commands
- **Decision:** Replace the current permission model end-to-end rather than extending or patching the existing permission registry/tree and scattered guards.
- **Meaning:** Every user-invokable business command has its own unique, clearly named permission ID with a precise Persian description and non-overlapping meaning. The default is one permission for one user action; a user who has that permission must not need to discover unrelated extra grants to finish the same action. Page access is navigation only and never implies write authority. Read, create, edit, cancel, archive, restore, approve, receive, submit, export, and print are separate when they are genuinely separate user actions.
- **Composite actions:** If one screen combines two independent actions, split them into separate commands and visible commit boundaries, or define one explicit composite command with its own unique permission ID. Do not require a hidden AND of several unrelated permission IDs for one button. A distinct higher-authority variant (for example, registering a treatment with a discount) may be its own command and permission if the business requires that distinction.
- **Authorization boundary:** One authoritative policy is enforced at the trusted Host/domain-command boundary. The command's single permission contract is evaluated before it performs any persistent side effect. Internal steps that are part of the same command—including ledger entries, balance projections, related claim/receipt rows, expenses and audit events—do not demand separate user permissions.
- **Atomicity:** The command commits all related domain rows, projections, and audit events together, or rolls all of them back. The client reports success only after the Host confirms commit. A multi-stage workflow must either be one explicit atomic command with its own permission or expose separate, clearly authorized stages.
- **Error semantics:** Permission denials, business-rule validation failures, conflicts, and persistence/network failures must be distinct structured results. A legitimate business-rule rejection (such as duplicate national ID, expired referral, or overlapping appointment) remains valid even when the user is authorized.
- **Design boundary:** “A permission per transaction” means one unique permission per meaningful user-invokable business command, not one permission for each SQL statement or internal table write.
- **Status:** Confirmed as owner requirement; complete operation inventory, Persian permission catalogue, role matrix, migration design, and tests pending owner review.

## D-015 — Patient national ID follows ordinary patient-profile permissions
- **Decision:** Patient national ID has no special view or edit permission. It is an ordinary demographic/profile field.
- **Meaning:** A user who may view the patient profile sees the national ID with the other ordinary profile fields. A user who may edit the ordinary patient profile may edit the national ID under the same authorization rule.
- **Data integrity:** Retain Iranian national-ID format validation and uniqueness enforcement. These are data-integrity constraints, not authorization rules.
- **Removal scope:** Remove the special national-ID permission from patient projection/redaction, patient create/update filters, document preview/printing, reports, search results, and all Host/API responses where patient profile fields are returned. Do not add a special confirmation or audit gate only for this field.
- **Scope boundary:** This owner decision is explicitly about patient records. It does not automatically remove any separate confidentiality policy for employee/staff HR identification.
- **Status:** Confirmed as owner requirement; complete source migration and test coverage pending implementation approval.


## D-016 — Per-account permission assignments are independently customizable
- **Decision:** Role templates are starting presets only. After account creation, the Manager may independently add or remove any assignable business permission for that specific user, regardless of the user's job-role label.
- **Meaning:** A role such as receptionist, doctor, assistant, insurance manager, accountant, or technical administrator does not impose a hidden permission ceiling. The permission editor works on the user's effective grant list, not merely on role defaults. The owner can grant a receptionist an additional treatment operation, remove a default accountant report, or give a technical administrator an explicitly selected business capability without changing that person's role label.
- **Role changes:** Changing a user's role label must not silently rewrite an individually customized grant list. Applying another role template must be an explicit Manager action with a preview of grants that will be added and removed.
- **Fixed security boundaries:** The Manager/owner role itself is not an assignable permission bundle and cannot be granted to an ordinary account. At least one active Manager must remain. System recovery, device enrollment, support access, and destructive restore operations may require independent identity/device/recovery verification in addition to (or instead of) ordinary assignable permissions. These protections do not justify hidden restrictions on ordinary clinic business permissions.
- **Non-overridable domain invariants:** Per-account grants cannot override an owner-confirmed confidentiality/safety invariant. In particular, Mode D insurance-only clinical treatments remain invisible to reception through all interfaces even if a grant is accidentally assigned; the Host enforces this invariant independently. Other ordinary business permissions remain freely assignable per account.
- **Audit:** Each per-user grant/revocation and each template application must record manager actor, target account, exact permission IDs, before/after state, timestamp, and outcome.
- **Status:** Confirmed by owner; the final permission catalogue and manager permission-editor behavior must implement this model.


## D-017 — Optional import from an exported legacy application backup
- **Decision:** The new PostgreSQL product starts as a clean installation. Legacy clinic records are never read, copied, migrated, or imported automatically during installation, startup, upgrade, or first login.
- **Import path:** At a time chosen by the clinic owner, the old application creates its own supported backup file. The new application exposes a separate Manager-only workflow that accepts this exported backup file; it does not connect to, open, or inspect the old application's live SQLite database.
- **Safety:** Before any write, the Host validates the package format/version, encryption and password, currency marker, file size, required fields, references, duplicate identities, dates, and financial invariants. It produces a preview and a reconciliation/issue report. No records are committed until the Manager explicitly confirms the reviewed import.
- **Integrity:** Import writes normalized PostgreSQL entities and all required related rows through a versioned, idempotent, transactional import pipeline. A failed import leaves no partial business state. Every imported row has traceable source provenance. Rerunning the same package cannot duplicate records.
- **Identity/security:** Legacy account hashes and permission arrays are not trusted or copied blindly. New Host accounts, credentials, device enrollment and permission grants follow the new authentication and authorization model. Imported audit history is marked as legacy provenance, not represented as actions performed by the new Host.
- **No overwrite:** Import must not silently replace existing clinic data. A non-empty destination requires a separately reviewed, explicitly authorized conflict/merge policy and a fresh verified Host backup.
- **Status:** Confirmed by owner on 2026-11-28. Implementation and acceptance remain open.

## D-018 — Base-data package import is independent of clinical backup import
- **Decision:** Insurers, tariff versions/lines and configurable base-data options are transferred through a separate versioned package and a separate Manager-only workflow.
- **Meaning:** The clinic may import base data without importing patients, appointments, treatments, payments, claims, staff, payroll or audit history. Conversely, clinical-backup import must not silently seed or overwrite base data outside its explicit reviewed mapping.
- **Validation:** Validate package version, currency, identifiers, insurer references, tariff version relationships, Jalali dates, exact Rial amounts and duplicate keys before writing. Preview counts and conflicts; require explicit Manager confirmation; use transactional/idempotent writes and audit provenance.
- **Fresh-install rule:** A new database starts with no clinic-defined insurers, contracts or tariffs. Product/system metadata and the static permission catalogue are not clinic base data.
- **Status:** Confirmed by owner on 2026-11-28. Implementation and acceptance remain open.

## D-019 — No live SQLite database migration in the customer installation path
- **Decision:** The supported legacy transfer mechanism is an export generated by the old application and imported as a file by the new application. The new installer and Host do not connect to a live old SQLite database, copy its database files, or run an automatic cutover migration.
- **Meaning:** Existing SQLite-to-relational mapping research may be reused to implement the file importer, but raw database extraction, live cutover, dual-write, and automatic migration are not required release paths.
- **Status:** Confirmed by owner on 2026-11-28.

## D-020 — Production installer is self-contained and Docker-independent
- **Decision:** A clinic must be able to install the product on a clean supported Windows 11 computer without Docker Desktop, a global Node.js/npm installation, developer tools, repository checkout, or Internet access during normal installation.
- **Host setup:** The Host-capable installer bundles the pinned, supported PostgreSQL Windows distribution/runtime and the private Host runtime. It installs PostgreSQL as a Windows service, creates a protected persistent data directory, provisions separate least-privilege database roles and credentials, initializes a fresh clinic database, applies versioned schema migrations, configures the DR Host Windows service and TLS/device trust, and installs the Client where that profile requires it.
- **Client-only setup:** Installs only the Electron Client and trusted Host connection/enrollment flow. It contains no PostgreSQL server, database credentials, schema migrator, or writable local clinic database.
- **Safety:** Reinstall/upgrade preserves the existing clinic database, Host identity, certificates, recovery material and backups. Data deletion is never part of ordinary install, repair, upgrade or uninstall.
- **Profiles:** Preserve the three owner-confirmed profiles: Standalone (Host + Client), Primary Host + Client with remote Clients, and Dedicated Host with Client-only workstations.
- **Status:** Confirmed by owner on 2026-11-28. Production packaging, clean-machine installation and lifecycle acceptance remain open.

