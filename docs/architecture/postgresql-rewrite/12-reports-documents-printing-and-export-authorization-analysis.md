# 12 — Reports, Documents, Printing, and Export Authorization Analysis

## Scope and source

Source audited: \`feature/treatment-picker-per-user-permissions-currentbase-20261125\`, commit \`6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50\`.

This is an analysis-only report. No code, user grants, database, or clinic data were changed.

## 1. Reports module

The current Reports page requires \`view_reports\` to enter the module. It then determines whether any report source is accessible by accepting a broad OR-list that includes both read permissions and operational permissions such as:
- \`edit_treatments\` and \`delete_treatments\`;
- \`manage_tariffs\`;
- \`submit_insurance_claims\`, \`approve_insurance\`, and \`receive_insurance_payments\`;
- \`view_payroll\` and \`settle_doctors\`;
- \`manage_expenses\`.

This means an operational write grant can contribute to opening report views, even when the matching read permission is not present. Several Main-process report queries repeat a similar policy:
- Doctor summary permits reading treatment-derived summary data to holders of \`view_treatments\`, \`edit_treatments\`, or \`delete_treatments\`.
- Range summary treats several payroll and payment operation permissions as sufficient to read payment history.
- The report page's expense visibility includes \`manage_expenses\`, so expense management also implies expense-history visibility.

This is an implicit expansion of access. The new design must separate:
1. permission to perform a business operation;
2. permission to read the source data;
3. permission to view a particular report/aggregate;
4. permission to export or print that report.

A payment creator, tariff editor, or treatment editor should not automatically gain a broader reporting view unless that view is separately granted.

### Report query behavior

The Main process has distinct report query handlers for appointment rows, expense rows, insurance receipts, debtor patients, doctor summaries, and range summaries. These handlers check \`view_reports\` plus source-specific grants, but some return an empty successful page/object when access is denied rather than an explicit typed permission-denied result.

That behavior can make a denied report appear to have no data instead of explaining that the user lacks a required permission. The redesigned Host API must return a clear, structured denial and must not conflate it with a legitimate empty result.

### CSV export

The current UI requires \`view_reports\` plus \`export_reports\` before showing its CSV export button. The CSV is assembled and downloaded in the renderer after fetching source pages from several Host endpoints. The individual read endpoints authorize the underlying data, but the export action itself is not a distinct Main-process business command.

The future design should define a named report-export command with:
- the exact report and filters being exported;
- an explicit export grant;
- the source-read permissions/data scope required for that report;
- an audit event recording actor, report type, filters/date range, result size, and outcome;
- a success response only after the export has been completely generated.

This is especially important for reports that combine patients, treatments, appointments, payments, insurance receipts, expenses, and payroll-derived values.

### Printing reports

Current report printing requires all three checks in the renderer:
- \`view_reports\`;
- \`print_reports\`;
- generic \`print_documents\`.

This creates a three-grant requirement for one visible print action. The future catalogue should not require users to discover and request multiple overlapping print permissions for a single report. Use one clear permission for the actual print operation, combined only with the data-read scope needed to construct that report.

## 2. Documents and print templates

The current Documents page supports template-specific view/print decisions for:
- treatment sheet;
- official insurance report;
- insurance service sheet;
- insurance submission list;
- appointment card.

The authorization helper currently requires:
- generic \`print_documents\`;
- the template-specific print grant;
- additional source-data permissions (patient, treatment, financial, appointment, or insurance access depending on the template).

For preview, it either accepts the full print permission combination or requires \`view_documents\` plus source-data permissions.

The design intent—separating template preview from printing and protecting each data source—is sound. The current implementation, however, combines a generic print grant with a template print grant. That should be redesigned into a single understandable operation permission per print product/template, with the source data scope validated by the Host command.

### Patient national ID remains specially gated in document output

Despite the owner's confirmed rule that patient national ID is ordinary profile information, the current Documents page masks the ID unless \`view_national_id\` is present. The same special grant is used in shared authorization helpers:
- \`filterPatientUpdatesByPermission\` drops national-ID updates unless the special grant exists.
- \`redactPatientForPermission\` masks national ID for non-managers without the special grant.
- Documents page masks the ID in treatment/insurance printable output.

All patient-national-ID-specific permission checks and redaction must be removed. It must inherit the exact same patient-profile read/edit authorization as ordinary demographic fields. National-ID format and uniqueness validation remain data-integrity requirements, not access rules.

This does not automatically change staff HR national-ID confidentiality: the owner's explicit instruction here was about the patient's national ID. Staff HR identification remains a separate item unless the owner later changes that rule.

### Printing and preview currently happen in the renderer

The actual print action uses the browser print utility from the renderer; it does not invoke one trusted Host “print this template” command. The data is fetched through separately authorized query paths, while print authorization is mostly a UI helper. This is adequate only as a user-interface control, not as a strong auditable command boundary.

For the new system, the Host should authorize and prepare the selected document payload (including its exact data scope and template version). The desktop client can then hand the authorized document to the local print subsystem. The print/export action should have its own success/failure result and audit record when the owner requires it.

### Insurance discharge date

The insurance submission print list includes an editable discharge-date field stored in browser local storage, keyed by claim/referral grouping. It is not currently a persisted clinic database record or a Host-validated transaction. If this is intended to become an official clinical/insurance field, it needs an explicit persistence and command design. If it is only a temporary print annotation, its local-only and non-authoritative status should be labelled clearly.

## 3. Permission families for final catalogue

The following are operation families, not final permission IDs:
- Open/view the reports module.
- View each report type (daily, date-range, debtor, organization-installment, doctor performance, etc.) with source-specific data scope.
- Export each report or an intentionally grouped export family.
- Print each report or an intentionally grouped print family.
- Preview each document template.
- Print each document template.
- View patient profile data required by a template.
- View clinical/treatment data required by a template.
- View insurance/claim data required by a template.
- View appointment data required by a template.
- Update discharge annotations only if promoted to persisted business data.

Avoid implicit access expansion from operational grants to report reading. Avoid requiring a generic \`print_documents\` grant in addition to a template-specific grant unless the owner intentionally approves that hierarchy and the UI explains it as one bundled role capability.

## 4. Additional Host policy observations

Report and document queries are split across multiple Main-process handlers. Several handlers return an empty result on failed authorization. The new API contract must distinguish:
- success with zero matching records;
- permission denied;
- invalid filter/parameter;
- business-rule restrictions (for example, data scope only permits today's records);
- database or network failure.

A role must never see a green/empty “success” state for a request that was actually denied. The client should be able to show a precise Persian message before or at the moment the unavailable action is attempted.

## 5. Explicit non-scope

No report, document, print, patient-redaction, or permission implementation was changed.
