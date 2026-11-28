# DR Clinic — Product Master Acceptance Checklist

**Owner's product acceptance checklist — 2026-11-28**

This is the authoritative 227-item checklist for the replacement DR product intended for real clinic use and commercial delivery. It is deliberately separate from `docs/architecture/postgresql-rewrite/40-live-execution-checklist-v0.1.md`, which tracks a disposable PostgreSQL/Host proof-of-concept only.

## Product target

One product with three deployment profiles:

- **Standalone:** PostgreSQL, Host Service and Electron Client on one Windows computer.
- **Host + Clients:** the primary clinic computer runs PostgreSQL, Host Service and Client; other computers run Client only.
- **Dedicated Host:** a dedicated computer/server runs PostgreSQL and Host Service; all workstations run Client only.

PostgreSQL is the only operational source of truth. Every Client, including the Client on the Host machine, uses the same authenticated and authorized Host API. No Client connects directly to PostgreSQL, receives database credentials, or creates a local clinic database during Host outage. Treatment and financial writes must be transactional and auditable. Fresh installation creates an empty clinic database with no sample clinic records, insurers, tariffs or activity.

## Status rules

- `[x]` **VERIFIED:** required product code exists, relevant tests pass at the recorded commit/environment, and evidence covers the stated acceptance condition.
- `[~]` **IN PROGRESS:** implementation exists but one or more acceptance conditions remain.
- `[!]` **BLOCKED:** a specific external dependency or owner decision prevents completion.
- `[ ]` **NOT STARTED / NOT VERIFIED:** no qualifying evidence has been recorded.

A file, class, migration, API endpoint, mock, unit test, disposable POC, or Preview screen alone does not close a product acceptance item. Do not copy checkmarks from the 60-item POC board into this product board without a requirement-by-requirement evidence review. A feature is not complete until it is accessible through the real product UI and its required integration/platform tests pass.

**Progress calculation:** count only `[x]` items divided by 227. In-progress, blocked and unverified items count as incomplete. Record the exact commit, test command, environment and evidence when changing an item to `[x]`.

## A — PostgreSQL architecture and database

- [ ] A01. Final Host / Client / PostgreSQL architecture is implemented and consistent across all three deployment profiles.
- [ ] A02. PostgreSQL version, Node.js/runtime version and supported Windows versions are explicitly pinned and tested.
- [ ] A03. Relational schema for every operational clinic domain is complete.
- [ ] A04. All primary keys, foreign keys, uniqueness rules and delete/restrict/cascade behaviors are reviewed and tested.
- [ ] A05. Rial amounts and percentages use exact database/API/UI representations without JavaScript precision loss.
- [ ] A06. Jalali date types, validation, conversion and arithmetic are complete.
- [ ] A07. File, receipt, installment and document numbering is atomic and concurrency-safe.
- [ ] A08. Versioned migrations are ordered, checksummed, repeatable and safely upgrade existing installations.
- [ ] A09. A clean database can be initialized from zero.
- [ ] A10. An existing supported database can be upgraded from the previous schema version.
- [ ] A11. Database constraints reject invalid data and unauthorized database operations.
- [ ] A12. Transaction concurrency and duplicate-write prevention are tested against real PostgreSQL.
- [ ] A13. Operational records are stored in normalized relational tables, not large JSON collections.

## B — Host Service and communication security

- [ ] B01. Independent Host Service is complete.
- [ ] B02. Host runs as a real Windows Service.
- [ ] B03. PostgreSQL runs as an independent Windows Service.
- [ ] B04. Both services operate without an interactive Windows login.
- [ ] B05. Service identities have only the permissions they require.
- [ ] B06. PostgreSQL passwords and sensitive configuration are securely protected.
- [ ] B07. PostgreSQL accepts connections only from the required loopback interface.
- [ ] B08. Versioned, typed Host APIs cover all required product operations.
- [ ] B09. HTTPS and Host certificate validation are complete.
- [ ] B10. Certificate issuance, renewal, rotation and key-replacement policy are complete.
- [ ] B11. Host discovery and reconnection after network/IP changes work.
- [ ] B12. New device registration requires Manager approval.
- [ ] B13. Authentication, sessions, expiry and logout are complete.
- [ ] B14. Login throttling, lockout and device revocation are complete.
- [ ] B15. Network loss and recovery never produce false-success or lost-write behavior.
- [ ] B16. At least two real Clients operate concurrently against the same Host.

## C — Accounts, roles and permissions

- [ ] C01. Initial Manager account setup is complete and secure.
- [ ] C02. User creation, editing, deactivation and reactivation work.
- [ ] C03. Password changes and secure Manager account recovery are complete.
- [ ] C04. Final operation/permission catalogue is complete.
- [ ] C05. Each independent business operation has its own exact permission.
- [ ] C06. Host enforces permissions; UI hiding is never the only control.
- [ ] C07. Manager can configure each account's permissions independently.
- [ ] C08. Roles are starting templates, not hidden permission ceilings.
- [ ] C09. Patient, doctor, staff and insurer resource scopes are enforced.
- [ ] C10. Identifier manipulation and forged Client requests cannot bypass access control.
- [ ] C11. Permission changes are recorded in Audit.
- [ ] C12. Access revocation invalidates prior sessions as required.
- [ ] C13. Technical Manager feature locks are implemented and enforced.
- [ ] C14. Positive and negative tests cover every sensitive operation and permission.
- [ ] C15. Mode D treatment confidentiality cannot be bypassed.

## D — Patients and clinical records

- [ ] D01. Patient files can be created.
- [ ] D02. Patient files can be edited in the same patient-management workflow.
- [ ] D03. Duplicate national IDs are rejected.
- [ ] D04. Search supports national ID, file number, first name and surname.
- [ ] D05. File number and registration date are generated automatically.
- [ ] D06. All required personal and contact fields are implemented.
- [ ] D07. Patient insurance, insurance number and related contract data are implemented.
- [ ] D08. Primary doctor and referral source are implemented.
- [ ] D09. Address, occupation, education and marital-status fields are implemented.
- [ ] D10. Medical history is implemented.
- [ ] D11. Dental chart and treatment surfaces are implemented.
- [ ] D12. Patient treatment history is complete.
- [ ] D13. Patient files can be archived/deactivated without losing history.
- [ ] D14. All patient files can be listed with pagination and filters.
- [ ] D15. The user who registered each treatment and related operation is recorded.

## E — Appointments and calendar

- [ ] E01. A real Jalali calendar is integrated.
- [ ] E02. Month and year selectors work.
- [ ] E03. Official holidays and occasions are included.
- [ ] E04. Working days and hours are configurable.
- [ ] E05. Dated open/closed exceptions are supported.
- [ ] E06. Appointments can be created for existing patients.
- [ ] E07. Appointments can be created for visitors without a patient file.
- [ ] E08. A visitor can be linked to a patient file after registration.
- [ ] E09. Patient and doctor scheduling conflicts are prevented.
- [ ] E10. Appointments can be edited from the appointment list.
- [ ] E11. Appointment status and follow-up can be changed.
- [ ] E12. Future appointments are visible during appointment booking.
- [ ] E13. Jalali month/year boundary behavior is tested.

## F — Treatment, insurance and tariffs

- [ ] F01. Service catalogue is complete.
- [ ] F02. Insurers can be created without pre-seeded clinic data.
- [ ] F03. Insurance contracts and validity dates are implemented.
- [ ] F04. Contract expiry warnings use Jalali month rules.
- [ ] F05. Multiple tariff versions can exist for each insurer.
- [ ] F06. Tariff rows can be created and managed.
- [ ] F07. Tariff versions can be activated and deactivated.
- [ ] F08. Historical treatments retain the tariff version used at the time.
- [ ] F09. Treatment modes A, B, C and D are implemented.
- [ ] F10. Patient share, insurer share and discount are calculated by confirmed rules.
- [ ] F11. Referral authorization limits are recorded and enforced.
- [ ] F12. Referral expiry warnings and restrictions are implemented.
- [ ] F13. Mode D confidentiality applies to every query, report, print and export path.
- [ ] F14. Treatment corrections preserve the prior history.
- [ ] F15. Financial and treatment scenarios, including edge cases, pass tests.

## G — Finance, receipts, debt and installments

- [ ] G01. Patient receipts and payment records are supported.
- [ ] G02. Payment method and tracking/reference code are recorded.
- [ ] G03. Discounts and their reasons are recorded.
- [ ] G04. Zero-value receipts are supported where permitted.
- [ ] G05. Patient financial ledger and event history are complete.
- [ ] G06. Patient debt and credit balances are calculated correctly.
- [ ] G07. Overpayments and payments made before treatment are supported.
- [ ] G08. A balance cannot be edited independently or manually.
- [ ] G09. Installment plans and installment counts are supported.
- [ ] G10. Downpayments/prepayments and their allocations are recorded.
- [ ] G11. Installment payments enforce exact allocation rules.
- [ ] G12. Installment details are shown according to the user's permissions.
- [ ] G13. Financial reversals/corrections preserve history.
- [ ] G14. Installment debt is never counted twice.
- [ ] G15. Debt, credit, prepayment, installments and correction scenarios pass tests.

## H — Insurance claims and receivables settlement

- [ ] H01. Insurer receivables list is complete.
- [ ] H02. Claim submission and submission history are recorded.
- [ ] H03. Manager review and decisions for submitted documents are supported.
- [ ] H04. Insurance receipts are recorded.
- [ ] H05. Receipts can be allocated to claims.
- [ ] H06. Outstanding insurer balances are calculated.
- [ ] H07. Discrepancy and reconciliation reports are available.
- [ ] H08. Decisions and corrections retain their history.
- [ ] H09. Claim, approval, rejection and actual receipt scenarios pass tests.

## I — Doctors, assistants, shifts and payroll

- [ ] I01. Doctors can be created and managed.
- [ ] I02. Assistants can be created and managed.
- [ ] I03. Work shifts can be defined.
- [ ] I04. Attendance and shift corrections are recorded as events.
- [ ] I05. One assistant assigned to two doctors during an absence is counted according to the confirmed two-shift pay rule.
- [ ] I06. Staff contracts and payment methods are configurable.
- [ ] I07. Advances, deductions and overtime are supported.
- [ ] I08. Payroll and pay-period issuance are complete.
- [ ] I09. Payroll reports and payslips are available.
- [ ] I10. Doctor commission percentages are recorded.
- [ ] I11. Commission uses exact, versioned financial bases.
- [ ] I12. Monthly or quarterly commission payout cadence is configurable.
- [ ] I13. Commission corrections and reversals preserve history.
- [ ] I14. Each doctor is restricted to their own permitted data.
- [ ] I15. Payroll, shift and commission scenarios pass tests.

## J — Inventory and expenses

- [ ] J01. Inventory items can be created and managed.
- [ ] J02. Opening stock can be recorded.
- [ ] J03. Stock inbound/outbound movements are recorded.
- [ ] J04. Stock balance is derived from movement history.
- [ ] J05. Low-stock warnings are available.
- [ ] J06. Stock corrections require reasons and preserve history.
- [ ] J07. Clinic expenses can be recorded.
- [ ] J08. Expense edits and reversals create correction events.
- [ ] J09. Expense and inventory movement reports are available.
- [ ] J10. Concurrency tests prevent negative or manually manipulated stock.

## K — Settings, reporting and printing

- [ ] K01. Clinic identity and profile settings are configurable.
- [ ] K02. Dropdown lists and selectable values can be managed.
- [ ] K03. Doctors, users and staff can be managed.
- [ ] K04. Working days and holidays can be configured.
- [ ] K05. Management dashboard and reports are implemented.
- [ ] K06. Patient, treatment and doctor-performance reports are available.
- [ ] K07. Receipt, debt, installment and expense reports are available.
- [ ] K08. Insurance and receivables reports are available.
- [ ] K09. Payroll, shift and commission reports are available.
- [ ] K10. Printing and export enforce the same permissions as on-screen access.
- [ ] K11. Required clinic forms and PDF documents are complete.
- [ ] K12. Sensitive operations appear in Audit reports.

## L — Backup and recovery

- [ ] L01. Host-owned daily backup runs independently of Client lifetime.
- [ ] L02. Backup retention is at least seven days under the approved policy.
- [ ] L03. Portable backups are encrypted.
- [ ] L04. Recovery keys and passwords are stored securely.
- [ ] L05. Backup integrity is verified.
- [ ] L06. Restore to a replacement Host is supported.
- [ ] L07. Restore completes without data loss.
- [ ] L08. Service failure, full disk and power-loss recovery are tested.
- [ ] L09. Clinic Manager recovery instructions are complete.
- [ ] L10. Full recovery is tested independently of the source computer.

## M — Optional import of legacy clinical data

This path is optional and user-initiated. It accepts only a backup exported by the old application. Installation and normal startup must never import data automatically. The new product must not connect to the live SQLite database of the old application.

- [ ] M01. Legacy application's supported backup export format/version is documented.
- [ ] M02. A separate Manager-only “Import from previous version” screen exists.
- [ ] M03. Manager can select the exported backup file.
- [ ] M04. Backup password is collected through a secure input path.
- [ ] M05. Format, version, encryption, password and file integrity are validated.
- [ ] M06. Collections and nested data are normalized into PostgreSQL relational tables.
- [ ] M07. National IDs, file numbers, identifiers and references are reconciled.
- [ ] M08. Rial amounts, debts, installments and receivables are reconciled exactly.
- [ ] M09. Errors, duplicates and mismatches are reported before import.
- [ ] M10. A preview shows importable record counts.
- [ ] M11. Partial and repeated imports are prevented.
- [ ] M12. Import is transactional and recoverable after failure.
- [ ] M13. Manager explicitly confirms the preview before import begins.
- [ ] M14. Imported records preserve source provenance and operation history.
- [ ] M15. Corrupt file, wrong password, duplicates and mid-import failure are tested.
- [ ] M16. Failure leaves no partial or misleading business state.

## N — Independent base-data import

This workflow is separate from patient, treatment and financial history import.

- [ ] N01. Legacy base-data export format/version is documented.
- [ ] N02. A separate “Import base data” screen exists.
- [ ] N03. Insurers can be imported.
- [ ] N04. Tariffs and tariff versions can be imported.
- [ ] N05. Settings and configurable selectable values can be imported.
- [ ] N06. Insurer-to-tariff relationships are validated.
- [ ] N07. Identifiers, dates and amounts are validated.
- [ ] N08. Preview shows record counts and conflicts.
- [ ] N09. Merge/replacement behavior is explicitly selected within permitted scope.
- [ ] N10. Import is transactional, audited and idempotent.
- [ ] N11. Import does not affect patient files, treatment or accounting records.

## O — Installer, update and deployment

- [ ] O01. Production installer replaces the disposable Host Preview installer.
- [ ] O02. Supported PostgreSQL Windows runtime is bundled.
- [ ] O03. Docker is not required for product installation or operation.
- [ ] O04. Clinic users do not need Node.js or npm installed.
- [ ] O05. Installer provisions PostgreSQL as a Windows Service.
- [ ] O06. Persistent database storage is created under protected paths.
- [ ] O07. Separate database roles and secure credentials are provisioned automatically.
- [ ] O08. Empty database is created and all migrations are applied.
- [ ] O09. Host is installed as a Windows Service.
- [ ] O10. Initial Manager and first trusted device are securely provisioned.
- [ ] O11. Client is installed on the primary/Standalone computer.
- [ ] O12. Client-only installation is available for other computers.
- [ ] O13. TLS trust and network enrollment are configured.
- [ ] O14. Existing installations are detected and upgrade never deletes data.
- [ ] O15. Repair preserves database and cryptographic keys.
- [ ] O16. Failed software upgrade can roll back safely.
- [ ] O17. Uninstall preserves data by default.
- [ ] O18. Clean Windows 11 installation without development prerequisites passes.
- [ ] O19. Supported offline installation works without Internet access.
- [ ] O20. Services survive Windows Restart and Logoff.
- [ ] O21. Multiple computers connect to one Host successfully.
- [ ] O22. Reinstall, upgrade, repair and uninstall lifecycle tests pass.

## P — Final validation and sale approval

- [ ] P01. All relevant unit tests pass.
- [ ] P02. Real PostgreSQL integration tests pass.
- [ ] P03. Transaction, concurrency and failure-recovery tests pass.
- [ ] P04. Positive and negative permission tests cover all operations.
- [ ] P05. Multiple real Clients pass network acceptance tests.
- [ ] P06. Host and network disconnect/reconnect tests pass.
- [ ] P07. Reception-to-treatment-to-payment workflow passes end to end.
- [ ] P08. Insurance, claims and settlement workflow passes end to end.
- [ ] P09. Payroll, shifts, commission and inventory workflows pass end to end.
- [ ] P10. Real backup and restore tests pass.
- [ ] P11. Both optional import paths pass.
- [ ] P12. Persian RTL UI and Jalali calendar pass acceptance.
- [ ] P13. Printing and PDF output pass acceptance.
- [ ] P14. Client/Host/Database security boundaries pass review.
- [ ] P15. Logs contain no passwords, tokens or unnecessary sensitive information.
- [ ] P16. Synthetic high-volume database performance tests meet agreed targets.
- [ ] P17. Clean-device installation and upgrade pass.
- [ ] P18. Final release artifacts are built and code-signed.
- [ ] P19. Installation, backup, recovery and troubleshooting guides are ready.
- [ ] P20. Final evidence report supports formal delivery and sale approval.

## Deployment and release gates

Do not announce “ready for sale and clinic delivery” until all required items in this master list are verified, all three deployment profiles have passed real Windows/network acceptance, the production product uses PostgreSQL + Host + Electron Client, and no known critical or major blocker remains.

The current Host POC board remains useful for tracking implementation increments, but it does not override this product checklist. Any POC evidence must be mapped to the exact product acceptance item and repeated where required against the real production path.
