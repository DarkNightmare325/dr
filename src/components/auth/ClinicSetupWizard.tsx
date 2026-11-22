import React, { useState } from 'react';
import { Building2, Users, ShieldCheck, Plus, CheckCircle2, ChevronLeft, Stethoscope } from 'lucide-react';
import { useClinic } from '../../context/ClinicContext';
import { Permission, Staff, UserRole } from '../../types';
import permissionRegistry from '../../../shared/permission-registry.json';
import { canAssignPermission, getPermissionAssignmentRestriction } from '../../utils/authorization';
import { PermissionCrudMatrix, RESOURCE_CRUD_PERMISSION_KEYS } from './PermissionCrudMatrix';
import { getCurrentJalaliDate, toEnglishDigits, isValidIranianNationalId, formatCurrencyWithCommas } from '../../utils/jalali';
import { isValidJalaliDate } from '../../utils/financialValidation';

const roleLabels: Record<Exclude<UserRole, 'software_support'>, string> = {
  manager: 'مدیر مطب', receptionist: 'پذیرش', doctor: 'دندان‌پزشک',
  accountant: 'حسابدار', assistant: 'دستیار', insurance_manager: 'مسئول بیمه', tech_admin: 'مسئول فنی',
};
const permissionGroups: { title: string; items: { key: Permission; label: string }[] }[] = [
  { title: 'پرونده بیماران', items: [
    { key: 'view_patients', label: 'مشاهده پرونده‌ها' }, { key: 'view_national_id', label: 'مشاهده و جست‌وجو با کد ملی' },
    { key: 'view_all_patients', label: 'مشاهده همه پرونده‌ها' }, { key: 'create_patients', label: 'ایجاد پرونده' },
    { key: 'edit_patients', label: 'ویرایش پرونده' },
    { key: 'view_financial_balance', label: 'مشاهده مانده مالی' },
  ]},
  { title: 'نوبت و درمان', items: [
    { key: 'view_appointments', label: 'مشاهده نوبت‌ها' }, { key: 'create_appointments', label: 'ثبت نوبت' },
    { key: 'edit_appointments', label: 'ویرایش نوبت' }, { key: 'cancel_appointments', label: 'لغو نوبت' },
    { key: 'view_treatments', label: 'مشاهده درمان‌ها' }, { key: 'create_treatments', label: 'ثبت درمان' },
    { key: 'edit_treatments', label: 'ویرایش درمان' },
  ]},
  { title: 'مالی و بیمه', items: [
    { key: 'view_payments', label: 'مشاهده پرداخت‌ها' }, { key: 'create_payments', label: 'ثبت دریافت' },
    { key: 'delete_payments', label: 'حذف / ابطال رسید پرداخت' },
    { key: 'manage_discounts', label: 'مدیریت تخفیف‌ها' }, { key: 'manage_installments', label: 'مدیریت اقساط' },
    { key: 'manage_installments_restricted', label: 'ثبت محدود پرداخت اقساط' }, { key: 'view_accounting', label: 'مشاهده حسابداری' },
    { key: 'manage_expenses', label: 'ثبت هزینه' }, { key: 'settle_doctors', label: 'تسویه پزشکان' },
    { key: 'view_insurance', label: 'مشاهده بیمه' }, { key: 'manage_tariffs', label: 'مدیریت تعرفه‌ها' },
  ]},
  { title: 'کارکنان و عملیات', items: [
    { key: 'view_staff', label: 'مشاهده کارکنان' }, { key: 'manage_shifts', label: 'مدیریت شیفت‌ها' },
    { key: 'manage_staff', label: 'مدیریت کارکنان' }, { key: 'view_inventory', label: 'مشاهده انبار' },
    { key: 'manage_inventory', label: 'مدیریت انبار' }, { key: 'view_reports', label: 'مشاهده گزارش‌ها' },
    { key: 'print_documents', label: 'چاپ اسناد' }, { key: 'view_dashboard', label: 'مشاهده داشبورد' },
  ]},
  { title: 'مدیریت و امنیت', items: [
    { key: 'manage_settings', label: 'مدیریت تنظیمات' }, { key: 'manage_features', label: 'مدیریت قابلیت‌ها' },
    { key: 'view_audit', label: 'مشاهده گزارش ممیزی' }, { key: 'close_workday', label: 'بستن روز کاری' },
  ]},
];

// Keep setup permissions in sync with the complete shared registry. Existing curated
// labels stay untouched; newer capabilities are added automatically by module.
const permissionModuleGroups: Record<string, string> = {
  dashboard: 'مدیریت و امنیت', patients: 'پرونده بیماران', appointments: 'نوبت و درمان',
  treatments: 'نوبت و درمان', dental_chart: 'نوبت و درمان', insurance_services: 'بیمه و تعرفه‌ها',
  hidden_treatments: 'نوبت و درمان', payments: 'مالی و بیمه', installments: 'مالی و بیمه',
  accounting: 'مالی و بیمه', expenses: 'مالی و بیمه', insurance: 'بیمه و تعرفه‌ها',
  tariffs: 'بیمه و تعرفه‌ها', payroll: 'کارکنان و عملیات', reports: 'کارکنان و عملیات',
  staff: 'کارکنان و عملیات', shifts: 'کارکنان و عملیات', inventory: 'کارکنان و عملیات',
  documents: 'اسناد و چاپ', settings: 'مدیریت و امنیت', users: 'مدیریت و امنیت',
  permissions: 'مدیریت و امنیت', audit: 'مدیریت و امنیت', backup: 'مدیریت و امنیت', workday: 'مدیریت و امنیت',
};
const permissionModuleLabels: Record<string, string> = {
  dashboard: 'داشبورد', patients: 'پرونده بیماران', appointments: 'نوبت‌ها', treatments: 'درمان‌ها',
  dental_chart: 'چارت دندان', insurance_services: 'خدمات بیمه‌ای', hidden_treatments: 'درمان‌های مخفی',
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
  view_patient_payment_balance: 'مشاهده مانده بدهی در عملیات پرداخت',
  create_payroll_payments: 'ثبت پرداخت حقوق',
  receive_insurance_payments: 'ثبت دریافتی بیمه',
  submit_insurance_claims: 'ارسال اسناد و مطالبات بیمه',
  reset_user_passwords: 'بازنشانی رمز کاربران',
  manage_document_templates: 'مدیریت قالب اسناد',
  adjust_inventory: 'اصلاح موجودی انبار',
  reopen_workday: 'بازگشایی روز کاری',
};
const existingPermissionKeys = new Set(permissionGroups.flatMap(group => group.items.map(item => item.key)));
for (const [key, definition] of Object.entries(permissionRegistry.permissions)) {
  if (existingPermissionKeys.has(key as Permission)) continue;
  const moduleKey = definition.module || 'permissions';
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

const specialPermissionGroups = permissionGroups
  .map(group => ({
    ...group,
    items: group.items.filter(item => !RESOURCE_CRUD_PERMISSION_KEYS.has(item.key)),
  }))
  .filter(group => group.items.length > 0);
type EmployeeRole = Exclude<UserRole, 'software_support' | 'manager'>;
const roleTemplates = permissionRegistry.roleTemplates as Partial<Record<EmployeeRole, Permission[]>>;
const getRoleTemplate = (employeeRole: EmployeeRole): Permission[] =>
  (roleTemplates[employeeRole] || []).filter(canAssignPermission);

export const ClinicSetupWizard: React.FC = () => {
  const { clinicIdentity, updateClinicIdentity, staffList, users, addUser, updateUser, addStaff, addInsuranceCompany, insurers, addConfigurableOption, configurableOptions } = useClinic();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [clinicName, setClinicName] = useState(clinicIdentity.name || '');
  const [subtitle, setSubtitle] = useState(clinicIdentity.subtitle || '');
  const [phone, setPhone] = useState(clinicIdentity.phone || '');
  const [address, setAddress] = useState(clinicIdentity.address || '');
  const [license, setLicense] = useState(clinicIdentity.licenseNumber || '');
  const [employeeName, setEmployeeName] = useState('');
  const [username, setUsername] = useState('');
  const [createLoginUser, setCreateLoginUser] = useState(false);
  const [phoneNumber, setPhoneNumber] = useState('');
  const [nationalId, setNationalId] = useState('');
  const [role, setRole] = useState<EmployeeRole>('receptionist');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [payModel, setPayModel] = useState<Staff['payModel']>('fixed');
  const [baseRate, setBaseRate] = useState('0');
  const [overtimeRate, setOvertimeRate] = useState('0');
  const [permissions, setPermissions] = useState<Permission[]>(getRoleTemplate('receptionist'));
  const [insurerName, setInsurerName] = useState('');
  const [insurerContract, setInsurerContract] = useState('');
  const [insurerValidity, setInsurerValidity] = useState(getCurrentJalaliDate());
  const [insurerCap, setInsurerCap] = useState('');
  const [optionCategory, setOptionCategory] = useState<import('../../types').ConfigurableOption['categoryKey']>('education');
  const [optionLabel, setOptionLabel] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const permissionCount = Object.keys(permissionRegistry.permissions).length;
  const optionCategories: { key: import('../../types').ConfigurableOption['categoryKey']; label: string }[] = [
    { key: 'education', label: 'تحصیلات' }, { key: 'maritalStatus', label: 'وضعیت تأهل' },
    { key: 'job', label: 'شغل' }, { key: 'acquaintance', label: 'نحوه آشنایی' },
    { key: 'expenseCategory', label: 'دسته هزینه' }, { key: 'paymentMethod', label: 'روش پرداخت' },
    { key: 'followUp', label: 'پیگیری' },
  ];
  const addInsurer = () => {
    setError('');
    const name = insurerName.trim();
    const contractNumber = insurerContract.trim();
    const capText = toEnglishDigits(insurerCap).replace(/[،,٬]/g, '').trim();
    const capAmount = capText ? Number(capText) : null;
    if (!name || !contractNumber || !isValidJalaliDate(toEnglishDigits(insurerValidity).trim()) ||
        (capText && (!Number.isSafeInteger(capAmount) || (capAmount as number) < 0)) ||
        insurers.some(item => item.name.trim().toLocaleLowerCase('fa-IR') === name.toLocaleLowerCase('fa-IR'))) {
      setError('نام بیمه، شماره قرارداد، تاریخ اعتبار شمسی معتبر و سقف مجاز را بررسی کنید.');
      return;
    }
    if (!addInsuranceCompany({ name, contractNumber, validityJalali: toEnglishDigits(insurerValidity).trim(), capAmount, isActive: true })) {
      setError('ثبت شرکت بیمه انجام نشد؛ اطلاعات را بررسی کنید.');
      return;
    }
    setInsurerName(''); setInsurerContract(''); setInsurerValidity(getCurrentJalaliDate()); setInsurerCap('');
  };
  const addOption = () => {
    const label = optionLabel.trim();
    if (!label || label.length > 80 || configurableOptions.some(item => item.categoryKey === optionCategory && item.label.trim().toLocaleLowerCase('fa-IR') === label.toLocaleLowerCase('fa-IR'))) {
      setError('عنوان گزینه خالی، طولانی یا تکراری است.');
      return;
    }
    addConfigurableOption(optionCategory, label);
    setOptionLabel(''); setError('');
  };

  const saveIdentity = () => updateClinicIdentity({
    name: clinicName.trim(), subtitle: subtitle.trim(), phone: phone.trim(),
    address: address.trim(), licenseNumber: license.trim(),
  });
  const changeRole = (nextRole: EmployeeRole) => {
    setRole(nextRole);
    setPermissions(getRoleTemplate(nextRole));
  };

  const addEmployee = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    const cleanUsername = username.trim().toLowerCase();
    const cleanName = employeeName.trim();
    if (!cleanName) {
      setError('نام و نام خانوادگی کارمند را وارد کنید.');
      return;
    }
    if (createLoginUser) {
      if (!/^[a-zA-Z0-9._-]{3,32}$/.test(cleanUsername)) {
        setError('نام کاربری باید ۳ تا ۳۲ نویسه انگلیسی باشد.');
        return;
      }
      if (users.some(user => user.username.toLowerCase() === cleanUsername)) {
        setError('این نام کاربری قبلاً ثبت شده است.');
        return;
      }
      if (password.length < 5 || password.length > 128 || password !== confirmPassword) {
        setError('رمز ورود باید بین ۵ تا ۱۲۸ نویسه باشد و تکرار آن دقیقاً مطابقت داشته باشد.');
        return;
      }
      if (permissions.length === 0) {
        setError('برای حساب ورود، حداقل یک مجوز انتخاب کنید.');
        return;
      }
    }
    const rate = Number(toEnglishDigits(baseRate).replace(/[,٬]/g, ''));
    const parsedOvertimeRate = Number(toEnglishDigits(overtimeRate).replace(/[,٬]/g, ''));
    if (!Number.isSafeInteger(rate) || rate < 0) {
      setError('مبلغ حقوق پایه باید عدد صحیح و غیرمنفی بر حسب ریال باشد.');
      return;
    }
    if (payModel === 'fixed_overtime' && (!Number.isSafeInteger(parsedOvertimeRate) || parsedOvertimeRate <= 0)) {
      setError('برای مدل حقوق ثابت به همراه اضافه‌کاری، نرخ اضافه‌کاری باید عدد صحیح و بیشتر از صفر باشد.');
      return;
    }
    const normalizedNationalId = toEnglishDigits(nationalId).trim();
    if (normalizedNationalId && (!isValidIranianNationalId(normalizedNationalId) ||
        staffList.some(person => toEnglishDigits(person.nationalId || '').trim() === normalizedNationalId))) {
      setError('کد ملی واردشده معتبر نیست یا قبلاً برای کارمند دیگری ثبت شده است.');
      return;
    }
    setBusy(true);
    try {
      const staff = addStaff({
        fullName: cleanName, nationalId: normalizedNationalId, phone: phoneNumber.trim(), role,
        payModel, baseRate: rate, overtimeRate: payModel === 'fixed_overtime' ? parsedOvertimeRate : undefined, status: 'active', startDateJalali: getCurrentJalaliDate(),
        doctorCommissionRate: role === 'doctor' ? 40 : undefined,
      });
      if (!staff) {
        setError('ثبت پرونده پرسنل انجام نشد؛ مجوز و اطلاعات حقوق و کد ملی را بررسی کنید.');
        return;
      }
      if (createLoginUser) {
        const created = await addUser({
          username: cleanUsername, fullName: cleanName, role, roleTitle: roleLabels[role],
          staffId: staff.id, permissions: permissions.filter(canAssignPermission), isActive: true, password, mustChangePassword: true,
        });
        if (!created) {
          setError('پرونده پرسنل ثبت شد اما ساخت حساب ورود انجام نشد؛ حساب را پس از بررسی اتصال پرسنل دوباره ایجاد کنید.');
          return;
        }
      }
      setEmployeeName(''); setUsername(''); setPhoneNumber(''); setNationalId('');
      setPassword(''); setConfirmPassword(''); setBaseRate('0'); setOvertimeRate('0');
      setCreateLoginUser(false);
      setError('');
    } catch {
      setError('ثبت اطلاعات کارمند کامل نشد؛ وضعیت ذخیره‌سازی را بررسی کنید.');
    } finally {
      setBusy(false);
    }
  };

  const finish = () => {
    if (!clinicName.trim()) {
      setStep(1);
      setError('نام مطب الزامی است.');
      return;
    }
    updateClinicIdentity({
      name: clinicName.trim(), subtitle: subtitle.trim(), phone: phone.trim(),
      address: address.trim(), licenseNumber: license.trim(), setupCompleted: true,
    });
  };

  const fieldClass = 'mt-1.5 h-10 w-full rounded-lg bg-[#343644] border border-[#3D4050] px-3 text-sm text-white';
  return (
    <div className="min-h-full flex items-center justify-center p-5 bg-[#171821]" dir="rtl">
      <div className="w-full max-w-5xl rounded-3xl border border-[#3D4050] bg-[#242631] p-6 sm:p-8 shadow-2xl space-y-6 text-[#F4F3F8]">
        <div className="flex items-center gap-3">
          <div className="h-12 w-12 rounded-2xl bg-[#8B5CF6]/15 text-[#A78BFA] flex items-center justify-center"><Stethoscope size={25} /></div>
          <div><p className="text-xs text-[#A78BFA] font-bold">راه‌اندازی مطب</p><h1 className="text-xl font-black">تنظیمات اولیه مطب</h1></div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className={'rounded-xl p-3 border ' + (step === 1 ? 'border-[#8B5CF6] bg-[#8B5CF6]/10' : 'border-[#3D4050]')}>
            <div className="flex items-center gap-2 text-sm font-bold"><Building2 size={17} /> ۱. اطلاعات مطب</div>
            <p className="text-[11px] text-[#A8A8B8] mt-1">نام، تماس، نشانی و مجوز</p>
          </div>
          <div className={'rounded-xl p-3 border ' + (step === 2 ? 'border-[#8B5CF6] bg-[#8B5CF6]/10' : 'border-[#3D4050]')}>
            <div className="flex items-center gap-2 text-sm font-bold"><Users size={17} /> ۲. کارکنان و دسترسی‌ها</div>
            <p className="text-[11px] text-[#A8A8B8] mt-1">ثبت پرسنل و در صورت نیاز ساخت حساب ورود</p>
          </div>
          <div className={'rounded-xl p-3 border ' + (step === 3 ? 'border-[#8B5CF6] bg-[#8B5CF6]/10' : 'border-[#3D4050]')}>
            <div className="flex items-center gap-2 text-sm font-bold"><ShieldCheck size={17} /> ۳. داده‌های پایه</div>
            <p className="text-[11px] text-[#A8A8B8] mt-1">بیمه‌ها و گزینه‌های قابل تنظیم</p>
          </div>
        </div>
        {step === 1 ? (
          <section className="space-y-4">
            <div className="rounded-xl bg-[#2EC4A6]/5 border border-[#2EC4A6]/20 p-3 flex gap-2 text-xs leading-6 text-[#C7C6D2]">
              <ShieldCheck size={18} className="text-[#2EC4A6] shrink-0 mt-1" />
              اطلاعات این بخش در پایگاه داده رمزنگاری‌شده مطب ذخیره می‌شود. اطلاعات تماس و مجوز را می‌توانید بعداً از تنظیمات اصلاح کنید.
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              <label className="text-xs text-[#B9B8C8]">نام مطب / مرکز درمانی *
                <input required maxLength={100} value={clinicName} onChange={e => setClinicName(e.target.value)} className={fieldClass} />
              </label>
              <label className="text-xs text-[#B9B8C8]">عنوان یا توضیح کوتاه
                <input maxLength={120} value={subtitle} onChange={e => setSubtitle(e.target.value)} className={fieldClass} />
              </label>
              <label className="text-xs text-[#B9B8C8]">تلفن تماس
                <input maxLength={40} value={phone} onChange={e => setPhone(e.target.value)} className={fieldClass} />
              </label>
              <label className="text-xs text-[#B9B8C8]">شماره مجوز / پروانه
                <input maxLength={80} value={license} onChange={e => setLicense(e.target.value)} className={fieldClass} />
              </label>
              <label className="text-xs text-[#B9B8C8] sm:col-span-2">نشانی
                <textarea maxLength={500} rows={3} value={address} onChange={e => setAddress(e.target.value)} className="mt-1.5 w-full rounded-lg bg-[#343644] border border-[#3D4050] p-3 text-sm text-white" />
              </label>
            </div>
            <div className="flex justify-end"><button type="button" disabled={!clinicName.trim()} onClick={() => { saveIdentity(); setStep(2); setError(''); }} className="inline-flex items-center gap-2 rounded-xl bg-[#8B5CF6] px-5 py-3 text-sm font-bold disabled:opacity-40">ادامه <ChevronLeft size={17} /></button></div>
          </section>
        ) : step === 2 ? (
          <section className="space-y-5">
            <div className="rounded-xl border border-[#3D4050] bg-[#1E202A] p-4">
              <div className="flex items-center justify-between gap-2"><h2 className="font-bold text-sm">کارکنان ثبت‌شده</h2><span className="text-xs text-[#A8A8B8]">{staffList.length} نفر</span></div>
              {staffList.length ? <ul className="mt-3 grid sm:grid-cols-2 gap-2">{staffList.map(person => <li key={person.id} className="rounded-lg bg-[#343644] px-3 py-2 text-xs flex justify-between gap-2"><span>{person.fullName}</span><span className="text-[#A8A8B8]">{roleLabels[person.role] || person.role}</span></li>)}</ul> : <p className="mt-2 text-xs text-[#A8A8B8]">هنوز کارمندی ثبت نشده است؛ می‌توانید این مرحله را رد کنید و بعداً از بخش کارکنان اقدام کنید.</p>}
            </div>
            <form onSubmit={addEmployee} className="rounded-xl border border-[#3D4050] p-4 space-y-4">
              <div className="flex items-center gap-2 font-bold text-sm"><Plus size={17} /> افزودن پرسنل</div>
              <div className="grid sm:grid-cols-3 gap-3">
                <label className="text-xs text-[#B9B8C8]">نام و نام خانوادگی *
                  <input required maxLength={80} value={employeeName} onChange={e => setEmployeeName(e.target.value)} className={fieldClass} />
                </label>
                <label className="text-xs text-[#B9B8C8]">نقش اولیه
                  <select value={role} onChange={e => changeRole(e.target.value as EmployeeRole)} className={fieldClass}>
                    {Object.entries(roleLabels).filter(([key]) => key !== 'manager').map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                  </select>
                </label>
                <label className="text-xs text-[#B9B8C8]">تلفن
                  <input maxLength={40} value={phoneNumber} onChange={e => setPhoneNumber(e.target.value)} className={fieldClass} />
                </label>
                <label className="text-xs text-[#B9B8C8]">کد ملی (اختیاری)
                  <input maxLength={10} value={nationalId} onChange={e => setNationalId(e.target.value)} className={fieldClass} />
                </label>
                <label className="text-xs text-[#B9B8C8]">مدل پرداخت حقوق
                  <select value={payModel} onChange={e => setPayModel(e.target.value as Staff['payModel'])} className={fieldClass}>
                    <option value="fixed">ثابت ماهانه</option><option value="shift">شیفتی</option><option value="hourly">ساعتی</option><option value="fixed_overtime">ثابت + اضافه‌کاری</option>
                  </select>
                </label>
                <label className="text-xs text-[#B9B8C8]">مبلغ پایه (ریال)
                  <input inputMode="numeric" value={baseRate} onChange={e => setBaseRate(formatCurrencyWithCommas(e.target.value))} className={fieldClass} />
                </label>
                {payModel === 'fixed_overtime' && <label className="text-xs text-[#B9B8C8]">نرخ اضافه‌کاری (ریال) *
                  <input inputMode="numeric" value={overtimeRate} onChange={e => setOvertimeRate(formatCurrencyWithCommas(e.target.value))} className={fieldClass} />
                </label>}
              </div>
              <div className="rounded-lg border border-[#3D4050] bg-[#1E202A] p-3 space-y-3">
                <label className="flex items-center gap-2 text-xs font-bold cursor-pointer">
                  <input type="checkbox" checked={createLoginUser} onChange={e => { const enabled = e.target.checked; setCreateLoginUser(enabled); if (!enabled) { setUsername(''); setPassword(''); setConfirmPassword(''); setPermissions(getRoleTemplate(role)); } }} className="accent-[#8B5CF6]" />
                  برای این پرسنل حساب ورود به نرم‌افزار هم ساخته شود (اختیاری)
                </label>
                {createLoginUser && <>
                  <div className="grid sm:grid-cols-3 gap-3">
                    <label className="text-xs text-[#B9B8C8]">نام کاربری *
                      <input required minLength={3} maxLength={32} pattern="[A-Za-z0-9._-]+" value={username} onChange={e => setUsername(e.target.value)} dir="ltr" className={fieldClass + ' text-left'} />
                    </label>
                    <label className="text-xs text-[#B9B8C8]">رمز دلخواه (حداقل ۵ نویسه) *
                      <input required type="password" minLength={5} maxLength={128} autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} dir="ltr" className={fieldClass + ' text-left'} />
                    </label>
                    <label className="text-xs text-[#B9B8C8]">تکرار رمز *
                      <input required type="password" minLength={5} maxLength={128} autoComplete="new-password" value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} dir="ltr" className={fieldClass + ' text-left'} />
                    </label>
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2"><h3 className="text-xs font-bold">مجوزهای اولیه حساب</h3><span className="text-[10px] text-[#A8A8B8]">{permissions.length} از {permissionCount}</span></div>
                    <p className="text-[10px] text-[#A8A8B8]">نقش فقط الگوی شروع است؛ مدیر بعداً می‌تواند مجوزها را تغییر دهد.</p>
                    <PermissionCrudMatrix
                      selectedPermissions={permissions}
                      onTogglePermission={(permission) => setPermissions(previous => previous.includes(permission)
                        ? previous.filter(key => key !== permission)
                        : [...previous, permission])}
                      compact
                    />
                    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {specialPermissionGroups.map(group => <div key={group.title} className="rounded-lg bg-[#1E202A] p-3 space-y-2">
                        <h4 className="text-[11px] font-bold text-[#A78BFA]">{group.title}</h4>
                        {group.items.map(item => {
                          const restriction = getPermissionAssignmentRestriction(item.key);
                          return <label key={item.key} title={restriction === 'manager-only' ? 'این عملیات فقط برای مدیر مطب مجاز است.' : restriction === 'unavailable' ? 'این قابلیت در نسخه فعلی قابل واگذاری نیست.' : restriction === 'system-only' ? 'این مجوز داخلی سیستم است.' : undefined} className={`flex items-center gap-2 text-[10px] ${restriction ? 'text-[#77798B] cursor-not-allowed' : 'text-[#D2D1DC] cursor-pointer'}`}>
                            <input type="checkbox" checked={permissions.includes(item.key)} disabled={Boolean(restriction)} onChange={e => setPermissions(previous => e.target.checked ? [...new Set([...previous, item.key])] : previous.filter(key => key !== item.key))} className="accent-[#8B5CF6] disabled:cursor-not-allowed" />
                            <span>{item.label}{restriction ? restriction === 'manager-only' ? ' · فقط مدیر' : restriction === 'system-only' ? ' · داخلی سیستم' : ' · غیرفعال' : ''}</span>
                          </label>;
                        })}
                      </div>)}
                    </div>
                  </div>
                </>}
              </div>
              <div className="flex justify-end"><button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-xl border border-[#8B5CF6]/50 bg-[#8B5CF6]/15 px-4 py-2.5 text-xs font-bold text-[#C4B5FD] disabled:opacity-50">{busy ? 'در حال ثبت…' : 'ثبت پرسنل'} <Plus size={15} /></button></div>
            </form>
          </section>
        ) : (
          <section className="space-y-5">
            <div className="rounded-xl border border-[#3D4050] bg-[#1E202A] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2"><h2 className="font-bold text-sm">بیمه‌های طرف قرارداد</h2><span className="text-xs text-[#A8A8B8]">{insurers.length} شرکت</span></div>
              {insurers.length ? <ul className="grid sm:grid-cols-2 gap-2">{insurers.map(item => <li key={item.id} className="rounded-lg bg-[#343644] px-3 py-2 text-xs">{item.name} <span className="text-[#A8A8B8]">— قرارداد {item.contractNumber}</span></li>)}</ul> : <p className="text-xs text-[#A8A8B8]">هنوز بیمه‌ای ثبت نشده است؛ این بخش را می‌توانید بعداً تکمیل کنید.</p>}
              <div className="grid sm:grid-cols-4 gap-3">
                <label className="text-xs text-[#B9B8C8]">نام شرکت بیمه
                  <input maxLength={100} value={insurerName} onChange={e => setInsurerName(e.target.value)} className={fieldClass} />
                </label>
                <label className="text-xs text-[#B9B8C8]">شماره قرارداد
                  <input maxLength={80} value={insurerContract} onChange={e => setInsurerContract(e.target.value)} className={fieldClass} />
                </label>
                <label className="text-xs text-[#B9B8C8]">اعتبار تا (شمسی)
                  <input maxLength={10} placeholder="۱۴۰۵/۱۲/۲۹" value={insurerValidity} onChange={e => setInsurerValidity(e.target.value)} className={fieldClass} />
                </label>
                <label className="text-xs text-[#B9B8C8]">سقف تعهد (ریال، اختیاری)
                  <input inputMode="numeric" value={insurerCap} onChange={e => setInsurerCap(formatCurrencyWithCommas(e.target.value))} className={fieldClass} />
                </label>
              </div>
              <div className="flex justify-end"><button type="button" onClick={addInsurer} className="rounded-lg border border-[#8B5CF6]/50 bg-[#8B5CF6]/15 px-4 py-2 text-xs font-bold text-[#C4B5FD]">افزودن بیمه</button></div>
            </div>
            <div className="rounded-xl border border-[#3D4050] bg-[#1E202A] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2"><h2 className="font-bold text-sm">فهرست‌های پایه قابل تنظیم</h2><span className="text-xs text-[#A8A8B8]">{configurableOptions.length} گزینه</span></div>
              <p className="text-[11px] text-[#A8A8B8]">فهرست‌های پیش‌فرض در نصب تازه خالی هستند. گزینه‌های موردنیاز مطب را اینجا وارد کنید؛ بعداً از تنظیمات نیز قابل ویرایش‌اند.</p>
              <div className="grid sm:grid-cols-3 gap-3">
                <label className="text-xs text-[#B9B8C8]">دسته فهرست
                  <select value={optionCategory} onChange={e => setOptionCategory(e.target.value as import('../../types').ConfigurableOption['categoryKey'])} className={fieldClass}>
                    {optionCategories.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
                  </select>
                </label>
                <label className="text-xs text-[#B9B8C8] sm:col-span-2">عنوان گزینه
                  <input maxLength={80} value={optionLabel} onChange={e => setOptionLabel(e.target.value)} className={fieldClass} />
                </label>
              </div>
              <div className="flex justify-end"><button type="button" onClick={addOption} disabled={!optionLabel.trim()} className="rounded-lg border border-[#8B5CF6]/50 bg-[#8B5CF6]/15 px-4 py-2 text-xs font-bold text-[#C4B5FD] disabled:opacity-40">افزودن گزینه به فهرست</button></div>
              {configurableOptions.length > 0 && <div className="flex flex-wrap gap-2">{configurableOptions.map(item => <span key={item.id} className="rounded-full bg-[#343644] px-3 py-1 text-[10px] text-[#D2D1DC]">{optionCategories.find(category => category.key === item.categoryKey)?.label}: {item.label}</span>)}</div>}
            </div>
          </section>
        )}
        {error && <p role="alert" className="rounded-xl border border-[#EF5B6B]/40 bg-[#EF5B6B]/10 p-3 text-xs text-[#EF8B96]">{error}</p>}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#3D4050] pt-4">
          <button type="button" onClick={() => { setStep(step === 3 ? 2 : 1); setError(''); }} className="text-xs text-[#B9B8C8] hover:text-white">{step === 3 ? 'بازگشت به کارکنان' : 'بازگشت به اطلاعات مطب'}</button>
          {step === 2 && <button type="button" onClick={() => { setStep(3); setError(''); }} className="rounded-xl bg-[#8B5CF6] px-5 py-2.5 text-xs font-bold text-white">ادامه به داده‌های پایه</button>}
          {step === 3 && <div className="flex gap-2">
            <button type="button" onClick={finish} className="rounded-xl border border-[#3D4050] px-4 py-2.5 text-xs text-[#B9B8C8]">فعلاً رد کردن داده‌های پایه</button>
            <button type="button" onClick={finish} className="inline-flex items-center gap-2 rounded-xl bg-[#2EC4A6] px-5 py-2.5 text-xs font-bold text-[#10211F]"><CheckCircle2 size={16} /> پایان راه‌اندازی</button>
          </div>}
        </div>
      </div>
    </div>
  );
};
