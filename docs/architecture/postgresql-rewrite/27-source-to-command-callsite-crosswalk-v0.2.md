# 27 — Source-to-Command Call-Site Crosswalk v0.2

## Status and source baseline

This document maps the proposed permission/Host command model to the audited application's actual Context operations and UI entry points. It is a source crosswalk, not an implementation report.

- Repository: DarkNightmare325/dr
- Audited application branch: feature/treatment-picker-per-user-permissions-currentbase-20261125
- Audited source commit: 6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50
- Analysis branch: architecture/postgresql-relational-rewrite-20261126
- Canonical permission catalogue: document 22 v0.3
- Host command matrix: document 23 v0.2
- Role default presets: document 24 v0.1
- Open decisions: document 25

Line numbers below refer to the audited source commit. They are anchors for review, not API identifiers. Target Host operation IDs remain the stable contract.

No application code, SQLite/production database, account grants, installer or clinic data was changed.

## 1. Findings that materially affect implementation

1. Current Context functions often combine several different business actions in one state update. The new Host must expose the target commands below and stop persisting generic collection snapshots as business operations.
2. A few old commands ask for two or more permissions for one user action. Those checks are precisely what D-014 eliminates.
3. Some current functions have no direct matching permission check in Context and rely on UI visibility or a later storage handler. They still need a named Host command and one authoritative permission check.
4. Some source operations combine unrelated subresources (patient profile, medical history, dental chart, referral letters; staff profile and salary terms; claim review and insurer receipt). The target API must split them unless the owner explicitly chooses one indivisible composite.
5. Some current delete operations reverse balances or affect related records. Those must become explicit history-preserving corrections, not physical row deletion.
6. Role-based filtering in the old permission editor conflicts with D-016. The Host catalogue, not the role label, defines which commands may be assigned to a non-Manager account.

## 2. Authentication, user administration and account security

| Existing source operation | Source/UI call-site | Current authorization / behavior | Target command or security flow | Required treatment |
|---|---|---|---|---|
| First Manager initialization | ClinicContext.tsx:1813 | First-run bootstrap | Dedicated first-run bootstrap | System-only; not a permission checkbox. Only initialize while no Manager exists. |
| Create user account | ClinicContext.tsx:1873; StaffPage.tsx:447–563 | Manager-only; validates active staff link and matching role | user.account.create | Fixed Manager-only; cannot create a Manager account through ordinary grants. |
| Activate/deactivate account | ClinicContext.tsx:1911 | Manager-only | user.account.status.change | Fixed Manager-only; preserve at least one active Manager and revoke sessions on deactivation. |
| Read user directory | ClinicContext.tsx:4923–4928; StaffPage.tsx:254–255, 900+ | Manager or old view_users | user.directory.view | Fixed Manager-only, redacted projection. |
| Read target grants | ClinicContext.tsx:4924–4925; StaffPage.tsx:900+ | Manager or old view_permissions | user.permissions.view | Fixed Manager-only. |
| Add/remove target grants | ClinicContext.tsx:1971–1984; StaffPage.tsx:601–622 | Manager-only but still filtered by canAssignPermission(permission, target.role) | user.permissions.edit | Remove role-based assignability under D-016. Fixed/system commands are non-assignable by catalogue metadata. Apply as atomic batch and audit exact before/after IDs. |
| Change role label | StaffPage.tsx:415–512 and linked staff/account role fields | Role currently tied to staff form and account-role consistency | user.role.label.change | Explicit Manager-only operation; preserve current grants exactly. |
| Apply role template | No dedicated current operation | Not implemented as preview/apply transaction | user.role_preset.apply | New Manager-only command; preview added/removed IDs, confirm, then atomically apply and audit. |
| Reset another user's password | ClinicContext.tsx:1954–1969; StaffPage.tsx:432–438 | Manager-only | user.password.reset | Fixed Manager-only; revoke target sessions and apply secure first-login policy. |
| Change own password | ClinicContext.tsx:1780 | Current-password verification | user.password.change_own | Self-scoped security command. |
| Own tooth-number display preference | ClinicContext.tsx:1925 | change_tooth_number_display | User preference / client setting | Decide whether this remains local preference or becomes typed server user setting. Not a clinic business permission in the 159-command catalogue. |
| Recovery code, Manager recovery, support challenge | ClinicContext.tsx:1642–1778 | Independent recovery/support functions | Separate security workflows | Not ordinary checkboxes; retain independent proof, expiry, audit and clinic identity validation. |

## 3. Patients, clinical profile, referrals and appointments

| Existing source operation | Source/UI call-site | Current authorization / behavior | Target command(s) | Required treatment |
|---|---|---|---|---|
| Search patients | ClinicContext.tsx:1992–2109; PatientsPage.tsx:235–260, 492–541 | Search can be unlocked by several unrelated patient/treatment grants; one branch also checks view_national_id | patient.directory.search | One query permission with bounded directory projection. Remove patient-specific NID permission/redaction. |
| Create patient | ClinicContext.tsx:2230–2291; PatientsPage.tsx:595–722 | access_patients_page AND create_patients | patient.profile.create | One permission, no page-entry grant. Host allocates UUID/file number and validates required fields + normalized NID uniqueness transactionally. |
| View patient profile | ClinicContext.tsx:1992–2043; PatientsPage.tsx:311–345 | Open/view/edit/delete combinations; redaction in Context and Main | patient.profile.view | Ordinary demographic projection including NID; do not implicitly include clinical/accounting detail. |
| Edit ordinary profile | ClinicContext.tsx:2292–2370; PatientsPage.tsx:663–736 | access_patients_page plus mixed updatePatient branch | patient.profile.edit | Profile-only allow-list; NID format/uniqueness validation only. |
| Archive patient | ClinicContext.tsx:2292–2311; PatientsPage.tsx:642–650 | delete_patients; actually sets isActive=false | patient.profile.archive | Soft archive; retain all dependent records. |
| View/edit medical history | ClinicContext.tsx:2292–2345; PatientsPage.tsx:320–322, 663–706 | Field-level permission within updatePatient | patient.medical_history.view / patient.medical_history.edit | Separate query/update; medical-history edit must not demand ordinary profile edit. |
| View/edit dental chart | ClinicContext.tsx:2292–2347; PatientsPage.tsx:320–322 | Field-level permission within updatePatient | patient.dental_chart.view / patient.dental_chart.edit | Normalize tooth/surface rows with unique patient + tooth + surface key. |
| View/create referral | ClinicContext.tsx:2292–2400; PatientsPage.tsx:337–341, 454–492 | Referral array mutations nested inside patient update | patient.referral.view / patient.referral.create | First-class referral entity and command. |
| Edit referral terms | ClinicContext.tsx:2372–2470; PatientsPage.tsx:400–441 | Only selected financial referral fields change; identity is preserved; cap cannot fall below consumed insurer share | patient.referral.edit | Host validates/locks and records term history. Reception default stays unresolved under R-01. |
| Remove referral from array | ClinicContext.tsx:2372–2470; PatientsPage.tsx:442–452 | Removes an element from nested referralLetters | patient.referral.archive | Convert to archived/retired state; do not physically delete referral history. |
| Change referral material flags | ClinicContext.tsx:2324 and 3926+; PatientsPage.tsx:442–454 | submit_insurance_claims currently authorizes this update path | patient.referral.materials.update | Dedicated evidence command; do not piggyback on claim submission or patient profile edit. |
| Query appointments/calendar | ClinicContext.tsx:2125–2170; AppointmentsPage.tsx schedule/query controls | Multiple role/permission branches | appointment.schedule.view | One bounded query with explicit date/doctor/patient filters and resource scope. |
| Create appointment/prospect | ClinicContext.tsx:2515–2565 | create_appointments | appointment.create | One permission; prospect can have no patient FK; preserve visitor contact snapshot. |
| Edit appointment schedule | ClinicContext.tsx:2566–2627 | edit_appointments; may also change fileNumber/patient link | appointment.edit | Schedule/details allow-list only; remove patient linking from this command. |
| Link prospect appointment | Same updateAppointment function, patient/fileNumber mutation | Currently folded into edit | appointment.patient_link | Separate command; preserve appointment ID, createdAt, createdBy, contact snapshot and schedule; verify active patient and doctor/patient conflicts. Terminal-state policy remains open W-03. |
| Cancel appointment | ClinicContext.tsx:2628–2649 | cancel_appointments, reason required | appointment.cancel | State transition with reason; not archive/delete. |
| Soft-delete appointment | ClinicContext.tsx:2650–2665 | delete_appointments sets isDeleted | appointment.archive | History-preserving archive distinct from cancellation. No approval command found in source. |

## 4. Treatments and patient payments

| Existing source operation | Source/UI call-site | Current authorization / behavior | Target command(s) | Required treatment |
|---|---|---|---|---|
| Treatment history queries | ClinicContext.tsx:4952–4966 and query functions; PatientsPage.tsx:317–333; TreatmentsPage.tsx | Today/all/patient scope and hidden/Mode D checks | treatment.history.view_today / treatment.history.view_all / treatment.patient_history.view | Three distinct bounded queries; Mode D filter must live in Host projection and apply to every route. |
| Register ordinary treatment | ClinicContext.tsx:2666–2850; TreatmentsPage.tsx handleSaveTreatment | create_treatments, plus extra flag/discount checks depending on payload | treatment.create | One permission for supported ordinary modes; Host verifies patient, doctor, referral, tariff snapshot, B/G math and workday. |
| Register treatment with discount | Same addTreatment path; TreatmentsPage.tsx discount branch | create_treatments plus manage_discounts | treatment.create_with_discount | Separate command/permission; reason and discount limit validated by Host; no hidden second grant. |
| Register Mode D insurance-only treatment | Same addTreatment path | create_treatments plus view_insurance_only_treatments plus create_insurance_only_treatments | treatment.insurance_only.create | Separate command/permission. Reception creation is open R-02; Reception must never read the resulting Mode D record. |
| Set hidden marker during creation | Same addTreatment path | create_treatments plus view_hidden_treatments plus canManageHiddenTreatments | treatment.hidden_visibility.change after creation | Ordinary create must not demand a second marker grant. If the initial form must create hidden, define one explicit composite command or split save into two confirmed actions. |
| Edit clinical treatment fields | ClinicContext.tsx:2904–2998; PatientsPage.tsx:736–755; TreatmentsPage.tsx edit handler | edit_treatments | treatment.clinical.edit | Clinical/service/doctor/assistant/tooth/date/time/note allow-list only. Reject financial fields in same payload. |
| Edit treatment financial fields | Same updateTreatment path | edit_treatments plus edit_treatment_financials plus view_financial_balance | treatment.financial.edit | One command permission; Host owns recalculation and ledger/projection writes. No read-balance/page grant as second check. |
| Change hidden marker after creation | Same updateTreatment path | view_hidden_treatments plus canManageHiddenTreatments; general edit path also checked | treatment.hidden_visibility.change | Standalone command with reason/audit. Never assign to Reception baseline. |
| Change Mode D marker after creation | Same updateTreatment path | view_insurance_only_treatments plus edit_insurance_only_treatments, plus general edit path | No direct target command yet | Gap: recommend Mode D status immutable after creation until a history-safe correction workflow is approved. Do not add a quick patch permission. |
| Delete treatment | ClinicContext.tsx:2999–3028; PatientsPage/TreatmentsPage delete handlers | delete_treatments; blocks some insurance/claim-linked records | No treatment archive/reversal permission in v0.2 | Disable destructive delete in new Host. Design correction for claims, balances, commission, cap and clinical history first (W-04). |
| Read patient receipt/register history | Queries/projections; PatientsPage.tsx:329–335; PaymentsPage.tsx | Patient/daily/all register scopes | payment.receipts.view_patient / payment.register.view_today / payment.history.view_all | Separate purpose-specific queries. |
| Create ordinary receipt | ClinicContext.tsx:3029–3139; PaymentsPage.tsx receipt form | create_payments | payment.receipt.create | One command for cash/card without discount; overpayment may create patient credit. |
| Create discounted receipt | Same addPayment path | create_payments plus manage_discounts | payment.receipt.create_with_discount | Separate one-grant command; discount and reason validation in Host. |
| Create zero receipt | Same addPayment path | create_payments plus create_zero_discount_receipts / discount validation | payment.zero_receipt.create | Separate command; positive discount, zero cash/card, no credit, discount <= positive debt. |
| Edit receipt | ClinicContext.tsx:3140–3184 | access_payments_page plus edit_payments | payment.receipt.edit | Remove hidden page-entry requirement; define immutable receipt identity and allowed correction fields. |
| Delete/reverse ordinary receipt | ClinicContext.tsx:3185–3258 | access_payments_page plus delete_payments; special installment behavior | payment.receipt.reverse | Append correcting posting; preserve original receipt/audit. Do not use ordinary reversal for installment or insurer receipts. |
| Change employee-discount salary flag | ClinicContext.tsx:3376–3390; StaffPage.tsx:1149+ | Manager or approve_payroll; separate post-receipt action | payment.employee_discount_deduction.change | Keep separate permission: confirmed standalone follow-up operation. Do not create a duplicate payroll deduction silently. |

## 5. Installments and insurance operations

| Existing source operation | Source/UI call-site | Current authorization / behavior | Target command(s) | Required treatment |
|---|---|---|---|---|
| Create installment plan without downpayment | ClinicContext.tsx:3259–3294 | manage_installments/helper gate | installment.plan.create | One command; plan, installment rows, patient debt transfer, projections and audit atomic. |
| Create plan with downpayment | ClinicContext.tsx:3295–3375 | Composite flow creates linked receipt and transfers balance | installment.plan.create | Keep one permission. Receipt is internal effect; no payment.receipt.create grant. |
| Read patient/installment register | Installment queries; PatientsPage/AccountingPage.tsx:1292+ | Patient vs clinic-wide read scopes | installment.patient.view / installment.register.view_all | Separate patient-only and clinic-wide queries. |
| Record installment payment | ClinicContext.tsx:3391–3480 | Own installment gate; internally calls addPayment through special path | installment.payment.record | One command; linked receipt + installment paid amount/status + installment balance + audit commit together. No payment.receipt.create grant. |
| Reverse installment receipt | ClinicContext.tsx:3185–3258; payment delete branch | Special logic restores paid amount and balance | installment.payment.reverse | Preserve original receipt; append correction and restore installment state atomically. |
| Void installment plan | ClinicContext.tsx:3481–3527 | manage_installments OR void_installment_plans AND canViewAllInstallments | installment.plan.void | Remove hidden view-all requirement. Return unpaid amount only; preserve paid receipts/history. |
| Add insurer and initial contract | ClinicContext.tsx:3528–3553; InsurancePage.tsx handleSaveInsurer | create_insurance; source stores insurer+contract fields together | insurance.contract.create | One combined create command matching current form; normalized DB inserts insurer + first contract atomically. No seeded insurers. |
| Edit contract terms | ClinicContext.tsx:3554–3591 | edit_insurance | insurance.contract.edit | Effective-dated; do not overwrite terms used by historic tariff/claim records. |
| Activate/deactivate contract | Same updateInsuranceCompany path | approve_insurance for activate; delete_insurance for deactivate | insurance.contract.activate / insurance.contract.deactivate | Distinct visible commands and permissions. |
| Add tariff line | ClinicContext.tsx:3592–3636; InsurancePage.tsx handleAddTariffSubmit | create_tariffs or manage_tariffs | insurance.tariff_line.create | Existing addTariff creates a tariff row. Target row must belong to explicit version; one command/permission. |
| Edit tariff line | ClinicContext.tsx:3637–3706 | edit_tariffs or manage_tariffs; historical-use validation | insurance.tariff_line.edit | Separate from add-line. Host blocks edit of active/used rows; create a new version instead. |
| Deactivate one tariff line | ClinicContext.tsx:3707–3715 and updateTariff status branch | delete_tariffs or manage_tariffs | Replace with insurance.tariff_version.deactivate | Owner requirement is whole-version deactivation. Do not keep single-line deactivate unless explicitly approved. |
| Edit version header metadata | No separate current operation; version metadata is included when creating tariff entries | No independent edit action verified | No command in v0.3 | Version header metadata is set at insurance.tariff_version.create. If a later UI exposes a separate edit-draft action, add it only with its own visible command and permission. |
| View insurer/tariff directory | InsurancePage.tsx permission gates near lines 30–52 | Several old view_* permissions | insurance.directory.view / insurance.tariff.view | Purpose-specific reads. Minimal selector fields may be command support input, not a hidden directory grant. |
| Review claim accepted/rejected amounts and responsibility | ClinicContext.tsx:3716–3788 | Several claim/insurance checks | insurance.claim.review | One command; validate amounts against claim and preserve decision history/Mode D rules. |
| Review claim and optionally record receipt | ClinicContext.tsx:3789–3896; InsurancePage.tsx updateClaimReview | One Context function can both save decision and add insurer receipt | Split insurance.claim.review and insurance.receipt.record | New UI must use two actions/commit boundaries. If one button is retained, create one explicit composite command/permission. |
| Record insurer receipt | Same claim-review receipt branch | Nested in review action today | insurance.receipt.record | Actual cash receipt only; allow partial receipts and enforce remaining claim receivable under lock. |
| Close claim | ClinicContext.tsx:3897–3909 | Close worklist item, retain accounting history | insurance.claim.close | Archive from worklist, do not erase receivable/history. |
| Update claim material flags | ClinicContext.tsx:3910–3925 | updateClaimPhotos | insurance.claim.materials.update | Dedicated claim evidence command. |
| Update referral material flags | ClinicContext.tsx:3926+ | updateReferralLetterMaterials | patient.referral.materials.update | Separate from claim batch submission. |
| Submit claim batch | ClinicContext.tsx:3954–3989; InsurancePage.tsx batch controls | submit_insurance_claims | insurance.claim.batch.submit | Atomic batch and stable number allocation; preserve claim/batch history. |
| Reconcile insurer receipts | Insurance/Accounting reconciliation views | Existing read query | insurance.receipt.reconciliation.view | Read-only projection; separate from permission to post an insurer receipt. |

## 6. Expenses, staff, shifts and payroll

| Existing source operation | Source/UI call-site | Current authorization / behavior | Target command(s) | Required treatment |
|---|---|---|---|---|
| Read/create ordinary expense | ClinicContext.tsx:3990–4021; AccountingPage.tsx:1021–1071 | Context create; accounting UI read | expense.register.view / expense.create | Separate read and create. No edit/reversal until correction policy exists. |
| Create staff record | ClinicContext.tsx:4022–4048; StaffPage.tsx:447–562 | Persists profile and compensation fields in same Staff object | staff.profile.create plus initial-compensation decision | Gap: decide whether first pay terms are included in one staff-create command or need staff.compensation.initialize. No silent second grant. |
| Create staff plus optional login in one form | StaffPage.tsx:447–580 (addStaff, then optional addUser) | Two Context calls; staff may persist if account creation fails | Split staff.profile.create then user.account.create, or approved staff.create_with_account composite | If one visible button remains, preflight all checks and make the operation atomic. Never leave unintended staff-only partial success. |
| Edit staff profile and pay terms | ClinicContext.tsx:4049–4116; StaffPage.tsx:415–512, 833+ | updateStaff handles profile/payroll fields; payroll changes need edit_payroll too | staff.profile.edit / staff.compensation.edit | Separate request allow-lists. Profile edit cannot include pay fields; compensation uses effective-dated rows. |
| Deactivate staff | ClinicContext.tsx:4049–4116 | updateStaff prevents deactivation with active linked user | staff.profile.deactivate | Preserve payroll/history; resolve linked login state first. |
| Create payroll adjustment | ClinicContext.tsx:4117–4148; StaffPage.tsx:1138+ | manage_payroll_adjustments | payroll.adjustment.create | Append-only adjustment; validate reason/date/amount/category. |
| Record staff salary payment | ClinicContext.tsx:4149–4205; StaffPage.tsx payroll actions | create_payroll_payments; updates staff payment and adds expense | payroll.employee_payment.record | One command; authoritative outstanding calculation, salary payment, matching expense/ledger and audit atomic. No separate expense.create. |
| Decide payroll deduction | ClinicContext.tsx:4206–4220; StaffPage.tsx:1149+ | Manager or approve_payroll | payroll.deduction.decision | Distinct decision event with actor, timestamp and before/after. |
| Create/edit shifts and attendance | ClinicContext.tsx:4221–4303; StaffPage.tsx:344–391, 727–796 | addShift / updateShiftDate / updateShiftPresence; validation mostly in Context | shift.create / shift.schedule.edit / shift.attendance.change | Move overlap, valid doctor, duplicate doctor IDs, times and shift units into Host. One assistant covering two doctors = two paid units. |
| View shift roster | StaffPage.tsx:250–258, 727+ | Several write grants also unlock roster tab | shift.roster.view | Bounded query; tab access must not be a hidden prerequisite for another command. |
| Record doctor bucket payroll payment | ClinicContext.tsx:4304–4372; AccountingPage.tsx:1212–1222 | settle_doctors; adds DoctorPayrollPayment + expense | payroll.doctor_commission_payment.record | New live command; validate rate history, accrual basis, outstanding buckets and period under lock. Expense internal. |
| Record legacy doctor commission payment | ClinicContext.tsx:4373–4471 | Same settle_doctors but uses legacy single-rate model | Migration-only legacy history mapping | Preserve historical source records separately; do not expose a second live command or double-count. |
| Edit doctor commission rates/schedules | ClinicContext.tsx:4049–4116; AccountingPage.tsx:1217–1220 | Current updateStaff payroll fields | payroll.doctor_commission.settings.edit | Separate from ordinary staff compensation; effective-dated rate history. |
| View payroll calculations | StaffPage.tsx:259–263, 998–1149; AccountingPage.tsx:1149–1291 | Several write grants also unlock read tab | payroll.employee.view / payroll.doctor_commission.view | Read-only projection; own-doctor scope is an open choice R-03. |

## 7. Inventory, clinic settings, base-data and workday

| Existing source operation | Source/UI call-site | Current authorization / behavior | Target command(s) | Required treatment |
|---|---|---|---|---|
| Read inventory catalogue/history | InventoryPage.tsx:30–45, 77–130, 344–411 | manage_inventory, view, adjust, export or view_accounting may unlock reads | inventory.catalog.view / inventory.movement.view | Remove broad manage_inventory and view_accounting shortcuts; exact projections only. |
| Create inventory item with initial quantity | ClinicContext.tsx:4472–4499; InventoryPage.tsx:226–240 | create_inventory_items or manage_inventory; quantity stored on item | inventory.item.create | Opening quantity must create opening-stock movement in same transaction. |
| Edit/deactivate inventory item | ClinicContext.tsx:4500–4528; InventoryPage.tsx:162–176, 405–407 | edit_inventory_items / delete_inventory_items or manage_inventory | inventory.item.edit / inventory.item.deactivate | Metadata edits cannot alter stock; deactivation retains movement history. |
| Record stock in/out | ClinicContext.tsx:4529–4585; InventoryPage.tsx:130–156, 399–405 | adjust_inventory or manage_inventory | inventory.stock.movement.record | One form, one submit action and one permission; direction is an in/out field. Lock quantity and commit movement + projection atomically. |
| Export catalogue/movement history | InventoryPage.tsx:177–225, 259–260 | export_inventory AND catalogue visibility | inventory.catalog.export / inventory.movement.export | Export command supplies own rows; no hidden page/view grant. |
| Edit clinic identity | ClinicContext.tsx:1986–1992 | manage_settings | clinic.identity.edit | One command and exact saved result. |
| Add/edit/deactivate configurable options | ClinicContext.tsx:4592–4626 | manage_settings; active state toggled inside edit | Catalogue gap: recommend clinic.options.add / clinic.options.edit / clinic.options.deactivate | Separate if distinct UI commands/commit boundaries remain; avoid a broad settings grant. |
| Export base-data package | ClinicContext.tsx:4627–4631 | Existing UI/storage path lacks a clear Context permission boundary | clinic.base_data.export | Add Host permission check and audit; package only reference data. |
| Import/merge/replace base data | ClinicContext.tsx:4632–4654 | manage_settings AND manage_tariffs | clinic.base_data.merge_import / clinic.base_data.replace_import | One permission per import mode; no second tariff grant. Prevalidate, preview impact, backup and atomic operation. |
| View/change feature locks | ClinicContext.tsx:4655–4684 | manage_features; reason on change | clinic.feature_lock.view / clinic.feature_lock.change | Separate read and mutation. Per D-016, Manager may grant the command independent of role. |
| Close workday | ClinicContext.tsx:4685–4735 | close_workday AND view_accounting, while summary read is internal | workday.close | Remove view_accounting second check. Snapshot inputs are internal to close command; close snapshot + audit commit atomically. |
| Reopen workday | ClinicContext.tsx:4736–4758 | reopen_workday and reason | workday.reopen | One command; preserve original close snapshot and audit trail. |
| Manual backup/restore | ClinicContext.tsx:4759–4921; administration UI | Manager/recovery/device/password rules in multiple paths | backup.manual.create / backup.restore | Separate commands; restore has one permission plus independent Manager/password/recovery/device/clinic identity checks and verified rollback. |
| Scheduled backup / rollover | Main/service scheduler | Background system task | System-only worker | Not a user permission. Must expose health/audit results. |

## 8. Source-to-target gaps to resolve in catalogue v0.3

| Gap | Evidence | Recommended resolution |
|---|---|---|
| Tariff-line create/edit IDs missing | ClinicContext.tsx:3592–3706 has distinct addTariff/updateTariff operations; InsurancePage.tsx has a separate add-row form | Add insurance.tariff_line.create and insurance.tariff_line.edit. Whole-version deactivation remains the only deactivate action. Retain insurance.tariff_version.edit_draft only if version metadata itself has a distinct edit command. |
| Configurable-option actions | ClinicContext.tsx:4592–4626; SettingsPage.tsx handleAddOption/handleSaveOptionEdit | clinic.options.add / clinic.options.edit already model the two source commands. updateConfigurableOption changes label and isActive in one save; do not add a third deactivate permission unless the UI separates that action into its own command. |
| Initial staff compensation | ClinicContext.tsx:4022–4048; StaffPage.tsx:447–562 | staff.profile.create includes initial salary model/base compensation terms in the same create transaction; later changes use staff.compensation.edit. Doctor commission settings remain separate. |
| Staff plus optional account may partially commit | StaffPage.tsx:447–580 calls addStaff, then addUser | Split visible commit or define one explicit atomic composite command. |
| Mode D flag currently editable | ClinicContext.tsx:2929–2930 | Recommend immutable Mode D status after creation until W-04 correction workflow is approved. |
| Hidden marker may be submitted with treatment creation | ClinicContext.tsx:2677 | Marker remains independent action. If initial hidden creation is required, define an explicit single-permission composite or split actions. |
| Referral removal physically removes nested item | ClinicContext.tsx:2372–2470 | Implement patient.referral.archive as retained row/status, not physical deletion. |
| Treatment delete is not fully modelled | ClinicContext.tsx:2999–3028 | Catalogue correctly excludes treatment reversal until correction design and approval. |
| Legacy/new doctor commission flows coexist | ClinicContext.tsx:4304–4471 | Preserve legacy records during migration; only one new live command; reconcile amounts before conversion. |
| Role changes still limit grants by role | ClinicContext.tsx:1971–1984 | Remove canAssignPermission(permission, target.role) for ordinary business grants; enforce assignable/fixed catalogue flag. |
| Patient NID still has special checks | ClinicContext.tsx:2044–2109; PatientsPage.tsx:311–345; storage-authorization.cjs sanitizePatientList | Remove patient-only view_national_id permission/redaction from all projections/outputs; do not change HR staff NID rule. |

## 9. Required Host command shape

For every target command/query:
1. Register one immutable command ID equal to its canonical permission ID.
2. Authenticate session and resolve actor/device/clinic from Host state.
3. Check that one permission at the command boundary; do not add a hidden page/parent grant.
4. Parse a command-specific request and reject unrelated/mixed field families.
5. Preload the scoped support projection required for validation; no second grant for internal lookup.
6. Validate business rules, resource scope and concurrency before first persistent mutation.
7. Execute related business writes, counters, ledger/projections and audit in one PostgreSQL transaction.
8. Persist idempotency result and commit.
9. Return typed success only after commit; renderer success UI waits for that result.
10. On any failure, rollback all effects and return a typed failure, not an empty/default success-shaped result.

Do not carry the current React-state-first / later generic setMany persistence model into LAN Host commands.

## 10. Verification gates for next revision

- [ ] Each Context mutation maps to one Host command, or is explicitly system/recovery/migration-only.
- [ ] Every command has exactly one permission, or is fixed Manager/system-only.
- [ ] No command depends on hidden page-entry, read-balance, view-all, parent-group or generic collection grants.
- [ ] Query scopes and projections are enforced in Host, not only Renderer.
- [ ] No patient NID-only permission/redaction remains; HR staff NID remains separately protected.
- [ ] Mode D is absent from every Reception response path independently of grants.
- [ ] Composite writes are atomic; each independent visible button/commit boundary has its own command.
- [ ] Delete flows are reviewed as soft archive vs immutable reversal; no history-bearing row is physically erased.
- [ ] Permission migration maps stable IDs explicitly, not guessed from Persian labels.
- [ ] Tests prove exact-grant success, denial-before-write, scope, typed failures, trusted actor, rollback after every write stage, idempotency and concurrency.

## 11. Explicit non-scope

This document does not change or authorize changes to application source, current permissions, production data, SQLite schema, PostgreSQL schema, installer or deployed devices. It is a source crosswalk to complete the final design and implementation checklist.
