# 16 — Role Data Scope and Safe Projection Analysis

## Scope and audited revision

Source branch: feature/treatment-picker-per-user-permissions-currentbase-20261125  
Source commit: 6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50

This is a source-analysis report only. No implementation, permissions, or clinic data changed.

## 1. Action permission and data scope are currently intertwined

The Main process does not simply return every record to every user. It has collection-specific sanitizer functions that return different projections based on the user's permission combination.

This is an important security control to preserve in the PostgreSQL Host. However, the current implementation derives data visibility from broad combinations of action grants. That can create implicit privilege expansion and confusing results. The new design must distinguish three concepts:

1. **Action permission:** which business command the actor may perform.
2. **Read permission:** which record types/fields the actor may inspect independently.
3. **Resource scope / minimum projection:** which exact records and fields the actor needs for an approved workflow, even when the actor does not have broad read access.

A user allowed to create a treatment may need a patient selector and active tariff/doctor references. That does not mean the user can open every patient profile or inspect every tariff version. Likewise, payroll calculation may need narrow discount/attendance inputs without granting general access to payment receipts or staff HR files.

## 2. Patient projections

The current patient sanitizer supports distinct use cases:
- full patient profile viewers;
- users who only need to select a patient for a payment action;
- users who only need to select a patient for archiving;
- treatment creators/editors who need a narrow patient and referral projection.

For treatment-only users, the source can return active patients with identity/file number, primary doctor routing and limited referral terms, while withholding contact details, medical history, national ID, and other profile fields. Operation-only edit/delete users may receive only patients attached to today's ordinary treatment rows.

The new design should retain this minimum-data principle, but represent it as an explicit resource scope for the command or query. Do not create special field permission IDs merely because a particular command needs only a subset of profile fields.

Per D-015, patient national ID must not be uniquely redacted or filtered. If a user has normal patient-profile view access, the field is returned with the other ordinary profile fields. If the user only has a restricted workflow projection, the whole projection may omit nonessential profile details according to the approved workflow scope, but it must not contain a separate national-ID condition or special permission.

## 3. Appointment projections

The current appointment sanitizer returns:
- complete appointment rows to users with appointment-read permission and allowed page/patient context;
- a reduced row for action-only users who can edit/cancel/delete/approve;
- a limited blanked projection to users who may create appointments but cannot read existing appointment data.

This is a defensible least-privilege goal, but the current action grants are grouped into a shared projection decision. The new Host should define the exact minimum fields per command:
- create appointment: patient/prospect selection inputs, doctor availability, requested slot;
- edit appointment: fields for the appointment being edited and its audit/status history as needed;
- cancel appointment: appointment identity/status plus cancellation reason;
- archive appointment: identity and current state;
- view schedule: the approved schedule and contact fields for that role.

A create-only user should not automatically get a general appointment-list endpoint.

## 4. Treatment projections

The current treatment sanitizer:
- grants full historical range only with view-all-treatments;
- otherwise limits standard viewing to today's records;
- hides insurance-only/hidden rows unless the corresponding special grants are present;
- treats edit/delete grants as a reason to return a limited current-day operational projection, even without the ordinary view grant;
- removes financial fields unless the financial-balance permission is present.

The separate canReadTreatmentHistory helper considers view, edit, delete, or a combination of financial-edit plus balance-view sufficient to read treatment rows. This shows that action permissions are being reused as read permissions.

The new design should distinguish:
- view clinical history (including an explicitly defined date/doctor scope);
- view insurance-only treatment records (subject to the owner's receptionist visibility rule);
- create treatment (only the patient/referral/tariff/doctor data required to create the record);
- edit ordinary clinical fields;
- edit financial fields;
- archive/correct a treatment under explicit history-preserving rules.

An edit command may read the target row internally to validate and construct its update without giving the user unrestricted access to a treatment-history query. Such internal reads should be performed by the Host and return only the authorized result.

Reception invisibility of Mode D is a business confidentiality rule, not just a UI filter. It must apply to every query, report, export, print, count, patient profile projection, and Host response.

## 5. Payment and payroll projections

The current payment sanitizer supports several scopes:
- view_all_payments or view_accounting exposes the full payments collection;
- view_payments exposes permitted today's rows when paired with a valid payment/patient context;
- edit/delete-only access can return a restricted today's payment set;
- payroll/doctor-settlement permissions receive only the historical discount values needed to calculate staff/doctor payroll, not patient receipt details.

This is an important example of why action grants must not equal read scope. A user may need a patient payment receipt to correct it, or an employee discount figure to calculate payroll, without receiving the entire clinic payment ledger.

The redesigned permission and query catalogue should define:
- current-patient receipt view;
- today's payment register;
- full clinic payment history;
- receipt edit/delete target lookup;
- payroll input projection (employee/doctor discount facts only);
- accounting reconciliation projection;
- export of any of the above.

Each view should have a documented date, patient, role, and field scope.

## 6. Insurance projections

Current claim projections include:
- full claims for insurer viewing, submission, or approval workflows;
- limited claim/reconciliation information for a user who only records insurer receipts;
- narrow referral-cap usage summaries for treatment creators;
- no claim rows when the actor has no permitted workflow scope.

Insurance receipt projections also vary:
- full receipts for insurance viewers;
- reduced receipt details for claim reviewers and receipt recorders;
- amount/date/doctor reconciliation fields for accounting or payroll readers.

This should become explicit Host read models rather than many overlapping permission OR-lists. For example, the command to record an insurer receipt should receive the selected claim's payable amount, accepted/rejected state, existing received total, and insurer identity, but not unrelated patient contact details.

Any patient national-ID field in a claim or insurer projection must follow D-015 and ordinary patient-profile scope. Remove the special view_national_id condition.

## 7. Installment projections

The current Main process intentionally does not return the entire installment-plan collection to a restricted installment-payment user. A separate patient-scoped query returns only the selected patient's active plans and limited installment rows. It does not expose other patients' plans, full payment receipts, creator identity, or free-text notes.

The new Host should preserve this distinction:
- patient-specific installment summary for receptionist/limited payment workflows;
- clinic-wide plan register for authorized accounting roles;
- installment receipt history for users explicitly granted it;
- plan creation, payment, reversal, and void commands as separate operations.

Do not treat a permission to pay one installment as a right to browse all installment plans.

## 8. Staff and shift projections

The current staff sanitizer can expose:
- a full staff directory;
- payroll fields for authorized payroll users;
- a single-doctor scope for doctor settlement;
- active doctor/assistant identity-only projections for selection in operational forms;
- active non-doctor identities for employee-discount selection.

Shift sanitization returns full rows to shift-module users, but payroll readers receive only attendance/work-hour/shift-unit inputs with doctor assignments, creator identity, and private notes removed.

This least-privilege projection strategy should be preserved but explicitly mapped to the command/query catalogue. Payroll authority must not reveal all HR information, and a “select active doctor” workflow must not expose the doctor's compensation or bank information.

The current staff HR national-ID masking is a separate rule from the owner's patient-NID decision. Do not remove it automatically as part of D-015.

## 9. Insurer and tariff projections

Current insurer data is returned:
- fully to insurer directory viewers and some insurer-management operators;
- as active insurer name/ID only to claim submission and receipt workflows;
- as minimal active insurer references to tariff/treatment/referral workflows;
- with contract data masked for other limited contexts.

Tariff data is returned:
- fully to tariff readers/managers;
- as a reduced service catalogue to insurance-service operations;
- as active service codes and prices to treatment creators/editors.

The new model should make these separate read models. A user can choose an active tariff at treatment entry without being authorized to manage, export, or browse inactive tariff history.

## 10. Recommended architecture

Define query capabilities and projections alongside the command catalogue, but do not merge them into one broad permission per page. Each query should declare:
- query ID and Persian name;
- required read permission(s);
- allowed resource scope and filters;
- exact returned fields;
- pagination and maximum result limits;
- any masking/redaction derived from domain policy;
- audit policy for high-sensitivity reads and exports;
- test cases proving that unauthorized records/fields never cross the Host boundary.

Write-command internal reads should stay inside the Host when possible. When the UI requires a selector, return only the minimum approved projection. The client cannot choose broader filters or request fields beyond the Host's declared query contract.

## Explicit non-scope

No permission policy, projection, query, or application code was changed.
