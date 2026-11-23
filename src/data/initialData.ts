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
} from '../types';
import { IRAN_1405_V1_TARIFFS } from './iran-1405-v1-tariffs';

export const INITIAL_CLINIC_IDENTITY: ClinicIdentity = {
  // A fresh installation must not contain clinic-specific identity or sample data.
  name: '',
  subtitle: '',
  // Real clinic contact and license details must be entered during first-time setup.
  phone: '',
  address: '',
  licenseNumber: '',
  // Do not claim that automatic backups are enabled before a verified scheduler exists.
  backupAuto: false,
  backupTime: '۲۳:۳۰',
  lastBackupJalali: '',
  workingYear: '۱۴۰۵',
  setupCompleted: false,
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

// Insurance companies are reference data, not fictional patient or transaction records.
// Contract numbers and validity dates intentionally remain blank until the clinic manager configures them.
export const INITIAL_INSURERS: InsuranceCompany[] = [
  { id: 'ins_iran', name: 'ایران', contractNumber: '', validityJalali: '', capAmount: null, isActive: true, notes: 'شماره قرارداد و تاریخ اعتبار باید توسط مدیر ثبت شود.' },
  { id: 'ins_alborz', name: 'البرز', contractNumber: '', validityJalali: '', capAmount: null, isActive: true, notes: 'شماره قرارداد و تاریخ اعتبار باید توسط مدیر ثبت شود.' },
  { id: 'ins_razi', name: 'رازی', contractNumber: '', validityJalali: '', capAmount: null, isActive: true, notes: 'شماره قرارداد و تاریخ اعتبار باید توسط مدیر ثبت شود.' },
  { id: 'ins_tejarat_no', name: 'تجارت نو', contractNumber: '', validityJalali: '', capAmount: null, isActive: true, notes: 'شماره قرارداد و تاریخ اعتبار باید توسط مدیر ثبت شود.' },
  { id: 'ins_bank_tejarat', name: 'بانک تجارت', contractNumber: '', validityJalali: '', capAmount: null, isActive: true, notes: 'شماره قرارداد و تاریخ اعتبار باید توسط مدیر ثبت شود.' },
  { id: 'ins_bank_saderat', name: 'بانک صادرات', contractNumber: '', validityJalali: '', capAmount: null, isActive: true, notes: 'شماره قرارداد و تاریخ اعتبار باید توسط مدیر ثبت شود.' },
  { id: 'ins_bank_melli', name: 'بانک ملی', contractNumber: '', validityJalali: '', capAmount: null, isActive: true, notes: 'شماره قرارداد و تاریخ اعتبار باید توسط مدیر ثبت شود.' },
  { id: 'ins_bank_sepah', name: 'بانک سپه', contractNumber: '', validityJalali: '', capAmount: null, isActive: true, notes: 'شماره قرارداد و تاریخ اعتبار باید توسط مدیر ثبت شود.' },
  { id: 'ins_bank_keshavarzi', name: 'بانک کشاورزی', contractNumber: '', validityJalali: '', capAmount: null, isActive: true, notes: 'شماره قرارداد و تاریخ اعتبار باید توسط مدیر ثبت شود.' },
];

export const INITIAL_TARIFFS: TariffItem[] = IRAN_1405_V1_TARIFFS;

export const INITIAL_INSURANCE_CLAIMS: InsuranceClaim[] = [

];

// Configurable Dropdown lists (Section 13.1, 13.2 & 14.11)
export const INITIAL_CONFIGURABLE_OPTIONS: ConfigurableOption[] = [];

export const INITIAL_FEATURE_FLAGS: FeatureFlag[] = [
  {
    id: 'feat_patients',
    key: 'module_patients',
    name: 'ماژول پرونده بیماران',
    module: 'پرونده',
    isLocked: false,
    description: 'امکان مشاهده، جستجو، ثبت و ویرایش پرونده‌های پزشکی بیماران',
    lastModifiedJalali: '',
    modifiedBy: 'راه‌اندازی اولیه',
  },
  {
    id: 'feat_appointments',
    key: 'module_appointments',
    name: 'ماژول نوبت‌دهی و تقویم',
    module: 'نوبت‌دهی',
    isLocked: false,
    description: 'مدیریت تقویم شمسی نوبت‌ها، ثبت نوبت و جلوگیری از تداخل',
    lastModifiedJalali: '',
    modifiedBy: 'راه‌اندازی اولیه',
  },
  {
    id: 'feat_treatments',
    key: 'module_treatments',
    name: 'ماژول ثبت درمان و چارت دندانی',
    module: 'درمان',
    isLocked: false,
    description: 'نمودار گرافیکی ۳۲ دندان دائمی و ۲۰ دندان شیری بر پایه FDI، سطوح دندان و ثبت درمان پزشک',
    lastModifiedJalali: '',
    modifiedBy: 'راه‌اندازی اولیه',
  },
  {
    id: 'feat_payments',
    key: 'module_payments',
    name: 'ماژول پرداخت و اقساط',
    module: 'مالی',
    isLocked: false,
    description: 'دریافت وجه، کارتخوان، صندوق و برنامه‌ریزی اقساط ماهانه',
    lastModifiedJalali: '',
    modifiedBy: 'راه‌اندازی اولیه',
  },
  {
    id: 'feat_insurance',
    key: 'module_insurance',
    name: 'ماژول بیمه و تعرفه',
    module: 'بیمه',
    isLocked: false,
    description: 'مدیریت شرکت‌های بیمه، قراردادها، تعرفه‌های تاریخی و اسناد مطالبات',
    lastModifiedJalali: '',
    modifiedBy: 'راه‌اندازی اولیه',
  },
  {
    id: 'feat_accounting',
    key: 'module_accounting',
    name: 'ماژول حسابداری و تسویه پزشکان',
    module: 'حسابداری',
    isLocked: false,
    description: 'ثبت هزینه‌ها، تسویه کارانه درصدی پزشکان، بدهکاران و مطالبات',
    lastModifiedJalali: '',
    modifiedBy: 'راه‌اندازی اولیه',
  },
  {
    id: 'feat_staff',
    key: 'module_staff',
    name: 'ماژول پرسنل و شیفت‌بندی',
    module: 'پرسنل',
    isLocked: false,
    description: 'حضور و غیاب، شیفت دستیاران (پوشش دو پزشک = ۲ واحد)، مساعده‌ها',
    lastModifiedJalali: '',
    modifiedBy: 'راه‌اندازی اولیه',
  },
  {
    id: 'feat_inventory',
    key: 'module_inventory',
    name: 'ماژول انبار و موجودی',
    module: 'انبار',
    isLocked: false,
    description: 'کاردکس انبار، هشدار اقلام کم و ناموجود، ورود و خروج کالا',
    lastModifiedJalali: '',
    modifiedBy: 'راه‌اندازی اولیه',
  },
  {
    id: 'feat_reports',
    key: 'module_reports',
    name: 'ماژول گزارش‌گیری جامع',
    module: 'گزارش',
    isLocked: false,
    description: 'گزارش روزانه جامع فعالیت‌ها، گزارش عملکرد پزشک و بیمه‌ها',
    lastModifiedJalali: '',
    modifiedBy: 'راه‌اندازی اولیه',
  },
  {
    id: 'feat_documents',
    key: 'module_documents',
    name: 'ماژول اسناد و چاپ',
    module: 'چاپ',
    isLocked: false,
    description: 'صدور شرح درمان، لیست بیمه، قبض رسید و کارت نوبت بیمار',
    lastModifiedJalali: '',
    modifiedBy: 'راه‌اندازی اولیه',
  },
  {
    id: 'feat_security',
    key: 'core_security',
    name: 'امنیت و کنترل دسترسی (هسته قفل‌ناپذیر)',
    module: 'سیستم',
    isLocked: false,
    description: 'احراز هویت ورود/خروج، ثبت لاگ‌های وقایع و ساختار مجوزها',
    lastModifiedJalali: '',
    modifiedBy: 'سیستم',
    isPermanent: true, // Cannot be locked by technical supervisor
  },
];

export const INITIAL_AUDIT_LOGS: AuditLog[] = [

];


