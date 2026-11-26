# 17 — Draft Business Command Inventory and Permission Naming Model

## Status

Draft taxonomy for owner review after source audit. This is not the final permission catalogue and does not assign permissions to roles. It does not change application code, grants, accounts, or clinic data.

Source basis: source branch feature/treatment-picker-per-user-permissions-currentbase-20261125, commit 6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50, plus analysis reports 02–16 and owner decisions D-001–D-015.

## 1. Proposed catalogue rules

1. Stable IDs use a domain.action pattern, for example patient.profile.edit. The visible Persian label describes the verb and target, not merely the page.
2. No permission is inherited automatically from a parent checkbox. The UI may group commands by module, but grouping does not grant anything.
3. Separate read/query permissions from commands that change business state.
4. Separate materially different operations: create, edit clinical data, edit financial data, cancel, archive, reverse, approve, submit, receive, export, and print.
5. Do not create a permission for every SQL write. A command may write multiple related tables under one contract.
6. Every user-visible command has one unique permission ID. If an optional input creates a materially different authority level, define a distinct named command (for example, treatment.create_with_discount) rather than adding an invisible second permission to treatment.create.
7. Separate independent actions into separate commands. If the business requires one indivisible composite action, give that composite command its own unique permission ID. Internal ledger, balance, expense, claim-child and audit writes never require separate grants.
8. Scope (selected patient, today, assigned doctor, clinic-wide, own payroll, etc.) is not an implicit side effect of an action grant. It is a separately declared resource-scope rule.
9. Page/menu visibility is derived from available commands and queries. There should not be separate access-to-page permissions that can contradict a command permission.
10. Manager remains the clinic owner/superuser role under the existing owner requirement; manager authority is a fixed role policy, not a checkbox every other user can receive.
11. System maintenance work (scheduled backups, day rollover, internal audit creation) is not granted as an ordinary staff permission.
12. No patient-national-ID permission exists. Patient NID follows ordinary patient-profile read/edit. Format and uniqueness are validation rules only.

## 2. Draft command inventory

Names below are draft IDs plus the intended Persian meaning. Final wording, boundaries, and roles are pending owner review.

### A. Patient profile and clinical record

| Draft permission ID | Intended Persian meaning |
|---|---|
| patient.directory.view | مشاهده فهرست و جستجوی پرونده‌های بیمار |
| patient.profile.view | مشاهده اطلاعات کامل پرونده بیمار |
| patient.profile.create | ایجاد پرونده بیمار |
| patient.profile.edit | ویرایش اطلاعات اصلی پرونده بیمار؛ شامل کد ملی |
| patient.profile.archive | بایگانی پرونده بیمار بدون حذف سوابق |
| patient.medical_history.view | مشاهده سوابق پزشکی و حساسیت‌های بیمار |
| patient.medical_history.edit | ویرایش سوابق پزشکی و حساسیت‌های بیمار |
| patient.dental_chart.view | مشاهده چارت دندان بیمار |
| patient.dental_chart.edit | ویرایش چارت دندان بیمار |
| patient.referral.view | مشاهده معرفی‌نامه‌های بیمه بیمار |
| patient.referral.create | ثبت معرفی‌نامه بیمه برای بیمار |
| patient.referral.edit | ویرایش اطلاعات قابل‌ویرایش معرفی‌نامه |
| patient.referral.archive | بایگانی معرفی‌نامه با حفظ تاریخچه و پیوندها |
| patient.referral.print | چاپ معرفی‌نامه بیمه |
| patient.referral_materials.update | ثبت/به‌روزرسانی وضعیت مدارک تصویری معرفی‌نامه |
| patient.appointment_history.view | مشاهده تاریخچه نوبت‌های یک بیمار |
| patient.treatment_history.view | مشاهده تاریخچه درمان یک بیمار |
| patient.payment_history.view | مشاهده رسیدهای پرداخت یک بیمار |
| patient.balance.view | مشاهده مانده بدهی/اعتبار بیمار |
| patient.installment_summary.view | مشاهده خلاصه اقساط همان بیمار |

No patient.national_id.view or patient.national_id.edit permission is proposed.

### B. Appointment and schedule operations

| Draft permission ID | Intended Persian meaning |
|---|---|
| appointment.schedule.view | مشاهده برنامه نوبت‌ها در دامنه مجاز کاربر |
| appointment.create | ثبت نوبت جدید |
| appointment.edit | ویرایش مشخصات نوبت |
| appointment.cancel | لغو نوبت با ثبت دلیل |
| appointment.archive | خارج‌کردن نوبت از فهرست فعال با حفظ سابقه |
| appointment.patient_link | پیوند نوبت موقت/مراجع به پرونده بیمار موجود |
| appointment.print | چاپ نوبت یا کارت نوبت |

A separate appointment.approve permission is not proposed yet. The inspected current code has a registry entry but no distinct owner-confirmed approval workflow/command. Add it only if the actual business process requires a separate approval state.

### C. Treatment and clinical service operations

| Draft permission ID | Intended Persian meaning |
|---|---|
| treatment.history.view | مشاهده تاریخچه درمان در دامنه مجاز |
| treatment.create | ثبت درمان انجام‌شده بدون تخفیف |
| treatment.create_with_discount | ثبت درمان همراه با تخفیف مجاز |
| treatment.clinical.edit | ویرایش اطلاعات بالینی درمان ثبت‌شده |
| treatment.financial.edit | اصلاح مبلغ/تخفیف/اطلاعات مالی درمان در محدوده مجاز |
| treatment.archive_or_void | ابطال/اصلاح درمان با حفظ اثر ممیزی و تاریخچه |
| treatment.hidden_flag.manage | تنظیم وضعیت مخفی‌بودن درمان برای پذیرش |
| treatment.insurance_only.view | مشاهده درمان‌های مخصوص مطالبه بیمه |
| treatment.insurance_only.create | ثبت درمان فقط برای مطالبه بیمه |
| treatment.insurance_only.edit | ویرایش ویژگی‌های مجاز درمان فقط بیمه‌ای |
| treatment.print | چاپ برگه درمان/سوابق درمان |
| treatment.dental_chart.select | استفاده از چارت دندان در فرم ثبت درمان، only if it represents a genuine separate workflow rather than ordinary chart edit |

Mode D visibility must follow the confirmed business rule: visible in clinical history to doctors and managers; invisible to reception across every query, count, report, export, print, and API path. This is a data-visibility rule in addition to the action catalogue.

### D. Patient receipts, discounts, and installments

| Draft permission ID | Intended Persian meaning |
|---|---|
| payment.patient_receipts.view | مشاهده رسیدهای پرونده بیمار |
| payment.daily_register.view | مشاهده فهرست دریافت‌های روز جاری |
| payment.clinic_history.view | مشاهده تاریخچه کامل دریافت‌های مطب |
| payment.receipt.create | ثبت دریافت وجه و صدور رسید بدون تخفیف |
| payment.receipt.create_with_discount | ثبت دریافت وجه همراه با تخفیف مجاز |
| payment.receipt.edit | ویرایش فیلدهای مجاز رسید |
| payment.receipt.reverse | ابطال/برگشت رسید با ثبت سند اصلاحی و حفظ سابقه |
| payment.discount.apply | اعمال تخفیف روی رسید/خدمت |
| payment.zero_receipt.create | ثبت رسید صفر مخصوص تخفیف کامل، بدون ثبت دریافت وجه |
| payment.receipt.print | چاپ رسید پرداخت |
| installment.patient_summary.view | مشاهده اقساط پرونده انتخاب‌شده |
| installment.clinic_register.view | مشاهده فهرست کامل اقساط مطب |
| installment.plan.create | ایجاد طرح اقساط |
| installment.plan.edit | اصلاح مشخصات قابل‌ویرایش طرح اقساط |
| installment.plan.void | لغو طرح و بازگرداندن مانده پرداخت‌نشده طبق قواعد مالی |
| installment.payment.record | ثبت پرداخت قسط؛ همراه با رسید و تغییر مانده همان قسط |
| installment.receipt.reverse | برگشت رسید قسط و اصلاح دقیق همان قسط |
| installment.plan.print | چاپ طرح و برنامه اقساط |

A plan plus down-payment may be one composite command. The down-payment receipt, plan, patient balance transfer, installment balance and audit must commit together. A partial installment receipt must be treated as one command, not a generic payment plus a separate plan mutation.

### E. Insurance, contracts, tariffs, and claims

| Draft permission ID | Intended Persian meaning |
|---|---|
| insurance.directory.view | مشاهده فهرست بیمه‌گران و اطلاعات مجاز قرارداد |
| insurance.contract.create | تعریف بیمه‌گر/قرارداد جدید |
| insurance.contract.edit | ویرایش اطلاعات جاری قرارداد بدون بازنویسی تاریخچه نسخه‌های قبلی |
| insurance.contract.deactivate | غیرفعال‌کردن قرارداد برای عملیات جدید |
| insurance.tariff_catalog.view | مشاهده کاتالوگ و نسخه‌های تعرفه |
| insurance.tariff_version.create | ایجاد نسخه جدید تعرفه |
| insurance.tariff_version.edit_draft | ویرایش نسخه تعرفه تا قبل از فعال/استفاده‌شدن، طبق قواعد نهایی |
| insurance.tariff_version.deactivate | غیرفعال‌کردن کامل یک نسخه تعرفه برای ثبت درمان‌های جدید |
| insurance.claims.view | مشاهده کارتابل و سوابق مطالبه بیمه |
| insurance.claims.submit_batch | ارسال گروهی مطالبات با شماره دسته |
| insurance.claims.review | ثبت مبلغ پذیرفته/ردشده و تصمیم درباره کسورات |
| insurance.claims.close | بستن پرونده مطالبه و خارج‌کردن از کارتابل، با حفظ مانده و سابقه |
| insurance.receipt.record | ثبت وصول واقعی وجه از بیمه |
| insurance.claim_materials.update | به‌روزرسانی وضعیت تصاویر/مدارک مطالبه |
| insurance.receipts.reconcile.view | مشاهده داده‌های لازم برای تطبیق وصول بیمه |

Prefer two explicit commands: insurance.claims.review and insurance.receipt.record. If the owner deliberately requires one indivisible review-and-receive action, define insurance.claims.review_and_receive as its own composite command with one permission ID. Do not require two unrelated grants for one button.

Contract end-date alerts and referral-letter expiry rules are domain/system behaviors, not user permissions. Expired referral treatment is blocked by business validation, not authorization denial.

### F. Accounting and expenses

| Draft permission ID | Intended Persian meaning |
|---|---|
| accounting.summary.view | مشاهده خلاصه و داشبورد حسابداری |
| accounting.ledger.view | مشاهده دفتر مالی/گردش حساب در دامنه مجاز |
| accounting.export | خروجی داده‌های حسابداری با فیلتر و محدوده مشخص |
| expense.register.view | مشاهده فهرست هزینه‌ها |
| expense.create | ثبت هزینه جدید |
| expense.edit | ویرایش هزینه در محدوده مجاز، if editing is approved |
| expense.reverse | ابطال/اصلاح هزینه با حفظ سابقه، if physical deletion is not acceptable |
| expense.approve | تأیید هزینه، only if the clinic wants a separate approval lifecycle |
| expense.print | چاپ سند هزینه |

### G. Staff, shifts, salary, and doctor commissions

| Draft permission ID | Intended Persian meaning |
|---|---|
| staff.directory.view | مشاهده فهرست کارکنان در دامنه مجاز |
| staff.profile.create | ثبت مشخصات کارمند |
| staff.profile.edit | ویرایش مشخصات عادی کارمند |
| staff.profile.deactivate | غیرفعال‌کردن کارمند با حفظ سوابق |
| staff.compensation.view | مشاهده قرارداد مالی/مبنای حقوق و کارانه |
| staff.compensation.edit | تغییر نرخ، مدل حقوق، اطلاعات بانکی و مبنای کارانه با تاریخ اثر |
| shift.roster.view | مشاهده برنامه شیفت‌ها |
| shift.create | ثبت شیفت دستیار |
| shift.schedule.edit | تغییر تاریخ/ساعت/پزشکان شیفت |
| shift.attendance.record | ثبت حضور، غیبت، تأخیر یا مرخصی |
| shift.archive | حذف منطقی/ابطال شیفت با حفظ تاریخچه, if approved |
| payroll.employee.view | مشاهده محاسبات و سابقه حقوق کارمند |
| payroll.adjustment.create | ثبت اضافه‌کار، پاداش، جریمه یا تعدیل حقوق |
| payroll.deduction.approve | تصمیم درباره اعمال کسورات از حقوق |
| payroll.employee_payment.record | ثبت پرداخت حقوق کارکنان |
| payroll.doctor_commission.view | مشاهده محاسبات و تاریخچه کارانه پزشک |
| payroll.doctor_commission.settings.edit | تغییر نرخ‌ها، تاریخچه نرخ و برنامه تسویه کارانه |
| payroll.doctor_commission_payment.record | ثبت پرداخت کارانه پزشک |
| payroll.document.print | چاپ فیش/گزارش حقوق و کارانه |

A payroll payment command internally creates a matching expense/ledger row. That matching row is not another user command and must not demand an unrelated expense-create grant. Doctor commission rates and schedules are business configuration, not the same permission as recording a payment.

### H. Inventory

| Draft permission ID | Intended Persian meaning |
|---|---|
| inventory.catalog.view | مشاهده فهرست اقلام انبار |
| inventory.item.create | تعریف قلم جدید انبار |
| inventory.item.edit | ویرایش نام، واحد، گروه و حد هشدار |
| inventory.item.deactivate | غیرفعال‌کردن قلم با حفظ گردش قبلی |
| inventory.movement.view | مشاهده گردش ورود و خروج |
| inventory.stock.inbound | ثبت ورود کالا |
| inventory.stock.outbound | ثبت خروج کالا |
| inventory.stock.adjustment.reverse | اصلاح اشتباه موجودی از طریق سند معکوس/اصلاحی |
| inventory.catalog.export | خروجی فهرست اقلام |
| inventory.movement.export | خروجی گردش موجودی |

Create-item with opening stock should either be a composite command that inserts an opening movement or create a zero-balance item followed by a separately authorized stock-in command. This choice remains open.

### I. Reports, documents, printing, and exports

Report and document access should not be derived from action permissions. Use explicit query/operation groups such as:
- report.daily.view;
- report.range.view;
- report.debtors.view;
- report.doctor_performance.view;
- report.insurance.view;
- report.payments.view;
- report.expenses.view;
- report.payroll.view;
- report.export;
- report.print;
- document.template.preview;
- document.patient_treatment.print;
- document.insurance_claim.print;
- document.appointment.print;
- document.referral.print.

The exact report list must be reconciled with the current ReportsPage and the owner's desired sale scope. Each report defines its source-data scope; export and print are explicit commands. Do not require a generic print grant plus a second template print grant for the same action unless a clearly explained bundle is deliberately retained.

### J. User, device, settings, audit, and recovery administration

| Draft permission ID | Intended Persian meaning |
|---|---|
| user.directory.view | مشاهده فهرست کاربران |
| user.account.create | ایجاد حساب کاربری |
| user.account.edit | ویرایش اطلاعات مجاز حساب |
| user.account.deactivate | غیرفعال‌سازی حساب |
| user.permissions.assign | تنظیم مجوزهای کاربر |
| user.password.reset | بازنشانی رمز کاربر دیگر توسط مدیر |
| user.password.change_own | تغییر رمز حساب خود |
| audit.events.view | مشاهده سوابق فعالیت |
| audit.events.export | خروجی سوابق فعالیت |
| clinic.identity.edit | ویرایش نام، نشان و اطلاعات هویتی مطب |
| clinic.dropdown_options.manage | مدیریت گزینه‌های قابل‌تنظیم |
| clinic.feature_lock.manage | قفل/بازکردن قابلیت‌های نرم‌افزار با ثبت دلیل؛ فقط مسئول فنی طبق تصمیم قبلی |
| backup.manual.export | تهیه نسخه پشتیبان رمزنگاری‌شده قابل انتقال |
| backup.restore | جایگزینی کامل داده مطب از نسخه پشتیبان |
| clinic.transfer.export | خروجی انتقال کلینیک |
| clinic.transfer.import | ورود بسته انتقال با احراز هویت/کد بازیابی |
| clinic.recovery.rotate | گردش مرحله‌ای کد بازیابی مطب |

Some system/recovery commands should remain protected by additional owner authentication, device trust, recovery code, license, and confirmation—not by a normal checkbox alone. Automatic scheduled backup and automatic daily rollover are system tasks, not user permissions.

## 3. Important exclusions from the final assignable catalogue unless the owner explicitly approves them

- Generic manage_everything, manage_staff, manage_inventory, manage_tariffs, or manage_accounting permissions that silently unlock several unrelated operations.
- Patient-specific national-ID view/edit permissions.
- Generic page-entry permissions such as access_patients_page when actual commands/queries already define capability.
- Separate permissions for internal audit writes, patient-balance projection writes, receipt rows created inside an installment command, or expense rows created inside payroll payments.
- Appointment approval, shift approval/deletion, expense approval/edit, treatment reversal, or other operations that do not yet have an agreed real workflow and safe history behavior.
- Unavailable/legacy IDs simply carried over because they exist in the current registry.

## 4. Not yet finalized

This draft deliberately does not decide:
- which staff roles receive each command;
- whether read scopes are per clinic, per doctor, per assigned patients, current patient, or date range;
- whether permissions can be customized per user beyond role presets;
- whether sensitive read operations are individually audited;
- whether a few explicit permission bundles should be offered as manager-friendly presets;
- exact reversal/approval workflows for financial and clinical history.

These need to be reconciled with the owner's workflow before the final catalogue and role matrix are prepared. The examples above are still draft names, not approved permission IDs.
