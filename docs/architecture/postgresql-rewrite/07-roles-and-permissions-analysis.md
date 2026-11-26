# 07 — User Roles, Permission Model, and Authorization Audit

## Scope and audited source

This report compares the current role/permission implementation with the clinic workflows previously specified by the owner. It traces permission registry/policy, role templates, permission editor, authentication service, trusted storage gates, and the staff/user interface.

- Audited source branch: `feature/treatment-picker-per-user-permissions-currentbase-20261125`
- Audited source commit: `6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50`
- Main files inspected:
  - `shared/permission-registry.json`
  - `shared/permission-policy.json`
  - `src/utils/authorization.ts`
  - `src/components/auth/PermissionTreeEditor.tsx`
  - `src/pages/StaffPage.tsx`
  - `src/pages/SettingsPage.tsx`
  - `src/App.tsx`
  - `src/components/layout/Sidebar.tsx`
  - `src/context/ClinicContext.tsx`
  - `electron/auth-service.cjs`
  - `electron/user-management.cjs`
  - `electron/storage-permissions.cjs`
  - `electron/permission-migration.cjs`

This report is analysis only. No application code, permission assignment, account, database, or clinic data was changed.

---

## 1. How the current permission system works

### 1.1 Roles are presets, not dynamic permission inheritance

The system defines these roles:
- Manager
- Receptionist
- Doctor
- Assistant
- Insurance manager
- Accountant
- Technical administrator (`tech_admin`)
- Internal software support (`software_support`)

The JSON registry contains a `roleTemplates` list for most ordinary roles. During account creation, the selected role's list is used as a suggested/default permission set. The account's actual permissions are then stored on that individual user.

The current authentication service does not dynamically grant every permission from a role template on every login. It normalizes the account's saved permission list. Consequently:
- Two receptionists can have different permissions.
- Editing one user's permissions does not automatically change another user with the same role.
- A future role-template change does not by itself grant or revoke permissions on already-created accounts.

This is useful for custom clinic staffing, but it also means that role templates must be treated as starting configurations, not as the complete security policy.

### 1.2 Manager authority

The current implementation matches the owner's rule that only the clinic manager can delegate permissions:
- First manager is created through a dedicated first-run setup.
- Creating ordinary login accounts requires an authenticated manager session in both ClinicContext and Electron's authentication service.
- Editing account permissions, activating/deactivating accounts, and resetting non-manager passwords are manager-only operations.
- Manager permissions are immutable through the ordinary permission editor.
- The trusted user merger rejects unauthorized user-list writes and rejects attempts to change a user's role, username, or full name through its generic update path.
- At least one active manager must remain.

The manager role bypasses individual permission checks and receives the full system permission set. It is therefore the owner/admin role, not just another configurable staff role.

### 1.3 Technical administrator

The current `tech_admin` role template contains only `manage_features`.

The policy restricts `manage_features` to `tech_admin` accounts (manager remains the owner-level exception). The technical administrator can enter Settings through this special grant, but SettingsPage renders a restricted view:
- It exposes lock/unlock controls for features.
- It asks the operator to enter a reason for each lock/unlock action.
- It does not expose ordinary clinic identity/settings management, user administration, or backups through that restricted view.

This matches the owner's stated separation: technical administrator controls feature locks, while the manager owns user permissions and ordinary clinic administration.

### 1.4 Storage-boundary enforcement

The UI is not the only authorization layer. Electron's trusted storage layer has:
- Per-collection read/write policies.
- Form-level create/update/delete policies.
- Special patient, treatment, appointment, payment and installment authorization paths.
- Main-process redaction of fields and record lists before they are sent to the renderer.
- Separate manager-only account-management and password-reset functions.

The PostgreSQL Host must preserve this separation. In the new architecture, authorization belongs in the Host/domain service; an Electron renderer or network client must never be trusted to enforce permissions by itself.

---

## 2. Staff-account lifecycle and identity linking

### 2.1 A login account is linked to a staff record

For ordinary clinic roles, creating a login account requires an active staff record with:
- The same role as the requested user account.
- The same normalized full name.
- A unique staff ID.
- No other existing login account already linked to that staff record.

The authentication service validates this link at login. If the linked staff record is missing, inactive, or has a different role, the user login is rejected.

### 2.2 Consequences of the current identity rules

- A staff member with an active login account cannot be deactivated until the manager first deactivates the login account.
- A linked staff member's role cannot be changed through the current staff-edit workflow if it would make the account role inconsistent.
- A linked staff member's full name cannot be changed through the current staff-edit workflow unless the account identity is updated as part of a future supported workflow.
- One staff member cannot have multiple login accounts through the normal account-creation path.

These safeguards prevent account/staff mismatches, but they create operational friction for legitimate changes such as marriage/name changes, role changes, or account reassignment. The new design should provide an explicit manager-only, audited identity-change/relink operation rather than requiring workarounds.

### 2.3 Manager account creation

The normal account-creation endpoint deliberately rejects creating another `manager` or `software_support` account. The manager role is established through first-run setup or a trusted recovery/administrative process, not the ordinary staff account form.

The staff-role dropdown still displays a manager option, although an ordinary manager-login account cannot be created from the standard account flow. This could lead to a staff row being created without the expected login account. The UI and domain workflow should be made explicit in the redesigned system.

### 2.4 Password handling

- The manager can reset passwords for non-manager users.
- The manager cannot reset their own password through the ordinary user-reset action.
- A manager account has a separate recovery path in the authentication service.
- Password reset for an ordinary user sets the mandatory-change flag and revokes that user's existing sessions.

The independent manager recovery path is consistent with the earlier recovery requirement: a forgotten manager password must not require deleting or recreating clinic data.

---

## 3. Current role templates compared with stated clinic workflows

### 3.1 Receptionist — important mismatches

The current receptionist template grants:
- Patient module entry, patient viewing, search, directory, create, and open-record access.
- Appointment module entry, viewing, creation, editing, and cancellation.
- Payments module entry, viewing, payment creation, zero-discount receipt creation, patient installment viewing, installment payments, and installment-plan creation.
- A dashboard-entry/view grant is present in the template, but `hasPermission` explicitly denies `view_dashboard` for receptionist accounts. This grant is therefore ineffective.

The current receptionist template does **not** include:
- `edit_patients` or `view_national_id`.
- Appointment deletion/soft-removal (`delete_appointments`); cancellation is a different operation.
- `view_patient_payment_balance`.
- Treatment module access, treatment-history viewing, or treatment creation.

Some of these are selectable permissions in the current tree and can be added individually by the manager (for example `delete_appointments`, `view_patient_payment_balance`, `access_treatments_page`, `view_treatments`, and `create_treatments`). They are not part of the default receptionist template.

**Critical limitation:** `edit_patients` and `view_national_id` are legacy permission IDs registered in the system but are absent from the current permission tree. New accounts can only receive IDs represented in the active tree. The manager's permission editor uses that same tree. As a result, the manager cannot grant these two permissions to a newly created receptionist account through the current UI or trusted account update path.

The patient update flow requires `edit_patients` for ordinary demographic edits. The national-ID field is separately protected by `view_national_id`. Therefore, despite patient creation and record opening being granted, a new receptionist account cannot perform the full patient-file editing workflow previously specified by the owner.

The existing receptionist template also does not include the new `view_patient_payment_balance` permission. Patient installment-plan visibility is not equivalent to permission to see the patient's current debt/payment balance.

This must be resolved in the new permission model. Do not silently assume that granting `view_patients` also grants edit access or full national-ID visibility.

### 3.2 Doctor

The current doctor template grants:
- Patient list/search/open.
- Patient medical-history viewing.
- Dental chart viewing and editing.
- Appointment viewing.
- Treatment module access, treatment viewing, creation, and editing.

The doctor template does not automatically grant:
- Patient demographic editing.
- Payment/accounting visibility.
- Insurance administration or claim settlement.
- Global treatment-history access beyond the explicit treatment permissions and their current date-scope policies.

This generally follows a clinical role, but the exact permission set still needs to be checked against the owner's intended doctor workflow, especially whether doctors may edit already-recorded treatments and whether they can see patient balances.

### 3.3 Assistant

The current assistant template grants:
- Patient list/search/open.
- Patient medical-history viewing.
- Dental chart viewing.
- Appointment viewing.
- Treatment module access and treatment viewing.

It does not grant treatment creation/editing, payment, insurance, payroll, or patient demographic editing by default.

This is a conservative starting configuration. It must be kept separate from the doctor's permissions and from the receptioner's payment workflow.

### 3.4 Insurance manager

The current insurance-manager template grants:
- Patient search and opening.
- Viewing, creating, and editing referral letters.
- Insurance module entry and insurance viewing.
- Insurance claim submission.

The template does not automatically grant:
- Patient demographic editing or national-ID viewing.
- Tariff catalogue management.
- Insurer settlement approval or receipt entry.
- General clinic accounting/payroll access.

The new design should retain this separation between referral/claim submission, tariff configuration, insurer approval, and insurer cash receipt, subject to the exact final insurance workflow.

### 3.5 Accountant

The current accountant template grants:
- Payment and all-payment viewing.
- Installment and all-installment viewing and printing.
- Accounting entry and view.
- Accounting export.
- Expense view, creation, and printing.
- Reports view/export.
- Staff module entry and payroll view.

This gives the accountant the staff-page entry required for the payroll tab, while not automatically granting ordinary staff creation, user management, or system configuration.

### 3.6 Technical administrator

The current technical-administrator template contains only `manage_features`. This is intentionally separate from manager permissions and matches the confirmed requirement to lock/unlock application features without opening general administration.

### 3.7 Software support

`software_support` is marked as an internal role and is not an ordinary staff role available through the standard account-creation endpoint. The auth service has a built-in bootstrap identity for the first-run/licensing flow; on a valid fresh setup it is replaced by the first manager account. Its effective permission list is empty.

The new design should continue to keep vendor support access separate from clinic-user permissions and should not leave a permanent undocumented support login after first-run setup. Any future support access needs an explicit, auditable, time-limited authorization mechanism.

---

## 4. Permission-registry inconsistencies

The current registry and permission tree are not fully aligned.

Examples of registered permission IDs that are absent from the current permission tree include:
- `edit_patients`
- `view_national_id`
- `view_insurance_services` and related insurance-service operations
- `manage_settings`
- `create_users`, `edit_users`, `deactivate_users`, and `reset_user_passwords`
- `create_backup` and `restore_backup`
- several unavailable or manager-only legacy operations

Some missing IDs are intentionally non-delegable or unavailable. However, `edit_patients` and `view_national_id` are operationally important legacy permissions that the current app still checks. Leaving them outside the tree means a manager cannot assign them to a new account even if a clinic workflow requires them.

There is also a stale `view_dashboard` permission in the receptionist role template, even though authorization explicitly denies that permission for receptionist accounts.

The redesigned permission catalogue should have one authoritative definition for:
- Permission ID and clear Persian label.
- Module/page entry requirement.
- Read/create/update/archive operation.
- Field-level access.
- Role applicability.
- Whether a permission is delegable.
- Whether it is manager-only, internal/system-only, or unavailable.
- Which domain/Host service enforces it.

Avoid a legacy permission that remains referenced by code but cannot be assigned or understood from the permission editor.

---

## 5. Requirements for the new PostgreSQL/Host design

1. Preserve manager-only permission delegation and full manager ownership.
2. Keep technical feature-lock control separate from user/permission management.
3. Store explicit per-user grants; role templates are only initial presets.
4. Define a complete, non-legacy permission matrix based on the approved receptionist, doctor, assistant, insurance-manager, accountant and technical-administrator workflows.
5. Include receptionist patient demographic editing and national-ID viewing/editing as explicit assignable permissions, with field-level enforcement and audited national-ID changes.
6. Define separate patient balance permissions for viewing debt/payment balance and viewing detailed installment plans.
7. Provide only the specific treatment access the receptionist needs (view history/create treatment if approved); do not grant treatment edit/delete or hidden/insurance-only controls by implication.
8. Define appointment create/edit/cancel/archive/link permissions explicitly. The owner has confirmed that a prospective visitor's appointment can later be linked to a newly created patient record (D-013); the exact permission for linking remains open.
9. Make account/staff linking explicit and transactional. Staff deactivation, role change, or name change must not silently orphan or disable an account.
10. Make the manager role creation policy explicit: one owner account only, or multiple manager accounts through a protected manager-authorized process.
11. Keep internal support access separate, time-limited, auditable, and absent after first-run bootstrap unless explicitly authorized.
12. Enforce every permission in the Host/domain boundary; client-side visibility is a usability feature only.

No application-code changes have been made.

---

## 6. Confirmed facts versus open workflow choices

### Confirmed from owner requirements and current code

- Only the manager grants and changes ordinary user permissions.
- The technical administrator manages feature locks/unlocks, not user permissions.
- User accounts are associated with staff records.
- Receptionist needs a broader patient-file workflow than the current default template provides.
- The manager's forgotten-password recovery must be separate from ordinary account reset and must preserve all clinic data.

### Open choices to resolve during the final authorization matrix

- Should a clinic be allowed to have more than one manager login, or exactly one owner/admin login?
- For appointment linking under D-013, is existing `edit_appointments` permission sufficient, or should linking be its own permission?
- Should linking be permitted for completed/cancelled historical appointments, or only for future/active appointments?
- Should changes to the name/role of a staff member with a login account use a single manager-only combined staff/account update workflow?

These are workflow decisions, not reasons to delay the source audit. The existing mismatches above can already be carried into the implementation checklist once the final permission matrix is agreed.
