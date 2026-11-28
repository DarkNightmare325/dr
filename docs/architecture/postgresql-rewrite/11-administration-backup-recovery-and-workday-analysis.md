# 11 — Administration, Backups, Recovery, Audit, and Workday Analysis

## Scope and source

Source audited: \`feature/treatment-picker-per-user-permissions-currentbase-20261125\`, commit \`6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50\`.

This is an analysis-only report. No application code, permissions, users, or clinic data were changed.

## 1. Administration operations in the current implementation

| Area | Current behavior and policy |
|---|---|
| Clinic identity | Edit is gated by \`manage_settings\`. |
| Configurable dropdown options | Create/edit/activate/deactivate are gated by \`manage_settings\`. |
| Feature lock state | Lock/unlock is gated by \`manage_features\`, restricted to the technical-administrator role by the permission policy; a reason is collected and audited. |
| View settings | \`view_settings\` gives a limited read-only identity/options/status view. |
| User directory | \`view_users\` opens a redacted user list; account creation, account status management, permission assignment, and ordinary password resets are manager-only. |
| Permission inspection | \`view_permissions\` exposes assigned grants separately from the user directory; current account administration remains manager-only in the UI. |
| Audit | \`view_audit\` reads event rows; \`export_audit\` exports the audit log. |
| Base-data template | Export is manager-only. Import is additionally gated by \`manage_settings\` and \`manage_tariffs\` in the Context path, while its UI is manager-only. |
| Theme appearance | Theme selection is a local user-interface preference persisted in local storage, not a clinic database operation. |

The new design should distinguish clinic-wide configuration, feature availability, user/account administration, audit access, and local appearance preferences. A screen named “Settings” must not become one broad capability that implicitly permits every command shown there.

## 2. Current backup operations

### 2.1 Manual encrypted export

The export workflow creates a logical snapshot of clinic data and encrypts it using AES-256-GCM. The portable backup module uses PBKDF2-SHA-256 with 600,000 iterations and requires a 12–128 character password. The Main-process export handler independently requires an authenticated manager, a valid offline license, a healthy store, a trusted renderer sender, and an unlocked device.

The Main process rebuilds the export snapshot from authoritative stored collections rather than trusting renderer-supplied values for existing records. It also loads the trusted user list from SQLite and validates that the backup has a usable manager account.

### 2.2 Manual restore

The restore command replaces the current clinic dataset with the selected backup and then clears sessions/reloads the application. It requires:
- Manager authentication when the local database and authentication service are healthy.
- In recovery mode, successful validation of the encrypted backup password and the manager credentials contained in that backup.
- Valid backup schema and required data collections.
- An active manager account with a password hash.
- An explicit IRR currency marker; the new import path refuses to infer or silently rescale unknown historical currency.

The Main process has a guarded replacement/recovery routine that preserves previous database, key, and recovery-envelope files with recovery suffixes before installing a new snapshot, and includes interrupted-recovery rollback logic. A restore is therefore a destructive, high-impact command and must be isolated from ordinary edit permissions.

### 2.3 Automatic local backups

The app currently calls the automatic backup routine at startup and retries every 15 minutes. It keeps seven dated backup directories. It checkpoints SQLite WAL, copies the encrypted database and the DPAPI-protected key file to a temporary directory, writes a size/SHA-256 manifest, and atomically renames the directory. A busy database defers the backup.

This is a background system-maintenance operation, not a user-initiated business command. It should not require a normal user's permission, but must be represented in operational audit/diagnostics and must report backup health to the manager.

Two source/documentation inconsistencies were found:
- The Settings UI describes the automatic retention date as Jalali, but the helper formats a Gregorian \`YYYY-MM-DD\` date in the Asia/Tehran time zone.
- The README says scheduled backup is not provided, while the current Main process invokes daily automatic backups. Documentation must be reconciled with the shipped behavior.

The automatic copies are scoped to the same Windows user/device and are not portable restoration media. They do not protect against complete loss of the device.

## 3. Recovery-code and transfer operations

### 3.1 Recovery-code initialization/rotation

Recovery-code enrollment, retrieval, export, confirmation, and rotation are manager-only in the Main process. Rotation:
1. Requires the current recovery code and a manager session.
2. Checks database integrity and checkpoints WAL.
3. Creates and validates a pre-rotation local backup.
4. Stages a new code and envelope at a higher revision.
5. Requires the new offline recovery file to be exported and verified.
6. Requires the manager to re-enter/confirm the new code against the database key.
7. Only after confirmation commits the new recovery envelope and audit event; old recovery material is then cleaned up.

This is a multi-stage security workflow. It should be modelled as explicit stages with durable state and retry-safe transitions, not as one generic settings edit. A failed stage must preserve the previously working recovery path.

### 3.2 Clinic transfer

Exporting a transfer bundle requires a trusted renderer, licensed/unlocked application, healthy database, and manager session. It creates a transfer package with the encrypted SQLCipher database, recovery envelope, and integrity manifest; the recovery code itself is deliberately not included.

Import requires the clinic recovery code and validates the clinic identity and recovery-envelope revision. If the destination already has clinic data, the existing manager session is required and the imported bundle must belong to the same clinic. Older recovery revisions are rejected to prevent rollback.

### 3.3 Manager password recovery

The existing system has a distinct owner-manager recovery path and a signed, single-use support recovery workflow. Support tokens bind to a challenge, clinic ID, recovery-envelope revision, device fingerprint, and expiry. This is not a permanent support login and must not be represented as an ordinary user permission.

These security/recovery workflows are system trust operations. They should be governed by explicit authentication factors, one-time capabilities, device state, and audit evidence—not by granting a broad \`manage_settings\` permission to technical staff.

## 4. Audit log policy

The current UI separates:
- \`view_audit\`: view audit rows.
- \`export_audit\`: export audit rows.

The Main-process audit query currently allows either permission into the handler's first check, then requires the key-level audit read policy too; that key-level policy includes both IDs. This matches the two UI modes. However, an export operation fetches audit rows page by page, so the authoritative export command should explicitly authorize export before starting and return a definitive completion/error result. It must not silently return an empty page for an unauthorized caller.

Audit writes generated by a successful domain command are internal effects of that command. They are not a second user action requiring a separately assignable permission from the user who performed the business operation. The audit writer should attribute the event to the authenticated actor and commit it in the same database transaction as the command's business rows.

A user must not be able to edit or delete audit history. Administrative visibility and security monitoring remain distinct from the ability to generate an audit event.

## 5. Workday close/reopen commands

### Close current workday

Current Context logic requires both:
- \`close_workday\`
- \`view_accounting\`

It computes a daily snapshot containing appointment/treatment counts, gross revenue, insurance receipts, cash, POS, expenses, and inventory movements. The Main process independently enforces both permissions through \`authorizeWorkDayUpdate\` and creates the authoritative snapshot from stored records rather than trusting supplied totals.

The separate Main query used to calculate the daily summary also requires both permissions. This is a verified composite policy, not just a UI condition. However, it may be conceptually over-coupled: a user authorized to close the business day must be able to run the internal summary needed by that command without receiving general accounting read access unless the owner intends them to see the underlying accounting data.

The final design should decide between:
- one explicit “close workday” command permission whose trusted implementation may read the financial aggregates required internally; or
- an explicitly documented composite authorization contract requiring both workday-close and accounting-read permissions.

Do not leave the current hidden second requirement undocumented.

### Reopen current workday

Current reopening requires \`reopen_workday\` and a non-empty reason (maximum 500 characters). The Main process independently checks the permission, reason, actor, and current-day state. This is an appropriate separate high-impact command. The operation must preserve the previous close snapshot and record who reopened it and why.

### Daily rollover

When a new Jalali day begins, the Main validator permits creation of the new open-day record with a zero snapshot as a system date transition. This should be represented as an internal scheduled/domain-maintenance event, not a user permission that staff have to receive.

## 6. Authorization design implications

1. Separate everyday clinic configuration from high-impact recovery/transfer commands.
2. Keep backup export, restore, recovery-code rotation, transfer export/import, manager recovery, user administration, audit viewing, and audit export as individually described operations with appropriate trust requirements.
3. Do not create an ordinary \`manage_everything\` settings grant.
4. Background automatic backups and daily rollover are system tasks with no acting user; record system actor/source and operational result.
5. Commands that update multiple records or files must declare their complete authorization contract before mutation and use staged, retry-safe workflows when the operation spans filesystem and database state.
6. A restore/transfer must have a verified rollback plan before replacing the live database. An authenticated manager grant alone does not replace file-integrity, clinic-identity, password/recovery-code, device, or license checks.
7. Audit entries associated with an operation are transaction effects, not extra grants.

## 7. Permission-redesign inventory suggested by this audit

Operation families to put into the final catalogue and system-command registry:
- View clinic settings.
- Edit clinic identity/branding/contact data.
- Add configurable dropdown value.
- Edit or deactivate configurable dropdown value.
- Read feature-lock state.
- Lock/unlock a non-core feature with a reason.
- View user directory.
- Inspect assigned permissions.
- Create/deactivate/reactivate a user.
- Change an account's permissions.
- Reset another user's password.
- Change own password.
- View audit entries.
- Export audit entries.
- Export an encrypted full backup.
- Restore a full backup.
- Rotate/enroll/confirm the clinic recovery code (staged operation).
- Export/import a clinic transfer package.
- Request/use emergency manager recovery (separate one-time trust flow).
- Close the current workday.
- Reopen the current workday with reason.
- System automatic backup and daily workday rollover (system tasks, not user grants).

Do not confuse a backup permission with the authority to unlock the database, bypass device security, reset an owner account, or transfer data to another clinic.

## Open design items

- Should a designated trusted non-manager be allowed to create manual encrypted backup copies, or remain manager-only?
- Should restoration/transfer remain exclusively manager-only, with emergency recovery separate?
- Should closing the workday be a single permission without general accounting access, as described above?
- Which settings (branding, calendar/holiday configuration, dropdown catalogue, clinic operating rules) should the technical administrator be able to view or edit, beyond the already agreed feature-lock-only role?
- Should an audit-export event include the export filter/range and output hash in the audit record?

These are review items for the final owner requirements pass, not blockers for continuing the source audit.

## Explicit non-scope

No code, permission grants, accounts, database, or recovery key material were changed.


## 2026-11-28 — Host lifecycle implementation contract

The Host uses one fixed Manager-only command permission for closing the workday. The trusted close handler may read only the aggregate source fields needed for its internal snapshot; it does not grant the actor general accounting-read permission or expose ledger details. Reopening remains a separate fixed Manager-only permission and requires a reason. The database stores each close as a new immutable snapshot version and each open/close/reopen transition as an append-only event.

The current clinic-local workday row is the serialization boundary. Routine daily writes hold a transaction-scoped shared row lock; close and reopen hold the exclusive row lock. Closing therefore waits for in-flight daily mutations, and later mutations observe the committed closed state. The Host creates a new date record on first use after clinic-local midnight and records a system rollover event; it does not silently close the previous day's record or fabricate a zero-value financial close.
