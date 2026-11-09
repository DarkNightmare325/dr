/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  ClinicIdentity,
  Patient,
  Appointment,
  TreatmentRecord,
  PaymentRecord,
  InstallmentPlan,
  InsuranceCompany,
  TariffItem,
  InsuranceClaim,
  ExpenseRecord,
  Staff,
  StaffShift,
  InventoryItem,
  InventoryTransaction,
  ConfigurableOption,
  FeatureFlag,
  AuditLog,
  WorkDay,
} from '../types';

export const INITIAL_CLINIC_IDENTITY: ClinicIdentity = {
  name: 'مطب دکتر سعادت',
  subtitle: 'مدیریت هوشمند مطب دندان‌پزشکی',
  // Real clinic contact and license details must be entered during first-time setup.
  phone: '',
  address: '',
  licenseNumber: '',
  // Do not claim that automatic backups are enabled before a verified scheduler exists.
  backupAuto: false,
  backupTime: '۲۳:۳۰',
  lastBackupJalali: '',
  workingYear: '۱۴۰۵',
};

export const INITIAL_PATIENTS: Patient[] = [

];

export const INITIAL_APPOINTMENTS: Appointment[] = [

];

export const INITIAL_TREATMENTS: TreatmentRecord[] = [

];

export const INITIAL_PAYMENTS: PaymentRecord[] = [

];

export const INITIAL_INSTALLMENT_PLANS: InstallmentPlan[] = [

];

export const INITIAL_EXPENSES: ExpenseRecord[] = [

];

export const INITIAL_STAFF: Staff[] = [

];

export const INITIAL_SHIFTS: StaffShift[] = [

];

export const INITIAL_INVENTORY: InventoryItem[] = [

];

export const INITIAL_INVENTORY_TRANSACTIONS: InventoryTransaction[] = [

];

export const INITIAL_INSURERS: InsuranceCompany[] = [

];

export const INITIAL_TARIFFS: TariffItem[] = [

];

export const INITIAL_INSURANCE_CLAIMS: InsuranceClaim[] = [

];

// Configurable Dropdown lists (Section 13.1, 13.2 & 14.11)
export const INITIAL_CONFIGURABLE_OPTIONS: ConfigurableOption[] = [
  // Education
  { id: 'opt_edu_1', categoryKey: 'education', label: 'زیر دیپلم', sortOrder: 1, isActive: true },
  { id: 'opt_edu_2', categoryKey: 'education', label: 'دیپلم', sortOrder: 2, isActive: true },
  { id: 'opt_edu_3', categoryKey: 'education', label: 'کاردانی', sortOrder: 3, isActive: true },
  { id: 'opt_edu_4', categoryKey: 'education', label: 'کارشناسی', sortOrder: 4, isActive: true },
  { id: 'opt_edu_5', categoryKey: 'education', label: 'کارشناسی ارشد', sortOrder: 5, isActive: true },
  { id: 'opt_edu_6', categoryKey: 'education', label: 'دکتری و بالاتر', sortOrder: 6, isActive: true },

  // Marital Status
  { id: 'opt_mar_1', categoryKey: 'maritalStatus', label: 'مجرد', sortOrder: 1, isActive: true },
  { id: 'opt_mar_2', categoryKey: 'maritalStatus', label: 'متأهل', sortOrder: 2, isActive: true },

  // Jobs
  { id: 'opt_job_1', categoryKey: 'job', label: 'کارمند دولتی', sortOrder: 1, isActive: true },
  { id: 'opt_job_2', categoryKey: 'job', label: 'کارمند بخش خصوصی', sortOrder: 2, isActive: true },
  { id: 'opt_job_3', categoryKey: 'job', label: 'آزاد / بازاری', sortOrder: 3, isActive: true },
  { id: 'opt_job_4', categoryKey: 'job', label: 'مهندس', sortOrder: 4, isActive: true },
  { id: 'opt_job_5', categoryKey: 'job', label: 'پزشک / کادر درمان', sortOrder: 5, isActive: true },
  { id: 'opt_job_6', categoryKey: 'job', label: 'خانه‌دار', sortOrder: 6, isActive: true },
  { id: 'opt_job_7', categoryKey: 'job', label: 'دانشجو / دانش‌آموز', sortOrder: 7, isActive: true },
  { id: 'opt_job_8', categoryKey: 'job', label: 'بازنشسته', sortOrder: 8, isActive: true },

  // Acquaintance
  { id: 'opt_acq_1', categoryKey: 'acquaintance', label: 'معرفی بیماران و دوستان', sortOrder: 1, isActive: true },
  { id: 'opt_acq_2', categoryKey: 'acquaintance', label: 'اینستاگرام و فضای مجازی', sortOrder: 2, isActive: true },
  { id: 'opt_acq_3', categoryKey: 'acquaintance', label: 'تابلو و موقعیت مکانی مطب', sortOrder: 3, isActive: true },
  { id: 'opt_acq_4', categoryKey: 'acquaintance', label: 'ارجاع پزشک همکار', sortOrder: 4, isActive: true },
  { id: 'opt_acq_5', categoryKey: 'acquaintance', label: 'طرف قرارداد بیمه', sortOrder: 5, isActive: true },

  // Appointment Status
  { id: 'opt_st_1', categoryKey: 'appointmentStatus', label: 'ثبت شده', sortOrder: 1, isActive: true },
  { id: 'opt_st_2', categoryKey: 'appointmentStatus', label: 'در انتظار نوبت', sortOrder: 2, isActive: true },
  { id: 'opt_st_3', categoryKey: 'appointmentStatus', label: 'در حال مراجعه (روی یونیت)', sortOrder: 3, isActive: true },
  { id: 'opt_st_4', categoryKey: 'appointmentStatus', label: 'انجام شد', sortOrder: 4, isActive: true },
  { id: 'opt_st_5', categoryKey: 'appointmentStatus', label: 'لغو شده', sortOrder: 5, isActive: true },

  // Expense Categories
  { id: 'opt_exp_1', categoryKey: 'expenseCategory', label: 'حقوق و دستمزد', sortOrder: 1, isActive: true },
  { id: 'opt_exp_2', categoryKey: 'expenseCategory', label: 'خرید مواد مصرفی دندانپزشکی', sortOrder: 2, isActive: true },
  { id: 'opt_exp_3', categoryKey: 'expenseCategory', label: 'تجهیزات و سرویس دستگاه‌ها', sortOrder: 3, isActive: true },
  { id: 'opt_exp_4', categoryKey: 'expenseCategory', label: 'هزینه لابراتوار دندانسازی', sortOrder: 4, isActive: true },
  { id: 'opt_exp_5', categoryKey: 'expenseCategory', label: 'اجاره و شارژ ساختمان', sortOrder: 5, isActive: true },
  { id: 'opt_exp_6', categoryKey: 'expenseCategory', label: 'قبوض آب، برق، گاز، اینترنت', sortOrder: 6, isActive: true },
  { id: 'opt_exp_7', categoryKey: 'expenseCategory', label: 'تعمیرات و نگهداری', sortOrder: 7, isActive: true },
  { id: 'opt_exp_8', categoryKey: 'expenseCategory', label: 'پذیرایی و ملزومات اداری', sortOrder: 8, isActive: true },
  { id: 'opt_exp_9', categoryKey: 'expenseCategory', label: 'سایر هزینه‌های پیش‌بینی نشده', sortOrder: 9, isActive: true },

  // Payment Methods
  { id: 'opt_pay_1', categoryKey: 'paymentMethod', label: 'کارتخوان بانک سامان', sortOrder: 1, isActive: true },
  { id: 'opt_pay_2', categoryKey: 'paymentMethod', label: 'کارتخوان بانک ملت', sortOrder: 2, isActive: true },
  { id: 'opt_pay_3', categoryKey: 'paymentMethod', label: 'وجه نقد (صندوق مطب)', sortOrder: 3, isActive: true },
  { id: 'opt_pay_4', categoryKey: 'paymentMethod', label: 'انتقال شبا / پایا / ساتنا', sortOrder: 4, isActive: true },
  { id: 'opt_pay_5', categoryKey: 'paymentMethod', label: 'کارت به کارت', sortOrder: 5, isActive: true },

  // Follow-up options (starts configurable)
  { id: 'opt_fol_1', categoryKey: 'followUp', label: 'پیگیری کشیدن بخیه (۷ روز بعد)', sortOrder: 1, isActive: true },
  { id: 'opt_fol_2', categoryKey: 'followUp', label: 'تحویل روکش از لابراتوار (۱۰ روز بعد)', sortOrder: 2, isActive: true },
  { id: 'opt_fol_3', categoryKey: 'followUp', label: 'چکاپ دوره‌ای ۶ ماهه', sortOrder: 3, isActive: true },
  { id: 'opt_fol_4', categoryKey: 'followUp', label: 'ارزیابی وضعیت درد و حساسیت پس از عصب‌کشی', sortOrder: 4, isActive: true },

  // Tooth Surfaces (Section 14.11 - Configurable surface options)
  { id: 'opt_surf_1', categoryKey: 'toothSurface', label: 'سطح جونده / اکلوژال (O)', sortOrder: 1, isActive: true },
  { id: 'opt_surf_2', categoryKey: 'toothSurface', label: 'سطح قدامی / مزیال (M)', sortOrder: 2, isActive: true },
  { id: 'opt_surf_3', categoryKey: 'toothSurface', label: 'سطح خلفی / دیستال (D)', sortOrder: 3, isActive: true },
  { id: 'opt_surf_4', categoryKey: 'toothSurface', label: 'سطح لبی یا باکال (B)', sortOrder: 4, isActive: true },
  { id: 'opt_surf_5', categoryKey: 'toothSurface', label: 'سطح زبانی یا لینگوال (L)', sortOrder: 5, isActive: true },
];

// Feature flags managed by Technical Supervisor (Section 13.4)
export const INITIAL_FEATURE_FLAGS: FeatureFlag[] = [
  {
    id: 'feat_patients',
    key: 'module_patients',
    name: 'ماژول پرونده بیماران',
    module: 'پرونده',
    isLocked: false,
    description: 'امکان مشاهده، جستجو، ثبت و ویرایش پرونده‌های پزشکی بیماران',
    lastModifiedJalali: '۱۴۰۴/۰۶/۲۴',
    modifiedBy: 'مهندس بهرامی',
  },
  {
    id: 'feat_appointments',
    key: 'module_appointments',
    name: 'ماژول نوبت‌دهی و تقویم',
    module: 'نوبت‌دهی',
    isLocked: false,
    description: 'مدیریت تقویم شمسی نوبت‌ها، ثبت نوبت و جلوگیری از تداخل',
    lastModifiedJalali: '۱۴۰۴/۰۶/۲۴',
    modifiedBy: 'مهندس بهرامی',
  },
  {
    id: 'feat_treatments',
    key: 'module_treatments',
    name: 'ماژول ثبت درمان و چارت دندانی',
    module: 'درمان',
    isLocked: false,
    description: 'نمودار ۳۲ دندانی گرافیکی FDI، سطوح دندان و ثبت درمان پزشک',
    lastModifiedJalali: '۱۴۰۴/۰۶/۲۴',
    modifiedBy: 'مهندس بهرامی',
  },
  {
    id: 'feat_payments',
    key: 'module_payments',
    name: 'ماژول پرداخت و اقساط',
    module: 'مالی',
    isLocked: false,
    description: 'دریافت وجه، کارتخوان، صندوق و برنامه‌ریزی اقساط ماهانه',
    lastModifiedJalali: '۱۴۰۴/۰۶/۲۴',
    modifiedBy: 'مهندس بهرامی',
  },
  {
    id: 'feat_insurance',
    key: 'module_insurance',
    name: 'ماژول بیمه و تعرفه',
    module: 'بیمه',
    isLocked: false,
    description: 'مدیریت شرکت‌های بیمه، قراردادها، تعرفه‌های تاریخی و اسناد مطالبات',
    lastModifiedJalali: '۱۴۰۴/۰۶/۲۴',
    modifiedBy: 'مهندس بهرامی',
  },
  {
    id: 'feat_accounting',
    key: 'module_accounting',
    name: 'ماژول حسابداری و تسویه پزشکان',
    module: 'حسابداری',
    isLocked: false,
    description: 'ثبت هزینه‌ها، تسویه کارانه درصدی پزشکان، بدهکاران و مطالبات',
    lastModifiedJalali: '۱۴۰۴/۰۶/۲۴',
    modifiedBy: 'مهندس بهرامی',
  },
  {
    id: 'feat_staff',
    key: 'module_staff',
    name: 'ماژول پرسنل و شیفت‌بندی',
    module: 'پرسنل',
    isLocked: false,
    description: 'حضور و غیاب، شیفت دستیاران (پوشش دو پزشک = ۲ واحد)، مساعده‌ها',
    lastModifiedJalali: '۱۴۰۴/۰۶/۲۴',
    modifiedBy: 'مهندس بهرامی',
  },
  {
    id: 'feat_inventory',
    key: 'module_inventory',
    name: 'ماژول انبار و موجودی',
    module: 'انبار',
    isLocked: false,
    description: 'کاردکس انبار، هشدار اقلام کم و ناموجود، ورود و خروج کالا',
    lastModifiedJalali: '۱۴۰۴/۰۶/۲۴',
    modifiedBy: 'مهندس بهرامی',
  },
  {
    id: 'feat_reports',
    key: 'module_reports',
    name: 'ماژول گزارش‌گیری جامع',
    module: 'گزارش',
    isLocked: false,
    description: 'گزارش روزانه جامع فعالیت‌ها، گزارش عملکرد پزشک و بیمه‌ها',
    lastModifiedJalali: '۱۴۰۴/۰۶/۲۴',
    modifiedBy: 'مهندس بهرامی',
  },
  {
    id: 'feat_documents',
    key: 'module_documents',
    name: 'ماژول اسناد و چاپ',
    module: 'چاپ',
    isLocked: false,
    description: 'صدور شرح درمان، لیست بیمه، قبض رسید و کارت نوبت بیمار',
    lastModifiedJalali: '۱۴۰۴/۰۶/۲۴',
    modifiedBy: 'مهندس بهرامی',
  },
  {
    id: 'feat_security',
    key: 'core_security',
    name: 'امنیت و کنترل دسترسی (هسته قفل‌ناپذیر)',
    module: 'سیستم',
    isLocked: false,
    description: 'احراز هویت ورود/خروج، ثبت لاگ‌های وقایع و ساختار مجوزها',
    lastModifiedJalali: '۱۴۰۴/۰۶/۲۴',
    modifiedBy: 'سیستم',
    isPermanent: true, // Cannot be locked by technical supervisor
  },
];

export const INITIAL_AUDIT_LOGS: AuditLog[] = [

];

export const INITIAL_WORK_DAY: WorkDay = {
  dateJalali: '۱۴۰۴/۰۶/۲۵',
  isOpen: true,
  openedAtJalali: '۱۴۰۴/۰۶/۲۵ - ۰۸:۰۰',
  snapshot: {
    appointmentsCount: 18,
    treatmentsCount: 15,
    grossRevenue: 24850000,
    cashCollected: 850000,
    posCollected: 24000000,
    expensesTotal: 1850000,
    inventoryChanges: 2,
  },
};
