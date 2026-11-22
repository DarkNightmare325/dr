/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { printElement } from '../utils/printing';
import {
  Users,
  UserCheck,
  Calendar,
  Clock,
  Plus,
  CheckCircle2,
  AlertCircle,
  FileText,
  DollarSign,
  Shield,
  KeyRound,
  Edit2,
  Power,
  Search,
  CheckSquare,
  Square,
  UserPlus,
  Printer,
  Trash2,
} from 'lucide-react';
import { useClinic } from '../context/ClinicContext';
import { Staff, StaffPayrollAdjustment, StaffShift, User, UserRole, Permission } from '../types';
import { toPersianDigits, toEnglishDigits, formatToman, formatCurrencyWithCommas, parseCurrencyNumber, getCurrentJalaliDate } from '../utils/jalali';
import { calculateFixedOvertimePayroll } from '../utils/financialCalculations';
import { canAssignPermission, getPermissionAssignmentRestriction, hasPermission } from '../utils/authorization';
import permissionRegistry from '../../shared/permission-registry.json';
import { PermissionCrudMatrix, RESOURCE_CRUD_PERMISSION_KEYS } from '../components/auth/PermissionCrudMatrix';

function parseStaffRate(value: string): number {
  const digits = toEnglishDigits(value || '').replace(/[^\d]/g, '');
  const amount = Number(digits);
  return Number.isSafeInteger(amount) ? amount : 0;
}

const ROLE_PERMISSION_TEMPLATES = permissionRegistry.roleTemplates as Partial<Record<UserRole, Permission[]>>;
const getSuggestedRolePermissions = (role: UserRole | ''): Permission[] => {
  if (!role || role === 'manager' || role === 'software_support') return [];
  return (ROLE_PERMISSION_TEMPLATES[role] || []).filter(canAssignPermission);
};

// Permission groups for easy toggling
const PERMISSION_GROUPS: { groupName: string; permissions: { key: Permission; label: string }[] }[] = [
  {
    groupName: 'داشبورد و گزارش‌ها',
    permissions: [
      { key: 'view_dashboard', label: 'مشاهده داشبورد آماری' },
      { key: 'view_reports', label: 'مشاهده گزارش‌های عملکرد و روزانه' },
      { key: 'print_documents', label: 'چاپ پرونده و گواهی و اسناد' },
    ],
  },
  {
    groupName: 'پرونده بیماران',
    permissions: [
      { key: 'view_patients', label: 'مشاهده پرونده بیماران' },
      { key: 'view_all_patients', label: 'مشاهده کل لیست بیماران (بدون جستجو)' },
      { key: 'view_national_id', label: 'مشاهده کد ملی کامل بیماران' },
      { key: 'create_patients', label: 'تشکیل پرونده بیمار جدید' },
      { key: 'edit_patients', label: 'ویرایش مشخصات پرونده' },
      { key: 'view_referral_letters', label: 'مشاهده معرفی‌نامه‌های بیمار' },
      { key: 'create_referral_letters', label: 'ثبت معرفی‌نامه جدید' },
      { key: 'edit_referral_letters', label: 'ویرایش معرفی‌نامه ثبت‌شده' },
      { key: 'delete_referral_letters', label: 'حذف معرفی‌نامه (فقط بدون سابقه درمان یا مطالبه)' },
      { key: 'view_financial_balance', label: 'مشاهده مانده‌حساب و بدهی در پرونده' },
    ],
  },
  {
    groupName: 'نوبت‌دهی',
    permissions: [
      { key: 'view_appointments', label: 'مشاهده جدول نوبت‌ها' },
      { key: 'create_appointments', label: 'ثبت نوبت جدید' },
      { key: 'edit_appointments', label: 'ویرایش نوبت و تغییر وضعیت' },
      { key: 'cancel_appointments', label: 'لغو نوبت بیمار' },
    ],
  },
  {
    groupName: 'ثبت خدمات و درمان',
    permissions: [
      { key: 'view_treatments', label: 'مشاهده درمان‌های ثبت شده (روز جاری)' },
      { key: 'view_all_treatments', label: 'مشاهده تمام سوابق درمان' },
      { key: 'create_treatments', label: 'ثبت درمان و خدمت دندان‌پزشکی' },
      { key: 'edit_treatments', label: 'ویرایش فیلدهای غیرمالی درمان' },
      { key: 'delete_treatments', label: 'حذف درمان ثبت‌شده با اصلاح مانده بیمار' },
      { key: 'edit_treatment_financials', label: 'ویرایش مبالغ و اطلاعات مالی درمان' },
      { key: 'view_insurance_only_treatments', label: 'مشاهده خدمات صرفاً بیمه‌ای' },
      { key: 'create_insurance_only_treatments', label: 'ثبت خدمات صرفاً بیمه‌ای' },
      { key: 'edit_insurance_only_treatments', label: 'ویرایش وضعیت خدمات صرفاً بیمه‌ای' },
      { key: 'view_hidden_treatments', label: 'مشاهده درمان‌های مخفی از پذیرش' },
      { key: 'manage_hidden_treatments', label: 'مدیریت وضعیت مخفی بودن درمان' },
    ],
  },
  {
    groupName: 'صندوق، مالی و اقساط',
    permissions: [
      { key: 'view_payments', label: 'مشاهده پرداخت‌های روز جاری' },
      { key: 'view_patient_payment_balance', label: 'مشاهده مانده بدهی بیمار در عملیات پرداخت (بدون دسترسی به سایر اطلاعات مالی)' },
      { key: 'view_all_payments', label: 'مشاهده تمام سوابق پرداخت' },
      { key: 'create_payments', label: 'ثبت دریافت وجه' },
      { key: 'create_zero_discount_receipts', label: 'ثبت رسید صفر با درج دلیل تخفیف' },
      { key: 'edit_payments', label: 'ویرایش رسیدهای پرداخت با ثبت ممیزی' },
      { key: 'manage_discounts', label: 'اعطای تخفیف با ثبت دلیل' },
      { key: 'create_installment_plans', label: 'ثبت و ایجاد طرح اقساط' },
      { key: 'pay_installments', label: 'ثبت پرداخت قسط' },
      { key: 'view_patient_installments', label: 'مشاهده اقساط پرونده انتخاب‌شده' },
      { key: 'view_all_installments', label: 'مشاهده فهرست تمام طرح‌های اقساط' },
      { key: 'view_accounting', label: 'مشاهده ماژول حسابداری کلینیک' },
      { key: 'settle_doctors', label: 'تسویه‌حساب و کارانه پزشکان' },
      { key: 'manage_payroll_adjustments', label: 'ثبت اقلام فیش حقوقی و تصمیم درباره کسر از حقوق' },
    ],
  },
  {
    groupName: 'انتخاب همکار در فرم‌ها',
    permissions: [
      { key: 'select_doctors', label: 'انتخاب پزشک فعال در نوبت‌دهی و عملیات مالی (بدون مشاهده فهرست پرسنل)' },
      { key: 'select_assistants', label: 'انتخاب دستیار فعال در فرم‌های درمان (بدون مشاهده فهرست پرسنل)' },
    ],
  },
  {
    groupName: 'بیمه، پرسنل و انبار',
    permissions: [
      { key: 'view_insurance', label: 'مشاهده کارتابل بیمه و ارسال پرونده‌ها' },
      { key: 'view_staff', label: 'مشاهده فهرست پرسنل در بخش مدیریت' },
      { key: 'view_inventory', label: 'مشاهده فهرست اقلام انبار' },
      { key: 'view_inventory_transactions', label: 'مشاهده تاریخچه گردش انبار' },
    ],
  },
  {
    groupName: 'تنظیمات و امنیت سیستم',
    permissions: [
      { key: 'manage_settings', label: 'مدیریت تنظیمات کلی کلینیک' },
      { key: 'manage_features', label: 'قفل و کنترل قابلیت‌های نرم‌افزار' },
      { key: 'view_audit', label: 'مشاهده لاگ‌های امنیتی و ممیزی' },
      { key: 'close_workday', label: 'بستن و بازگشایی روز کاری' },
    ],
  },
  {
    groupName: 'چاپ پرونده بیماران',
    permissions: [
      { key: 'print_patients', label: 'چاپ پرونده بیمار' },
    ],
  },
  {
    groupName: 'مدیریت پیشرفته نوبت‌دهی',
    permissions: [
      { key: 'delete_appointments', label: 'حذف نوبت' },
      { key: 'print_appointments', label: 'چاپ نوبت‌ها' },
      { key: 'approve_appointments', label: 'تأیید نوبت' },
    ],
  },
  {
    groupName: 'چارت دندان و چاپ درمان',
    permissions: [
      { key: 'print_treatments', label: 'چاپ سوابق درمان' },
      { key: 'view_dental_chart', label: 'مشاهده چارت دندان' },
      { key: 'edit_dental_chart', label: 'ویرایش چارت دندان' },
      { key: 'print_dental_chart', label: 'چاپ چارت دندان' },
    ],
  },
  {
    groupName: 'خدمات بیمه‌ای',
    permissions: [
      { key: 'view_insurance_services', label: 'مشاهده خدمات بیمه‌ای' },
      { key: 'create_insurance_services', label: 'ثبت خدمت بیمه‌ای' },
      { key: 'edit_insurance_services', label: 'ویرایش خدمت بیمه‌ای' },
      { key: 'delete_insurance_services', label: 'حذف خدمت بیمه‌ای' },
      { key: 'approve_insurance_services', label: 'تأیید خدمت بیمه‌ای' },
      { key: 'print_insurance_services', label: 'چاپ خدمات بیمه‌ای' },
    ],
  },
  {
    groupName: 'عملیات تکمیلی صندوق',
    permissions: [
      { key: 'delete_payments', label: 'حذف رسید پرداخت با اصلاح مانده و ثبت ممیزی' },
      { key: 'print_payments', label: 'چاپ رسیدهای پرداخت' },
      { key: 'approve_payments', label: 'تأیید پرداخت' },
    ],
  },
  {
    groupName: 'مدیریت جزئی اقساط',
    permissions: [
      { key: 'view_installments', label: 'مشاهده طرح‌های اقساط' },
      { key: 'edit_installment_plans', label: 'ویرایش طرح اقساط' },
      { key: 'void_installment_plans', label: 'ابطال طرح اقساط' },
      { key: 'approve_installments', label: 'تأیید اقساط' },
      { key: 'print_installments', label: 'چاپ طرح اقساط' },
    ],
  },
  {
    groupName: 'حسابداری و هزینه‌ها',
    permissions: [
      { key: 'manage_accounting', label: 'مدیریت حسابداری' },
      { key: 'export_accounting', label: 'خروجی اطلاعات حسابداری' },
      { key: 'view_expenses', label: 'مشاهده هزینه‌ها' },
      { key: 'create_expenses', label: 'ثبت هزینه' },
      { key: 'edit_expenses', label: 'ویرایش هزینه' },
      { key: 'delete_expenses', label: 'حذف هزینه' },
      { key: 'approve_expenses', label: 'تأیید هزینه' },
      { key: 'print_expenses', label: 'چاپ هزینه‌ها' },
    ],
  },
  {
    groupName: 'مدیریت شرکت‌های بیمه و تعرفه‌ها',
    permissions: [
      { key: 'create_insurance', label: 'افزودن شرکت بیمه' },
      { key: 'edit_insurance', label: 'ویرایش شرکت بیمه' },
      { key: 'delete_insurance', label: 'حذف شرکت بیمه' },
      { key: 'approve_insurance', label: 'تأیید اطلاعات بیمه' },
      { key: 'submit_insurance_claims', label: 'ارسال اسناد و مطالبات بیمه' },
      { key: 'receive_insurance_payments', label: 'ثبت وصول مطالبات بیمه' },
      { key: 'view_tariffs', label: 'مشاهده تعرفه‌ها' },
      { key: 'create_tariffs', label: 'افزودن تعرفه' },
      { key: 'edit_tariffs', label: 'ویرایش تعرفه' },
      { key: 'delete_tariffs', label: 'حذف تعرفه' },
      { key: 'approve_tariffs', label: 'تأیید تعرفه' },
    ],
  },
  {
    groupName: 'چاپ و خروجی گزارش‌ها',
    permissions: [
      { key: 'print_reports', label: 'چاپ گزارش‌ها' },
      { key: 'export_reports', label: 'دریافت خروجی گزارش‌ها' },
    ],
  },
  {
    groupName: 'مدیریت پرسنل، شیفت و حقوق',
    permissions: [
      { key: 'create_staff', label: 'افزودن پرسنل' },
      { key: 'edit_staff', label: 'ویرایش پرسنل' },
      { key: 'delete_staff', label: 'حذف یا غیرفعال‌سازی پرسنل' },
      { key: 'view_shifts', label: 'مشاهده شیفت‌ها' },
      { key: 'create_shifts', label: 'ثبت شیفت' },
      { key: 'edit_shifts', label: 'ویرایش شیفت' },
      { key: 'delete_shifts', label: 'حذف شیفت' },
      { key: 'approve_shifts', label: 'تأیید شیفت' },
      { key: 'view_payroll', label: 'مشاهده حقوق و دستمزد' },
      { key: 'print_payroll', label: 'چاپ فیش و گزارش حقوق' },
      { key: 'create_payroll_payments', label: 'ثبت پرداخت حقوق' },
      { key: 'edit_payroll', label: 'ویرایش اطلاعات حقوق' },
      { key: 'approve_payroll', label: 'تأیید حقوق و دستمزد' },
    ],
  },
  {
    groupName: 'مدیریت انبار',
    permissions: [
      { key: 'create_inventory_items', label: 'افزودن کالا به انبار' },
      { key: 'edit_inventory_items', label: 'ویرایش کالا' },
      { key: 'delete_inventory_items', label: 'حذف کالا' },
      { key: 'adjust_inventory', label: 'اصلاح موجودی و ثبت تعدیل' },
      { key: 'export_inventory', label: 'خروجی اطلاعات انبار' },
    ],
  },
  {
    groupName: 'اسناد و تنظیمات',
    permissions: [
      { key: 'view_documents', label: 'مشاهده اسناد' },
      { key: 'manage_document_templates', label: 'مدیریت قالب‌های اسناد' },
      { key: 'view_settings', label: 'مشاهده تنظیمات' },
    ],
  },
  {
    groupName: 'مدیریت کاربران و امنیت',
    permissions: [
      { key: 'view_users', label: 'مشاهده کاربران' },
      { key: 'create_users', label: 'ایجاد حساب کاربری' },
      { key: 'edit_users', label: 'ویرایش حساب کاربری' },
      { key: 'deactivate_users', label: 'غیرفعال‌سازی حساب کاربری' },
      { key: 'reset_user_passwords', label: 'بازنشانی رمز عبور کاربران' },
      { key: 'view_permissions', label: 'مشاهده مجوزها' },
      { key: 'manage_permissions', label: 'مدیریت مجوزها' },
      { key: 'export_audit', label: 'خروجی گزارش ممیزی' },
      { key: 'record_audit_events', label: 'ثبت رویدادهای ممیزی' },
      { key: 'create_backup', label: 'تهیه نسخه پشتیبان (مدیر)' },
      { key: 'restore_backup', label: 'بازیابی نسخه پشتیبان (مدیر)' },
      { key: 'reopen_workday', label: 'بازگشایی روز کاری' },
    ],
  },
];

const SPECIAL_PERMISSION_GROUPS = PERMISSION_GROUPS
  .map((group) => ({
    ...group,
    permissions: group.permissions.filter((permission) => !RESOURCE_CRUD_PERMISSION_KEYS.has(permission.key)),
  }))
  .filter((group) => group.permissions.length > 0);

const STAFF_ROLE_LABELS: Record<Staff['role'], string> = {
  doctor: 'دندان‌پزشک',
  assistant: 'دستیار دندان‌پزشک',
  receptionist: 'منشی و پذیرش',
  insurance_manager: 'مسئول بیمه',
  accountant: 'حسابدار',
  manager: 'مدیر',
  tech_admin: 'مسئول فنی',
};

export const StaffPage: React.FC = () => {
  const {
    staffList,
    treatments,
    payments,
    getOptionsFor,
    addStaff,
    updateStaff,
    addPayrollAdjustment,
    addStaffPayrollPayment,
    setPayrollAdjustmentDeduction,
    setEmployeeDiscountDeduction,
    shifts,
    addShift,
    updateShiftPresence,
    updateShiftDate,
    deleteShift,
    currentUser,
    users,
    addUser,
    updateUser,
    resetUserPassword,
    updateUserPermissions,
  } = useClinic();

  const [activeTab, setActiveTab] = useState<'shifts' | 'directory' | 'users' | 'payroll'>(() => {
    const grants = currentUser?.permissions || [];
    if (currentUser?.role === 'manager' || grants.some(permission =>
      ['view_shifts', 'create_shifts', 'edit_shifts', 'delete_shifts', 'approve_shifts'].includes(permission))) return 'shifts';
    if (grants.some(permission => ['view_staff', 'edit_staff', 'delete_staff'].includes(permission))) return 'directory';
    if (grants.some(permission =>
      ['view_payroll', 'manage_payroll_adjustments', 'create_payroll_payments', 'edit_payroll', 'approve_payroll'].includes(permission))) return 'payroll';
    return 'users';
  });

  // New Shift Modal
  const [isShiftModalOpen, setIsShiftModalOpen] = useState(false);
  const [selectedStaffId, setSelectedStaffId] = useState('');
  const [selectedDoctorIds, setSelectedDoctorIds] = useState<string[]>([]);
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [overtimeHours, setOvertimeHours] = useState('');
  const [shiftNotes, setShiftNotes] = useState('');
  const [shiftDate, setShiftDate] = useState('');
  const [payrollMonth, setPayrollMonth] = useState(toEnglishDigits(getCurrentJalaliDate()).slice(0, 7));
  const [payrollYear, setPayrollYear] = useState(toEnglishDigits(getCurrentJalaliDate()).slice(0, 4));
  const [payrollPaymentAmount, setPayrollPaymentAmount] = useState('');
  const [payrollPaymentMethod, setPayrollPaymentMethod] = useState('');
  const [payrollPaymentNote, setPayrollPaymentNote] = useState('');
  const [payrollSlipStaffId, setPayrollSlipStaffId] = useState<string | null>(null);
  const [adjustmentCategory, setAdjustmentCategory] = useState<StaffPayrollAdjustment['category']>('fine');
  const [adjustmentDirection, setAdjustmentDirection] = useState<StaffPayrollAdjustment['direction']>('deduction');
  const [adjustmentAmount, setAdjustmentAmount] = useState('');
  const [adjustmentDate, setAdjustmentDate] = useState(getCurrentJalaliDate());
  const [adjustmentReason, setAdjustmentReason] = useState('');

  // Add Staff Modal
  const [isAddStaffModalOpen, setIsAddStaffModalOpen] = useState(false);
  const [editingStaffId, setEditingStaffId] = useState<string | null>(null);
  const [staffFullName, setStaffFullName] = useState('');
  const [staffNationalId, setStaffNationalId] = useState('');
  const [staffPhone, setStaffPhone] = useState('');
  const [staffRole, setStaffRole] = useState<Staff['role'] | ''>('');
  const [staffPayModel, setStaffPayModel] = useState<Staff['payModel'] | ''>('');
  const [staffBaseRate, setStaffBaseRate] = useState('');
  const [staffOvertimeRate, setStaffOvertimeRate] = useState('');
  const [staffCommission, setStaffCommission] = useState('');
  const [staffBankInfo, setStaffBankInfo] = useState('');
  const [staffNotesInput, setStaffNotesInput] = useState('');
  const [createLoginUser, setCreateLoginUser] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserPasswordConfirm, setNewUserPasswordConfirm] = useState('');
  const [selectedNewPermissions, setSelectedNewPermissions] = useState<Permission[]>([]);

  // Edit User Permissions Modal
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [editPermissions, setEditPermissions] = useState<Permission[]>([]);

  const doctors = staffList.filter((s) => s.role === 'doctor');
  const assistants = staffList.filter((s) => s.role === 'assistant');
  const payrollStaff = staffList.filter((s) => s.role !== 'doctor' && s.status === 'active');
  const payrollPaymentMethods = getOptionsFor('paymentMethod').map((option) => option.label);
  const isManager = currentUser?.role === 'manager';
  const canCreateStaff = isManager || hasPermission(currentUser, 'create_staff');
  const canEditStaff = isManager || hasPermission(currentUser, 'edit_staff');
  const canViewNationalId = isManager || Boolean(currentUser?.permissions?.includes('view_national_id'));
  const canViewBankInfo = isManager || Boolean(currentUser?.permissions?.some((permission) => ['view_payroll', 'edit_payroll', 'settle_doctors'].includes(permission)));
  const canDeleteStaff = isManager || hasPermission(currentUser, 'delete_staff');
  const canCreateShifts = isManager || Boolean(currentUser?.permissions?.some((permission) => ['create_shifts'].includes(permission)));
  const canEditShifts = isManager || Boolean(currentUser?.permissions?.some((permission) => ['edit_shifts'].includes(permission)));
  const canDeleteShifts = isManager || hasPermission(currentUser, 'delete_shifts');
  const canViewUsers = isManager || Boolean(currentUser?.permissions?.includes('view_users'));
  const canViewStaffDirectory = isManager || Boolean(currentUser?.permissions?.some((permission) => ['view_staff', 'edit_staff', 'delete_staff'].includes(permission)));
  const canViewShifts = isManager || Boolean(currentUser?.permissions?.some((permission) => ['view_shifts', 'create_shifts', 'edit_shifts', 'delete_shifts', 'approve_shifts'].includes(permission)));
  const canViewPayroll = isManager || hasPermission(currentUser, 'view_payroll');
  const canEditPayroll = isManager || Boolean(currentUser?.permissions?.includes('edit_payroll'));
  const canViewStaffCompensation = canViewPayroll;
  const canPrintPayrollDocuments = hasPermission(currentUser, 'print_documents') && hasPermission(currentUser, 'print_payroll') && canViewPayroll;
  const canManagePayrollAdjustments = isManager || Boolean(currentUser?.permissions?.includes('manage_payroll_adjustments'));
  const canApprovePayroll = isManager || Boolean(currentUser?.permissions?.includes('approve_payroll'));
  const payrollSlipStaff = staffList.find((person) => person.id === payrollSlipStaffId) || null;
  const currentPayrollMonth = toEnglishDigits(getCurrentJalaliDate()).slice(0, 7);
  const payrollPaidMonths = (payrollSlipStaff?.payrollPayments || [])
    .map((payment) => toEnglishDigits(payment.periodKey || '').trim())
    .filter((month) => /^\d{4}\/(0[1-9]|1[0-2])$/.test(month))
    .sort();
  const latestPayrollPaidMonth = payrollPaidMonths[payrollPaidMonths.length - 1];
  const monthOrdinal = (month: string) => {
    const [year, monthNumber] = month.split('/').map(Number);
    return year * 12 + monthNumber - 1;
  };
  const firstAllowedPayrollOrdinal = monthOrdinal(latestPayrollPaidMonth || toEnglishDigits(payrollSlipStaff?.startDateJalali || currentPayrollMonth).slice(0, 7));
  const currentPayrollOrdinal = monthOrdinal(currentPayrollMonth);
  const payrollPaymentMonthOptions = Array.from(
    { length: Math.max(1, Math.min(2, currentPayrollOrdinal - firstAllowedPayrollOrdinal + 1)) },
    (_, index) => {
      const ordinal = firstAllowedPayrollOrdinal + index;
      return Math.floor(ordinal / 12) + '/' + String((ordinal % 12) + 1).padStart(2, '0');
    },
  );
  const payrollSlipShifts = payrollSlipStaff ? shifts.filter((shift) => shift.staffId === payrollSlipStaff.id && shift.presence === 'present' && toEnglishDigits(shift.dateJalali).startsWith(payrollMonth)) : [];
  const payrollSlipWorkedHours = payrollSlipShifts.reduce((sum, shift) => {
    const parseTime = (value: string) => { const [hours, minutes] = toEnglishDigits(value).split(':').map(Number); return Number.isFinite(hours) && Number.isFinite(minutes) ? hours * 60 + minutes : 0; };
    return sum + Math.max(0, parseTime(shift.endTime) - parseTime(shift.startTime)) / 60;
  }, 0);
  const payrollSlipOvertimeHours = payrollSlipShifts.reduce((sum, shift) => sum + Math.max(0, shift.overtimeHours || 0), 0);
  const payrollSlipUnits = payrollSlipShifts.reduce((sum, shift) => sum + shift.shiftUnits, 0);
  const payrollSlipBasePay = !payrollSlipStaff ? 0 : payrollSlipStaff.payModel === 'fixed'
    ? payrollSlipStaff.baseRate
    : payrollSlipStaff.payModel === 'fixed_overtime'
      ? calculateFixedOvertimePayroll(payrollSlipStaff.baseRate, payrollSlipOvertimeHours, payrollSlipStaff.overtimeRate || 0)
      : payrollSlipStaff.payModel === 'hourly'
        ? Math.round((payrollSlipWorkedHours + payrollSlipOvertimeHours) * payrollSlipStaff.baseRate)
        : payrollSlipUnits * payrollSlipStaff.baseRate;
  const payrollSlipAdjustments = payrollSlipStaff?.payrollAdjustments?.filter((item) => toEnglishDigits(item.dateJalali).startsWith(payrollMonth)) || [];
  const payrollSlipEmployeeDiscounts = payrollSlipStaff ? payments.filter((payment) => payment.discountCategory === 'employee' && payment.discountEmployeeId === payrollSlipStaff.id && toEnglishDigits(payment.dateJalali).startsWith(payrollMonth)) : [];
  const payrollSlipAdditions = payrollSlipAdjustments.filter((item) => item.direction === 'addition').reduce((sum, item) => sum + item.amount, 0);
  const payrollSlipDeductions = payrollSlipAdjustments.filter((item) => item.direction === 'deduction' && item.deductFromSalary === true).reduce((sum, item) => sum + item.amount, 0);
  const payrollSlipSalaryDiscounts = payrollSlipEmployeeDiscounts.filter((payment) => payment.discountDeductFromSalary).reduce((sum, payment) => sum + payment.discount, 0);
  const payrollSlipNet = Math.max(0, payrollSlipBasePay + payrollSlipAdditions - payrollSlipDeductions - payrollSlipSalaryDiscounts);
  const payrollSlipPayments = payrollSlipStaff?.payrollPayments?.filter((item) => item.periodKey === payrollMonth) || [];
  const payrollSlipPaid = payrollSlipPayments.reduce((sum, item) => sum + item.amount, 0);
  const payrollSlipRemaining = Math.max(0, payrollSlipNet - payrollSlipPaid);
  const handlePayStaffSalary = () => {
    if (!payrollSlipStaff) return;
    const amount = parseCurrencyNumber(payrollPaymentAmount);
    if (amount <= 0 || amount > payrollSlipRemaining) { alert('مبلغ واریز باید مثبت و حداکثر برابر مانده حقوق این ماه باشد.'); return; }
    if (!payrollPaymentMethod) { alert('روش پرداخت حقوق را انتخاب کنید.'); return; }
    const saved = addStaffPayrollPayment(payrollSlipStaff.id, payrollMonth, amount, payrollPaymentMethod, payrollPaymentNote);
    if (!saved) { alert('ثبت واریز حقوق انجام نشد؛ مجوز، باز بودن روز کاری و روش پرداخت را بررسی کنید.'); return; }
    setPayrollPaymentAmount('');
    setPayrollPaymentNote('');
    alert('واریز حقوق با موفقیت ثبت شد و در سوابق مالی و فیش این ماه قرار گرفت.');
  };
  const handleSavePayrollAdjustment = (event: React.FormEvent) => {
    event.preventDefault();
    if (!payrollSlipStaff) return;
    const amount = parseStaffRate(adjustmentAmount);
    if (amount <= 0 || !adjustmentDate.trim() || !adjustmentReason.trim()) { alert('تاریخ، مبلغ مثبت و دلیل قلم حقوقی الزامی است.'); return; }
    const saved = addPayrollAdjustment(payrollSlipStaff.id, { category: adjustmentCategory, direction: adjustmentDirection, dateJalali: adjustmentDate, amount, reason: adjustmentReason.trim() });
    if (!saved) { alert('ثبت قلم فیش حقوقی انجام نشد؛ مجوز و اطلاعات را بررسی کنید.'); return; }
    setAdjustmentAmount(''); setAdjustmentReason(''); setAdjustmentDate(getCurrentJalaliDate());
  };

  // Toggle Doctor coverage (Section 4.10: covering 2 doctors = 2 shift units)
  const handleToggleDoctor = (docId: string) => {
    if (selectedDoctorIds.includes(docId)) {
      setSelectedDoctorIds(selectedDoctorIds.filter((id) => id !== docId));
    } else {
      setSelectedDoctorIds([...selectedDoctorIds, docId]);
    }
  };

  const handleCreateShift = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStaffId) {
      alert('لطفاً دستیار مورد نظر را انتخاب کنید.');
      return;
    }
    if (selectedDoctorIds.length === 0) {
      alert('لطفاً حداقل یک پزشک تحت پوشش را انتخاب کنید.');
      return;
    }

    const staffObj = staffList.find((s) => s.id === selectedStaffId);
    const doctorNames = doctors
      .filter((d) => selectedDoctorIds.includes(d.id))
      .map((d) => d.fullName);

    // Rule: if assistant covers 2 doctors, shiftUnits = 2
    const shiftUnits = selectedDoctorIds.length;

    const createdShift = addShift({
      staffId: selectedStaffId,
      staffName: staffObj ? staffObj.fullName : '',
      dateJalali: shiftDate,
      startTime,
      endTime,
      doctorIds: selectedDoctorIds,
      doctorNames,
      shiftUnits,
      presence: 'present',
      overtimeHours: parseInt(overtimeHours, 10) || 0,
      notes: shiftNotes,
    });
    if (!createdShift) {
      alert('مجوز ثبت شیفت برای این حساب فعال نیست.');
      return;
    }

    alert(`شیفت با موفقیت ثبت شد (${shiftUnits} واحد شیفت به ازای پوشش ${shiftUnits} پزشک).`);
    setIsShiftModalOpen(false);
    setSelectedDoctorIds([]);
    setShiftNotes('');
    setShiftDate('');
    setStartTime('');
    setEndTime('');
    setOvertimeHours('');
    setSelectedStaffId('');
  };

  const handleOpenAddShift = () => {
    setSelectedStaffId('');
    setSelectedDoctorIds([]);
    setShiftDate('');
    setStartTime('');
    setEndTime('');
    setOvertimeHours('');
    setShiftNotes('');
    setIsShiftModalOpen(true);
  };

  const handleOpenAddStaff = () => {
    if (!canCreateStaff) return;
    setEditingStaffId(null);
    setStaffFullName(''); setStaffNationalId(''); setStaffPhone('');
    setStaffRole(''); setStaffPayModel('');
    setStaffBaseRate(''); setStaffOvertimeRate(''); setStaffCommission('');
    setStaffBankInfo(''); setStaffNotesInput('');
    setCreateLoginUser(false); setNewUsername(''); setNewUserPassword(''); setNewUserPasswordConfirm('');
    setSelectedNewPermissions([]);
    setIsAddStaffModalOpen(true);
  };

  const handleOpenEditStaff = (person: Staff) => {
    if (!canEditStaff && !canEditPayroll) return;
    setEditingStaffId(person.id);
    setStaffFullName(person.fullName);
    setStaffNationalId(person.nationalId);
    setStaffPhone(person.phone);
    setStaffRole(person.role);
    setStaffPayModel(person.payModel);
    setStaffBaseRate(formatCurrencyWithCommas(person.baseRate));
    setStaffOvertimeRate(person.overtimeRate ? formatCurrencyWithCommas(person.overtimeRate) : '');
    setStaffCommission(String(person.doctorCommissionRate ?? 50));
    setStaffBankInfo(person.bankInfo || '');
    setStaffNotesInput(person.notes || '');
    setCreateLoginUser(false);
    setIsAddStaffModalOpen(true);
  };

  const handleResetUserPassword = async (user: User) => {
    if (!isManager || user.id === currentUser?.id || user.role === 'manager') return;
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
    const bytes = crypto.getRandomValues(new Uint8Array(18));
    const temporaryPassword = Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('');
    try {
      const reset = await resetUserPassword(user.id, temporaryPassword);
      if (!reset) { alert('بازنشانی رمز عبور انجام نشد.'); return; }
      try { await navigator.clipboard.writeText(temporaryPassword); } catch { /* show password below when clipboard permission is unavailable */ }
      alert(`رمز موقت جدید برای ${user.username}:\n${temporaryPassword}\nاین رمز در کلیپ‌بورد کپی شد (در صورت پشتیبانی مرورگر). کاربر باید پس از ورود رمز خود را تغییر دهد.`);
    } catch {
      alert('بازنشانی رمز عبور به دلیل خطای ذخیره‌سازی انجام نشد.');
    }
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    const existingStaff = editingStaffId ? staffList.find((person) => person.id === editingStaffId) : undefined;
    if (!editingStaffId && !staffFullName.trim()) {
      alert('لطفاً نام و نام خانوادگی را وارد کنید.');
      return;
    }
    if (!editingStaffId && !staffRole) {
      alert('لطفاً نقش پرسنل را انتخاب کنید.');
      return;
    }
    if (!editingStaffId && !toEnglishDigits(staffNationalId).trim()) {
      alert('کد ملی پرسنل الزامی است.');
      return;
    }
    if (!editingStaffId && canEditPayroll && !staffPayModel) {
      alert('برای تعیین حقوق اولیه، مدل پرداخت را صریحاً انتخاب کنید.');
      return;
    }
    const selectedRole: Staff['role'] = canEditStaff || !editingStaffId
      ? staffRole as Staff['role']
      : existingStaff?.role || staffRole as Staff['role'];
    const selectedPayModel: Staff['payModel'] = canEditPayroll
      ? (staffPayModel || existingStaff?.payModel || 'fixed') as Staff['payModel']
      : existingStaff?.payModel || 'fixed';
    if (canEditPayroll && selectedPayModel !== 'percentage' && !staffBaseRate.trim()) {
      alert('مبلغ پایه را وارد کنید؛ برای حقوق صفر، عدد صفر را وارد کنید.');
      return;
    }
    if (canEditPayroll && selectedPayModel === 'percentage' && selectedRole !== 'doctor') {
      alert('مدل پرداخت درصدی فقط برای پزشکان قابل انتخاب است.');
      return;
    }

    const commissionText = toEnglishDigits(staffCommission).trim();
    const parsedCommission = commissionText === '' ? Number.NaN : Number(commissionText);
    if (canEditPayroll && selectedPayModel === 'percentage' &&
        (!/^\d+$/.test(commissionText) || !Number.isSafeInteger(parsedCommission) || parsedCommission < 0 || parsedCommission > 100)) {
      alert('درصد کارانه پزشک باید عدد صحیحی بین صفر تا صد باشد.');
      return;
    }

    if (editingStaffId) {
      const updates: Partial<Staff> = {};
      if (canEditStaff) {
        updates.fullName = staffFullName.trim();
        updates.phone = staffPhone.trim();
        updates.role = selectedRole;
        if (canViewNationalId) updates.nationalId = toEnglishDigits(staffNationalId).trim();
        if (canEditStaff) updates.notes = staffNotesInput.trim() || undefined;
      }
      if (canEditPayroll) {
        updates.payModel = selectedPayModel;
        updates.baseRate = selectedPayModel === 'percentage' ? 0 : parseStaffRate(staffBaseRate);
        updates.overtimeRate = undefined;
        updates.doctorCommissionRate = selectedPayModel === 'percentage' ? parsedCommission : undefined;
        updates.bankInfo = staffBankInfo.trim() || undefined;
      }
      const saved = Object.keys(updates).length > 0 && updateStaff(editingStaffId, updates);
      if (!saved) { alert('ویرایش انجام نشد؛ مجوز و اطلاعات را بررسی کنید.'); return; }
      setIsAddStaffModalOpen(false); setEditingStaffId(null); alert('اطلاعات مجاز پرسنل با موفقیت ویرایش شد.'); return;
    }

    let loginUsername = '';
    const loginPassword = newUserPassword;
    const assignableNewPermissions = selectedNewPermissions.filter(canAssignPermission);
    if (createLoginUser) {
      if (selectedRole === 'manager') { alert('ساخت حساب مدیر از این مسیر مجاز نیست؛ مدیر اولیه باید در راه‌اندازی ساخته شود.'); return; }
      if (assignableNewPermissions.length === 0) { alert('برای حساب جدید، حداقل یک مجوز قابل واگذاری را صریحاً انتخاب کنید.'); return; }
      if (currentUser?.role !== 'manager') {
        alert('ساخت حساب ورود فقط توسط مدیر مطب امکان‌پذیر است. مشخصات پرسنل ثبت نشد.');
        return;
      }
      loginUsername = newUsername.trim().toLowerCase();
      if (!/^[a-zA-Z0-9._-]{3,32}$/.test(loginUsername) ||
          users.some((user) => user.username.trim().toLowerCase() === loginUsername)) {
        alert('نام کاربری معتبر و غیرتکراری وارد کنید (۳ تا ۳۲ نویسه انگلیسی).');
        return;
      }
      if (loginPassword.length < 5 || loginPassword.length > 128 || loginPassword !== newUserPasswordConfirm) {
        alert('رمز ورود باید بین ۵ تا ۱۲۸ نویسه باشد و تکرار آن دقیقاً با رمز اصلی مطابقت داشته باشد.');
        return;
      }
    }

    const parsedRate = canEditPayroll && selectedPayModel !== 'percentage' ? parseStaffRate(staffBaseRate) : 0;

    const roleTitles: Record<UserRole, string> = {
      manager: 'مدیر کلینیک',
      doctor: 'دندان‌پزشک',
      insurance_manager: 'مسئول بیمه',
      receptionist: 'منشی و پذیرش',
      accountant: 'حسابدار',
      assistant: 'دستیار دندان‌پزشک',
      tech_admin: 'مسئول فنی',
      software_support: 'پشتیبان نرم‌افزار',
    };
    const newStaff = addStaff({
      fullName: staffFullName.trim(),
      nationalId: toEnglishDigits(staffNationalId).trim(),
      phone: staffPhone.trim(),
      role: selectedRole,
      payModel: canEditPayroll ? selectedPayModel : 'fixed',
      baseRate: parsedRate,
      overtimeRate: undefined,
      doctorCommissionRate: canEditPayroll && selectedPayModel === 'percentage' ? parsedCommission : undefined,
      status: 'active',
      startDateJalali: getCurrentJalaliDate(),
      ...(canEditPayroll && staffBankInfo.trim() ? { bankInfo: staffBankInfo.trim() } : {}),
      ...(canEditStaff && staffNotesInput.trim() ? { notes: staffNotesInput.trim() } : {}),
    });
    if (!newStaff) {
      alert('ثبت پرسنل انجام نشد؛ مجوز، کد ملی، تاریخ شروع، مدل پرداخت، حقوق پایه و درصد کارانه را بررسی کنید.');
      return;
    }
    if (createLoginUser) {
      const createdUser = await addUser({
        username: loginUsername,
        fullName: staffFullName.trim(),
        role: selectedRole,
        roleTitle: roleTitles[selectedRole],
        staffId: newStaff.id,
        permissions: assignableNewPermissions,
        isActive: true,
        password: loginPassword,
        mustChangePassword: true,
      });
      if (!createdUser) {
        alert('پرونده پرسنل ثبت شد اما حساب ورود ساخته نشد؛ می‌توانید حساب را بعداً از مدیریت کاربران ایجاد کنید.');
        return;
      }
    }

    if (createLoginUser) {
      try { await navigator.clipboard.writeText(loginPassword); } catch { /* password remains visible in the confirmation */ }
    }
    alert(createLoginUser
      ? `پرسنل "${staffFullName}" و حساب ورود با موفقیت ثبت شدند.\nنام کاربری: ${loginUsername}\nرمز اولیه: ${loginPassword}\nرمز در کلیپ‌بورد کپی شد (در صورت پشتیبانی سیستم). کاربر باید در اولین ورود رمز خود را تغییر دهد.`
      : `پرسنل "${staffFullName}" با موفقیت تعریف شد.`);
    setIsAddStaffModalOpen(false);
    // Reset
    setStaffFullName('');
    setStaffNationalId('');
    setStaffPhone('');
    setStaffBankInfo('');
    setStaffNotesInput('');
    setNewUsername('');
    setNewUserPassword('');
    setNewUserPasswordConfirm('');
    setCreateLoginUser(false);
    setSelectedNewPermissions([]);
  };

  const handleOpenPermissionsModal = (user: User) => {
    setEditingUser(user);
    setEditPermissions([...user.permissions]);
  };

  const handleSavePermissions = () => {
    if (!editingUser) return;
    const saved = updateUserPermissions(editingUser.id, editPermissions.filter(canAssignPermission));
    if (!saved) {
      alert('ذخیره مجوزها انجام نشد. حساب مدیر یا مجوزهای این کاربر قابل تغییر نیست.');
      return;
    }
    alert(`مجوزهای کاربر "${editingUser.fullName}" با موفقیت ذخیره شد.`);
    setEditingUser(null);
  };

  const handleTogglePermission = (permKey: Permission) => {
    if (!canAssignPermission(permKey)) return;
    setEditPermissions((previous) => previous.includes(permKey)
      ? previous.filter((permission) => permission !== permKey)
      : [...previous, permKey]);
  };

  const handleToggleNewPermission = (permKey: Permission) => {
    if (!canAssignPermission(permKey)) return;
    setSelectedNewPermissions((previous) => previous.includes(permKey)
      ? previous.filter((permission) => permission !== permKey)
      : [...previous, permKey]);
  };

  const handleToggleUserActive = (user: User) => {
    updateUser(user.id, { isActive: !user.isActive });
  };

  const handleToggleStaffActive = (staff: Staff) => {
    updateStaff(staff.id, { status: staff.status === 'active' ? 'inactive' : 'active' });
  };

  return (
    <div className="space-y-4">
      {/* Top Header */}
      <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-[#F4F3F8]">مدیریت پرسنل، دسترسی‌ها و شیفت‌ها</h2>
          <p className="text-xs text-[#B9B8C8]">
            تعریف پرسنل جدید، کنترل دقیق مجوزها (Checkboxes)، وضعیت فعال/غیرفعال، شیفت دستیاران و کارکرد
          </p>
        </div>

        <div className="flex items-center gap-2">
          {canCreateStaff && (
            <button
              onClick={handleOpenAddStaff}
              className="h-10 px-4 bg-[#2EC4A6] hover:bg-[#25b094] text-[#171821] text-xs font-bold rounded-xl flex items-center gap-2 shadow-md cursor-pointer transition-colors"
            >
              <UserPlus size={16} />
              <span>تعریف پرسنل جدید</span>
            </button>
          )}
          {canCreateShifts && (
            <button
              onClick={handleOpenAddShift}
              className="h-10 px-4 bg-[#59A7F5] hover:bg-[#4B96E2] text-white text-xs font-bold rounded-xl flex items-center gap-2 shadow-md shadow-[#59A7F5]/20 cursor-pointer transition-colors"
            >
              <Plus size={16} />
              <span>ثبت شیفت دستیار</span>
            </button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-[#30323E] pb-2 text-xs font-medium overflow-x-auto">
        {canViewShifts && <button
          onClick={() => setActiveTab('shifts')}
          className={`px-4 py-2 rounded-xl transition-colors cursor-pointer shrink-0 ${
            activeTab === 'shifts' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          شیفت‌های کاری و حضور و غیاب
        </button>}
        {canViewStaffDirectory && <button
          onClick={() => setActiveTab('directory')}
          className={`px-4 py-2 rounded-xl transition-colors cursor-pointer shrink-0 ${
            activeTab === 'directory' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          فهرست پرسنل مطب ({toPersianDigits(staffList.length)})
        </button>}
        {canViewPayroll && (
          <button
            onClick={() => setActiveTab('payroll')}
            className={`px-4 py-2 rounded-xl transition-colors cursor-pointer shrink-0 ${
              activeTab === 'payroll' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
            }`}
          >
            گزارش حقوق و کارانه
          </button>
        )}
        {canViewUsers && (
          <button
            onClick={() => setActiveTab('users')}
            className={`px-4 py-2 rounded-xl transition-colors cursor-pointer shrink-0 flex items-center gap-1.5 ${
              activeTab === 'users' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
            }`}
          >
            <Shield size={14} />
            <span>کاربران سیستم و دسترسی‌ها ({toPersianDigits(users.length)})</span>
          </button>
        )}

      </div>

      {!canViewShifts && !canViewStaffDirectory && !canViewPayroll && !canViewUsers && canCreateStaff && (
        <div className="rounded-2xl border border-dashed border-[#3D4050] bg-[#242631]/70 px-5 py-8 text-center">
          <UserPlus size={24} className="mx-auto text-[#2EC4A6]" />
          <h3 className="mt-3 text-sm font-bold text-[#F4F3F8]">دسترسی ایجاد پرسنل</h3>
          <p className="mx-auto mt-1 max-w-md text-xs leading-6 text-[#A6A5B5]">
            این حساب فقط مجوز ایجاد پرسنل دارد و به فهرست سایر کارکنان، شیفت‌ها، حقوق یا حساب‌های کاربری دسترسی ندارد.
          </p>
          <button
            type="button"
            onClick={handleOpenAddStaff}
            className="mt-4 h-10 rounded-xl bg-[#2EC4A6] px-4 text-xs font-bold text-[#171821] transition hover:bg-[#25b094]"
          >
            تعریف پرسنل جدید
          </button>
        </div>
      )}

      {/* TAB 1: SHIFTS */}
      {activeTab === 'shifts' && canViewShifts && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
            <h3 className="text-sm font-bold text-[#F4F3F8]">جدول شیفت‌های کاری ثبت شده</h3>
            <span className="text-xs text-[#85869A]">قانون: پوشش همزمان ۲ پزشک = ۲ واحد شیفت</span>
          </div>

          <div className="overflow-x-auto text-xs">
            <table className="w-full text-right">
              <thead>
                <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                  <th className="py-2.5">تاریخ</th>
                  <th className="py-2.5">نام دستیار / پرسنل</th>
                  <th className="py-2.5">ساعت کار</th>
                  <th className="py-2.5">پزشک(های) تحت پوشش</th>
                  <th className="py-2.5">واحد شیفت محاسباتی</th>
                  <th className="py-2.5">اضافه‌کاری</th>
                  <th className="py-2.5">وضعیت حضور</th>
                  <th className="py-2.5">توضیحات</th>
                  {canDeleteShifts && <th className="py-2.5">عملیات</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#30323E]/50">
                {shifts.map((sh) => (
                  <tr key={sh.id} className="hover:bg-[#2B2D39]/40">
                    <td className="py-3 font-medium tabular-nums">{canEditShifts ? <input aria-label={`تاریخ شیفت ${sh.staffName}`} defaultValue={sh.dateJalali} onBlur={(e) => { if (e.target.value !== sh.dateJalali) { if (!updateShiftDate(sh.id, e.target.value)) { alert('تاریخ شمسی معتبر وارد کنید (مثال: ۱۴۰۵/۰۸/۲۰).'); e.currentTarget.value = sh.dateJalali; } } }} className="w-28 bg-[#343644] border border-[#3D4050] rounded px-2 py-1" /> : toPersianDigits(sh.dateJalali)}</td>
                    <td className="py-3 font-bold text-[#F4F3F8]">{sh.staffName}</td>
                    <td className="py-3 tabular-nums text-[#B9B8C8]">{toPersianDigits(sh.startTime)} الی {toPersianDigits(sh.endTime)}</td>
                    <td className="py-3">
                      <div className="flex flex-wrap gap-1">
                        {sh.doctorNames.map((dName, i) => (
                          <span key={i} className="px-2 py-0.5 rounded-md bg-[#2B2D39] text-[#F4F3F8] border border-[#3D4050]">
                            {dName}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-3">
                      <span className={`px-2 py-0.5 rounded-md font-bold tabular-nums ${
                        sh.shiftUnits > 1 ? 'bg-[#59A7F5]/20 text-[#59A7F5] border border-[#59A7F5]/30' : 'text-[#F4F3F8]'
                      }`}>
                        {toPersianDigits(sh.shiftUnits)} واحد شیفت
                      </span>
                    </td>
                    <td className="py-3 tabular-nums text-[#B9B8C8]">{toPersianDigits(sh.overtimeHours)} ساعت</td>
                    <td className="py-3">
                      {canEditShifts ? (
                        <select
                          value={sh.presence}
                          onChange={(e) => updateShiftPresence(sh.id, e.target.value as any)}
                          className="h-8 bg-[#343644] border border-[#3D4050] rounded-lg px-2 text-[11px] text-[#F4F3F8] cursor-pointer"
                        >
                          <option value="present">حاضر در مطب</option>
                          <option value="absent">غایب</option>
                          <option value="leave">مرخصی</option>
                          <option value="delay">تأخیر</option>
                        </select>
                      ) : (
                        <span className="text-[#B9B8C8]">{sh.presence === 'present' ? 'حاضر' : sh.presence === 'absent' ? 'غایب' : sh.presence === 'leave' ? 'مرخصی' : 'تأخیر'}</span>
                      )}
                    </td>
                    <td className="py-3 text-[#85869A] text-[11px]">{sh.notes || '—'}</td>
                    {canDeleteShifts && (
                      <td className="py-3">
                        <button
                          type="button"
                          aria-label={`حذف شیفت ${sh.staffName}`}
                          onClick={() => {
                            if (!window.confirm('این شیفت حذف شود؟ اگر حقوق ماه مربوطه پرداخت شده باشد، حذف مجاز نیست.')) return;
                            if (!deleteShift(sh.id)) alert('حذف شیفت انجام نشد؛ مجوز یا وضعیت تسویه حقوق را بررسی کنید.');
                          }}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#EF5B6B]/30 bg-[#EF5B6B]/10 text-[#F28B96] transition hover:bg-[#EF5B6B]/20"
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: STAFF DIRECTORY */}
      {activeTab === 'directory' && canViewStaffDirectory && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
            <h3 className="text-sm font-bold text-[#F4F3F8]">
              راهنمای پرسنل مطب، وضعیت فعالیت و مدل‌های پرداخت
            </h3>
            {canCreateStaff && (
              <button
                onClick={handleOpenAddStaff}
                className="px-3 py-1.5 bg-[#59A7F5] text-white rounded-xl text-xs font-bold hover:bg-[#4B96E2] flex items-center gap-1 cursor-pointer"
              >
                <Plus size={14} />
                <span>افزودن پرسنل جدید</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            {staffList.map((st) => (
              <div key={st.id} className="p-4 rounded-xl bg-[#2B2D39] border border-[#3D4050] space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="font-bold text-sm text-[#F4F3F8]">{st.fullName}</h4>
                    <span className="text-[11px] text-[#85869A]">تاریخ شروع: {toPersianDigits(st.startDateJalali)}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                      st.role === 'doctor'
                        ? 'bg-[#2B2D39] text-[#59A7F5]'
                        : st.role === 'assistant'
                        ? 'bg-blue-500/20 text-blue-300'
                        : 'bg-emerald-500/20 text-emerald-300'
                    }`}>
                      {STAFF_ROLE_LABELS[st.role] || 'پرسنل'}
                    </span>
                    <div className="flex items-center gap-1">
                      {(canEditStaff || canEditPayroll) && <button type="button" onClick={() => handleOpenEditStaff(st)} title="ویرایش اطلاعات پرسنل" className="px-2 py-0.5 rounded text-[10px] bg-[#343644] text-[#B9B8C8] cursor-pointer">ویرایش</button>}
                      {((st.status === 'active' && canDeleteStaff) || (st.status !== 'active' && canEditStaff)) ? (
                        <button
                          onClick={() => handleToggleStaffActive(st)}
                          title={st.status === 'active' ? 'غیرفعال‌سازی پرسنل' : 'فعال‌سازی پرسنل'}
                          className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition-colors ${
                            st.status === 'active' ? 'bg-[#2EC4A6]/20 text-[#2EC4A6]' : 'bg-red-500/20 text-red-300'
                          }`}
                        >
                          {st.status === 'active' ? 'فعال' : 'غیرفعال'}
                        </button>
                      ) : (
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${st.status === 'active' ? 'bg-[#2EC4A6]/20 text-[#2EC4A6]' : 'bg-red-500/20 text-red-300'}`}>
                          {st.status === 'active' ? 'فعال' : 'غیرفعال'}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="text-[#85869A] space-y-1.5 pt-2 border-t border-[#3D4050]/50">
                  {canViewNationalId && (
                    <div className="flex justify-between">
                      <span>کد ملی:</span>
                      <span className="text-[#B9B8C8] tabular-nums">{toPersianDigits(st.nationalId)}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span>شماره تماس:</span>
                    <span className="text-[#B9B8C8] tabular-nums">{toPersianDigits(st.phone)}</span>
                  </div>
                  {canViewStaffCompensation && (
                    <>
                      <div className="flex justify-between">
                        <span>مدل پرداخت:</span>
                        <span className="text-[#F4F3F8] font-semibold">
                          {st.payModel === 'shift' ? 'حقوق بر مبنای شیفت' : st.payModel === 'fixed' ? 'حقوق ثابت ماهیانه' : st.payModel === 'fixed_overtime' ? 'ثابت + اضافه‌کاری' : 'ساعتی'}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>نرخ پایه:</span>
                        <span className="text-[#2EC4A6] font-bold tabular-nums">
                          {st.baseRate > 0 ? `${formatCurrencyWithCommas(st.baseRate)} ریال` : 'کارانه درصدی'}
                        </span>
                      </div>
                      {st.doctorCommissionRate !== undefined && (
                        <div className="flex justify-between">
                          <span>درصد کارانه دندان‌پزشک:</span>
                          <span className="text-[#59A7F5] font-bold tabular-nums">{toPersianDigits(st.doctorCommissionRate)}٪</span>
                        </div>
                      )}
                    </>
                  )}
                  {canViewBankInfo && st.bankInfo && (
                    <div className="flex justify-between text-[11px]">
                      <span>اطلاعات حساب:</span>
                      <span className="text-[#B9B8C8] truncate max-w-[150px]">{st.bankInfo}</span>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: USERS & PERMISSIONS (Section 14.13) */}
      {activeTab === 'users' && canViewUsers && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#30323E]">
            <div>
              <h3 className="text-sm font-bold text-[#F4F3F8]">
                کاربران سیستم و مدیریت دسترسی‌ها (Permission Matrix)
              </h3>
              <p className="text-xs text-[#85869A]">
                تعیین نقش، وضعیت فعال/غیرفعال، و تخصیص دقیق مجوزها با چک‌باکس‌های اختصاصی
              </p>
            </div>
            {isManager && (
              <button
                onClick={handleOpenAddStaff}
                className="px-3 py-1.5 bg-[#59A7F5] text-white rounded-xl text-xs font-bold hover:bg-[#4B96E2] flex items-center gap-1 cursor-pointer self-start sm:self-auto"
              >
                <UserPlus size={14} />
                <span>تعریف کاربر جدید</span>
              </button>
            )}
          </div>

          <div className="overflow-x-auto text-xs">
            <table className="w-full text-right">
              <thead>
                <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                  <th className="py-2.5">نام و نام خانوادگی</th>
                  <th className="py-2.5">نام کاربری</th>
                  <th className="py-2.5">نقش سیستمی</th>
                  <th className="py-2.5">تعداد مجوزهای فعال</th>
                  <th className="py-2.5">وضعیت حساب</th>
                  <th className="py-2.5 text-center">عملیات دسترسی</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#30323E]/50">
                {users.map((usr) => (
                  <tr key={usr.id} className="hover:bg-[#2B2D39]/40">
                    <td className="py-3 font-bold text-[#F4F3F8]">{usr.fullName}</td>
                    <td className="py-3 font-mono text-[#59A7F5]">{usr.username}</td>
                    <td className="py-3">
                      <span className="px-2 py-0.5 rounded-md bg-[#2B2D39] text-[#59A7F5] text-[11px] font-semibold">
                        {usr.roleTitle}
                      </span>
                    </td>
                    <td className="py-3">
                      <span className="px-2 py-0.5 rounded-md bg-[#2B2D39] text-[#2EC4A6] font-bold tabular-nums border border-[#3D4050]">
                        {toPersianDigits(usr.permissions.length)} مجوز
                      </span>
                    </td>
                    <td className="py-3">
                      {isManager ? (
                        <button
                          onClick={() => handleToggleUserActive(usr)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors flex items-center gap-1 ${
                            usr.isActive
                              ? 'bg-[#2EC4A6]/20 text-[#2EC4A6] hover:bg-[#2EC4A6]/30'
                              : 'bg-red-500/20 text-red-300 hover:bg-red-500/30'
                          }`}
                        >
                          <Power size={12} />
                          <span>{usr.isActive ? 'حساب فعال' : 'غیرفعال'}</span>
                        </button>
                      ) : (
                        <span className={usr.isActive ? 'text-[#2EC4A6]' : 'text-red-300'}>
                          {usr.isActive ? 'حساب فعال' : 'غیرفعال'}
                        </span>
                      )}
                    </td>
                    <td className="py-3 text-center">
                      {isManager ? (
                        <div className="flex items-center justify-center gap-2">
                          {usr.role !== 'manager' && usr.id !== currentUser?.id && (
                            <button type="button" onClick={() => void handleResetUserPassword(usr)} className="px-2 py-1.5 rounded-lg bg-[#343644] text-[#F5B544] border border-[#3D4050]">
                              بازنشانی رمز
                            </button>
                          )}
                          {usr.role !== 'manager' && usr.id !== currentUser?.id && <button
                            type="button"
                            onClick={() => handleOpenPermissionsModal(usr)}
                            className="px-3 py-1.5 bg-[#343644] hover:bg-[#3D4050] text-[#F4F3F8] rounded-xl font-medium transition-colors flex items-center gap-1.5 mx-auto cursor-pointer border border-[#3D4050]"
                          >
                            <Shield size={13} className="text-[#59A7F5]" />
                            <span>ویرایش مجوزها (چک‌باکس‌ها)</span>
                          </button>}
                        </div>
                      ) : (
                        <span className="text-[10px] text-[#85869A]">فقط مشاهده</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: PAYROLL */}
      {activeTab === 'payroll' && canViewPayroll && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-4">
          <h3 className="text-sm font-bold text-[#F4F3F8] pb-3 border-b border-[#30323E]">
            محاسبه حقوق و کارکرد ماهیانه پرسنل بر اساس مدل پرداخت
          </h3>

          <div className="flex items-center justify-between gap-3 text-xs">
            <label className="text-[#B9B8C8]">ماه محاسبه (شمسی)
              <input value={payrollMonth} onChange={(e) => setPayrollMonth(e.target.value)} placeholder="۱۴۰۵/۰۸" className="mr-2 h-9 w-28 rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-[#F4F3F8]" dir="ltr" />
            </label>
            <span className="text-[#85869A]">حقوق ثابت، شیفتی و ساعتی جداگانه محاسبه می‌شود.</span>
          </div>
          <div className="overflow-x-auto text-xs">
            <table className="w-full text-right">
              <thead>
                <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                  <th className="py-2.5">نام پرسنل</th>
                  <th className="py-2.5">شیفت‌های ساده</th>
                  <th className="py-2.5">شیفت‌های دوپزشکه</th>
                  <th className="py-2.5">واحد شیفت / ساعت</th>
                  <th className="py-2.5">مدل و نرخ پرداخت</th>
                  <th className="py-2.5">حقوق قابل پرداخت (ریال)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#30323E]/50">
                {payrollStaff.map((ast) => {
                  const astShifts = shifts.filter((s) => s.staffId === ast.id && s.presence === 'present' && toEnglishDigits(s.dateJalali).startsWith(payrollMonth));
                  const singleShifts = astShifts.filter((s) => s.shiftUnits === 1).length;
                  const dualShifts = astShifts.filter((s) => s.shiftUnits >= 2).length;
                  const totalUnits = astShifts.reduce((s, sh) => s + sh.shiftUnits, 0);
                  const rate = ast.baseRate || 0;
                  const overtimeHoursTotal = astShifts.reduce((sum, shift) => sum + Math.max(0, shift.overtimeHours || 0), 0);
                  const workedHours = astShifts.reduce((sum, shift) => {
                    const parseTime = (value: string) => {
                      const [hours, minutes] = value.replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))).replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit))).split(':').map(Number);
                      return Number.isFinite(hours) && Number.isFinite(minutes) ? hours * 60 + minutes : 0;
                    };
                    const duration = Math.max(0, parseTime(shift.endTime) - parseTime(shift.startTime));
                    return sum + duration / 60;
                  }, 0);
                  const totalPay = ast.payModel === 'fixed'
                    ? rate
                    : ast.payModel === 'fixed_overtime'
                      ? calculateFixedOvertimePayroll(rate, overtimeHoursTotal, ast.overtimeRate || 0)
                      : ast.payModel === 'hourly'
                        ? (workedHours + overtimeHoursTotal) * rate
                        : totalUnits * rate;
                  const monthAdjustments = ast.payrollAdjustments?.filter((item) => toEnglishDigits(item.dateJalali).startsWith(payrollMonth)) || [];
                  const adjustmentAdditions = monthAdjustments.filter((item) => item.direction === 'addition').reduce((sum, item) => sum + item.amount, 0);
                  const adjustmentDeductions = monthAdjustments.filter((item) => item.direction === 'deduction' && item.deductFromSalary === true).reduce((sum, item) => sum + item.amount, 0);
                  const employeeDiscounts = payments.filter((payment) => payment.discountCategory === 'employee' && payment.discountEmployeeId === ast.id && toEnglishDigits(payment.dateJalali).startsWith(payrollMonth));
                  const employeeDiscountDeductions = employeeDiscounts.filter((payment) => payment.discountDeductFromSalary).reduce((sum, payment) => sum + payment.discount, 0);
                  const finalPay = Math.max(0, totalPay + adjustmentAdditions - adjustmentDeductions - employeeDiscountDeductions);
                  const payLabel = ast.payModel === 'fixed' ? 'حقوق ثابت ماهانه' : ast.payModel === 'fixed_overtime' ? `ثابت + ${formatCurrencyWithCommas(ast.overtimeRate || 0)} ریال/ساعت اضافه‌کاری` : ast.payModel === 'hourly' ? 'حقوق ساعتی' : 'حقوق شیفتی';

                  return (
                    <tr key={ast.id} className="hover:bg-[#2B2D39]/40">
                      <td className="py-3 font-bold text-[#F4F3F8]">
                        <div>{ast.fullName}</div>
                        <div className="mt-1 flex flex-wrap items-center gap-3">
                          <button type="button" onClick={() => { const paidMonths=(ast.payrollPayments||[]).map((payment)=>toEnglishDigits(payment.periodKey||'')).filter((month)=>/^\d{4}\/(0[1-9]|1[0-2])$/.test(month)).sort(); setPayrollSlipStaffId(ast.id); setPayrollMonth(paidMonths[paidMonths.length-1]||toEnglishDigits(ast.startDateJalali).slice(0,7)); setAdjustmentDate(getCurrentJalaliDate()); setPayrollPaymentAmount(''); setPayrollPaymentMethod(payrollPaymentMethods[0] || ''); setPayrollPaymentNote(''); }} className="text-[10px] text-[#59A7F5] hover:text-[#59A7F5]">مشاهده فیش جزئیات</button>
                          {canEditPayroll && <button type="button" onClick={() => handleOpenEditStaff(ast)} className="text-[10px] text-[#F5B544] hover:text-[#F7CA72]">ویرایش نرخ حقوق</button>}
                        </div>
                      </td>
                      <td className="py-3 tabular-nums">{ast.payModel === 'fixed' || ast.payModel === 'fixed_overtime' ? '—' : `${toPersianDigits(singleShifts)} شیفت`}</td>
                      <td className="py-3 tabular-nums font-semibold text-[#59A7F5]">{ast.payModel === 'fixed' || ast.payModel === 'fixed_overtime' ? '—' : `${toPersianDigits(dualShifts)} شیفت (۲ پزشک)`}</td>
                      <td className="py-3 font-bold text-[#F4F3F8] tabular-nums">{ast.payModel === 'hourly' || ast.payModel === 'fixed_overtime' ? `${toPersianDigits(workedHours.toFixed(1))} ساعت` : ast.payModel === 'fixed' ? 'ماهانه' : `${toPersianDigits(totalUnits)} واحد`}</td>
                      <td className="py-3 tabular-nums text-[#B9B8C8]">{payLabel} · {formatCurrencyWithCommas(rate)}</td>
                      <td className="py-3 font-bold text-[#2EC4A6] tabular-nums text-sm">{formatCurrencyWithCommas(Math.round(finalPay))} ریال
                        {(adjustmentAdditions + adjustmentDeductions + employeeDiscountDeductions) > 0 && <div className="mt-1 text-[10px] text-[#85869A]">افزایش: {formatCurrencyWithCommas(adjustmentAdditions)} · کسری: {formatCurrencyWithCommas(adjustmentDeductions + employeeDiscountDeductions)}</div>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'payroll' && canViewPayroll && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-4">
          <div className="rounded-xl border border-[#3D4050] bg-[#242631] p-4"><span className="text-[11px] text-[#85869A]">مجموع کل واریزی حقوق کارکنان در تمام دوره‌ها</span><strong className="mt-1 block text-lg text-[#2EC4A6]">{formatToman(staffList.reduce((sum,person)=>sum+(person.payrollPayments||[]).reduce((inner,payment)=>inner+payment.amount,0),0))} ریال</strong></div>
        </div>
      )}
      {activeTab === 'payroll' && canViewPayroll && (
        <section className="mt-4 rounded-2xl border border-[#3D4050] bg-[#242631] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-sm font-bold text-[#F4F3F8]">گزارش سالانه پرداخت حقوق کارکنان</h3><p className="mt-1 text-[11px] text-[#85869A]">جمع مبالغ واقعاً واریزشده به کارکنان</p></div><select value={payrollYear} onChange={(event) => setPayrollYear(event.target.value)} className="h-9 rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-xs text-[#F4F3F8]">{Array.from({length:6},(_,index)=>Number(toEnglishDigits(getCurrentJalaliDate()).slice(0,4))-index).map((year)=><option key={year} value={String(year)}>{toPersianDigits(year)}</option>)}</select></div>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <div className="space-y-2"><h4 className="text-xs font-bold text-[#B9B8C8]">کارکنان</h4><div className="overflow-x-auto"><table className="w-full text-right text-xs"><thead><tr className="border-b border-[#3D4050] text-[#85869A]"><th className="py-2">نام</th><th>تعداد واریز</th><th>جمع پرداختی (ریال)</th></tr></thead><tbody className="divide-y divide-[#30323E]">{staffList.filter((person)=>person.role!=='doctor').map((person)=>{const rows=(person.payrollPayments||[]).filter((payment)=>payment.periodKey.startsWith(payrollYear));const total=rows.reduce((sum,payment)=>sum+payment.amount,0);return <tr key={person.id}><td className="py-2">{person.fullName}</td><td>{toPersianDigits(rows.length)}</td><td className="font-semibold text-[#2EC4A6]">{formatToman(total)} ریال</td></tr>;})}</tbody></table></div></div>
          </div>
        </section>
      )}

      {payrollSlipStaff && activeTab === 'payroll' && (
        <div className="fixed inset-0 z-[70] bg-black/70 backdrop-blur-xs flex items-start justify-center overflow-y-auto p-3 sm:p-5">
          <div id="staff-payroll-slip" className="print-surface staff-payroll-print-surface w-full max-w-3xl max-h-[calc(100vh-1.5rem)] overflow-y-auto rounded-2xl border border-[#3D4050] bg-[#242631] p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-[#3D4050] pb-3">
              <div><h3 className="font-bold text-[#F4F3F8]">فیش حقوقی تفصیلی · {payrollSlipStaff.fullName}</h3><div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#85869A]"><span>ماه فیش:</span><select value={payrollMonth} onChange={(event) => setPayrollMonth(event.target.value)} className="h-8 rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-[#F4F3F8]" dir="ltr">{payrollPaymentMonthOptions.map((month) => <option key={month} value={month}>{toPersianDigits(month)}</option>)}</select><span>· تاریخ صدور {toPersianDigits(getCurrentJalaliDate())}</span></div></div>
              <div className="no-print flex gap-2">
                {canPrintPayrollDocuments && <button type="button" onClick={() => printElement('.staff-payroll-print-surface')} className="h-9 px-3 rounded-lg bg-[#2B2D39] text-[#59A7F5] text-xs flex items-center gap-1"><Printer size={14}/> چاپ فیش</button>}
                <button type="button" onClick={() => setPayrollSlipStaffId(null)} className="h-9 px-3 rounded-lg bg-[#343644] text-[#F4F3F8] text-xs">بستن</button>
              </div>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
              <div className="rounded-lg bg-[#171821] p-3"><span className="text-[#85869A]">حقوق بر اساس کارکرد</span><b className="block mt-1 text-[#F4F3F8]">{formatToman(payrollSlipBasePay)} ریال</b></div>
              <div className="rounded-lg bg-[#171821] p-3"><span className="text-[#85869A]">اقلام افزایشی</span><b className="block mt-1 text-[#2EC4A6]">{formatToman(payrollSlipAdditions)} ریال</b></div>
              <div className="rounded-lg bg-[#171821] p-3"><span className="text-[#85869A]">کسورات قابل اعمال</span><b className="block mt-1 text-[#EF5B6B]">{formatToman(payrollSlipDeductions + payrollSlipSalaryDiscounts)} ریال</b></div>
              <div className="rounded-lg bg-[#171821] p-3"><span className="text-[#85869A]">خالص حقوق ماه</span><b className="block mt-1 text-[#2EC4A6]">{formatToman(payrollSlipNet)} ریال</b></div>
              <div className="rounded-lg bg-[#171821] p-3"><span className="text-[#85869A]">واریزشده</span><b className="block mt-1 text-[#2EC4A6]">{formatToman(payrollSlipPaid)} ریال</b></div>
              <div className="rounded-lg bg-[#171821] p-3"><span className="text-[#85869A]">مانده حقوق</span><b className="block mt-1 text-[#F5B544]">{formatToman(payrollSlipRemaining)} ریال</b></div>
            </div>
            <div className="rounded-xl border border-[#3D4050] bg-[#2B2D39] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2"><h4 className="font-bold text-sm text-[#F4F3F8]">سوابق واریز حقوق</h4><span className="text-[11px] text-[#85869A]">دوره {toPersianDigits(payrollMonth)}</span></div>
              <p className="rounded-lg border border-[#59A7F5]/25 bg-[#59A7F5]/5 px-3 py-2 text-xs text-[#B9B8C8]">ثبت تمام واریزهای حقوق کارکنان از مسیر حسابداری ← حقوق و دستمزد انجام می‌شود تا مانده‌های انتقالی و ترتیب ماه‌ها یکپارچه کنترل شوند.</p>
              <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-right text-xs"><thead><tr className="border-b border-[#3D4050] text-[#85869A]"><th className="py-2">تاریخ واریز</th><th>روش</th><th>مبلغ (ریال)</th><th>واریزکننده</th><th>شرح</th></tr></thead><tbody className="divide-y divide-[#30323E]">
                {payrollSlipPayments.map((payment) => <tr key={payment.id}><td className="py-2">{toPersianDigits(payment.paidAtJalali)}</td><td>{payment.method}</td><td className="font-semibold text-[#2EC4A6]">{formatToman(payment.amount)} ریال</td><td>{payment.paidBy}</td><td>{payment.note || '—'}</td></tr>)}
                {payrollSlipPayments.length === 0 && <tr><td colSpan={5} className="py-4 text-center text-[#85869A]">برای این ماه واریزی ثبت نشده است.</td></tr>}
              </tbody></table></div>
            </div>
            <div className="flex items-center justify-between gap-2"><h4 className="font-bold text-sm text-[#F4F3F8]">ریز اقلام حقوقی</h4></div>
            <div className="overflow-x-auto"><table className="w-full text-right text-xs"><thead><tr className="text-[#85869A] border-b border-[#3D4050]"><th className="py-2">تاریخ</th><th className="py-2">نوع</th><th className="py-2">شرح و دلیل</th><th className="py-2">مبلغ (ریال)</th><th className="py-2 no-print">تصمیم کسر</th></tr></thead><tbody className="divide-y divide-[#30323E]">
              {payrollSlipAdjustments.map((item) => <tr key={item.id}><td className="py-2 tabular-nums">{toPersianDigits(item.dateJalali)}</td><td className="py-2">{item.category === 'fine' ? 'جریمه' : item.category === 'personal_service' ? 'خدمت شخصی' : item.category === 'family_service' ? 'خدمت اعضای خانواده' : item.category === 'bonus' ? 'پاداش / اضافه' : 'سایر'}</td><td className="py-2">{item.reason}<small className="block text-[#85869A]">ثبت‌کننده: {item.createdBy}</small></td><td className={`py-2 font-semibold ${item.direction === 'deduction' ? 'text-[#EF5B6B]' : 'text-[#2EC4A6]'}`}>{item.direction === 'deduction' ? '−' : '+'}{formatToman(item.amount)}{item.direction === 'deduction' ? item.deductFromSalary ? ' · کسرشده' : ' · در انتظار تصمیم' : ''}</td><td className="py-2 no-print">{canApprovePayroll && item.direction === 'deduction' && <button type="button" onClick={() => { const ok=setPayrollAdjustmentDeduction(payrollSlipStaff.id,item.id,!item.deductFromSalary); if(!ok) alert('ذخیره تصمیم کسر حقوق انجام نشد.'); }} className="rounded-lg bg-[#343644] px-2 py-1 text-[10px] text-[#F4F3F8]">{item.deductFromSalary ? 'لغو کسر' : 'تأیید کسر از حقوق'}</button>}</td></tr>)}
              {payrollSlipEmployeeDiscounts.map((payment) => <tr key={payment.id}><td className="py-2 tabular-nums">{toPersianDigits(payment.dateJalali)}</td><td className="py-2">تخفیف کارکنان</td><td className="py-2">{payment.discountReason || 'تخفیف ثبت‌شده برای کارمند'}<small className="block text-[#85869A]">ثبت‌شده در سوابق کسورات حقوق</small></td><td className="py-2 font-semibold text-[#F5B544]">{formatToman(payment.discount)}{payment.discountDeductFromSalary ? ' (کسر شد)' : ' (اطلاعاتی)'}</td><td className="py-2 no-print">—</td></tr>)}
              {payrollSlipAdjustments.length === 0 && payrollSlipEmployeeDiscounts.length === 0 && <tr><td colSpan={5} className="py-5 text-center text-[#85869A]">برای این دوره قلم اضافه یا کسری ثبت نشده است.</td></tr>}
            </tbody></table></div>
            {canManagePayrollAdjustments && <div className="no-print rounded-xl border border-[#3D4050] bg-[#2B2D39] p-4 space-y-3">
              <h4 className="font-bold text-sm text-[#F4F3F8]">ثبت قلم جدید در فیش</h4>
              <form onSubmit={handleSavePayrollAdjustment} className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <label className="text-[#B9B8C8]">نوع قلم<select value={adjustmentCategory} onChange={(e) => { const next=e.target.value as StaffPayrollAdjustment['category']; setAdjustmentCategory(next); setAdjustmentDirection(next==='bonus'?'addition':'deduction'); }} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-[#F4F3F8]"><option value="fine">جریمه / خسارت</option><option value="personal_service">خدمت برای خود کارمند</option><option value="family_service">خدمت برای اعضای خانواده</option><option value="bonus">پاداش / اضافه پرداختی</option><option value="other">سایر</option></select></label>
                {adjustmentCategory==='other' && <label className="text-[#B9B8C8]">اثر بر حقوق<select value={adjustmentDirection} onChange={(e)=>setAdjustmentDirection(e.target.value as StaffPayrollAdjustment['direction'])} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-[#F4F3F8]"><option value="deduction">کسر از حقوق</option><option value="addition">افزایش حقوق</option></select></label>}
                <label className="text-[#B9B8C8]">تاریخ شمسی<input value={adjustmentDate} onChange={(e)=>setAdjustmentDate(toEnglishDigits(e.target.value))} placeholder="۱۴۰۵/۰۸/۱۳" className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-[#F4F3F8]" dir="ltr" /></label>
                <label className="text-[#B9B8C8]">مبلغ (ریال)<input value={adjustmentAmount} onChange={(e)=>setAdjustmentAmount(formatCurrencyWithCommas(e.target.value))} placeholder="مبلغ" className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-[#F4F3F8]" /></label>
                <label className="text-[#B9B8C8] md:col-span-2">دلیل / شرح دقیق<input required value={adjustmentReason} onChange={(e)=>setAdjustmentReason(e.target.value)} placeholder="مثلاً هزینه ترمیم دندان فرزند کارمند یا جریمه تأخیر در تاریخ ..." className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-[#F4F3F8]" /></label>
                <button type="submit" className="h-10 rounded-lg bg-[#59A7F5] px-4 text-white font-semibold md:col-span-2">ثبت در فیش حقوقی</button>
              </form>
            </div>}
            {canApprovePayroll && payrollSlipEmployeeDiscounts.length>0 && <div className="no-print space-y-2"><h4 className="font-bold text-sm text-[#F4F3F8]">تصمیم درباره تخفیف‌های کارکنان</h4>{payrollSlipEmployeeDiscounts.map((payment)=><div key={payment.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#3D4050] p-3 text-xs"><span>{payment.patientName} · {toPersianDigits(payment.dateJalali)} · {formatToman(payment.discount)} ریال</span><button type="button" onClick={()=>setEmployeeDiscountDeduction(payment.id,!payment.discountDeductFromSalary)} className={`h-8 rounded-lg px-3 ${payment.discountDeductFromSalary?'bg-[#EF5B6B]/20 text-[#EF5B6B]':'bg-[#2EC4A6]/20 text-[#2EC4A6]'}`}>{payment.discountDeductFromSalary?'کسر از حقوق فعال است · لغو تصمیم':'اطلاعاتی است · کسر از حقوق شود'}</button></div>)}</div>}
          </div>
        </div>
      )}

      {/* MODAL 1: ADD STAFF & USER (Section 14.13) */}
      {isAddStaffModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-2xl bg-[#242631] border border-[#3D4050] rounded-3xl p-6 shadow-2xl relative text-right text-xs space-y-4 my-8">
            <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
              <div>
                <h3 className="text-sm font-bold text-[#F4F3F8]">{editingStaffId ? 'ویرایش اطلاعات پرسنل' : 'تعریف پرسنل جدید و حساب کاربری'}</h3>
                <p className="text-[11px] text-[#85869A]">ثبت مشخصات، تعیین مدل پرداخت و انتخاب مجوزهای دسترسی</p>
              </div>
              <button onClick={() => setIsAddStaffModalOpen(false)} className="text-[#85869A] hover:text-[#F4F3F8] cursor-pointer">✕</button>
            </div>

            <form onSubmit={handleCreateStaff} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[#B9B8C8] mb-1 font-medium">نام و نام خانوادگی *</label>
                  <input
                    type="text"
                    required
                    readOnly={Boolean(editingStaffId && !canEditStaff)}
                    value={staffFullName}
                    onChange={(e) => setStaffFullName(e.target.value)}
                    placeholder="مثال: مریم قاسمی"
                    className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                  />
                </div>

                <div>
                  <label className="block text-[#B9B8C8] mb-1 font-medium">کد ملی *</label>
                  <input
                    type="text" required={!editingStaffId || canViewNationalId} maxLength={10} inputMode="numeric"
                    readOnly={Boolean(editingStaffId && (!canEditStaff || !canViewNationalId))}
                    value={staffNationalId}
                    onChange={(e) => setStaffNationalId(toEnglishDigits(e.target.value).replace(/[^0-9]/g, '').slice(0,10))}
                    placeholder="۱۰ رقم بدون خط تیره"
                    className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                  />
                </div>

                <div>
                  <label className="block text-[#B9B8C8] mb-1 font-medium">شماره تماس</label>
                  <input
                    type="text"
                    readOnly={Boolean(editingStaffId && !canEditStaff)}
                    value={staffPhone}
                    onChange={(e) => setStaffPhone(e.target.value)}
                    placeholder="۰۹۱۲..."
                    className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                  />
                </div>

                <div>
                  <label className="block text-[#B9B8C8] mb-1 font-medium">نقش سازمانی *</label>
                  <select
                    value={staffRole}
                    disabled={Boolean(editingStaffId && !canEditStaff)}
                    onChange={(e) => {
                      const nextRole = e.target.value as Staff['role'] | '';
                      setStaffRole(nextRole);
                      if (createLoginUser) setSelectedNewPermissions(getSuggestedRolePermissions(nextRole));
                    }}
                    className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8] cursor-pointer"
                  >
                    <option value="">-- انتخاب نقش --</option>
                    <option value="assistant">دستیار دندان‌پزشک</option>
                    <option value="receptionist">منشی و پذیرش</option>
                    <option value="doctor">دندان‌پزشک</option>
                    <option value="insurance_manager">مسئول بیمه</option>
                    <option value="manager">مدیر کلینیک</option>
                    <option value="accountant">حسابدار</option>
                    <option value="tech_admin">مسئول فنی</option>
                  </select>
                </div>

                {canEditPayroll ? (
                  <>
                    <div>
                      <label className="block text-[#B9B8C8] mb-1 font-medium">مدل پرداخت حقوق</label>
                      <select
                        value={staffPayModel}
                        onChange={(e) => setStaffPayModel(e.target.value as Staff['payModel'] | '')}
                        className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8] cursor-pointer"
                      >
                        <option value="">-- انتخاب مدل پرداخت --</option>
                        <option value="shift">شیفتی (به ازای هر واحد شیفت)</option>
                        <option value="fixed">ثابت ماهیانه</option>
                        <option value="hourly">ساعتی</option>
                        {staffRole === 'doctor' && <option value="percentage">درصدی (ویژه پزشک)</option>}
                      </select>
                    </div>

                    {staffPayModel !== 'percentage' && <div>
                      <label className="block text-[#B9B8C8] mb-1 font-medium">{staffPayModel === 'fixed' || staffPayModel === 'fixed_overtime' ? 'حقوق پایه ماهانه (ریال) *' : staffPayModel === 'hourly' ? 'نرخ هر ساعت کار (ریال) *' : 'نرخ هر واحد شیفت (ریال) *'}</label>
                      <input
                        type="text" required
                        value={staffBaseRate}
                        onChange={(e) => setStaffBaseRate(formatCurrencyWithCommas(e.target.value))}
                        className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8] font-mono"
                      />
                    </div>}
                    {staffRole === 'doctor' && staffPayModel === 'percentage' && (
                      <div>
                        <label className="block text-[#B9B8C8] mb-1 font-medium">درصد کارانه دندان‌پزشک (٪)</label>
                        <input
                          type="number" required min={0}
                          max={100}
                          step={1}
                          inputMode="numeric"
                          value={staffCommission}
                          onChange={(e) => setStaffCommission(e.target.value)}
                          className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                        />
                      </div>
                    )}

                    <div>
                      <label className="block text-[#B9B8C8] mb-1 font-medium">اطلاعات بانکی (شماره شبا یا کارت)</label>
                      <input
                        type="text"
                        value={staffBankInfo}
                        onChange={(e) => setStaffBankInfo(e.target.value)}
                        placeholder="IR..."
                        className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                      />
                    </div>
                  </>
                ) : (
                  <p className="md:col-span-2 rounded-lg border border-dashed border-[#3D4050] bg-[#20212B] px-3 py-3 text-[11px] leading-5 text-[#9B9BAA]">
                    مشخصات حقوق، کارانه و اطلاعات بانکی فقط با مجوز مستقل «ویرایش حقوق» قابل مشاهده یا تغییر است. مدیر حقوق می‌تواند این موارد را جداگانه تکمیل کند.
                  </p>
                )}
              </div>

              {!editingStaffId && isManager && (
                <div className="pt-3 border-t border-[#30323E] space-y-3">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={createLoginUser}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        setCreateLoginUser(enabled);
                        if (enabled) setSelectedNewPermissions(getSuggestedRolePermissions(staffRole));
                        else { setNewUsername(''); setNewUserPassword(''); setNewUserPasswordConfirm(''); setSelectedNewPermissions([]); }
                      }}
                      className="w-4 h-4 rounded text-[#59A7F5]"
                    />
                    <span className="font-bold text-[#F4F3F8]">ایجاد حساب ورود به نرم‌افزار برای این پرسنل</span>
                  </label>
  
                  {createLoginUser && !editingStaffId && (
                    <div className="bg-[#2B2D39] p-4 rounded-2xl border border-[#3D4050] space-y-3">
                      <div>
                        <label className="block text-[#B9B8C8] mb-1 font-medium">نام کاربری جهت ورود به برنامه</label>
                        <input
                          type="text"
                          value={newUsername}
                          onChange={(e) => setNewUsername(e.target.value)}
                          placeholder="مثال: maryam_gh"
                          className="w-full h-9 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8] font-mono"
                        />
                      </div>
  
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="block text-[#B9B8C8] mb-1 font-medium">رمز ورود دلخواه (حداقل ۵ نویسه)
                          <input type="password" minLength={5} maxLength={128} autoComplete="new-password" value={newUserPassword} onChange={(e) => setNewUserPassword(e.target.value)} dir="ltr" className="w-full h-9 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]" />
                        </label>
                        <label className="block text-[#B9B8C8] mb-1 font-medium">تکرار رمز ورود
                          <input type="password" minLength={5} maxLength={128} autoComplete="new-password" value={newUserPasswordConfirm} onChange={(e) => setNewUserPasswordConfirm(e.target.value)} dir="ltr" className="w-full h-9 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]" />
                        </label>
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                          <label className="block text-[#B9B8C8] font-medium">انتخاب اولیه مجوزها ({toPersianDigits(selectedNewPermissions.filter(canAssignPermission).length)} مورد):</label>
                          <button type="button" onClick={() => setSelectedNewPermissions(getSuggestedRolePermissions(staffRole))} disabled={!staffRole || staffRole === 'manager'} className="rounded-lg border border-[#59A7F5]/40 px-2.5 py-1 text-[10px] text-[#8FC5FA] disabled:opacity-40">اعمال الگوی پیشنهادی نقش</button>
                        </div>
                        <p className="text-[10px] leading-5 text-[#85869A] mb-2">الگوی نقش فقط نقطه شروع است؛ می‌توانید هر مجوز مستقل و قابل واگذاری را تغییر دهید. مجوزهای مدیریتی و غیرفعال قابل واگذاری نیستند.</p>
                        <div className="max-h-[28rem] overflow-y-auto space-y-3 p-2 bg-[#1F212C] rounded-xl border border-[#3D4050]/50">
                          <PermissionCrudMatrix
                            selectedPermissions={selectedNewPermissions}
                            onTogglePermission={handleToggleNewPermission}
                            compact
                          />
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {SPECIAL_PERMISSION_GROUPS.flatMap((g) => g.permissions).map((p) => {
                            const isChecked = selectedNewPermissions.includes(p.key);
                            const restriction = getPermissionAssignmentRestriction(p.key);
                            return (
                              <label
                                key={p.key}
                                title={restriction === 'manager-only' ? 'این عملیات فقط برای مدیر مطب مجاز است.' : restriction === 'unavailable' ? 'این قابلیت در نسخه فعلی پیاده‌سازی نشده است.' : restriction === 'system-only' ? 'این مجوز داخلی است و به حساب کاربری واگذار نمی‌شود.' : undefined}
                                className={`flex items-center gap-2 p-1.5 rounded text-[11px] ${restriction ? 'opacity-60 cursor-not-allowed' : 'hover:bg-[#2B2D39] cursor-pointer'}`}
                              >
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  disabled={Boolean(restriction)}
                                  onChange={() => handleToggleNewPermission(p.key)}
                                  className="w-3.5 h-3.5 rounded text-[#59A7F5] disabled:cursor-not-allowed"
                                />
                                <span className={isChecked ? 'text-[#F4F3F8] font-medium' : 'text-[#85869A]'}>
                                  {p.label}{restriction === 'manager-only' ? ' · فقط مدیر' : restriction === 'unavailable' ? ' · غیرفعال در این نسخه' : restriction === 'system-only' ? ' · مجوز داخلی سیستم' : ''}
                                </span>
                              </label>
                            );
                          })}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="pt-3 border-t border-[#30323E] flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setIsAddStaffModalOpen(false)}
                  className="h-10 px-4 rounded-xl bg-[#343644] text-[#B9B8C8] hover:bg-[#3D4050] cursor-pointer"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  className="h-10 px-5 rounded-xl bg-[#2EC4A6] hover:bg-[#25b094] text-[#171821] font-bold cursor-pointer transition-colors"
                >
                  {editingStaffId ? 'ذخیره تغییرات' : 'ثبت پرسنل'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: EDIT USER PERMISSIONS (Section 14.13 Checkboxes) */}
      {editingUser && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-3xl bg-[#242631] border border-[#3D4050] rounded-3xl p-6 shadow-2xl relative text-right text-xs space-y-4 my-8 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-[#30323E] shrink-0">
              <div className="flex items-center gap-2">
                <Shield className="text-[#59A7F5]" size={18} />
                <div>
                  <h3 className="text-sm font-bold text-[#F4F3F8]">
                    تنظیم دقیق مجوزها: {editingUser.fullName} ({editingUser.roleTitle})
                  </h3>
                  <span className="text-[11px] text-[#85869A]">نام کاربری: {editingUser.username}</span>
                </div>
              </div>
              <button onClick={() => setEditingUser(null)} className="text-[#85869A] hover:text-[#F4F3F8] cursor-pointer">✕</button>
            </div>

            <div className="overflow-y-auto pr-1 space-y-4 flex-1">
              {!['manager', 'software_support'].includes(editingUser.role) && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#3D4050] bg-[#1F212C] p-3">
                  <div>
                    <p className="text-xs font-bold text-[#F4F3F8]">الگوی پیشنهادی نقش {STAFF_ROLE_LABELS[editingUser.role as Staff['role']] || editingUser.role}</p>
                    <p className="mt-1 text-[10px] leading-5 text-[#85869A]">این الگو فقط انتخاب‌های فعلی را در همین پنجره جایگزین می‌کند؛ تا زمانی که «ذخیره مجوزها» را نزنید تغییری ثبت نمی‌شود.</p>
                  </div>
                  <button type="button" onClick={() => setEditPermissions(getSuggestedRolePermissions(editingUser.role))} className="shrink-0 rounded-lg border border-[#59A7F5]/40 bg-[#59A7F5]/10 px-3 py-2 text-[10px] font-bold text-[#8FC5FA] hover:bg-[#59A7F5]/20">
                    اعمال الگوی نقش
                  </button>
                </div>
              )}
              <div className="flex items-center justify-between bg-[#2B2D39] p-3 rounded-xl border border-[#3D4050]">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-[#F4F3F8]">وضعیت حساب کاربری:</span>
                  <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                    editingUser.isActive ? 'bg-[#2EC4A6]/20 text-[#2EC4A6]' : 'bg-red-500/20 text-red-300'
                  }`}>
                    {editingUser.isActive ? 'فعال' : 'غیرفعال'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    handleToggleUserActive(editingUser);
                    setEditingUser({ ...editingUser, isActive: !editingUser.isActive });
                  }}
                  className="px-3 py-1 rounded-lg bg-[#343644] hover:bg-[#3D4050] text-xs font-semibold text-[#F4F3F8] cursor-pointer"
                >
                  {editingUser.isActive ? 'غیرفعال‌سازی این کاربر' : 'فعال‌سازی این کاربر'}
                </button>
              </div>

              {/* Form-level CRUD permissions are managed in one consistent matrix. */}
              <PermissionCrudMatrix
                selectedPermissions={editPermissions}
                onTogglePermission={handleTogglePermission}
              />

              {/* Workflow-specific permissions remain independently assignable. */}
              {SPECIAL_PERMISSION_GROUPS.map((group, gIdx) => (
                <div key={gIdx} className="bg-[#1F212C] border border-[#3D4050]/60 rounded-2xl p-4 space-y-2">
                  <div className="flex items-center justify-between pb-2 border-b border-[#30323E]/60">
                    <h4 className="font-bold text-[#59A7F5] text-xs">{group.groupName}</h4>
                    <button
                      type="button"
                      onClick={() => {
                        const allGroupKeys = group.permissions.map((p) => p.key).filter(canAssignPermission);
                        if (allGroupKeys.length === 0) return;
                        setEditPermissions((previous) => {
                          const allActive = allGroupKeys.every((key) => previous.includes(key));
                          return allActive
                            ? previous.filter((key) => !allGroupKeys.includes(key))
                            : [...new Set([...previous, ...allGroupKeys])];
                        });
                      }}
                      className="text-[10px] text-[#85869A] hover:text-[#F4F3F8] cursor-pointer"
                    >
                      انتخاب همه / هیچکدام
                    </button>
                  </div>

                  {group.groupName === 'ثبت خدمات و درمان' && (
                    <p className="text-[10px] leading-6 text-[#A9A8B8]">
                      برای ورود به بخش درمان و انتخاب پرونده، «مشاهده درمان‌ها» لازم است؛ برای ثبت خدمت نیز «ثبت درمان» را جداگانه فعال کنید.
                    </p>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                    {group.permissions.map((perm) => {
                      const isChecked = editPermissions.includes(perm.key);
                      const restriction = getPermissionAssignmentRestriction(perm.key);
                      return (
                        <label
                          key={perm.key}
                          className={`p-2.5 rounded-xl border flex items-center justify-between gap-3 transition-colors ${
                            isChecked
                              ? 'bg-[#367DC3] border-[#59A7F5]/60 text-white'
                              : 'bg-[#2B2D39]/60 border-[#3D4050]/40 text-[#85869A]'
                          } ${restriction ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer hover:border-[#3D4050]'}`}
                          title={restriction === 'manager-only' ? 'این عملیات فقط برای مدیر مطب مجاز است.' : restriction === 'unavailable' ? 'این قابلیت در نسخه فعلی پیاده‌سازی نشده است.' : restriction === 'system-only' ? 'این مجوز داخلی است و به حساب کاربری واگذار نمی‌شود.' : undefined}
                        >
                          <span className="min-w-0">
                            <span className="block text-[11px] font-medium">{perm.label}</span>
                            {restriction && <span className="mt-1 block text-[9px] text-amber-300">{restriction === 'manager-only' ? 'فقط مدیر مطب' : restriction === 'system-only' ? 'مجوز داخلی سیستم' : 'غیرفعال در این نسخه'}</span>}
                          </span>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            disabled={Boolean(restriction)}
                            onChange={() => handleTogglePermission(perm.key)}
                            className="w-4 h-4 shrink-0 rounded text-[#59A7F5] cursor-pointer disabled:cursor-not-allowed"
                          />
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="pt-3 border-t border-[#30323E] flex items-center justify-between shrink-0">
              <span className="text-xs text-[#85869A]">
                مجموع مجوزهای انتخاب شده: <strong className="text-[#2EC4A6]">{toPersianDigits(editPermissions.length)}</strong>
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="h-10 px-4 rounded-xl bg-[#343644] text-[#B9B8C8] hover:bg-[#3D4050] cursor-pointer"
                >
                  انصراف
                </button>
                <button
                  type="button"
                  onClick={handleSavePermissions}
                  className="h-10 px-5 rounded-xl bg-[#59A7F5] hover:bg-[#4B96E2] text-white font-bold cursor-pointer transition-colors"
                >
                  ذخیره مجوزها
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: NEW SHIFT MODAL */}
      {isShiftModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-[#242631] border border-[#3D4050] rounded-3xl p-6 shadow-2xl relative text-right text-xs space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
              <h3 className="text-sm font-bold text-[#F4F3F8]">ثبت شیفت کاری دستیار</h3>
              <button onClick={() => setIsShiftModalOpen(false)} className="text-[#85869A] hover:text-[#F4F3F8] cursor-pointer">✕</button>
            </div>

            <form onSubmit={handleCreateShift} className="space-y-4">
              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">تاریخ شیفت (شمسی) *</label>
                <input type="text" value={shiftDate} onChange={(e) => setShiftDate(e.target.value)} placeholder="۱۴۰۵/۰۸/۲۰" className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]" required />
              </div>
              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">انتخاب دستیار *</label>
                <select
                  value={selectedStaffId}
                  onChange={(e) => setSelectedStaffId(e.target.value)}
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8] cursor-pointer"
                  required
                >
                  <option value="">-- انتخاب دستیار دندان‌پزشک --</option>
                  {assistants.map((a) => (
                    <option key={a.id} value={a.id}>{a.fullName}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1.5 font-medium">
                  پزشک‌های تحت پوشش در این شیفت (انتخاب هر دو = محاسبه ۲ واحد شیفت) *
                </label>
                <div className="space-y-2">
                  {doctors.map((doc) => {
                    const isChecked = selectedDoctorIds.includes(doc.id);
                    return (
                      <div
                        key={doc.id}
                        onClick={() => handleToggleDoctor(doc.id)}
                        className={`p-3 rounded-xl border flex items-center justify-between cursor-pointer transition-colors ${
                          isChecked ? 'bg-[#367DC3] border-[#59A7F5] text-white' : 'bg-[#343644] border-[#3D4050] text-[#B9B8C8]'
                        }`}
                      >
                        <span className="font-semibold">{doc.fullName}</span>
                        <input type="checkbox" checked={isChecked} readOnly className="w-4 h-4 text-[#59A7F5] rounded" />
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[#B9B8C8] mb-1 font-medium">ساعت شروع</label>
                  <input
                    type="text"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                  />
                </div>
                <div>
                  <label className="block text-[#B9B8C8] mb-1 font-medium">ساعت پایان</label>
                  <input
                    type="text"
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">اضافه‌کاری (ساعت)</label>
                <input
                  type="number"
                  value={overtimeHours}
                  onChange={(e) => setOvertimeHours(e.target.value)}
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                />
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">توضیحات شیفت</label>
                <input
                  type="text"
                  value={shiftNotes}
                  onChange={(e) => setShiftNotes(e.target.value)}
                  placeholder="مثال: پوشش همزمان دو یونیت در ساعات شلوغی"
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                />
              </div>

              <div className="pt-3 border-t border-[#30323E] flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setIsShiftModalOpen(false)}
                  className="h-10 px-4 rounded-xl bg-[#343644] text-[#B9B8C8] cursor-pointer"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  className="h-10 px-5 rounded-xl bg-[#59A7F5] hover:bg-[#4B96E2] text-white font-bold cursor-pointer"
                >
                  ثبت شیفت
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
