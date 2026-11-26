# 08 — Owner-Directed Authorization Redesign Requirements

## Purpose and status

This document records the owner's latest direction for the authorization redesign. It supersedes the proposed field-level national-ID permissions and the incremental permission fixes suggested in report 07.

This remains architecture analysis/specification only. Do not change application code, permission grants, accounts, or clinic data until the complete authorization catalogue and role matrix have been reviewed and approved by the owner.

## Owner-confirmed requirements

### 1. Replace the permission system rather than patch it

The current permission registry, role templates, permission editor, UI guards, Electron storage guards, and legacy checks must be treated as one system that needs a clean redesign. Do not merely add the missing legacy IDs to the current permission tree.

The new catalogue must be:
- Understandable in Persian: each permission label states exactly what the holder may do.
- Non-overlapping: no ambiguous duplicate grants or different IDs that accidentally mean the same action.
- Complete: every supported user-facing business operation has an explicit authorization rule.
- Consistent: the UI, client SDK, Host API, and domain services derive behavior from one authoritative permission policy.
- Auditable: permission grants, revocations, and sensitive actions identify the actor, target, time, and outcome.
- Testable: every permission maps to positive and negative tests at the actual trusted boundary.

### 2. A distinct permission for each business operation

A permission is defined around one user-invokable business command, not around a screen name and not around an individual SQL statement. The default rule is exactly one unique permission ID for each user action. If one visible form/button currently combines distinct business actions, split it into separate commands or define an explicit composite command with its own unique permission ID. Do not require a hidden combination of unrelated grants for a single action.

Examples of operation categories to map during the full matrix design include viewing, creating, editing, cancelling, archiving, restoring, posting, receiving, submitting, approving, exporting, and managing configuration. These are examples only; the final action catalogue must be derived from the complete clinic workflows rather than copied mechanically.

Different operations must not accidentally share a grant merely because they appear on the same page. Conversely, avoid manufacturing meaningless permissions for internal SQL writes that are inseparable implementation steps of one atomic business operation.

Page-entry visibility may be represented separately for navigation/usability, but it must never imply permission to perform operations on that page.

### 3. No permission surprise halfway through an operation

The redesign must avoid contradictory checks in which the UI allows an action but a nested renderer/main/storage/Host helper later rejects the same action due to a duplicated, stale, or differently interpreted permission rule.

Required execution model:
1. Each user-invokable command maps to one unique permission ID in the canonical catalogue.
2. The trusted Host/domain command checks that permission before any persistent side effect.
3. If a screen combines separate commands, the UI either presents them as distinct actions or invokes a named composite command with its own unique permission ID. The user must not need several unrelated grants for one visible action.
4. Internal helper calls and internal records that are part of the same command must not introduce extra permission checks.
5. All related database writes for the command are committed atomically. If a business invariant, constraint, or persistence error occurs, the complete command rolls back rather than leaving partial records.
6. Authorization failures are returned as structured, predictable errors before mutation, not as late generic errors after the user has completed a form.

A variant requiring materially higher authority may be modelled as its own command and permission (for example, “register treatment with discount”) rather than a hidden secondary grant attached to the ordinary command.

Permission checks do not replace business validation. For example, duplicate national IDs, invalid dates, expired referrals, invalid financial calculations, and appointment conflicts remain valid reasons to reject an operation. They must be reported as business-rule errors, not misleading permission errors.

### 4. One authoritative authorization policy

The Host/domain boundary is authoritative. Client-side permission checks may hide or disable controls for usability, but cannot authorize a request.

The new design must eliminate:
- UI-only authorization.
- Storage rules that contradict the Host/domain policy.
- Legacy permission IDs still referenced by code but absent from the manager's editor.
- Implicit permission expansion that is not documented in the catalogue.
- Per-screen hard-coded exceptions that override assigned grants.
- Repeated nested permission checks that can reject a command after its entry point already authorized it.

The approved catalogue should have one canonical source and generated or validated representations for the permission editor, client capability response, Host checks, and automated tests.

### 5. National ID is an ordinary patient-profile field

There must be no standalone national-ID permission, no special national-ID visibility mode, and no special national-ID edit rule.

National ID follows exactly the same access rules as ordinary patient demographic/profile information:
- A user authorized to view the patient profile sees the national ID with the rest of the ordinary profile.
- A user authorized to edit the patient profile may edit the national ID with the rest of the ordinary profile.
- Remove dedicated view_national_id and equivalent authorization checks/permission IDs from the redesigned policy.
- Keep only data validation and uniqueness constraints for national ID. These are data-integrity rules, not access permissions.
- Do not add a special audit or confirmation gate solely because the edited field is national ID; normal patient-profile audit requirements apply.

The audit found edit_patients and view_national_id as legacy checks in the current implementation. Their replacement must be a single, coherent patient-profile read/edit authorization design, not a renamed pair of special national-ID grants.

## Required analysis deliverables before implementation

1. A complete inventory of every user-invokable business command across patients, appointments, referrals, treatments, insurance, tariffs, payments, installments, receipts, accounting, expenses, payroll, assistants, inventory, reports, backups, settings, staff, and user administration.
2. A canonical Persian permission catalogue with stable IDs, precise definitions, and explicit operation boundaries.
3. A role matrix for manager, receptionist, doctor, assistant, insurance manager, accountant, technical administrator, and any approved additional roles. Role templates remain initial presets unless the owner approves a different model.
4. For every command: required permission(s), relevant data scope, trusted Host/domain enforcement point, expected business validations, atomic write boundary, and audit event.
5. A migration plan from existing grants to the new catalogue, including removal of obsolete IDs, default grants for fresh installs, and safe handling of existing accounts without silently over-granting them.
6. A test matrix proving that each allowed command succeeds, each denied command is rejected before mutation, composite workflows do not fail halfway due to contradictory authorization checks, and no unauthorized client can bypass Host enforcement.
7. A concurrency/revocation rule describing when a permission change takes effect relative to an already-authorized in-flight command.
8. UX behavior for unavailable actions, with clear Persian explanations and no controls that appear usable but predictably fail later due to authorization.

## Design clarification to preserve

“Permission for each transaction” means one unique permission ID for each meaningful user-invokable business command by default. It does not mean one grant per SQL statement or per internal table write. A single business command may update several related tables, ledgers, projections and audit events under one atomic database transaction and one permission contract. A deliberately combined business action must have its own explicit composite-command permission.

The exact permission catalogue and role assignments are still open until the remaining domain workflows have been inventoried and the owner has reviewed the proposed matrix.

## Explicit non-scope

- No application implementation in this document.
- No database migration or account/permission modification.
- No default insurers, tariffs, sample clinic data, or national-ID-specific authorization behavior.
