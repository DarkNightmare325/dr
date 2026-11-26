# 13 — Current Authorization Pipeline, Permission Catalogue, and Persistence Boundary

## Scope and audited revision

Source branch: feature/treatment-picker-per-user-permissions-currentbase-20261125  
Source commit: 6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50

This is an analysis-only report. No application code, permissions, accounts, or clinic records were changed.

## 1. The current permission catalogue is fragmented

The current source has multiple policy artifacts and enforcement points:
1. shared/permission-registry.json: permission IDs, roles, role templates, labels, and permission tree.
2. shared/permission-policy.json: manager-only, unavailable, system-only, and role-restricted IDs.
3. src/utils/authorization.ts: renderer-side permission helpers, field filtering, data redaction, print helpers, and role-specific exceptions.
4. src/context/ClinicContext.tsx: command-entry checks such as requirePermission and requireAnyPermission.
5. electron/storage-permissions.cjs: a separate KEY_PERMISSIONS map, FORM_OPERATION_PERMISSIONS, and special collection-level predicates.
6. electron/storage-write-handler.cjs: generic write preflight and diff classification.
7. electron/storage-authorization.cjs: domain mergers and validation rules, some with their own permission checks.
8. electron/main.cjs: query-by-query permission checks and collection redaction before data crosses IPC.
9. electron/auth-service.cjs and electron/permission-migration.cjs: session permission computation, grant validation, migration, and manager bypass behavior.

The same business action can therefore be described more than once, in different files, using different candidate lists and different combinations. This is the core structural reason that a single visible operation can pass one layer and fail in another.

## 2. Catalogue counts and concrete quality issues

At the audited commit:
- 157 permission IDs are registered in permission-registry.json.
- 136 IDs appear in the permission tree and are considered active/assignable by the migration code.
- 21 registered IDs are not present in the assignable tree.
- 40 IDs are classified as legacy.
- The policy file separately classifies manager-only, unavailable, system-only, and role-restricted entries.

The 21 registered but non-tree IDs include:
view_insurance_services, create_insurance_services, edit_insurance_services, delete_insurance_services, approve_insurance_services, manage_accounting, edit_expenses, delete_expenses, approve_expenses, manage_document_templates, manage_settings, create_users, edit_users, deactivate_users, reset_user_passwords, view_permissions, manage_permissions, record_audit_events, create_backup, restore_backup, and export_inventory.

These IDs may be manager-only, unavailable, or internal by policy, but their continued presence in the same main registry while parts of the code still reference them creates a confusing distinction between registered, active, assignable, and actually enforced. The new design should model those concepts explicitly rather than relying on an ID being absent from the UI tree.

The current permission tree also contains duplicate Persian labels for different IDs:
- «مشاهده درمان‌ها»: view_treatments, view_all_treatments, view_insurance_only_treatments.
- «ویرایش درمان‌ها»: edit_treatments, edit_insurance_only_treatments.
- «مشاهده پرداخت‌ها»: view_payments, view_all_payments.
- «مشاهده انبار»: view_inventory, view_inventory_transactions.

Some other labels do not describe the operation accurately; for example, cancel_appointments is labelled «دسترسی نوبت‌ها», and void_installment_plans is labelled «دسترسی اقساط». The permissions registry's metadata labels are also mixed-language. The new catalogue should use clear, unique Persian action labels and an explanatory description for every permission.

## 3. Current permissions inherit through the UI tree

The migration helper normalizePermissionSelection automatically adds all parent permission IDs when a child is selected. hasCompletePermissionTree also rejects a selection if any ancestor is missing.

Consequences:
- The tree is not merely a visual grouping; it changes the actual stored grants.
- Selecting a child action can silently add a parent/page permission.
- A parent may represent page navigation, data viewing, or another action, so the parent-child relation can accidentally expand capabilities.

The new UI may group permissions into modules for readability, but grouping must be presentation-only by default. Selecting «ثبت پرداخت» should not silently grant «مشاهده همه پرداخت‌ها» or other unrelated operations. Any genuine prerequisite must be declared explicitly in the operation contract, explained in Persian, and tested. Do not use automatic permission inheritance as a substitute for that contract.

## 4. Multiple and sometimes conflicting permission interpretations

### 4.1 Key-level policies

KEY_PERMISSIONS describes who can read/write an entire storage collection. Several read lists include write capabilities. For example:
- Payment collection reads include edit, delete, approve, payroll, and doctor-settlement capabilities.
- Staff/shift reads include create/edit/delete/approve shift and payroll operation permissions.
- Inventory catalogue reads include create/edit/deactivate/adjust/export permissions.
- Insurance receipt reads include payment receipt, accounting, and payroll permissions.

This creates implicit visibility: a user who may perform one write action may receive a much larger read surface. The reports analysis has already documented examples where operational permissions unintentionally grant report access.

### 4.2 Form-level policies

FORM_OPERATION_PERMISSIONS separately maps collection CRUD to arrays of permission candidates. The helper hasFormOperationPermission accepts any one matching candidate. It does not express:
- whether the command needs all of several permissions;
- whether a permission is only a prerequisite for a specific record type;
- whether one permission is for the user-facing command and another is merely an internal side effect;
- which data scope applies;
- which database mutations form one atomic command.

For some collections, this map is used as a per-record preflight; for others, the handler checks generic key-level write access and leaves additional decisions to collection mergers. This means the same policy vocabulary is applied differently based on collection type.

### 4.3 Special-case key predicates

Patient, treatment, appointment, and payment access are not determined solely by KEY_PERMISSIONS. Separate functions such as hasPatientReadPermission, hasPatientWritePermission, hasTreatmentReadPermission, hasTreatmentWritePermission, hasAppointmentsWritePermission, and hasPaymentsReadPermission implement nested OR/AND expressions.

Examples:
- A treatment edit permission, treatment deletion permission, or a combination of financial permissions may enable parts of treatment reads.
- Payroll/doctor-settlement/adjustment permissions can enable payment reads.
- Several independent appointment operation permissions are combined into one generic collection write capability.
- Patient update permission candidates mix demographic edits, medical history edits, dental chart edits, referral letter changes, and treatment creation.

A permission for one business operation should not become a general collection read/write capability.

### 4.4 Nested domain checks

The write handler performs an initial permission preflight, but the domain merger can then perform more detailed checks. This can be appropriate for business invariants, record ownership, and immutable history; it becomes problematic when the same operation is independently re-authorized under another ID or candidate list.

The documented doctor payroll mismatch is one concrete case: the Context entry expects settle_doctors, the form writer expects create_payroll_payments, and the expense merger again expects settle_doctors. A user can hold one grant, pass one layer, and fail another. Similar drift risks exist wherever renderer permissions, key-level policy, form-level policy, query policy, and merger checks overlap.

## 5. Current write architecture: generic collection snapshots, not business commands

The renderer currently updates Context/React state. A later persistence effect sends collection snapshots or patches through a general clinic-storage:set-many IPC call.

The Main-process createClinicStorageSetManyHandler:
1. obtains the authenticated session;
2. validates the submitted object and patch formats;
3. classifies changed rows as create/update/delete;
4. performs generic permission preflight;
5. applies domain-specific normalization/validation and financial ledger checks;
6. generates/normalizes audit events;
7. passes the resulting set of collection changes to the SQLite store.

This is a generic storage interface rather than a named command such as «ایجاد پرونده بیمار», «ثبت درمان», «ثبت رسید», or «ثبت پرداخت کارانه پزشک». The storage handler has to infer business intent from the collection keys and record diffs. That makes it difficult to define one exact authorization contract for the action the user actually performed.

The new Host API must not expose a client-facing generic «write these collections» operation. Clients should invoke named domain commands. Each command must own its validation, permission declaration, affected rows, atomic write boundary, audit event, idempotency behavior, and structured result.

## 6. What is already atomic, and what is not

### 6.1 Database commit

The current SQLite store's setMany parses the supplied values and executes all collection writes inside one better-sqlite3 transaction. Related writes in the same batch—including records, financial projections, and audit changes—commit together or roll back together.

The store also has a separate transactional full-replacement path for restore. The current code therefore has a useful database-level atomicity foundation for writes that reach the store in the same batch.

### 6.2 User-visible command success

Most business methods in ClinicContext update local React state and rely on a later persistence effect to call Main-process storage. Several actions therefore can report local success before Main confirms the SQLite commit; a later failure is raised through a global write-error path.

There is a partial exception in this audited revision: treatment registration has a dedicated waitForTreatmentPersistence mechanism. TreatmentsPage waits for the queued write result before it shows the final registration success and releases the submit lock. This is a useful targeted fix, but it is not yet the uniform command-response model for payments, appointments, referrals, payroll, inventory and other workflows. Treatment edits and other related actions still need to be verified separately.

The target flow must be:

Client → named Host command → authenticate/authorize → validate → begin DB transaction → write all domain rows + projections + audit → commit → return definitive success.

The client must not show final success, publish a receipt/number, close the workflow, or update its authoritative displayed balance before receiving the Host's post-commit response. On failure, the entire command rolls back and the user receives the appropriate typed error.

### 6.3 Atomicity cannot make a logically split workflow safe automatically

A single SQL transaction guarantees all-or-nothing database writes only for records included in that transaction. If the UI first posts one command and later tries a second command that fails authorization, the first command is already committed. Such a workflow must either:
- be one composite Host command with all required permissions preflighted before the first write; or
- be an explicitly staged workflow with visible, separately authorized commit boundaries and a recoverable pending state.

Do not assume a generic setMany transaction can make several separately submitted UI operations one business transaction.

## 7. Session freshness and permission revocation

The Main-process ClinicAuthService.requireSession reloads the active user from the authoritative user collection and refreshes the session's role and permissions on each trusted storage request. A permission update therefore affects later requests rather than relying indefinitely on the permissions first loaded at login.

One in-flight command obtains a session snapshot at its entry and uses that snapshot for its work. The new Host should preserve a clear rule:
- permission changes take effect for commands accepted after the permission-change transaction commits;
- an already-authorized in-flight command completes under the authorization snapshot it acquired, unless a specific emergency account/session revocation cancels it;
- sensitive long-running commands may additionally use a session/permission version checked at commit if the owner approves that stronger cancellation behavior.

This must be consistent across LAN clients and documented in tests. The client UI should refresh capabilities promptly after an administrator changes permissions, but the Host remains authoritative.

## 8. Required future authorization and command contract

Each command in the final command catalogue should define, in one canonical place:

1. Stable command ID and Persian user-facing name.
2. The exact permission(s) required, with explicit AND/OR semantics—no hidden extra grants.
3. The permitted resource/data scope (all clinic, assigned doctor, selected patient, own payroll data, etc.).
4. The authenticated actor and trusted Host enforcement point.
5. Business validations and conflicts, clearly distinguished from authorization failures.
6. The rows/ledgers/projections/audit event that the command may change.
7. The database lock/isolation/uniqueness rules required for concurrency.
8. The idempotency key and retry semantics for externally retryable commands.
9. The atomic commit/rollback boundary.
10. The structured result and Persian error mapping.
11. The test cases for authorized success, unauthorized denial-before-write, validation failure, conflict, concurrent requests, retries, and permission changes.

The client may request a capability list to hide unavailable buttons and explain access. This is a usability feature only. The Host must still make the authoritative authorization decision.

## 9. National ID migration requirements

The current source has patient-NID-specific checks in shared authorization helpers and document rendering, in addition to the legacy permission registry entry:
- view_national_id appears in the active permission tree and is still used by redaction/projection code.
- filterPatientUpdatesByPermission treats nationalId as a special field and drops updates without the separate grant.
- redactPatientForPermission masks the field for non-manager users without the separate grant.
- Documents rendering masks the value for patient document templates.

Per D-015, all patient-NID-specific authorization branches must disappear from the new model. Patient NID will be handled like first name, surname, phone, and address within ordinary patient-profile view/edit contracts. Format validation and unique constraints remain. Staff HR NID is not covered by this decision.

## 10. Targeted implementation test obligations (for later checklist)

- Each command succeeds for a user with exactly its declared grant set—no undocumented second permission is needed.
- Each command is denied before any database change when its grant set is insufficient.
- A composite command preflights every required permission before the first write.
- Related patient balance, ledger, claim, receipt, expense, payroll, inventory, shift, and audit effects either all commit or all roll back.
- A retry after a network timeout returns the already committed outcome when it uses the same idempotency key; it must not create duplicate payment, stock movement, receipt, or treatment.
- No renderer-only or direct API/IPC path can bypass Host authorization.
- No operation permission implicitly grants unrelated list, detail, report, export, or print access.
- A user with ordinary patient-profile read/edit access can view and edit patient national ID; a user without patient-profile access cannot access it through an alternate endpoint.
- Concurrent edits/permission revocations follow the approved acceptance rule.
- Typed result codes reliably distinguish permission denied, invalid input, business-rule failure, conflict, license/device state, and database/network failure.

## 11. Explicit non-scope

No production code, permission grant, account, database, migration, or clinic data was changed.
