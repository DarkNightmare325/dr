# 22 — Canonical Permission Catalogue v0.3 (Command-Reconciled Owner-Review Draft)

## Status and governing decisions

This revision reconciles the catalogue against the audited Context/UI call sites (document 27), the one-command/one-permission rule, and the Host command contract matrix v0.2 (document 23). It remains an owner-review specification, not an application implementation.

Governing decisions:
- D-014: one unique permission ID per meaningful user-invokable business command; no hidden second grants for one button; internal writes are part of the command.
- D-015: patient national ID has no separate permission and follows ordinary patient-profile view/edit.
- D-016: role templates are starting presets; the Manager can customize any assignable permission for any individual account irrespective of role label.
- D-005: Mode D insurance-only clinical treatments remain invisible to reception even if an accidental grant exists; this is an enforced domain confidentiality invariant, not an ordinary permission.

## 1. Catalogue semantics

### 1.1 What one permission represents

Each permission ID authorizes one understandable user action/command. Examples:
- **patient.profile.edit** means edit the ordinary patient profile.
- **appointment.cancel** means cancel an appointment and provide the required reason.
- **installment.payment.record** means record a payment against one installment.
- **insurance.claim.review** means record the accepted/rejected decision for a claim.
- **insurance.receipt.record** means record an actual receipt from the insurer.

A permission is not:
- permission to enter a page;
- permission to write an arbitrary database table;
- an umbrella that silently permits neighboring operations;
- a prerequisite for internal ledger, balance, expense, linked-row or audit writes that form part of the same command.

### 1.2 Composite operation and single-grant rule

If a visible button performs two independent business actions, the UI should normally split them into two commands. If the owner requires the two actions to be indivisible, the combined action receives one separate composite permission ID.

Examples:
- Claim review and insurer receipt: separate actions and separate permissions. A combined “review and receive” button, if retained, gets its own **insurance.claim.review_and_receive** permission—not an invisible AND of the two independent permissions.
- Creating an installment plan with a down-payment is one composite plan-creation command; its linked receipt and balance transfer are internal effects.
- Recording staff salary or doctor commission creates its matching expense internally; no separate **expense.create** grant is needed for that linked expense row.
- Stock-in/out updates the stock projection and appends its immutable movement in one command.
- Each query, export, preview, or print is its own command. Its one permission must fully define the data projection and resource scope needed by that command. Do not require a second list/view/page permission to execute the same export, preview, or print action. Such a grant does not provide general browsing access outside that command.
- Supporting lookups used only to complete an already-authorized command (for example, a minimal active-insurer selector, doctor selector, fee calculation inputs, or current stock check) are part of that command's safe input projection. They do not create hidden second grants. A separately navigable directory or history screen remains its own query permission.

### 1.3 User grants, role presets and fixed boundaries

- Manager is the fixed owner/superuser role. Ordinary staff cannot be given the Manager role as a permission.
- A role such as receptionist, doctor, assistant, insurance manager, accountant or technical administrator is an initial preset only.
- The Manager can add/remove any assignable business permission on an individual account regardless of that account's role label.
- Changing a role label does not change a customized permission list. Applying a different role preset is an explicit operation with a before/after preview.
- No parent/child permission inheritance. Group headings are only for navigation.
- A non-overridable domain invariant (Mode D visibility for reception) and independent recovery/device security checks cannot be bypassed by adding an ordinary grant.

### 1.4 Read permissions and data scopes

Read permissions are explicit too. A write grant does not grant list, detail, history, report, export or print access.

Each read permission has a declared data scope such as:
- one currently selected patient;
- patient directory summary;
- today's records;
- all clinic records;
- one doctor's assigned/authorized patients;
- a reduced workflow projection (for example, active insurer selector or payroll inputs only).

The exact scope is enforced by Host queries and resource-level rules. It must not be inferred from unrelated action permissions. Where the clinic needs an individually configurable scope, it must be shown separately in the account's access settings rather than hidden in a role-name exception.

## 2. Patient profile, medical history and referrals

| Permission ID | Persian display name | Exact authority |
|---|---|---|
| patient.directory.search | جستجو و مشاهده فهرست بیماران | Search and browse only the approved patient-directory projection. Does not open every full patient record. |
| patient.profile.view | مشاهده پرونده کامل بیمار | Open and view the ordinary patient profile fields. National ID is included exactly like name, phone and address. |
| patient.profile.create | ایجاد پرونده بیمار | Create a new patient profile and allocate its file number/registration date transactionally. |
| patient.profile.edit | ویرایش اطلاعات اصلی بیمار | Edit ordinary demographic/profile fields, including national ID. |
| patient.profile.archive | بایگانی پرونده بیمار | Deactivate/archive a patient without physically deleting clinical or financial history. |
| patient.balance.view | مشاهده مانده بدهی و اعتبار بیمار | View the current patient debt/credit balance; does not grant receipt history or accounting ledger access. |
| patient.medical_history.view | مشاهده سوابق پزشکی بیمار | View allergies, chronic diseases, medications and other medical-history fields. |
| patient.medical_history.edit | ویرایش سوابق پزشکی بیمار | Edit medical-history fields only. |
| patient.dental_chart.view | مشاهده چارت دندان | View the patient's dental chart. |
| patient.dental_chart.edit | ویرایش چارت دندان | Change dental chart state. |
| patient.referral.view | مشاهده معرفی‌نامه‌های بیمار | View referral-letter details within the permitted patient scope. |
| patient.referral.create | ثبت معرفی‌نامه بیمه | Add a referral letter with insurer, issue/expiry dates, franchise and cap fields. |
| patient.referral.edit | ویرایش معرفی‌نامه بیمه | Edit permitted referral terms while preserving previous treatment/claim history and validating already-used caps. |
| patient.referral.archive | بایگانی معرفی‌نامه بیمه | Retire/remove a referral from active use without breaking linked treatments or claims. |
| patient.referral.materials.update | ثبت وضعیت مدارک معرفی‌نامه | Update only the referral's pre-op/post-op/CBCT document flags. |

**No permission named view_national_id, edit_national_id, or equivalent is part of this catalogue.** National-ID validation and uniqueness are enforced regardless of permissions.

## 3. Appointments

| Permission ID | Persian display name | Exact authority |
|---|---|---|
| appointment.schedule.view | مشاهده برنامه نوبت‌ها | Read appointment schedule/counts in the account's approved date/doctor scope. |
| appointment.create | ثبت نوبت جدید | Create a new appointment; it may initially be a prospect without a patient FK. |
| appointment.edit | ویرایش نوبت | Edit permitted appointment details, time, doctor and duration. Patient linking is a separate command under appointment.patient_link. |
| appointment.cancel | لغو نوبت | Change appointment to cancelled with a required reason. |
| appointment.archive | بایگانی نوبت | Remove an appointment from the active list using a history-preserving soft archive. |
| appointment.patient_link | اتصال نوبت به پرونده بیمار | Link an existing prospect appointment to an active patient without recreating the appointment or changing its original identity/creation audit. |

No appointment-approval permission is included until a distinct real approval workflow exists.

## 4. Treatments and clinical records

| Permission ID | Persian display name | Exact authority |
|---|---|---|
| treatment.history.view_today | مشاهده درمان‌های روز جاری | Read permitted ordinary treatment rows for the current Jalali day. |
| treatment.history.view_all | مشاهده همه سوابق درمان | Read treatment history for all authorized dates and patients. |
| treatment.patient_history.view | مشاهده سوابق درمان پرونده باز | Read the authorized treatment history for the currently opened patient only. |
| treatment.create | ثبت درمان | Register an ordinary performed treatment using selected real service, doctor, patient, tariff/referral rules and corresponding balances/claim links. |
| treatment.create_with_discount | ثبت درمان همراه با تخفیف | Register a treatment with an applied discount and required reason. This is a distinct higher-authority command, not a hidden second permission attached to treatment.create. |
| treatment.insurance_only.create | ثبت درمان فقط برای مطالبه بیمه | Register an insurance-only clinical service under the owner-confirmed Mode D rules; the resulting clinical row remains visible to doctors/managers and invisible to reception everywhere. |
| treatment.clinical.edit | ویرایش اطلاعات بالینی درمان | Edit permitted clinical/service/doctor/assistant/tooth/date/time/note fields. |
| treatment.financial.edit | ویرایش مبالغ و اطلاعات مالی درمان | Edit treatment amount/financial fields under the financial correction rules. |
| treatment.hidden_visibility.change | تغییر وضعیت مخفی بودن درمان | Set/clear the hidden-from-reception marker. This does not grant a reader the ability to view records hidden by an independent confidentiality rule. |

The final Host must enforce Mode D invisibility for reception across patient history, latest lists, queries, search, counts, reports, exports, documents, print payloads and API responses. No permission grant can override this rule. A treatment archive/reversal command is not included yet: the source's deletion behavior and linked insurer/financial correction semantics need a history-safe, owner-approved contract before exposing that operation.

## 5. Patient payments, discounts and receipts

| Permission ID | Persian display name | Exact authority |
|---|---|---|
| payment.receipts.view_patient | مشاهده رسیدهای پرونده بیمار | Read receipts for the currently selected/opened patient only. |
| payment.register.view_today | مشاهده دریافت‌های روز جاری | Read the permitted daily payment register. |
| payment.history.view_all | مشاهده تاریخچه کامل دریافت‌ها | Read the clinic-wide payment history. |
| payment.receipt.create | ثبت دریافت وجه | Create a normal cash/card receipt without discount. |
| payment.receipt.create_with_discount | ثبت دریافت همراه با تخفیف | Create a receipt with a positive discount. This is a distinct command/permission, not a hidden second grant for the normal receipt button. |
| payment.zero_receipt.create | ثبت رسید صفر تخفیف کامل | Record a full-discount zero receipt; it is not a cash/card receipt and cannot create patient credit. |
| payment.receipt.edit | ویرایش رسید پرداخت | Edit fields explicitly allowed by receipt-correction policy. |
| payment.receipt.reverse | ابطال یا برگشت رسید پرداخت | Reverse an ordinary receipt by appending a correcting ledger effect and preserving the original receipt/audit history; installment and insurer receipts use their own domain commands. |
| payment.employee_discount_deduction.change | تغییر وضعیت کسر تخفیف کارمند از حقوق | Mark whether an employee discount is deducted from salary or not; does not grant general payroll adjustment authority. |
| payment.receipt.print | چاپ رسید پرداخت | Print a receipt within the current patient/financial data scope. |

A normal receipt, discounted receipt and zero receipt are deliberately different commands. The Host must calculate balances from locked authoritative rows, not the renderer's displayed balance. Ordinary receipt reversal replaces the current delete path: it must append a correcting ledger effect rather than erase the receipt. It is not available for installment-linked or insurer receipts, which have their own domain rules.

## 6. Installment plans and installment receipts

| Permission ID | Persian display name | Exact authority |
|---|---|---|
| installment.patient.view | مشاهده اقساط پرونده بیمار | Read installment summary/plan details for the selected patient only. |
| installment.register.view_all | مشاهده فهرست کامل اقساط مطب | Read the clinic-wide installment register and due schedule. |
| installment.plan.create | ایجاد طرح اقساط | Create an installment plan, including an optional down-payment when the creation form includes it; create its linked receipt/balance projections atomically. |
| installment.plan.edit | ویرایش طرح اقساط | Edit only plan fields that remain legally/business-rule editable after payments. |
| installment.plan.void | لغو طرح اقساط | Void a plan and return only the unpaid transferred balance according to the financial ledger rules. |
| installment.payment.record | ثبت پرداخت قسط | Record a partial/full installment receipt, update the installment and patient installment balance in one transaction. |
| installment.payment.reverse | برگشت پرداخت قسط | Reverse a specific installment receipt by preserving the original receipt and appending correcting effects for installment paid amount, installment balance and audit history. |

An installment payment internally creates a linked receipt. It does not separately require payment.receipt.create.

## 7. Insurance companies, contracts, tariff versions and claims

| Permission ID | Persian display name | Exact authority |
|---|---|---|
| insurance.directory.view | مشاهده فهرست بیمه‌گران | View insurer directory and approved contract fields. |
| insurance.contract.create | تعریف بیمه‌گر و قرارداد | Add a new insurer/contract. No default insurers are pre-seeded. |
| insurance.contract.edit | ویرایش قرارداد بیمه | Edit allowed current terms while preserving the terms/version already used by historic tariffs and claims. |
| insurance.contract.activate | فعال‌سازی قرارداد بیمه | Activate an inactive contract for new operations. |
| insurance.contract.deactivate | غیرفعال‌سازی قرارداد بیمه | Deactivate a contract for new operations while preserving historical rows. |
| insurance.tariff.view | مشاهده تعرفه‌ها و نسخه‌ها | View insurer tariff catalogue/version history. |
| insurance.tariff_version.create | ایجاد نسخه تعرفه بیمه | Create a version header for an insurer, including its identifier/label and effective-date metadata; no tariff line is implicitly created. |
| insurance.tariff_line.create | افزودن ردیف به نسخه تعرفه | Add one service/code/price line to a selected draft tariff version. |
| insurance.tariff_line.edit | ویرایش ردیف نسخه تعرفه | Edit one line only while its version is still draft and it has not been used by a treatment/claim; otherwise create a new version. |
| insurance.tariff_version.activate | فعال‌سازی نسخه تعرفه | Activate one complete tariff version for new treatment selection. |
| insurance.tariff_version.deactivate | غیرفعال‌سازی نسخه تعرفه | Deactivate the entire selected tariff version for new treatment selection; do not delete or recalculate historical work. |
| insurance.claims.view | مشاهده کارتابل مطالبات بیمه | View authorized insurer claims and worklist data. |
| insurance.claim.batch.submit | ارسال گروهی مطالبات بیمه | Submit selected claims as one batch and assign the batch number. |
| insurance.claim.review | رسیدگی و تعیین نتیجه مطالبه | Set accepted/rejected amounts and decision on patient/insurer responsibility, respecting Mode D. |
| insurance.claim.close | بستن مطالبه بیمه | Close/archive a claim workflow item without erasing remaining receivable or claim history. |
| insurance.receipt.record | ثبت وصول وجه از بیمه | Record an actual received insurer amount against the correct claim/contract. |
| insurance.claim.materials.update | ثبت وضعیت مدارک مطالبه بیمه | Update pre-op/post-op/CBCT evidence flags attached to a claim. |
| insurance.receipt.reconciliation.view | مشاهده اطلاعات تطبیق وصول بیمه | View the limited claim/receipt data needed to reconcile insurer payments. |

Claim review and insurer receipt are separate commands and must be exposed as separate visible actions/commit boundaries. If the product later retains a one-button combined review-and-receive workflow, it must use a new unique permission insurance.claim.review_and_receive; the user must not be asked to collect two unrelated grants for that one button.

Contract-expiry alerts, tariff-version selection rules and expired-referral treatment blocking are business/system rules, not grants. Deactivated tariff versions remain visible in history but cannot be selected for new treatment.

## 8. Accounting and expenses

| Permission ID | Persian display name | Exact authority |
|---|---|---|
| accounting.summary.view | مشاهده خلاصه حسابداری | View the accounting module's summary totals. Does not automatically expose detailed payment/expense rows or patient profiles. |
| accounting.ledger.view | مشاهده گردش و دفتر مالی | View detailed financial transactions in the approved accounting scope. |
| accounting.data.export | خروجی اطلاعات حسابداری | Export authorized accounting rows with an explicit date/filter scope. |
| expense.register.view | مشاهده فهرست هزینه‌ها | Read expense register rows. |
| expense.create | ثبت هزینه جدید | Create an ordinary clinic expense with category, payment method and supporting audit. |

No expense-approval permission is included unless the clinic defines a distinct approval lifecycle. Payroll-generated expenses are internal effects of payroll commands and do not require expense.create.

## 9. Staff, assistants, shifts, payroll and doctor commission

| Permission ID | Persian display name | Exact authority |
|---|---|---|
| staff.directory.view | مشاهده فهرست کارکنان | View staff directory identity/profile fields permitted by the HR projection. |
| staff.profile.create | ثبت مشخصات کارمند | Create a complete staff record including its initial salary model/base compensation terms in the same transaction; doctor commission rates/schedules remain a separate command. |
| staff.profile.edit | ویرایش مشخصات کارمند | Edit ordinary staff identity/contact/role fields only; later compensation changes require staff.compensation.edit. |
| staff.profile.deactivate | غیرفعال‌سازی کارمند | Deactivate a staff record while preserving payroll/history links. |
| staff.compensation.view | مشاهده مبنای حقوق کارکنان | View staff salary model/rates and payroll calculation basis within approved HR scope; doctor commission calculation has its own read permission. |
| staff.compensation.edit | تغییر مبنای حقوق کارکنان | Change staff salary model, base rate, overtime rate and related non-commission compensation terms with effective-date history; doctor commission bucket rates/schedules are covered only by payroll.doctor_commission.settings.edit. |
| shift.roster.view | مشاهده برنامه شیفت دستیارها | View shift schedules in the approved doctor/assistant scope. |
| shift.create | ثبت شیفت دستیار | Create an assistant shift and its doctor coverage units. |
| shift.schedule.edit | ویرایش برنامه و زمان شیفت | Edit date/time/assigned doctors while enforcing overlap constraints. |
| shift.attendance.change | ثبت حضور و وضعیت شیفت | Change present/absent/leave/delay status. |
| payroll.employee.view | مشاهده محاسبات و سوابق حقوق کارکنان | View payroll calculation/history, not automatically the whole HR file. |
| payroll.adjustment.create | ثبت اضافه‌کار، پاداش یا جریمه | Add an append-only payroll adjustment. |
| payroll.deduction.decision | تأیید یا لغو کسر از حقوق | Decide whether a deduction adjustment is applied to payroll. |
| payroll.employee_payment.record | ثبت پرداخت حقوق کارمند | Record employee salary payment, its allocations and matching expense atomically. |
| payroll.doctor_commission.view | مشاهده محاسبات کارانه پزشک | View doctor commission calculation/history in the permitted doctor scope. |
| payroll.doctor_commission.settings.edit | تنظیم نرخ و برنامه تسویه کارانه پزشک | Edit commission bucket rates, effective-date history, insurance basis and payout schedules. |
| payroll.doctor_commission_payment.record | ثبت پرداخت کارانه پزشک | Record doctor commission payment allocations and its matching expense atomically. |

A separate shift-delete or shift-approve permission is not included because no real distinct command/lifecycle was found in the current app. Add only after a concrete history-preserving workflow is approved.

## 10. Inventory

| Permission ID | Persian display name | Exact authority |
|---|---|---|
| inventory.catalog.view | مشاهده فهرست موجودی انبار | View inventory catalogue and item details. |
| inventory.item.create | تعریف قلم جدید انبار | Create an inventory item. Opening-stock handling is defined by the inventory command contract. |
| inventory.item.edit | ویرایش مشخصات قلم انبار | Edit name/category/unit/alert threshold; not stock quantity. |
| inventory.item.deactivate | غیرفعال‌سازی قلم انبار | Deactivate an item while preserving stock history. |
| inventory.movement.view | مشاهده گردش ورود و خروج کالا | View stock-movement history. |
| inventory.stock.movement.record | ثبت گردش ورود یا خروج کالا | Record one inbound or outbound movement; direction is a validated command field selected in the same movement form. |
| inventory.catalog.export | خروجی فهرست اقلام انبار | Export catalogue rows. |
| inventory.movement.export | خروجی گردش انبار | Export movement history. |

A stock movement is one user command with a direction field (inbound/outbound), matching the current single movement form and submit action. It atomically updates the quantity projection, writes the immutable movement and audit entry. No second permission is required for the selected direction. Creating an item with an initial quantity, where the form supports it, must create an opening movement inside the same item-creation transaction and under inventory.item.create; it must not silently mutate stock without a movement history row.

## 11. Reports, documents, print and export

### Dashboard widget read permissions

| Permission ID | Persian display name | Exact authority |
|---|---|---|
| dashboard.appointment_counts.view | مشاهده تعداد نوبت‌های داشبورد | Read daily appointment counts only; not the full appointment list. |
| dashboard.treatment_counts.view | مشاهده تعداد درمان‌های داشبورد | Read approved treatment counts with hidden/Mode D confidentiality filters. |
| dashboard.inventory_summary.view | مشاهده خلاصه موجودی داشبورد | Read aggregate stock/low-stock status only; not movement history. |
| dashboard.financial_summary.view | مشاهده خلاصه مالی داشبورد | Read authorized financial aggregate cards; not detailed transactions. |
| dashboard.patient_debt_summary.view | مشاهده خلاصه بدهی بیماران در داشبورد | Read aggregate debt value only; not patient-level debtor rows. |
| dashboard.backup_status.view | مشاهده وضعیت پشتیبان‌گیری | Read backup health/last success metadata; not create/restore a backup. |

### Report read permissions

| Permission ID | Persian display name | Exact authority |
|---|---|---|
| report.appointments.view | مشاهده گزارش نوبت‌ها | View appointment report rows in an explicit date/doctor scope. |
| report.expenses.view | مشاهده گزارش هزینه‌ها | View expense report/summary data. |
| report.insurance_receipts.view | مشاهده گزارش وصول بیمه | View insurer receipt reports. |
| report.debtors.view | مشاهده گزارش بدهکاران | View debtor report and permitted patient identity fields. |
| report.doctor_performance.view | مشاهده گزارش عملکرد پزشکان | View doctor performance/commission summary. |
| report.period_financials.view | مشاهده گزارش مالی دوره‌ای | View the date-range financial report. |

| Permission ID | Persian display name | Exact authority |
|---|---|---|
| report.appointments.export | خروجی گزارش نوبت‌ها | Export appointment report rows within the command's own date/doctor scope; does not require report.appointments.view. |
| report.expenses.export | خروجی گزارش هزینه‌ها | Export expense report rows within the command's own date/category scope; does not require report.expenses.view. |
| report.insurance_receipts.export | خروجی گزارش وصول بیمه | Export insurer receipt report rows within the command's own insurer/date scope; does not require report.insurance_receipts.view. |
| report.debtors.export | خروجی گزارش بدهکاران | Export debtor rows and only the patient identity/balance fields defined for this export; does not require report.debtors.view. |
| report.doctor_performance.export | خروجی گزارش عملکرد پزشکان | Export doctor performance/commission rows within the command's own doctor/period scope; does not require report.doctor_performance.view. |
| report.period_financials.export | خروجی گزارش مالی دوره‌ای | Export date-range financial rows/aggregates within the command's own accounting scope; does not require report.period_financials.view. |
| report.appointments.print | چاپ گزارش نوبت‌ها | Generate/print appointment report payload within its own date/doctor scope; does not require report.appointments.view. |
| report.expenses.print | چاپ گزارش هزینه‌ها | Generate/print expense report payload within its own date/category scope; does not require report.expenses.view. |
| report.insurance_receipts.print | چاپ گزارش وصول بیمه | Generate/print insurer receipt report payload within its own insurer/date scope; does not require report.insurance_receipts.view. |
| report.debtors.print | چاپ گزارش بدهکاران | Generate/print debtor report payload within its own identity/balance scope; does not require report.debtors.view. |
| report.doctor_performance.print | چاپ گزارش عملکرد پزشکان | Generate/print doctor performance payload within its own doctor/period scope; does not require report.doctor_performance.view. |
| report.period_financials.print | چاپ گزارش مالی دوره‌ای | Generate/print date-range financial payload within its own accounting scope; does not require report.period_financials.view. |

### Document operations

| Permission ID | Persian display name | Exact authority |
|---|---|---|
| document.patient_treatment.preview | پیش‌نمایش برگه پرونده و درمان بیمار | Preview an authorized patient/treatment document payload. |
| document.insurance_claim.preview | پیش‌نمایش اسناد مطالبه بیمه | Preview authorized insurance claim/submission documents. |
| document.appointment.preview | پیش‌نمایش کارت یا فهرست نوبت | Preview authorized appointment documents. |
| document.referral.preview | پیش‌نمایش معرفی‌نامه | Preview an authorized referral letter. |
| document.installment.preview | پیش‌نمایش طرح اقساط | Preview an authorized installment plan. |
| document.payroll.preview | پیش‌نمایش اسناد حقوق و کارانه | Preview authorized payroll/commission documents. |
| document.expense.preview | پیش‌نمایش سند هزینه | Preview an authorized expense document. |
| document.patient_treatment.print | چاپ برگه پرونده و درمان بیمار | Generate/print authorized patient/treatment document. |
| document.insurance_claim.print | چاپ اسناد مطالبه بیمه | Generate/print authorized insurance claim/submission documents. |
| document.appointment.print | چاپ کارت یا فهرست نوبت | Generate/print authorized appointment documents. |
| document.referral.print | چاپ معرفی‌نامه | Generate/print an authorized referral letter. |
| document.installment.print | چاپ طرح اقساط | Generate/print an authorized installment plan. |
| document.payroll.print | چاپ اسناد حقوق و کارانه | Generate/print authorized payroll/commission documents. |
| document.expense.print | چاپ سند هزینه | Generate/print an authorized expense document. |

Each preview/print permission grants only its own typed document payload and exact resource scope; it does not require a second underlying page/list-view grant and does not provide general browsing access. Host prepares only the authorized document payload; the desktop print subsystem cannot bypass it.

## 12. User accounts, audit and clinic configuration

| Permission ID | Persian display name | Exact authority |
|---|---|---|
| user.directory.view | مشاهده فهرست کاربران | Manager-only: view the redacted user account directory. |
| user.account.create | ایجاد حساب کاربری | Manager-only: create a normal user linked to an active staff record; cannot create a Manager account. |
| user.account.status.change | فعال یا غیرفعال‌سازی حساب کاربری | Manager-only: activate/deactivate an ordinary user account while preserving minimum-one-Manager invariant. |
| user.permissions.view | مشاهده مجوزهای یک کاربر | Inspect the exact effective permission list for an account; fixed Manager-only authority, not an ordinary assignable permission. |
| user.permissions.edit | تنظیم مجوزهای یک کاربر | Add/remove assignable permissions on a target account; fixed Manager-only authority, not an ordinary assignable permission. |
| user.role.label.change | تغییر عنوان نقش کاربر | Change the target account's role label without changing any of its effective permission grants; fixed Manager-only authority. |
| user.role_preset.apply | اعمال الگوی نقش برای کاربر | Explicitly apply a role preset to an existing account after showing the exact before/after grant diff; fixed Manager-only authority. |
| user.password.reset | بازنشانی رمز کاربر دیگر | Manager-only: reset another ordinary account's password and revoke its sessions. |
| user.password.change_own | تغییر رمز حساب خود | Change own password after current-password verification. |
| audit.events.view | مشاهده سوابق فعالیت | Read audit event history. |
| audit.events.export | خروجی سوابق فعالیت | Export audit log with filter/range and audit of the export itself. |
| clinic.identity.edit | ویرایش اطلاعات و نشان مطب | Edit clinic identity, name, logo and contact details. |
| clinic.options.add | افزودن گزینه اطلاعات پایه | Add a configurable dropdown option. |
| clinic.options.edit | ویرایش گزینه اطلاعات پایه | Rename/reactivate/deactivate a configurable option. |
| clinic.feature_lock.view | مشاهده وضعیت قفل قابلیت‌ها | View which features are currently locked/unlocked. |
| clinic.feature_lock.change | قفل یا بازکردن قابلیت نرم‌افزار | Toggle eligible feature lock with mandatory reason and audit. Assignable per D-016; technical-administrator is only the default preset. |
| clinic.base_data.export | خروجی اطلاعات پایه | Export insurer/tariff/configuration reference data. |
| clinic.base_data.merge_import | ادغام اطلاعات پایه واردشده | Merge a reference-data package without replacing unrelated existing rows. |
| clinic.base_data.replace_import | جایگزینی اطلاعات پایه | Replace the selected reference-data set. High-impact operation; prevalidate and provide rollback/backup. |

## 13. Backup, transfer and recovery commands

| Permission ID / security flow | Persian display name | Exact authority |
|---|---|---|
| backup.manual.create | تهیه نسخه پشتیبان رمزنگاری‌شده | Create a portable encrypted backup; does not itself grant restore, recovery or database-unlock rights. |
| backup.restore | بازیابی و جایگزینی اطلاعات مطب | Restore an entire clinic backup after manager/device/password/recovery validations. |
| clinic.transfer.export | خروجی انتقال مطب | Create a clinic transfer package under clinic identity/recovery rules. |
| clinic.transfer.import | ورود بسته انتقال مطب | Import a transfer package after clinic-ID/recovery/manager validations. |
| clinic.recovery.rotate | تغییر مرحله‌ای کد بازیابی مطب | Begin/confirm recovery-code rotation; requires current recovery proof and staged export verification. |
| Manager password recovery | بازیابی رمز مدیر | Separate verified recovery workflow, not an ordinary checkbox permission. |
| Temporary support recovery | بازیابی اضطراری با پشتیبانی | Single-use, challenge-bound, clinic/device/revision-bound and time-limited; never a permanent support login. |

Automatic daily backup, retention cleanup, scheduled retry and daily workday rollover are system tasks and must not require a normal staff permission.

## 14. Workday operations

| Permission ID | Persian display name | Exact authority |
|---|---|---|
| workday.close | بستن روز کاری | Close the current Jalali workday and generate the authoritative financial/activity snapshot. The internal summary read is part of this command; it does not require a separate general accounting-view grant. |
| workday.reopen | بازگشایی روز کاری | Reopen a closed workday with a mandatory reason and preserve the former closure snapshot/audit trail. |

### Read, export and print independence

The `*.export`, `*.preview`, and `*.print` permissions are independent commands. The Host must not require the matching `*.view` permission, a generic page-entry permission, or a second generic print/export permission for the same user action. Their command contracts define the exact data projection, target record/report type, and scope. They do not unlock the corresponding browse/list query.

The audit log has one read capability (`audit.events.view`) and one export capability (`audit.events.export`). A second `report.audit_activity.view` permission is intentionally omitted unless a distinct report query with distinct semantics is verified in the source and approved.

### Source-call-site reconciliation in v0.3

The audited inventory UI uses one stock-movement form with a direction selector and one submit action, so inbound and outbound are represented by one permission: inventory.stock.movement.record. The insurer tariff editor has separate add-line and edit-line operations, so those receive separate permissions; tariff-version header metadata is supplied when a version is created and there is no speculative edit-draft command. Creating a staff record includes its initial compensation terms in one staff.profile.create transaction; subsequent compensation changes remain a separate staff.compensation.edit command. Creating a login account remains a separate Manager-only operation.

## 15. Permission editor requirements

The Manager's permission editor should:
- show each permission once, with a unique Persian title, ID (advanced details), and a plain-language description;
- group permissions into modules only for navigation;
- never use parent/child inheritance or automatic grant expansion;
- support search by Persian name and ID;
- support explicit grant-all/revoke-all within a module as a bulk action with a before/after summary;
- show which account is being edited and the current effective list;
- show exact changes before save;
- record who added/removed each permission and when;
- display special non-overridable rules (for example, Mode D invisibility to reception) separately from assignable permissions;
- allow Manager to customize the account regardless of role label;
- require a confirmation preview when applying a role preset to an existing customized account;
- refresh connected sessions' capabilities after the save; the Host remains authoritative.

## 16. Host command contract (required for every permission ID)

For every permission above, the implementation specification must define:
1. command/query ID and Persian title;
2. exactly one permission ID (or explicitly mark it as an independent security-factor flow/system task);
3. data/resource scope and returned fields for read operations;
4. Host handler and trusted actor derivation;
5. business validation and concurrency constraints;
6. complete rows/ledger/projections/audit touched by the command;
7. idempotency strategy for retryable mutations;
8. transaction commit/rollback boundary;
9. typed result: success, permission denied, validation error, business conflict, out-of-scope/not-found, host/session unavailable or database failure;
10. exact positive/negative/scope/rollback/concurrency/retry tests.

This catalogue is not approved for implementation until the owner has reviewed the names and any remaining open business workflows. No source-code permission migration is authorized by this document alone.

## Explicit exclusions

- No patient national-ID permission.
- No treatment archive/reversal or ordinary-expense reversal permission until the safe correction workflow is specified and owner-approved.
- No separate audit-activity report read permission unless it is proven to be a distinct query from audit.events.view.
- No generic report.data.export or report.print permission; export and print are scoped by report type.
- No generic manage_everything, manage_staff, manage_inventory, manage_tariffs or manage_accounting grants that silently unlock unrelated operations.
- No page-access grants that silently authorize CRUD.
- No permission for internal audit insertion, balance projection, linked receipt/claim child, or matching payroll expense rows.
- No physical deletion of historical clinical/financial/insurance/stock records.
- No default insurers, contracts, tariffs or sample data.
- No changes to production code, user accounts, grants, installer or clinic database.
