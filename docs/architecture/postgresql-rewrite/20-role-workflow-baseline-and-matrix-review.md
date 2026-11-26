# 20 — Role Workflow Baseline and Permission Matrix Review Draft

## Status and source

This is a review draft, not the final role matrix. It compares:
- owner-stated reception workflow captured in the earlier DR requirements;
- current role templates in the audited source commit;
- workflows already traced in reports 07 and 09–19.

Source branch: feature/treatment-picker-per-user-permissions-currentbase-20261125  
Source commit: 6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50

No role assignments, user accounts, application code or clinic data were changed.

## 1. Principles for the new role model

- The Manager role remains the clinic owner role and has full clinic authority.
- Other roles are starting presets only. A role does not dynamically inherit permissions and does not impose a hidden ceiling on an individual account.
- After account creation, the Manager can independently add or remove any assignable business permission for that specific account, regardless of whether its role label is receptionist, doctor, assistant, insurance manager, accountant, or technical administrator.
- Changing a user's role label must not silently replace a customized permission list. Applying another role preset is a separate explicit Manager operation with a before/after preview.
- Permission grouping in the editor is visual only; choosing one command must not automatically add its parent or neighboring commands.
- Fixed security boundaries remain outside ordinary grants: no ordinary user can be granted the Manager/owner role, at least one active Manager must remain, and certain recovery/restore/device-trust actions require independent identity or recovery verification.
- Per-account customization cannot override a non-overridable owner-confirmed business confidentiality rule. In particular, Mode D insurance-only clinical treatments remain invisible to reception even if a permission is accidentally granted.
- Every role is defined by workflows the person is expected to perform, not by the current page list or old permission IDs.
- Action permissions and read/data scope are separate. A receptionist allowed to register a treatment does not automatically see the full clinical history or financial ledger.
- Protected data visibility (especially Mode D insurance-only treatments) is a domain confidentiality rule and cannot be bypassed by a broad page permission.
- Patient national ID is part of ordinary patient profile data, without any separate permission.

## 2. Manager

### Owner-level role
Manager is the owner/superuser role. It can manage the full clinic system, user accounts, roles and grants, configuration, backup/restore, recovery and all business modules.

Safeguards that should remain independent of ordinary grants:
- At least one active manager account must always exist.
- The manager role cannot be assigned through ordinary user creation or granted to another staff account by a checkbox.
- Owner password recovery and clinic recovery-code flows remain separate security procedures with verification and audit.
- No technical administrator or support identity inherits manager authority.

## 3. Receptionist — owner-stated workflow baseline

The owner previously described the receptionist's expected work as including:

| Workflow | Expected capability |
|---|---|
| Patient directory | View all patient files, search and open records |
| Patient registration | Create a patient file |
| Patient demographics | Edit patient profile fields, including national ID under the ordinary profile-edit rule |
| Referral letters | Create a referral letter; ability to edit existing referral details is part of the workflow to review against the owner’s exact final wording |
| Appointments | Create and edit appointments; cancel/remove appointments with the correct history-preserving operation |
| Treatments | Register treatments, with an express restriction that reception cannot set the treatment's hidden-from-reception flag |
| Patient balance | Must be clarified whether the receptionist may see current debt/credit and payment history, or only payment options needed at the counter |
| Payments | The current template gives receipt creation and zero-discount receipt; exact receipt correction/reversal and discount authority must be reviewed |
| Installments | The current template gives patient-scoped installment view, payment and plan creation; visibility of full plan details and reversal/void operations must be reviewed |

### Verified mismatch in the existing template
The current receptionist template includes patient list/open/create and appointment create/edit/cancel, but:
- it does not provide ordinary patient-profile edit because the old edit_patients ID is not assignable;
- it has no separate appointment archive/delete grant;
- it has no treatment-page/treatment-create capability, despite the owner's stated treatment-registration requirement;
- it includes a dashboard template grant that the code explicitly denies to the receptionist;
- it does not include the separate patient-balance visibility grant.

The new design must remove the NID-specific access rule; the receptionist's ability to edit that field comes solely from ordinary patient.profile.edit.

### Treatment restrictions still to define precisely
The owner previously said reception must not be able to set the hidden treatment flag. The source also has a separate insurance-only treatment mode. Do not infer that reception may create or view insurance-only treatments simply from the hidden-flag instruction. The final matrix should distinguish:
- ordinary treatment creation;
- hidden-from-reception flag;
- insurance-only treatment mode;
- clinical history viewing;
- editing/deleting existing treatments.

## 4. Doctor — current template baseline, not yet owner-approved

The existing template provides:
- patient directory/search/open;
- patient medical history viewing;
- dental chart view/edit;
- appointment viewing;
- treatment view/create/edit.

The role matrix still needs to decide:
- all patients versus patients assigned to this doctor;
- full clinical history versus only clinical fields;
- whether the doctor can edit demographics;
- whether ordinary financial data, patient balance, discounts or receipts are visible;
- whether the doctor can see Mode D insurance-only clinical rows (the owner rule currently says doctors can);
- whether doctors can edit their own commission configuration or only view their payable amount;
- whether doctors can directly cancel or edit appointments.

## 5. Assistant — current template baseline, not yet owner-approved

The existing template provides:
- patient directory/search/open;
- patient medical history viewing;
- dental chart view;
- appointment viewing;
- treatment viewing.

The role matrix still needs to decide:
- whether visibility is limited to patients of assigned doctors;
- whether the assistant can edit dental chart or clinical notes;
- whether the assistant can register or edit treatments;
- whether the assistant may record presence/shift data or only view shifts;
- whether payroll details or only the assistant's own shift/payment information are visible.

The existing model keeps assistant shift management separate from shift attendance and payroll reading.

## 6. Insurance manager — current template baseline, not yet owner-approved

The existing template provides:
- patient search/open;
- referral-letter view/create/edit;
- insurance module access and claim submission.

The source also has separate claim-review and insurer-receipt operations. Those are not automatically granted by submit permission.

The role matrix still needs to decide:
- who can review accepted/rejected claim values;
- who can record insurer receipts;
- who can close claim workflow items while preserving remaining receivable;
- whether the role can edit referral expiry/date/terms or only add referral letters;
- exact patient/profile data scope. Patient national ID follows the ordinary patient-profile access rule; a claim workflow must not gain the whole patient directory just because the insurer needs a narrow claim projection.

## 7. Accountant — current template baseline, not yet owner-approved

The existing template provides:
- payments and full payment history;
- installments and full installment history;
- accounting and accounting export;
- expense view/create/print;
- reports and report export;
- payroll view.

The role matrix still needs to decide:
- payment receipt create/edit/reverse authority;
- discount authority and zero-receipt authority;
- installment plan create/edit/void and installment payment/reversal authority;
- insurer claim review and insurer receipt authority;
- ability to change staff compensation terms or merely view/pay calculated payroll;
- ability to record staff salary and doctor commission payments;
- which individual report categories and exports may be accessed;
- whether patient demographics, clinical notes or national ID are visible. Accounting access alone must not grant patient profile/clinical access.

## 8. Technical administrator — previously confirmed restriction

Owner-confirmed requirement: the technical administrator may lock/unlock software features and is not a second clinic manager.

Keep this role limited to:
- read the feature-lock state;
- lock/unlock eligible application features with a mandatory reason and audit record.

Do not infer access to:
- clinic settings;
- patient or financial records;
- user administration or permission assignment;
- backups/restores;
- clinic recovery;
- tariff or insurance administration.

Technical maintenance access must not imply business-data access.

## 9. Software support identity

Current code has an internal bootstrap support identity with no effective business permissions, which is replaced/disabled after first manager setup. Do not carry a permanent support login into the new product. Any future support access must be explicit, temporary, time-limited, owner-authorized, scoped and audited.

## 10. Open decisions for final role matrix

The following require owner review before the role matrix can be considered final:
1. Receptionist: debt/balance visibility, payment correction/reversal, discounts, installment plan changes/voids, and exact treatment scope beyond the confirmed hidden-flag restriction.
2. Doctor: assigned-patient scope and ability to see/edit patient financial details or their own payroll/commission.
3. Assistant: assigned-doctor scope, treatment registration/edit, dental chart write access and shift actions.
4. Insurance manager: claim review, receipt entry, claim closure, referral editing and precise patient data projection.
5. Accountant: exact receipt, discount, installment, insurer receipt, payroll payment and compensation-setting operations.
6. Whether any role may have multiple active desktop sessions and whether individual accounts may be customized beyond their role preset.
7. Whether only one Manager owner account is allowed or multiple independently authenticated Manager accounts are intentionally supported. Current source enforces at least one and only first-run setup path creates manager through normal flows, but the owner has not explicitly said one versus several.

No permission names or role assignments in this draft should be implemented until the owner reviews and approves the matrix.
