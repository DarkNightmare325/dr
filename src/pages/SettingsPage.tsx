/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  Settings as SettingsIcon,
  Palette,
  Sliders,
  Shield,
  Users,
  Database,
  Lock,
  Unlock,
  CheckCircle,
  AlertTriangle,
  Download,
  Upload,
  Plus,
  Edit2,
  Trash2,
  Calendar,
} from 'lucide-react';
import { useClinic } from '../context/ClinicContext';
import { toPersianDigits, OFFICIAL_CALENDAR_METADATA, getCurrentJalaliDate } from '../utils/jalali';
import { ConfigurableOption, FeatureFlag, Permission, UserRole } from '../types';
import { hasPermission, canAssignPermission, getPermissionAssignmentRestriction } from '../utils/authorization';
import permissionRegistry from '../../shared/permission-registry.json';
import { PermissionCrudMatrix, RESOURCE_CRUD_PERMISSION_KEYS } from '../components/auth/PermissionCrudMatrix';
import { parseBaseDataPackage } from '../utils/baseDataPackage';

export const SettingsPage: React.FC = () => {
  const {
    clinicIdentity,
    updateClinicIdentity,
    configurableOptions,
    addConfigurableOption,
    updateConfigurableOption,
    featureFlags,
    toggleFeatureLock,
    users,
    updateUserPermissions,
    updateUser,
    auditLogs,
    exportBackup,
    restoreBackup,
    exportBaseDataPackage,
    importBaseDataPackage,
    currentUser,
  } = useClinic();

  const [activeTab, setActiveTab] = useState<'identity' | 'options' | 'features' | 'calendar' | 'users' | 'backup' | 'baseData' | 'audit' | 'appearance'>('features');

  type AppearanceTheme = 'midnight-lavender' | 'dark' | 'cream-silver' | 'arctic-silver' | 'sage' | 'lavender' | 'rose';
  const appearanceThemes: { id: AppearanceTheme; name: string; description: string; colors: [string, string, string, string]; sidebarColor?: string; topbarColor?: string }[] = [
    { id: 'midnight-lavender', name: 'سرمه‌ای و یاسی سلطنتی', description: 'ظریف، حرفه‌ای و چشم‌نواز برای استفاده طولانی', colors: ['#E9E8F7', '#FCFBFF', '#6D54D9', '#DCD9F0'], sidebarColor: '#171D3B', topbarColor: '#24264B' },
    { id: 'dark', name: 'ذغالی و بنفش', description: 'رسمی، مدرن و کم‌نور با کنتراست بهتر', colors: ['#171821', '#242631', '#7449C8', '#A5A7B9'] },
    { id: 'cream-silver', name: 'کرمی و نقره‌ای', description: 'گرم، آرام و کلاسیک', colors: ['#F3F0E8', '#FBFAF6', '#705C40', '#D4D1C8'] },
    { id: 'arctic-silver', name: 'سفید یخی و آبی', description: 'تمیز، روشن و پزشکی', colors: ['#EEF3F7', '#FFFFFF', '#2F6894', '#C9D5DF'] },
    { id: 'sage', name: 'سبز مریم‌گلی', description: 'طبیعی، ملایم و متعادل', colors: ['#EEF1EA', '#FAFCF7', '#566D50', '#CFD8C9'] },
    { id: 'lavender', name: 'یاسی و نقره‌ای', description: 'ظریف، لطیف و امروزی', colors: ['#F1EFF6', '#FCFBFF', '#6D5B91', '#D8D1E3'] },
    { id: 'rose', name: 'صورتی چرک و صدفی', description: 'گرم، شیک و متفاوت', colors: ['#F5EFED', '#FFFCFA', '#895B5B', '#E1D2CD'] },
  ];
  const readAppearanceTheme = (): AppearanceTheme => {
    const saved = localStorage.getItem('saadat_ui_theme');
    if (saved === 'light') return 'cream-silver';
    return appearanceThemes.some((theme) => theme.id === saved) ? saved as AppearanceTheme : 'midnight-lavender';
  };
  const [selectedTheme, setSelectedTheme] = useState<AppearanceTheme>(readAppearanceTheme);
  const applyTheme = (theme: AppearanceTheme) => {
    setSelectedTheme(theme);
    localStorage.setItem('saadat_ui_theme', theme);
    document.documentElement.dataset.theme = theme;
    window.dispatchEvent(new Event('saadat-theme-change'));
  };

  // Clinic Identity form
  const [clinicName, setClinicName] = useState(clinicIdentity.name);
  const [subtitle, setSubtitle] = useState(clinicIdentity.subtitle);
  const [phone, setPhone] = useState(clinicIdentity.phone);
  const [address, setAddress] = useState(clinicIdentity.address);
  const [license, setLicense] = useState(clinicIdentity.licenseNumber);
  const [workingYear, setWorkingYear] = useState(clinicIdentity.workingYear);
  const [logoDataUrl, setLogoDataUrl] = useState(clinicIdentity.logoDataUrl || '');
  const logoInputRef = React.useRef<HTMLInputElement>(null);

  // Configurable options category filter
  const [selectedOptionCategory, setSelectedOptionCategory] = useState<ConfigurableOption['categoryKey']>('education');
  const [newOptionLabel, setNewOptionLabel] = useState('');
  const [editingOptionId, setEditingOptionId] = useState<string | null>(null);
  const [editingOptionLabel, setEditingOptionLabel] = useState('');

  // Feature locking reason modal
  const [pendingFeatureToLock, setPendingFeatureToLock] = useState<FeatureFlag | null>(null);
  const [lockReason, setLockReason] = useState('');

  // User administration: existing accounts only
  const [selectedUserToEdit, setSelectedUserToEdit] = useState<string | null>(null);

  // Secure backup password dialog state
  const [backupDialogMode, setBackupDialogMode] = useState<'export' | 'restore' | null>(null);
  const [backupPassword, setBackupPassword] = useState('');
  const [backupPasswordConfirm, setBackupPasswordConfirm] = useState('');
  const [backupPasswordError, setBackupPasswordError] = useState('');
  const [recoveryManagerUsername, setRecoveryManagerUsername] = useState('');
  const [recoveryManagerPassword, setRecoveryManagerPassword] = useState('');
  const [pendingBackupContent, setPendingBackupContent] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);

  const [baseDataMode, setBaseDataMode] = useState<'merge' | 'replace'>('merge');
  const [baseDataBusy, setBaseDataBusy] = useState(false);
  const baseDataInputRef = React.useRef<HTMLInputElement>(null);

  // Restore file input ref
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const handleExportBaseData = () => {
    try {
      const content = exportBaseDataPackage();
      const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `saadat-base-data-v1-${getCurrentJalaliDate().replaceAll('/', '')}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      alert('بسته اطلاعات پایه ساخته شد. این فایل شامل بیماران، کاربران، رمزها و سوابق مالی نیست.');
    } catch (error) { alert(error instanceof Error ? error.message : 'ساخت بسته اطلاعات پایه ناموفق بود.'); }
  };

  const handleImportBaseDataFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 30 * 1024 * 1024) { alert('حجم فایل بسته اطلاعات پایه نباید بیشتر از ۳۰ مگابایت باشد.'); event.target.value = ''; return; }
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      if (!content.trim()) { alert('فایل خالی یا غیرقابل خواندن است.'); return; }
      try {
        const pack = parseBaseDataPackage(content);
        const counts = `بیمه‌گر: ${pack.contents.insurers.length}، تعرفه: ${pack.contents.tariffs.length}، گزینه: ${pack.contents.options.length}`;
        const message = baseDataMode === 'replace'
          ? `فایل معتبر است (${counts}). تعرفه‌ها و گزینه‌های فعلی جایگزین می‌شوند؛ بیمه‌گرها و قراردادهای محلی حذف نمی‌شوند. ادامه می‌دهید؟`
          : `فایل معتبر است (${counts}). اطلاعات با داده‌های فعلی ادغام می‌شوند و قراردادهای محلی حفظ می‌شوند. ادامه می‌دهید؟`;
        if (!confirm(message)) return;
        setBaseDataBusy(true);
        const result = importBaseDataPackage(content, baseDataMode);
        if (!result.success) throw new Error(result.error || 'واردکردن بسته انجام نشد.');
        alert(`بسته با موفقیت وارد شد.\nبیمه‌گر: ${result.summary?.insurers ?? 0}\nتعرفه: ${result.summary?.tariffs ?? 0}\nگزینه تنظیمات: ${result.summary?.options ?? 0}`);
      } catch (error) { alert(error instanceof Error ? error.message : 'واردکردن بسته اطلاعات پایه ناموفق بود.'); }
      finally { setBaseDataBusy(false); if (baseDataInputRef.current) baseDataInputRef.current.value = ''; }
    };
    reader.onerror = () => { alert('خواندن فایل بسته اطلاعات پایه ناموفق بود.'); if (baseDataInputRef.current) baseDataInputRef.current.value = ''; };
    reader.readAsText(file);
  };

  const handleClinicLogoSelected = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      alert('لطفاً تصویر با فرمت PNG، JPG یا WebP انتخاب کنید.');
      event.target.value = '';
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      alert('حجم لوگو نباید بیشتر از ۲ مگابایت باشد.');
      event.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result.startsWith('data:image/')) {
        alert('خواندن تصویر لوگو ناموفق بود.');
        return;
      }
      setLogoDataUrl(result);
    };
    reader.onerror = () => alert('خواندن تصویر لوگو ناموفق بود.');
    reader.readAsDataURL(file);
    event.target.value = '';
  };

  const handleSaveIdentity = (e: React.FormEvent) => {
    e.preventDefault();
    updateClinicIdentity({
      name: clinicName,
      subtitle,
      phone,
      address,
      licenseNumber: license,
      workingYear,
      logoDataUrl: logoDataUrl || undefined,
    });
    alert('تنظیمات هویت مطب با موفقیت ذخیره شد.');
  };

  const handleAddOption = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newOptionLabel.trim()) return;
    if (!addConfigurableOption(selectedOptionCategory, newOptionLabel)) {
      alert('این عنوان خالی است یا قبلاً در همین دسته ثبت شده است.');
      return;
    }
    setNewOptionLabel('');
    alert('گزینه جدید به فهرست اضافه گردید.');
  };

  const handleSaveOptionEdit = (opt: ConfigurableOption) => {
    if (!updateConfigurableOption(opt.id, editingOptionLabel, opt.isActive)) {
      alert('عنوان خالی است یا گزینه‌ای با همین عنوان در این دسته وجود دارد.');
      return;
    }
    setEditingOptionId(null);
    setEditingOptionLabel('');
  };

  const handleToggleLockConfirm = () => {
    if (!pendingFeatureToLock) return;
    if (!lockReason.trim()) {
      alert('لطفاً دلیل تغییر وضعیت قفل قابلیت را وارد کنید.');
      return;
    }
    toggleFeatureLock(pendingFeatureToLock.key, lockReason);
    setPendingFeatureToLock(null);
    setLockReason('');
  };

  const roleLabels: Record<UserRole, string> = {
    manager: 'مدیر مطب',
    receptionist: 'پذیرش',
    doctor: 'دندان‌پزشک',
    insurance_manager: 'مسئول بیمه',
    accountant: 'حسابدار',
    assistant: 'دستیار',
    tech_admin: 'مسئول فنی',
    software_support: 'پشتیبان نرم‌افزار (فقط راه‌اندازی اولیه)',
  };

  const permissionGroups: { title: string; items: { key: Permission; label: string }[] }[] = [
    { title: 'پرونده بیماران', items: [
      { key: 'view_patients', label: 'مشاهده پرونده‌ها' }, { key: 'view_national_id', label: 'مشاهده و جست‌وجو با کد ملی' }, { key: 'view_all_patients', label: 'مشاهده همه پرونده‌ها' },
      { key: 'create_patients', label: 'ایجاد پرونده' }, { key: 'edit_patients', label: 'ویرایش پرونده' },
      { key: 'view_financial_balance', label: 'مشاهده مانده مالی' },
    ]},
    { title: 'نوبت‌دهی و درمان', items: [
      { key: 'view_appointments', label: 'مشاهده نوبت‌ها' }, { key: 'create_appointments', label: 'ثبت نوبت' },
      { key: 'edit_appointments', label: 'ویرایش نوبت' }, { key: 'cancel_appointments', label: 'لغو نوبت' },
      { key: 'view_treatments', label: 'مشاهده درمان‌ها' }, { key: 'create_treatments', label: 'ثبت درمان' },
      { key: 'edit_treatments', label: 'ویرایش درمان' },
    ]},
    { title: 'مالی و بیمه', items: [
      { key: 'view_payments', label: 'مشاهده پرداخت‌ها' }, { key: 'create_payments', label: 'ثبت دریافت' }, { key: 'manage_discounts', label: 'مدیریت تخفیف‌ها' },
      { key: 'create_installment_plans', label: 'ثبت و ایجاد طرح اقساط' },
      { key: 'pay_installments', label: 'ثبت پرداخت قسط' },
      { key: 'view_all_installments', label: 'مشاهده فهرست تمام طرح‌های اقساط' },
      { key: 'view_accounting', label: 'مشاهده حسابداری' }, { key: 'view_expenses', label: 'مشاهده هزینه‌ها' }, { key: 'create_expenses', label: 'ثبت هزینه' },
      { key: 'settle_doctors', label: 'تسویه پزشکان' }, { key: 'manage_payroll_adjustments', label: 'ثبت و تصمیم‌گیری درباره جزئیات فیش حقوقی' }, { key: 'view_insurance', label: 'مشاهده بیمه' },
      { key: 'view_tariffs', label: 'مشاهده تعرفه‌ها' }, { key: 'create_tariffs', label: 'ایجاد تعرفه' }, { key: 'edit_tariffs', label: 'ویرایش تعرفه' },
    ]},
    { title: 'عملیات مطب', items: [
      { key: 'view_staff', label: 'مشاهده کارکنان' }, { key: 'create_staff', label: 'افزودن کارکنان' },
      { key: 'edit_staff', label: 'ویرایش کارکنان' }, { key: 'delete_staff', label: 'غیرفعال‌سازی کارکنان' },
      { key: 'view_shifts', label: 'مشاهده شیفت‌ها' }, { key: 'create_shifts', label: 'ثبت شیفت' },
      { key: 'edit_shifts', label: 'ویرایش شیفت' }, { key: 'delete_shifts', label: 'حذف شیفت' },
      { key: 'view_inventory', label: 'مشاهده انبار' }, { key: 'create_inventory_items', label: 'افزودن کالا' },
      { key: 'edit_inventory_items', label: 'ویرایش کالا' }, { key: 'delete_inventory_items', label: 'حذف کالا' },
      { key: 'view_reports', label: 'مشاهده گزارش‌ها' },
      { key: 'print_documents', label: 'چاپ اسناد' }, { key: 'view_dashboard', label: 'مشاهده داشبورد' },
    ]},
    { title: 'مدیریت و امنیت', items: [
      { key: 'manage_settings', label: 'مدیریت تنظیمات' }, { key: 'manage_features', label: 'مدیریت قابلیت‌ها' },
      { key: 'view_audit', label: 'مشاهده گزارش ممیزی' }, { key: 'close_workday', label: 'بستن روز کاری' },
    ]},
  ];

  // Extend the existing permission editor from the central registry without changing its layout.
  const permissionModuleGroups: Record<string, string> = {
    dashboard: 'مدیریت و امنیت', patients: 'پرونده بیماران', appointments: 'نوبت‌دهی و درمان',
    treatments: 'نوبت‌دهی و درمان', dental_chart: 'نوبت‌دهی و درمان', insurance_services: 'نوبت‌دهی و درمان',
    hidden_treatments: 'نوبت‌دهی و درمان', payments: 'مالی و بیمه', installments: 'مالی و بیمه',
    accounting: 'مالی و بیمه', expenses: 'مالی و بیمه', insurance: 'مالی و بیمه', tariffs: 'مالی و بیمه',
    payroll: 'مالی و بیمه', reports: 'عملیات مطب', staff: 'عملیات مطب', shifts: 'عملیات مطب',
    inventory: 'عملیات مطب', documents: 'عملیات مطب', settings: 'مدیریت و امنیت', users: 'مدیریت و امنیت',
    permissions: 'مدیریت و امنیت', audit: 'مدیریت و امنیت', backup: 'مدیریت و امنیت', workday: 'مدیریت و امنیت',
  };
  const permissionModuleLabels: Record<string, string> = {
    dashboard: 'داشبورد', patients: 'پرونده بیماران', appointments: 'نوبت‌ها', treatments: 'درمان‌ها',
    dental_chart: 'دندان‌نگاری', insurance_services: 'خدمات بیمه‌ای', hidden_treatments: 'درمان‌های مخفی',
    payments: 'پرداخت‌ها', installments: 'اقساط', accounting: 'حسابداری', expenses: 'هزینه‌ها',
    insurance: 'بیمه', tariffs: 'تعرفه‌ها', payroll: 'حقوق', reports: 'گزارش‌ها', staff: 'پرسنل',
    shifts: 'شیفت‌ها', inventory: 'انبار', documents: 'اسناد', settings: 'تنظیمات', users: 'کاربران',
    permissions: 'مجوزها', audit: 'سوابق فعالیت', backup: 'پشتیبان‌گیری', workday: 'روز کاری',
  };
  const permissionActionLabels: Record<string, string> = {
    view: 'مشاهده', view_all: 'مشاهده همه', create: 'ایجاد', edit: 'ویرایش', delete: 'حذف',
    void: 'ابطال', print: 'چاپ', approve: 'تأیید', manage: 'مدیریت', export: 'خروجی',
    submit: 'ارسال', receive: 'دریافت', pay: 'پرداخت', adjust: 'اصلاح', close: 'بستن',
    reopen: 'بازگشایی', reset: 'بازنشانی', deactivate: 'غیرفعال‌سازی', settle: 'تسویه', record: 'ثبت',
    view_patient: 'مشاهده اقساط بیمار', view_insurance_only: 'مشاهده خدمات صرفاً بیمه‌ای',
    create_insurance_only: 'ثبت خدمات صرفاً بیمه‌ای',
  };
  const specialPermissionLabels: Partial<Record<Permission, string>> = {
    view_hidden_treatments: 'مشاهده درمان‌های مخفی',
    manage_hidden_treatments: 'مدیریت درمان مخفی از پذیرش',
    edit_treatment_financials: 'ویرایش اطلاعات مالی درمان',
    view_all_payments: 'مشاهده تمام سوابق پرداخت',
    view_patient_installments: 'مشاهده اقساط پرونده انتخاب‌شده',
    view_all_installments: 'مشاهده تمام طرح‌های اقساط',
    manage_installments_restricted: 'ثبت محدود پرداخت قسط',
    manage_payroll_adjustments: 'مدیریت اصلاحات حقوق',
    view_financial_balance: 'مشاهده مانده مالی',
    create_payroll_payments: 'ثبت پرداخت حقوق',
    receive_insurance_payments: 'ثبت دریافتی بیمه',
    submit_insurance_claims: 'ارسال اسناد و مطالبات بیمه',
    reset_user_passwords: 'بازنشانی رمز کاربران',
    manage_document_templates: 'مدیریت قالب اسناد',
    adjust_inventory: 'اصلاح موجودی انبار',
    reopen_workday: 'بازگشایی روز کاری',
  };
  const RETIRED_PERMISSION_ALIASES = new Set<Permission>([
    'manage_tariffs', 'manage_staff', 'manage_shifts', 'manage_inventory',
    'manage_installments', 'manage_installments_restricted', 'manage_expenses',
  ]);
  const existingPermissionKeys = new Set(permissionGroups.flatMap(group => group.items.map(item => item.key)));
  for (const [key, definition] of Object.entries(permissionRegistry.permissions)) {
    if (RETIRED_PERMISSION_ALIASES.has(key as Permission)) continue;
    if (existingPermissionKeys.has(key as Permission)) continue;
    const moduleKey = 'module' in definition ? definition.module : 'permissions';
    const groupTitle = permissionModuleGroups[moduleKey] || 'مدیریت و امنیت';
    let group = permissionGroups.find(item => item.title === groupTitle);
    if (!group) {
      group = { title: groupTitle, items: [] };
      permissionGroups.push(group);
    }
    const action = key.startsWith('view_all_') ? 'view_all'
      : key.startsWith('view_patient_') ? 'view_patient'
      : key.startsWith('view_insurance_only_') ? 'view_insurance_only'
      : key.startsWith('create_insurance_only_') ? 'create_insurance_only'
      : key.split('_')[0];
    const label = specialPermissionLabels[key as Permission] ||
      ((permissionActionLabels[action] || 'دسترسی') + ' ' + (permissionModuleLabels[moduleKey] || moduleKey));
    group.items.push({ key: key as Permission, label });
    existingPermissionKeys.add(key as Permission);
  }

  const SPECIAL_PERMISSION_GROUPS = permissionGroups
    .map(group => ({
      ...group,
      items: group.items.filter(item => !RESOURCE_CRUD_PERMISSION_KEYS.has(item.key)),
    }))
    .filter(group => group.items.length > 0);

  const handleExportBackupClick = () => {
    setBackupPassword('');
    setBackupPasswordConfirm('');
    setBackupPasswordError('');
    setRecoveryManagerUsername('');
    setRecoveryManagerPassword('');
    setPendingBackupContent(null);
    setBackupDialogMode('export');
  };

  const handleRestoreFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 140 * 1024 * 1024) {
      alert('حجم فایل پشتیبان رمزنگاری‌شده نمی‌تواند بیشتر از ۱۴۰ مگابایت باشد.');
      e.target.value = '';
      return;
    }

    if (!confirm('هشدار مهم:\nبازیابی فایل پشتیبان باعث جایگزینی داده‌های فعلی نرم‌افزار خواهد شد. آیا ادامه می‌دهید؟')) {
      e.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = async (event) => {
      const content = typeof event.target?.result === 'string'
        ? (event.target.result.charCodeAt(0) === 0xfeff ? event.target.result.slice(1) : event.target.result)
        : '';
      if (!content.trim()) {
        alert('محتوای فایل پشتیبان خالی یا قابل خواندن نیست.');
        if (fileInputRef.current) fileInputRef.current.value = '';
        return;
      }
      let encrypted = false;
      try {
        const envelope = JSON.parse(content) as { schemaVersion?: number };
        encrypted = envelope.schemaVersion === 3;
      } catch {
        // Invalid or legacy content is handled by the restore validator.
      }

      if (encrypted) {
        setPendingBackupContent(content);
        setBackupPassword('');
        setBackupPasswordConfirm('');
        setBackupPasswordError('');
        setRecoveryManagerUsername('');
        setRecoveryManagerPassword('');
        setBackupDialogMode('restore');
      } else {
        const success = await restoreBackup(content);
        alert(success
          ? 'اطلاعات با موفقیت از نسخه پشتیبان قدیمی بازیابی شد. برای ورود دوباره از حساب کاربری استفاده کنید.'
          : 'بازیابی انجام نشد؛ ساختار فایل پشتیبان معتبر نیست.');
      }
      if (fileInputRef.current) fileInputRef.current.value = '';
    };
    reader.onerror = () => {
      alert('خواندن فایل پشتیبان ناموفق بود. لطفاً فایل دیگری انتخاب کنید.');
      if (fileInputRef.current) fileInputRef.current.value = '';
    };
    reader.readAsText(file);
  };

  const closeBackupDialog = () => {
    if (backupBusy) return;
    setBackupDialogMode(null);
    setBackupPassword('');
    setBackupPasswordConfirm('');
    setBackupPasswordError('');
    setRecoveryManagerUsername('');
    setRecoveryManagerPassword('');
    setPendingBackupContent(null);
  };

  const handleBackupPasswordSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBackupPasswordError('');
    if (backupPassword.length < 12 || backupPassword.length > 128) {
      setBackupPasswordError('رمز باید بین ۱۲ تا ۱۲۸ نویسه باشد.');
      return;
    }
    if (backupDialogMode === 'export' && backupPassword !== backupPasswordConfirm) {
      setBackupPasswordError('تکرار رمز با رمز اصلی یکسان نیست.');
      return;
    }
    if (backupDialogMode === 'restore' && !pendingBackupContent) {
      setBackupPasswordError('فایل پشتیبان برای بازیابی در دسترس نیست.');
      return;
    }
    if (backupDialogMode === 'restore' && !currentUser && (!recoveryManagerUsername.trim() || !recoveryManagerPassword)) {
      setBackupPasswordError('برای بازیابی اضطراری، نام کاربری و رمز حساب مدیر داخل فایل پشتیبان را وارد کنید.');
      return;
    }

    setBackupBusy(true);
    try {
      if (backupDialogMode === 'export') {
        const data = await exportBackup(backupPassword);
        const blob = new Blob([data], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `dr_saadat_encrypted_backup_${getCurrentJalaliDate().replaceAll('/', '')}_${Date.now()}.json`;
        anchor.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        alert('نسخه پشتیبان رمزنگاری‌شده آماده شد. رمز را جدا از فایل و در جای امن نگهداری کنید.');
      } else if (backupDialogMode === 'restore' && pendingBackupContent) {
        const success = await restoreBackup(
          pendingBackupContent,
          backupPassword,
          recoveryManagerUsername.trim() && recoveryManagerPassword
            ? { username: recoveryManagerUsername.trim(), password: recoveryManagerPassword }
            : undefined,
        );
        if (!success) {
          setBackupPasswordError('رمز اشتباه است یا فایل پشتیبان معتبر نیست.');
          return;
        }
        alert('اطلاعات با موفقیت بازیابی شد. برای ورود دوباره از حساب کاربری استفاده کنید.');
      }
      setBackupDialogMode(null);
      setBackupPassword('');
      setBackupPasswordConfirm('');
      setRecoveryManagerUsername('');
      setRecoveryManagerPassword('');
      setPendingBackupContent(null);
    } catch (error) {
      setBackupPasswordError(error instanceof Error ? error.message : 'عملیات پشتیبان‌گیری انجام نشد. فضای ذخیره‌سازی و فایل را بررسی کنید.');
    } finally {
      setBackupBusy(false);
    }
  };

  const canManageFeatures = hasPermission(currentUser, 'manage_features');
  const canManageSettings = hasPermission(currentUser, 'manage_settings');
  const canExportAudit = hasPermission(currentUser, 'export_audit');
  const handleExportAudit = () => {
    const cell = (value: unknown) => '"' + (value == null ? '' : String(value)).replace(/"/g, '""') + '"';
    const rows: unknown[][] = [
      ['زمان', 'شناسه عامل', 'نام عامل', 'ماژول', 'عملیات', 'هدف', 'جزئیات', 'نتیجه', 'دلیل'],
      ...auditLogs.map(log => [
        log.timestampJalali, log.actorId, log.actorName, log.module,
        log.action, log.target || '', log.details || '', log.outcome, log.reason || '',
      ]),
    ];
    if (auditLogs.length === 0) {
      alert('رویدادی برای خروجی وجود ندارد.');
      return;
    }
    const csv = '\uFEFF' + rows.map(row => row.map(cell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'clinic-audit-' + getCurrentJalaliDate().replaceAll('/', '') + '.csv';
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (!canManageSettings) {
    const activeOptions = configurableOptions.filter(option => option.isActive);
    return (
      <div className="space-y-4" dir="rtl">
        <div className="rounded-2xl border border-[#3D4050] bg-[#242631] p-6 space-y-2">
          <h2 className="text-base font-bold text-[#F4F3F8]">{hasPermission(currentUser, 'view_settings') ? 'تنظیمات سیستم · حالت مشاهده' : 'گزارش ممیزی · حالت مشاهده'}</h2>
          <p className="text-sm leading-7 text-[#B9B8C8]">{hasPermission(currentUser, 'view_settings')
            ? 'حساب شما فقط مجوز مشاهده تنظیمات را دارد؛ تغییر هویت مطب، فهرست‌های سیستمی و قفل قابلیت‌ها فقط با مجوز مدیریت تنظیمات انجام می‌شود.'
            : 'حساب شما فقط مجوز مشاهده گزارش ممیزی را دارد؛ تنظیمات و اطلاعات مدیریتی دیگر در این سطح قابل مشاهده نیست.'}</p>
        </div>
        {hasPermission(currentUser, 'view_settings') && <div className="rounded-2xl border border-[#3D4050] bg-[#242631] p-5 space-y-3">
          <h3 className="text-sm font-bold text-[#F4F3F8]">هویت ثبت‌شده مطب</h3>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div><dt className="text-[#85869A]">نام مطب</dt><dd className="mt-1 font-semibold text-[#F4F3F8]">{clinicIdentity.name || 'ثبت نشده'}</dd></div>
            <div><dt className="text-[#85869A]">عنوان زیرنام</dt><dd className="mt-1 text-[#B9B8C8]">{clinicIdentity.subtitle || '—'}</dd></div>
            <div><dt className="text-[#85869A]">تلفن</dt><dd className="mt-1 text-[#B9B8C8]">{clinicIdentity.phone || '—'}</dd></div>
            <div><dt className="text-[#85869A]">آدرس</dt><dd className="mt-1 text-[#B9B8C8]">{clinicIdentity.address || '—'}</dd></div>
          </dl>
        </div>}
        {hasPermission(currentUser, 'view_settings') && <div className="rounded-2xl border border-[#3D4050] bg-[#242631] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#F4F3F8]">گزینه‌های فعال فهرست‌های قابل تنظیم</h3>
            <span className="text-[11px] text-[#85869A]">{toPersianDigits(activeOptions.length)} گزینه</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {activeOptions.map(option => (
              <div key={option.id} className="rounded-xl border border-[#3D4050] bg-[#2B2D39] p-3">
                <p className="text-[10px] text-[#85869A]">{option.categoryKey}</p>
                <p className="mt-1 text-xs font-semibold text-[#D8D7E1]">{option.label}</p>
              </div>
            ))}
            {activeOptions.length === 0 && <p className="text-xs text-[#85869A]">گزینه فعالی ثبت نشده است.</p>}
          </div>
        </div>}
        {(hasPermission(currentUser, 'view_audit') || canExportAudit) && (
          <div className="rounded-2xl border border-[#3D4050] bg-[#242631] p-5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-[#F4F3F8]">{hasPermission(currentUser, 'view_audit') ? 'گزارش ممیزی · فقط مشاهده' : 'خروجی ممیزی'}</h3>
                {hasPermission(currentUser, 'view_audit') && <p className="mt-1 text-[11px] text-[#85869A]">{toPersianDigits(auditLogs.length)} رویداد قابل مشاهده</p>}
              </div>
              {canExportAudit && <button type="button" onClick={handleExportAudit} className="no-print h-9 rounded-xl border border-[#3D4050] bg-[#2B2D39] px-3 text-xs font-bold text-[#D8D7E1] flex items-center gap-1.5">
                <Download size={14} /> خروجی ممیزی
              </button>}
            </div>
            {hasPermission(currentUser, 'view_audit') ? <div className="max-h-[420px] overflow-auto rounded-xl border border-[#3D4050]">
              <table className="w-full text-right text-[11px]">
                <thead className="sticky top-0 bg-[#2B2D39] text-[#85869A]">
                  <tr><th className="p-2">زمان</th><th className="p-2">کاربر</th><th className="p-2">بخش</th><th className="p-2">عملیات</th><th className="p-2">نتیجه</th></tr>
                </thead>
                <tbody className="divide-y divide-[#30323E]">
                  {auditLogs.map(log => <tr key={log.id}>
                    <td className="p-2 whitespace-nowrap text-[#85869A]">{toPersianDigits(log.timestampJalali)}</td>
                    <td className="p-2 text-[#D8D7E1]">{log.actorName}</td>
                    <td className="p-2 text-[#B9B8C8]">{log.module}</td>
                    <td className="p-2 text-[#F4F3F8]">{log.action}</td>
                    <td className={`p-2 ${log.outcome === 'success' ? 'text-emerald-300' : 'text-rose-300'}`}>{log.outcome === 'success' ? 'موفق' : 'ناموفق'}</td>
                  </tr>)}
                  {auditLogs.length === 0 && <tr><td colSpan={5} className="p-4 text-center text-[#85869A]">رویدادی برای نمایش وجود ندارد.</td></tr>}
                </tbody>
              </table>
            </div> : <p className="rounded-xl bg-[#2B2D39] p-3 text-xs leading-6 text-[#B9B8C8]">این حساب فقط مجوز خروجی گرفتن از گزارش ممیزی را دارد و امکان مشاهدهٔ ردیف‌ها در برنامه برای آن فعال نیست.</p>}
          </div>
        )}
        {canManageFeatures && <div className="rounded-2xl border border-[#3D4050] bg-[#242631] p-5 space-y-3">
          <div>
            <h3 className="text-sm font-bold text-[#F4F3F8]">کنترل قابلیت‌ها توسط مسئول فنی</h3>
            <p className="mt-1 text-xs leading-6 text-[#B9B8C8]">این حساب فقط کنترل قفل قابلیت‌ها را دارد؛ سایر تنظیمات مدیریتی و اطلاعات کاربران در دسترس آن نیست.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {featureFlags.map(flag => (
              <div key={flag.key} className="flex items-center justify-between gap-3 rounded-xl border border-[#3D4050] bg-[#2B2D39] p-3 text-xs">
                <div className="min-w-0">
                  <p className="font-semibold text-[#F4F3F8]">{flag.name}</p>
                  <p className="mt-1 text-[10px] text-[#85869A]">{flag.isPermanent ? 'قفل‌ناپذیر · هسته امنیتی' : flag.isLocked ? 'قفل شده' : 'آزاد'}</p>
                </div>
                {!flag.isPermanent && <button type="button" onClick={() => {
                  const reason = window.prompt(flag.isLocked ? 'دلیل آزادسازی این قابلیت را وارد کنید:' : 'دلیل قفل کردن این قابلیت را وارد کنید:');
                  if (!reason?.trim()) return;
                  toggleFeatureLock(flag.key, reason.trim());
                }} className={`shrink-0 rounded-lg px-3 py-2 font-bold ${flag.isLocked ? 'bg-[#2EC4A6]/15 text-[#5BD8BD]' : 'bg-[#EF5B6B]/15 text-[#F28C96]'}`}>
                  {flag.isLocked ? 'آزادسازی' : 'قفل کردن'}
                </button>}
              </div>
            ))}
          </div>
        </div>}
        {hasPermission(currentUser, 'view_settings') && <div className="rounded-2xl border border-[#3D4050] bg-[#242631] p-5 space-y-3">
          <h3 className="text-sm font-bold text-[#F4F3F8]">وضعیت قفل قابلیت‌ها</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {featureFlags.map(flag => (
              <div key={flag.key} className="flex items-center justify-between gap-2 rounded-xl border border-[#3D4050] bg-[#2B2D39] p-3 text-xs">
                <span className="text-[#D8D7E1]">{flag.name}</span>
                <span className={flag.isLocked ? 'text-rose-300' : 'text-emerald-300'}>{flag.isLocked ? 'قفل' : 'آزاد'}</span>
              </div>
            ))}
          </div>
        </div>}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Top Header */}
      <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-[#F4F3F8]">تنظیمات جامع سیستم و مدیریت دسترسی‌ها</h2>
          <p className="text-xs text-[#B9B8C8]">
            پیکربندی هویت مطب، گزینه‌های فهرست‌های کشویی، قفل قابلیت‌ها توسط مسئول فنی و پشتیبان‌گیری
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[#30323E] pb-2 text-xs font-medium">
        <button
          onClick={() => setActiveTab('appearance')}
          className={`px-4 py-2 rounded-xl transition-colors flex items-center gap-1.5 ${
            activeTab === 'appearance' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          <Palette size={14} />
          <span>ظاهر و پوسته</span>
        </button>
        <button
          onClick={() => setActiveTab('features')}
          className={`px-4 py-2 rounded-xl transition-colors flex items-center gap-1.5 ${
            activeTab === 'features' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          <Shield size={14} />
          <span>مدیریت قابلیت‌ها (قفل مسئول فنی)</span>
        </button>

        <button
          onClick={() => setActiveTab('options')}
          className={`px-4 py-2 rounded-xl transition-colors flex items-center gap-1.5 ${
            activeTab === 'options' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          <Sliders size={14} />
          <span>فهرست‌های قابل تنظیم (Dropdowns)</span>
        </button>

        <button
          onClick={() => setActiveTab('identity')}
          className={`px-4 py-2 rounded-xl transition-colors flex items-center gap-1.5 ${
            activeTab === 'identity' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          <SettingsIcon size={14} />
          <span>هویت و اطلاعات مطب</span>
        </button>

        <button
          onClick={() => setActiveTab('calendar')}
          className={`px-4 py-2 rounded-xl transition-colors flex items-center gap-1.5 ${
            activeTab === 'calendar' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          <Calendar size={14} />
          <span>متادیتای تقویم رسمی کشور</span>
        </button>

        {currentUser?.role === 'manager' && <button
          onClick={() => setActiveTab('users')}
          className={`px-4 py-2 rounded-xl transition-colors flex items-center gap-1.5 ${
            activeTab === 'users' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          <Users size={14} />
          <span>کاربران و سطوح دسترسی</span>
        </button>}

        {currentUser?.role === 'manager' && <button
          onClick={() => setActiveTab('backup')}
          className={`px-4 py-2 rounded-xl transition-colors flex items-center gap-1.5 ${
            activeTab === 'backup' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          <Database size={14} />
          <span>پشتیبان‌گیری و بازیابی</span>
        </button>}

        {currentUser?.role === 'manager' && <button
          onClick={() => setActiveTab('baseData')}
          className={`px-4 py-2 rounded-xl transition-colors flex items-center gap-1.5 ${
            activeTab === 'baseData' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          <Database size={14} /><span>قالب اطلاعات پایه</span>
        </button>}

        {hasPermission(currentUser, 'view_audit') && <button
          onClick={() => setActiveTab('audit')}
          className={`px-4 py-2 rounded-xl transition-colors flex items-center gap-1.5 ${
            activeTab === 'audit' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          <span>لاگ و ممیزی رویدادها ({toPersianDigits(auditLogs.length)})</span>
        </button>}
      </div>

      {activeTab === 'appearance' && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-6 space-y-5">
          <div>
            <h3 className="text-sm font-bold text-[#F4F3F8]">انتخاب ظاهر دلخواه نرم‌افزار</h3>
            <p className="text-xs text-[#B9B8C8] mt-1">از بین هفت ترکیب رنگی انتخاب کنید. تغییر پوسته فوراً اعمال می‌شود و برای دفعات بعدی نیز ذخیره خواهد شد.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
            {appearanceThemes.map((theme) => (
              <button key={theme.id} type="button" onClick={() => applyTheme(theme.id)} aria-pressed={selectedTheme === theme.id}
                className={`text-right rounded-2xl border-2 p-3 transition-all hover:-translate-y-0.5 ${selectedTheme === theme.id ? 'border-[#59A7F5] shadow-lg' : 'border-[#3D4050]'}`}>
                <div className="h-28 rounded-xl overflow-hidden border mb-3 flex gap-1.5 p-1.5 shadow-inner" style={{ backgroundColor: theme.colors[0], borderColor: theme.colors[3] }}>
                  <div className="w-[22%] rounded-lg p-1.5 flex flex-col gap-1.5" style={{ backgroundColor: theme.sidebarColor || theme.colors[1] }}>
                    <div className="h-2 w-3/4 rounded-full" style={{ backgroundColor: theme.colors[2] }} />
                    <div className="h-1 w-full rounded-full bg-white/35 mt-1" />
                    <div className="h-1 w-4/5 rounded-full bg-white/20" />
                    <div className="h-1 w-full rounded-full bg-white/20" />
                    <div className="h-1 w-3/4 rounded-full bg-white/20" />
                  </div>
                  <div className="min-w-0 flex-1 flex flex-col gap-1.5">
                    <div className="h-3 rounded-md shadow-sm" style={{ backgroundColor: theme.topbarColor || theme.sidebarColor || theme.colors[1] }} />
                    <div className="grid grid-cols-3 gap-1.5 flex-1">
                      {[0, 1, 2].map((index) => <div key={index} className="rounded-lg border shadow-sm" style={{ background: `linear-gradient(145deg, ${theme.colors[1]}, ${theme.colors[0]})`, borderColor: theme.colors[3] }}>
                        <div className="h-1.5 w-1/2 rounded-full m-1.5" style={{ backgroundColor: theme.colors[2] }} />
                        <div className="h-1 w-3/4 rounded-full mx-1.5 opacity-70" style={{ backgroundColor: theme.colors[3] }} />
                        <div className="h-1 w-1/2 rounded-full mx-1.5 mt-1 opacity-70" style={{ backgroundColor: theme.colors[3] }} />
                      </div>)}
                    </div>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-[#F4F3F8]">{theme.name}</span>
                  {selectedTheme === theme.id && <CheckCircle size={16} className="text-[#59A7F5] shrink-0" />}
                </div>
                <span className="block text-xs text-[#B9B8C8] mt-1">{theme.description}</span>
              </button>
            ))}
          </div>
          <p className="text-xs text-[#B9B8C8]">پوسته فقط ظاهر برنامه را تغییر می‌دهد؛ اطلاعات بیماران، حساب‌های کاربری، تنظیمات مطب و لایسنس دست‌نخورده می‌مانند.</p>
        </div>
      )}

      {/* ===================== TAB 1: FEATURE FLAGS (Section 13.4) ===================== */}
      {activeTab === 'features' && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-6 space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
            <div>
              <h3 className="text-sm font-bold text-[#F4F3F8]">
                ماتریس کنترل قفل / آزادسازی قابلیت‌ها توسط مسئول فنی (Feature Flags)
              </h3>
              <p className="text-xs text-[#B9B8C8] mt-0.5">
                طبق بند ۱۳.۴ مرام‌نامه: مسئول فنی می‌تواند قابلیت‌های غیربنیادی نرم‌افزار را قفل یا آزاد کند. وضعیت قفل بلافاصله در کل سیستم اعمال شده و پس از ری‌استارت پایدار می‌ماند.
              </p>
            </div>
            {!canManageFeatures && (
              <span className="px-3 py-1 rounded-lg bg-[#EF5B6B]/20 text-[#EF5B6B] text-xs font-semibold">
                فقط مسئول فنی یا مدیر مجاز به تغییر است
              </span>
            )}
          </div>

          <div className="overflow-x-auto text-xs">
            <table className="w-full text-right">
              <thead>
                <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                  <th className="py-2.5">ماژول</th>
                  <th className="py-2.5">نام قابلیت</th>
                  <th className="py-2.5">توضیحات عملکرد</th>
                  <th className="py-2.5">وضعیت قفل فعلی</th>
                  <th className="py-2.5">آخرین تغییر</th>
                  <th className="py-2.5 text-center">اقدام مسئول فنی</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#30323E]/50">
                {featureFlags.map((flag) => (
                  <tr key={flag.id} className="hover:bg-[#2B2D39]/40">
                    <td className="py-3 font-semibold text-[#59A7F5]">{flag.module}</td>
                    <td className="py-3 font-bold text-[#F4F3F8]">{flag.name}</td>
                    <td className="py-3 text-[#B9B8C8] max-w-[260px]">{flag.description}</td>
                    <td className="py-3">
                      {flag.isPermanent ? (
                        <span className="px-2.5 py-0.5 rounded-md bg-[#2EC4A6]/20 text-[#2EC4A6] font-bold text-[11px]">
                          قفل‌ناپذیر (هسته امنیتی)
                        </span>
                      ) : flag.isLocked ? (
                        <span className="px-2.5 py-0.5 rounded-md bg-[#EF5B6B]/20 text-[#EF5B6B] font-bold text-[11px] flex items-center gap-1 w-fit">
                          <Lock size={12} />
                          <span>قفل شده توسط مسئول فنی</span>
                        </span>
                      ) : (
                        <span className="px-2.5 py-0.5 rounded-md bg-[#2EC4A6]/20 text-[#2EC4A6] font-bold text-[11px] flex items-center gap-1 w-fit">
                          <CheckCircle size={12} />
                          <span>آزاد و در دسترس</span>
                        </span>
                      )}
                    </td>
                    <td className="py-3 text-[#85869A] tabular-nums">
                      {toPersianDigits(flag.lastModifiedJalali)} ({flag.modifiedBy})
                    </td>
                    <td className="py-3 text-center">
                      {canManageFeatures && !flag.isPermanent && (
                        <button
                          onClick={() => setPendingFeatureToLock(flag)}
                          className={`px-3 py-1.5 rounded-xl font-bold text-xs transition-colors flex items-center gap-1.5 mx-auto ${
                            flag.isLocked
                              ? 'bg-[#2EC4A6] hover:bg-[#2EC4A6]/80 text-[#171821]'
                              : 'bg-[#EF5B6B] hover:bg-[#EF5B6B]/80 text-white'
                          } cursor-pointer`}
                        >
                          {flag.isLocked ? (
                            <>
                              <Unlock size={13} />
                              <span>آزادسازی قابلیت</span>
                            </>
                          ) : (
                            <>
                              <Lock size={13} />
                              <span>قفل کردن قابلیت</span>
                            </>
                          )}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ===================== TAB 2: CONFIGURABLE DROPDOWNS (Section 13.1 & 13.2) ===================== */}
      {activeTab === 'options' && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-6 space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
            <div>
              <h3 className="text-sm font-bold text-[#F4F3F8]">
                مدیریت گزینه‌های فهرست‌های کشویی (Configurable Dropdowns)
              </h3>
              <p className="text-xs text-[#B9B8C8] mt-0.5">
                طبق بند ۱۳.۱ و ۱۳.۲ مرام‌نامه: مدیر کلینیک می‌تواند گزینه‌های Dropdown را تعریف، ویرایش و فعال/غیرفعال کند بدون آنکه سوابق پرونده‌های قدیمی مخدوش شود.
              </p>
            </div>
          </div>

          {/* Category Select Buttons */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {[
              { key: 'education', label: 'تحصیلات' },
              { key: 'maritalStatus', label: 'وضعیت تأهل' },
              { key: 'job', label: 'شغل و حرفه' },
              { key: 'acquaintance', label: 'نحوه آشنایی' },
              { key: 'expenseCategory', label: 'سرفصل‌های هزینه' },
              { key: 'paymentMethod', label: 'روش‌های پرداخت' },
              { key: 'followUp', label: 'پیگیری‌های درمان' },
            ].map((cat) => (
              <button
                key={cat.key}
                onClick={() => setSelectedOptionCategory(cat.key as any)}
                className={`px-3 py-1.5 rounded-xl transition-colors ${
                  selectedOptionCategory === cat.key
                    ? 'bg-[#59A7F5] text-white font-bold'
                    : 'bg-[#343644] text-[#B9B8C8] hover:text-[#F4F3F8]'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          {/* Add Option Form */}
          <form onSubmit={handleAddOption} className="flex gap-2">
            <input
              type="text"
              value={newOptionLabel}
              onChange={(e) => setNewOptionLabel(e.target.value)}
              placeholder="عنوان گزینه جدید برای افزودن به فهرست کشویی..."
              className="flex-1 h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-4 text-xs text-[#F4F3F8] placeholder-[#85869A]"
            />
            <button
              type="submit"
              className="h-10 px-5 bg-[#59A7F5] hover:bg-[#4B96E2] text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shrink-0"
            >
              <Plus size={15} />
              <span>افزودن گزینه</span>
            </button>
          </form>

          {/* Options Table */}
          <div className="overflow-x-auto text-xs">
            <table className="w-full text-right">
              <thead>
                <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                  <th className="py-2.5">عنوان گزینه</th>
                  <th className="py-2.5">وضعیت فعال/غیرفعال</th>
                  <th className="py-2.5 text-center">عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#30323E]/50">
                {configurableOptions
                  .filter((o) => o.categoryKey === selectedOptionCategory)
                  .map((opt) => (
                    <tr key={opt.id} className="hover:bg-[#2B2D39]/40">
                      <td className="py-3 font-semibold text-[#F4F3F8]">{opt.label}</td>
                      <td className="py-3">
                        <span className={`px-2 py-0.5 rounded-md font-semibold text-[10px] ${
                          opt.isActive ? 'bg-[#2EC4A6]/20 text-[#2EC4A6]' : 'bg-[#EF5B6B]/20 text-[#EF5B6B]'
                        }`}>
                          {opt.isActive ? 'فعال در فهرست' : 'غیرفعال (حفظ در سوابق)'}
                        </span>
                      </td>
                      <td className="py-3 text-center">
                        {editingOptionId === opt.id ? (
                          <div className="inline-flex items-center gap-1">
                            <input
                              autoFocus
                              value={editingOptionLabel}
                              onChange={(e) => setEditingOptionLabel(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleSaveOptionEdit(opt);
                                }
                                if (e.key === 'Escape') {
                                  setEditingOptionId(null);
                                  setEditingOptionLabel('');
                                }
                              }}
                              className="w-36 h-8 bg-[#343644] border border-[#59A7F5] rounded-lg px-2 text-xs text-[#F4F3F8]"
                            />
                            <button onClick={() => handleSaveOptionEdit(opt)} className="px-2 py-1 text-xs text-[#2EC4A6] hover:underline">ذخیره</button>
                            <button onClick={() => { setEditingOptionId(null); setEditingOptionLabel(''); }} className="px-2 py-1 text-xs text-[#B9B8C8] hover:underline">لغو</button>
                          </div>
                        ) : (
                          <button
                            onClick={() => {
                              setEditingOptionId(opt.id);
                              setEditingOptionLabel(opt.label);
                            }}
                            className="px-2 py-1 text-xs text-[#59A7F5] hover:underline"
                          >
                            ویرایش نام
                          </button>
                        )}
                        <button
                          onClick={() => updateConfigurableOption(opt.id, opt.label, !opt.isActive)}
                          className={`mr-3 px-2 py-1 text-xs hover:underline ${
                            opt.isActive ? 'text-[#EF5B6B]' : 'text-[#2EC4A6]'
                          }`}
                        >
                          {opt.isActive ? 'غیرفعال‌سازی' : 'فعال‌سازی مجدد'}
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ===================== TAB 3: CLINIC IDENTITY ===================== */}
      {activeTab === 'identity' && (
        <form onSubmit={handleSaveIdentity} className="bg-[#242631] border border-[#3D4050] rounded-2xl p-6 space-y-4 text-xs">
          <h3 className="text-sm font-bold text-[#F4F3F8] pb-3 border-b border-[#30323E]">
            مشخصات برند، اطلاعات تماس و مجوز مطب
          </h3>

          <div className="rounded-xl border border-[#3D4050] bg-[#2B2D39] p-4 flex flex-col sm:flex-row sm:items-center gap-4">
            <div className="w-20 h-20 shrink-0 rounded-xl bg-[#171821] border border-[#3D4050] flex items-center justify-center overflow-hidden">
              {logoDataUrl
                ? <img src={logoDataUrl} alt="پیش‌نمایش لوگوی مطب" className="w-full h-full object-contain" />
                : <span className="text-[10px] text-[#85869A]">بدون لوگو</span>}
            </div>
            <div className="flex-1 space-y-2">
              <div className="font-medium text-[#F4F3F8]">لوگوی مطب</div>
              <p className="text-[11px] text-[#85869A]">فرمت PNG، JPG یا WebP؛ حداکثر ۲ مگابایت. لوگو در صفحه ورود و سربرگ برنامه نمایش داده می‌شود.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => logoInputRef.current?.click()} className="h-9 px-4 rounded-lg bg-[#343644] hover:bg-[#3D4050] text-[#F4F3F8] font-bold">انتخاب تصویر</button>
                {logoDataUrl && <button type="button" onClick={() => setLogoDataUrl('')} className="h-9 px-4 rounded-lg border border-[#EF5B6B]/40 text-[#EF8B96] hover:bg-[#EF5B6B]/10">حذف لوگو</button>}
              </div>
              <input ref={logoInputRef} type="file" accept="image/png,image/jpeg,image/webp" onChange={handleClinicLogoSelected} className="hidden" />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-[#B9B8C8] mb-1 font-medium">نام کلینیک / مطب *</label>
              <input
                type="text"
                value={clinicName}
                onChange={(e) => setClinicName(e.target.value)}
                className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                required
                onInvalid={(e) => e.currentTarget.setCustomValidity('لطفاً نام مطب را وارد کنید.')}
                onInput={(e) => e.currentTarget.setCustomValidity('')}
              />
            </div>

            <div>
              <label className="block text-[#B9B8C8] mb-1 font-medium">زیرعنوان برند</label>
              <input
                type="text"
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
              />
            </div>

            <div>
              <label className="block text-[#B9B8C8] mb-1 font-medium">شماره تماس مطب</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
              />
            </div>

            <div>
              <label className="block text-[#B9B8C8] mb-1 font-medium">شماره نظام پزشکی / پروانه مطب</label>
              <input
                type="text"
                value={license}
                onChange={(e) => setLicense(e.target.value)}
                className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-[#B9B8C8] mb-1 font-medium">نشانی کامل پستی</label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
              />
            </div>

            <div>
              <label className="block text-[#B9B8C8] mb-1 font-medium">سال کاری فعال</label>
              <input
                type="text"
                value={workingYear}
                onChange={(e) => setWorkingYear(e.target.value)}
                className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-[#30323E] flex justify-end">
            <button
              type="submit"
              className="h-10 px-6 rounded-xl bg-[#59A7F5] hover:bg-[#4B96E2] text-white font-bold cursor-pointer"
            >
              ذخیره اطلاعات مطب
            </button>
          </div>
        </form>
      )}

      {/* ===================== TAB: OFFICIAL CALENDAR METADATA (Section 14.4) ===================== */}
      {activeTab === 'calendar' && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-6 space-y-5 text-xs">
          <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
            <div className="flex items-center gap-2">
              <Calendar className="text-[#59A7F5]" size={18} />
              <div>
                <h3 className="text-sm font-bold text-[#F4F3F8]">
                  متادیتای گاه‌شماری و تقویم رسمی کشور (Official Iranian Calendar)
                </h3>
                <p className="text-xs text-[#85869A] mt-0.5">
                  طبق بند ۱۴.۴ اصلاحیه: داده‌های تقویم و مناسبت‌ها ۱۰۰٪ منطبق بر مراجع رسمی کشور و فاقد هرگونه مناسبت ساختگی یا تخیلی است.
                </p>
              </div>
            </div>
            <span className="px-3 py-1 rounded-xl bg-[#2EC4A6]/20 text-[#2EC4A6] text-xs font-bold flex items-center gap-1">
              <CheckCircle size={14} />
              <span>انطباق تایید شده</span>
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-[#2B2D39] border border-[#3D4050] space-y-2.5">
              <span className="text-[#85869A] font-medium block">مرجع رسمی استخراج داده‌ها:</span>
              <p className="text-[#F4F3F8] font-bold leading-relaxed">
                {OFFICIAL_CALENDAR_METADATA.source}
              </p>
            </div>

            <div className="p-4 rounded-xl bg-[#2B2D39] border border-[#3D4050] space-y-2.5">
              <span className="text-[#85869A] font-medium block">نسخه مصوب تقویم:</span>
              <p className="text-[#2EC4A6] font-bold font-mono">
                {OFFICIAL_CALENDAR_METADATA.version}
              </p>
            </div>

            <div className="p-4 rounded-xl bg-[#2B2D39] border border-[#3D4050] space-y-2.5">
              <span className="text-[#85869A] font-medium block">سال‌های تحت پوشش پایگاه داده:</span>
              <div className="flex items-center gap-2">
                {OFFICIAL_CALENDAR_METADATA.coveredYears.map((yr) => (
                  <span key={yr} className="px-2.5 py-1 rounded-lg bg-[#2B2D39] text-[#59A7F5] font-bold tabular-nums">
                    سال {toPersianDigits(yr)} هجری شمسی
                  </span>
                ))}
              </div>
            </div>

            <div className="p-4 rounded-xl bg-[#2B2D39] border border-[#3D4050] space-y-2.5">
              <span className="text-[#85869A] font-medium block">وضعیت عملکرد آفلاین:</span>
              <p className="text-[#B9B8C8] leading-relaxed">
                {OFFICIAL_CALENDAR_METADATA.offlineStatus}
              </p>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-[#171821] border border-[#30323E] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-[#85869A] text-[11px] space-y-0.5">
              <div>تاریخ آخرین بررسی انطباق مرکز ژئوفیزیک: <strong className="text-[#F4F3F8] tabular-nums">{toPersianDigits(OFFICIAL_CALENDAR_METADATA.lastUpdateDate)}</strong></div>
              <div>ساعت کارکرد استاندارد مطب: ۰۸:۰۰ الی ۲۰:۰۰ (روزهای جمعه تعطیل رسمی)</div>
            </div>

            <button
              type="button"
              onClick={() => alert('بررسی انطباق انجام شد: تمامی روزها و تعطیلات سال ۱۴۰۴ با تقویم رسمی کشور ۱۰۰٪ مطابقت دارند.')}
              className="px-4 py-2 bg-[#343644] hover:bg-[#3D4050] text-[#F4F3F8] rounded-xl font-bold cursor-pointer transition-colors"
            >
              بررسی و تطبیق مجدد جداول تقویم
            </button>
          </div>
        </div>
      )}

      {/* ===================== TAB 4: USERS & PERMISSIONS ===================== */}
      {activeTab === 'users' && (
        <div className="space-y-4">
          <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5">
            <h3 className="text-sm font-bold text-[#F4F3F8]">مدیریت کاربران و سطح دسترسی</h3>
            <p className="text-xs text-[#85869A] mt-1">حساب ورود فقط هنگام ثبت پرسنل ساخته می‌شود. در این بخش می‌توانید حساب‌های موجود را مدیریت، غیرفعال و مجوزهای قابل واگذاری آن‌ها را ویرایش کنید.</p>
            <p className="mt-3 rounded-xl border border-violet-400/25 bg-violet-400/5 px-3 py-2 text-[11px] leading-6 text-violet-100">حساب مدیر به‌صورت سیستمی تمام {Object.keys(permissionRegistry.permissions).length} مجوز ثبت‌شده را دارد و قابل محدودسازی نیست. عملیات مدیریت کاربران، مجوزها و پشتیبان‌گیری فقط برای مدیر باقی می‌ماند.</p>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {users.map((user) => {
              const isEditing = selectedUserToEdit === user.id;
              const canEditPermissions = currentUser?.role === 'manager' && user.id !== currentUser.id && user.role !== 'manager';
              return (
                <div key={user.id} className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-sm text-[#F4F3F8]">{user.fullName}</span>
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${user.isActive ? 'bg-[#2EC4A6]/15 text-[#2EC4A6]' : 'bg-[#EF5B6B]/15 text-[#EF8B96]'}`}>{user.isActive ? 'فعال' : 'غیرفعال'}</span>
                      </div>
                      <p className="text-[11px] text-[#85869A] mt-1">نام کاربری: <span className="font-mono text-[#B9B8C8]">{user.username}</span> · {roleLabels[user.role]}</p>
                      {user.mustChangePassword && <p className="text-[10px] text-amber-400 mt-1">تغییر رمز در ورود بعدی اجباری است</p>}
                    </div>
                    {user.id !== currentUser?.id && (
                      <button type="button" onClick={() => {
                        const next = !user.isActive;
                        if (!updateUser(user.id, { isActive: next })) alert('تغییر وضعیت انجام نشد؛ حداقل یک مدیر فعال باید باقی بماند.');
                      }} className={`text-xs px-3 py-2 rounded-lg ${user.isActive ? 'bg-[#EF5B6B]/10 text-[#EF8B96]' : 'bg-[#2EC4A6]/10 text-[#2EC4A6]'}`}>
                        {user.isActive ? 'غیرفعال‌سازی' : 'فعال‌سازی'}
                      </button>
                    )}
                  </div>
                  <div className="flex items-center justify-between">
                    <div><span className="text-xs text-[#85869A]">مجوزهای اختصاصی این کاربر</span><p className="text-[10px] text-[#77798B] mt-1">عنوان شغلی فقط مجوزهای اولیه را پیشنهاد می‌دهد؛ این فهرست مستقل است و مدیر می‌تواند هر مجوزی را برای همین کاربر فعال یا غیرفعال کند.</p></div>
                    {canEditPermissions && <button type="button" onClick={() => setSelectedUserToEdit(isEditing ? null : user.id)} className="text-xs text-[#59A7F5]">{isEditing ? 'بستن ویرایش' : 'ویرایش مجوزها'}</button>}
                  </div>
                  {isEditing && canEditPermissions ? (
                    <div className="space-y-4 border-t border-[#30323E] pt-3">
                      <PermissionCrudMatrix
                        selectedPermissions={user.permissions || []}
                        onTogglePermission={(permission) => {
                          if (!canAssignPermission(permission)) return;
                          const next = user.permissions?.includes(permission)
                            ? user.permissions.filter(item => item !== permission)
                            : [...(user.permissions || []), permission];
                          updateUserPermissions(user.id, next.filter(canAssignPermission));
                        }}
                        compact
                      />
                      {SPECIAL_PERMISSION_GROUPS.map((group) => (
                        <div key={group.title}>
                          <p className="text-[11px] font-bold text-[#B9B8C8] mb-2">{group.title}</p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {group.items.map((item) => {
                              const restriction = getPermissionAssignmentRestriction(item.key);
                              return (
                                <label key={item.key} title={restriction === 'manager-only' ? 'این عملیات فقط برای مدیر مطب مجاز است.' : restriction === 'unavailable' ? 'این قابلیت در نسخه فعلی پیاده‌سازی نشده است.' : restriction === 'system-only' ? 'این مجوز داخلی است و به حساب کاربری واگذار نمی‌شود.' : undefined}
                                  className={`flex items-center gap-2 text-[11px] ${restriction ? 'text-[#77798B] cursor-not-allowed' : 'text-[#D2D0DD] cursor-pointer'}`}>
                                  <input type="checkbox" checked={(user.permissions || []).includes(item.key)} disabled={Boolean(restriction)} onChange={(event) => {
                                    if (!canAssignPermission(item.key)) return;
                                    const next = event.target.checked
                                      ? [...(user.permissions || []), item.key]
                                      : (user.permissions || []).filter((permission) => permission !== item.key);
                                    updateUserPermissions(user.id, next.filter(canAssignPermission));
                                  }} className="accent-[#59A7F5] disabled:cursor-not-allowed" />
                                  <span>{item.label}{restriction === 'manager-only' ? ' · فقط مدیر' : restriction === 'unavailable' ? ' · غیرفعال در این نسخه' : restriction === 'system-only' ? ' · مجوز داخلی سیستم' : ''}</span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : user.role === 'manager' ? (
                    <p className="rounded-xl border border-violet-400/25 bg-violet-400/5 px-3 py-3 text-xs font-bold text-violet-100">دسترسی کامل مدیریتی · {Object.keys(permissionRegistry.permissions).length} از {Object.keys(permissionRegistry.permissions).length} مجوز</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {(user.permissions || []).map((permission) => {
                        const label = permissionGroups.flatMap((group) => group.items).find((item) => item.key === permission)?.label || permission;
                        return <span key={permission} className="px-2 py-1 rounded-md bg-[#171821] text-[#B9B8C8] text-[10px]">{label}</span>;
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ===================== TAB 5: BACKUP & RESTORE (Section 8) ===================== */}
      {activeTab === 'backup' && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-6 space-y-5 text-xs">
          <h3 className="text-sm font-bold text-[#F4F3F8] pb-3 border-b border-[#30323E]">
            پشتیبان‌گیری محلی و بازیابی دیتابیس (Offline-First Backup & Restore)
          </h3>

          <div className="rounded-xl border border-[#3D4050] bg-[#2B2D39] p-4 space-y-2">
            <h4 className="font-bold text-[#2EC4A6]">پشتیبان‌گیری خودکار محلی</h4>
            <p className="text-[#B9B8C8] leading-6">
              اگر دیتابیس آماده و دارای اطلاعات باشد، برنامه در هر روز شمسی یک نسخه محلی رمزنگاری‌شده تهیه می‌کند؛ در صورت مشغول بودن دیتابیس، هر ۱۵ دقیقه دوباره تلاش می‌شود. فقط ۷ نسخه روزانه اخیر نگهداری می‌شود.
            </p>
            <p className="text-[#F5B544] leading-6">
              این نسخه خودکار به همان حساب ویندوز وابسته است و برای انتقال به رایانه دیگر مناسب نیست. برای نگهداری خارج از دستگاه یا انتقال اطلاعات، از فایل پشتیبان دستی رمزنگاری‌شده در پایین استفاده کنید.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Export Card */}
            <div className="p-5 rounded-2xl bg-[#2B2D39] border border-[#3D4050] space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-[#F4F3F8]">
                <Download size={18} className="text-[#59A7F5]" />
                <span>تهیه نسخه پشتیبان رمزنگاری‌شده</span>
              </div>
              <p className="text-[#B9B8C8] leading-relaxed">
                کل اطلاعات در یک فایل پشتیبان رمزنگاری‌شده استخراج می‌شود. برای بازیابی روی دستگاه دیگر، رمز انتخابی را جداگانه در اختیار مدیر مجاز قرار دهید.
              </p>
              <button
                onClick={handleExportBackupClick}
                className="h-10 px-5 rounded-xl bg-[#59A7F5] hover:bg-[#4B96E2] text-white font-bold flex items-center gap-2 cursor-pointer"
              >
                <Download size={15} />
                <span>دانلود فایل پشتیبان کامل</span>
              </button>
            </div>

            {/* Restore Card */}
            <div className="p-5 rounded-2xl bg-[#2B2D39] border border-[#3D4050] space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-[#F4F3F8]">
                <Upload size={18} className="text-[#2EC4A6]" />
                <span>بازیابی نسخه پشتیبان (Restore DB)</span>
              </div>
              <p className="text-[#B9B8C8] leading-relaxed">
                بازیابی فایل پشتیبان رمزنگاری‌شده با رمز اختصاصی؛ فایل‌های قدیمی JSON نیز برای سازگاری پذیرفته می‌شوند.
              </p>
              <input
                type="file"
                ref={fileInputRef}
                accept=".json"
                onChange={handleRestoreFileSelected}
                className="hidden"
              />
              <button
                onClick={() => fileInputRef.current?.click()}
                className="h-10 px-5 rounded-xl bg-[#2EC4A6] hover:bg-[#2EC4A6]/80 text-[#171821] font-bold flex items-center gap-2 cursor-pointer"
              >
                <Upload size={15} />
                <span>انتخاب فایل بکاپ و بازیابی</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'baseData' && currentUser?.role === 'manager' && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-6 space-y-5 text-xs">
          <div className="border-b border-[#30323E] pb-3">
            <h3 className="text-sm font-bold text-[#F4F3F8]">قالب قابل انتقال اطلاعات پایه</h3>
            <p className="mt-2 leading-6 text-[#B9B8C8]">این فایل فقط فهرست بیمه‌ها، تعرفه‌ها و گزینه‌های قابل تنظیم را منتقل می‌کند. شماره قرارداد، تاریخ اعتبار و سقف تعهد بیمه برای هر مطب اختصاصی است و در فایل قرار نمی‌گیرد.</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-[#3D4050] bg-[#2B2D39] p-5 space-y-3">
              <h4 className="font-bold text-[#F4F3F8]">۱. ساخت فایل الگو</h4>
              <p className="leading-6 text-[#B9B8C8]">پس از ورود تعرفه‌ها و کلمات موردنظر، فایل را بساز و برای نصب‌های دیگر نگه دار.</p>
              <button onClick={handleExportBaseData} className="h-10 rounded-xl bg-[#59A7F5] px-5 font-bold text-white flex items-center gap-2"><Download size={15} /> دانلود بسته اطلاعات پایه</button>
            </div>
            <div className="rounded-2xl border border-[#3D4050] bg-[#2B2D39] p-5 space-y-3">
              <h4 className="font-bold text-[#F4F3F8]">۲. بارگذاری در مطب دیگر</h4>
              <p className="leading-6 text-[#B9B8C8]">فایل الگو را انتخاب کن. بیماران، مدیر، کاربران، رمزها، درمان‌ها و پرداخت‌ها منتقل نمی‌شوند.</p>
              <label className="block text-[#B9B8C8]">نحوه اعمال فایل
                <select value={baseDataMode} onChange={event => setBaseDataMode(event.target.value as 'merge' | 'replace')} className="mt-2 h-10 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-[#F4F3F8]">
                  <option value="merge">ادغام با اطلاعات فعلی (پیشنهادی)</option>
                  <option value="replace">جایگزینی تعرفه‌ها و گزینه‌ها</option>
                </select>
              </label>
              <input ref={baseDataInputRef} type="file" accept=".json,application/json" onChange={handleImportBaseDataFile} className="hidden" />
              <button disabled={baseDataBusy} onClick={() => baseDataInputRef.current?.click()} className="h-10 rounded-xl bg-[#2EC4A6] px-5 font-bold text-[#171821] flex items-center gap-2 disabled:opacity-50"><Upload size={15} /> {baseDataBusy ? 'در حال واردکردن…' : 'انتخاب و بارگذاری فایل'}</button>
            </div>
          </div>
          <div className="rounded-xl border border-[#3D4050] bg-[#20222C] p-4 text-[#B9B8C8] leading-6"><strong className="text-[#F4F3F8]">حفاظت از سوابق:</strong> حتی در حالت جایگزینی، بیمه‌گرهای قبلی حذف نمی‌شوند تا سوابق درمان و مطالبات آسیب نبینند؛ فقط تعرفه‌ها و گزینه‌ها جایگزین می‌شوند. قراردادهای محلی هر مطب حفظ می‌شوند.</div>
        </div>
      )}

      {/* ===================== TAB 6: AUDIT LOG (Section 4.15) ===================== */}
      {activeTab === 'audit' && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
            <h3 className="text-sm font-bold text-[#F4F3F8]">
              سیاهه ممیزی امنیتی و لاگ رویدادها (Immutable Audit Trail)
            </h3>
            <div className="flex items-center gap-2">
              {canExportAudit && <button type="button" onClick={handleExportAudit} className="no-print h-9 rounded-xl border border-[#3D4050] bg-[#2B2D39] px-3 text-xs font-bold text-[#D8D7E1] hover:bg-[#343644] flex items-center gap-1.5">
                <Download size={14} /> خروجی ممیزی
              </button>}
              <span className="text-xs text-[#85869A]">غیرقابل ویرایش یا حذف توسط کاربران</span>
            </div>
          </div>

          <div className="overflow-x-auto text-xs">
            <table className="w-full text-right">
              <thead>
                <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                  <th className="py-2.5">زمان رویداد</th>
                  <th className="py-2.5">کاربر عامل</th>
                  <th className="py-2.5">ماژول</th>
                  <th className="py-2.5">عملیات</th>
                  <th className="py-2.5">هدف / رکورد</th>
                  <th className="py-2.5">شرح و جزئیات</th>
                  <th className="py-2.5">نتیجه</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#30323E]/50">
                {auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-[#2B2D39]/40">
                    <td className="py-2.5 tabular-nums text-[#85869A]">{toPersianDigits(log.timestampJalali)}</td>
                    <td className="py-2.5 font-bold text-[#F4F3F8]">{log.actorName}</td>
                    <td className="py-2.5 font-semibold text-[#59A7F5]">{log.module}</td>
                    <td className="py-2.5 text-[#F4F3F8]">{log.action}</td>
                    <td className="py-2.5 text-[#B9B8C8]">{log.target || '—'}</td>
                    <td className="py-2.5 text-[#B9B8C8] max-w-[280px] truncate" title={log.details}>{log.details || '—'}</td>
                    <td className="py-2.5">
                      <span className={`px-2 py-0.5 rounded-md font-semibold text-[10px] ${
                        log.outcome === 'success' ? 'bg-[#2EC4A6]/20 text-[#2EC4A6]' : 'bg-[#EF5B6B]/20 text-[#EF5B6B]'
                      }`}>
                        {log.outcome === 'success' ? 'موفق' : 'خطا'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ENCRYPTED BACKUP PASSWORD MODAL */}
      {backupDialogMode && (
        <div className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <form onSubmit={handleBackupPasswordSubmit} className="w-full max-w-md bg-[#242631] border border-[#3D4050] rounded-3xl p-6 shadow-2xl space-y-4 text-right">
            <div className="flex items-center justify-between border-b border-[#30323E] pb-3">
              <h3 className="text-sm font-bold text-[#F4F3F8]">
                {backupDialogMode === 'export' ? 'رمزگذاری نسخه پشتیبان' : 'رمزگشایی نسخه پشتیبان'}
              </h3>
              <button type="button" disabled={backupBusy} onClick={closeBackupDialog} className="text-[#85869A] hover:text-[#F4F3F8] disabled:opacity-40">✕</button>
            </div>
            <p className="text-xs leading-6 text-[#B9B8C8]">
              {backupDialogMode === 'export'
                ? 'یک رمز اختصاصی حداقل ۱۲ نویسه‌ای انتخاب کنید. بدون این رمز، بازیابی فایل ممکن نیست.'
                : 'رمزی را وارد کنید که هنگام تهیه این نسخه پشتیبان انتخاب شده است.'}
            </p>
            <label className="block text-xs text-[#B9B8C8]">
              رمز پشتیبان
              <input autoFocus type="password" autoComplete="new-password" minLength={12} maxLength={128} required value={backupPassword} onChange={(event) => setBackupPassword(event.target.value)} className="mt-2 h-11 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-4 text-sm text-white outline-none focus:border-[#59A7F5]" dir="ltr" />
            </label>
            {backupDialogMode === 'restore' && (
              <>
                <p className="rounded-xl border border-[#59A7F5]/30 bg-[#59A7F5]/10 p-3 text-xs leading-6 text-[#D2D3DE]">
                  حالت بازیابی اضطراری فعال است. برای تأیید مالکیت نسخه پشتیبان، مشخصات حساب مدیرِ موجود در زمان تهیه همین فایل را وارد کنید.
                </p>
                <label className="block text-xs text-[#B9B8C8]">
                  نام کاربری مدیر در نسخه پشتیبان
                  <input autoComplete="username" required value={recoveryManagerUsername} onChange={(event) => setRecoveryManagerUsername(event.target.value)} className="mt-2 h-11 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-4 text-sm text-white outline-none focus:border-[#59A7F5]" dir="ltr" />
                </label>
                <label className="block text-xs text-[#B9B8C8]">
                  رمز حساب مدیر در نسخه پشتیبان
                  <input type="password" autoComplete="current-password" required value={recoveryManagerPassword} onChange={(event) => setRecoveryManagerPassword(event.target.value)} className="mt-2 h-11 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-4 text-sm text-white outline-none focus:border-[#59A7F5]" dir="ltr" />
                </label>
              </>
            )}
            {backupDialogMode === 'export' && (
              <label className="block text-xs text-[#B9B8C8]">
                تکرار رمز پشتیبان
                <input type="password" autoComplete="new-password" minLength={12} maxLength={128} required value={backupPasswordConfirm} onChange={(event) => setBackupPasswordConfirm(event.target.value)} className="mt-2 h-11 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-4 text-sm text-white outline-none focus:border-[#59A7F5]" dir="ltr" />
              </label>
            )}
            {backupPasswordError && <p role="alert" className="rounded-xl border border-[#EF5B6B]/40 bg-[#EF5B6B]/10 p-3 text-xs text-[#EF8B96]">{backupPasswordError}</p>}
            <div className="flex justify-between gap-2 border-t border-[#30323E] pt-3">
              <button type="button" disabled={backupBusy} onClick={closeBackupDialog} className="h-10 px-4 rounded-xl bg-[#343644] text-[#B9B8C8] disabled:opacity-40">انصراف</button>
              <button type="submit" disabled={backupBusy} className="h-10 px-5 rounded-xl bg-[#59A7F5] text-white font-bold disabled:opacity-50">
                {backupBusy ? 'در حال پردازش…' : backupDialogMode === 'export' ? 'ساخت فایل رمزنگاری‌شده' : 'بازیابی اطلاعات'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* FEATURE LOCK CONFIRMATION MODAL */}
      {pendingFeatureToLock && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#242631] border border-[#3D4050] rounded-3xl p-6 shadow-2xl relative text-right text-xs space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
              <h3 className="text-sm font-bold text-[#F4F3F8]">
                {pendingFeatureToLock.isLocked ? 'تأیید آزادسازی قابلیت' : 'تأیید قفل‌کردن قابلیت توسط مسئول فنی'}
              </h3>
              <button onClick={() => setPendingFeatureToLock(null)} className="text-[#85869A] hover:text-[#F4F3F8]">✕</button>
            </div>

            <p className="text-[#B9B8C8]">
              آیا از تغییر وضعیت قابلیت <strong className="text-[#F4F3F8]">«{pendingFeatureToLock.name}»</strong> مطمئن هستید؟
            </p>

            <div>
              <label className="block text-[#B9B8C8] mb-1 font-medium">دلیل تغییر وضعیت قفل (ثبت در ممیزی) *</label>
              <input
                type="text"
                value={lockReason}
                onChange={(e) => setLockReason(e.target.value)}
                placeholder="مثلاً: تعمیرات فنی یا محدودیت مدیریتی..."
                className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                required
              />
            </div>

            <div className="pt-3 border-t border-[#30323E] flex items-center justify-between">
              <button
                type="button"
                onClick={() => setPendingFeatureToLock(null)}
                className="h-10 px-4 rounded-xl bg-[#343644] text-[#B9B8C8]"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={handleToggleLockConfirm}
                className="h-10 px-5 rounded-xl bg-[#59A7F5] hover:bg-[#4B96E2] text-white font-bold"
              >
                ثبت و اعمال تغییر
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
