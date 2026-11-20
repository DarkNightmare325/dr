/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { lazy, Suspense, useLayoutEffect, useState } from 'react';
import { ClinicProvider, useClinic } from './context/ClinicContext';
import { WindowFrame } from './components/layout/WindowFrame';
import { Header } from './components/layout/Header';
import { Sidebar } from './components/layout/Sidebar';
import { BottomBar } from './components/layout/BottomBar';
import { LoginScreen } from './components/auth/LoginScreen';
import { FirstRunSetup } from './components/auth/FirstRunSetup';
import { LicenseActivation } from './components/auth/LicenseActivation';
import { StorageRecovery } from './components/auth/StorageRecovery';
import { PasswordChangeScreen } from './components/auth/PasswordChangeScreen';
import { WorkDayModal } from './components/workday/WorkDayModal';
import { canAccessDocumentsModule } from './utils/authorization';

// Load module pages on demand so the initial application bundle stays smaller.
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((module) => ({ default: module.DashboardPage })));
const PatientsPage = lazy(() => import('./pages/PatientsPage').then((module) => ({ default: module.PatientsPage })));
const AppointmentsPage = lazy(() => import('./pages/AppointmentsPage').then((module) => ({ default: module.AppointmentsPage })));
const TreatmentsPage = lazy(() => import('./pages/TreatmentsPage').then((module) => ({ default: module.TreatmentsPage })));
const PaymentsPage = lazy(() => import('./pages/PaymentsPage').then((module) => ({ default: module.PaymentsPage })));
const InsurancePage = lazy(() => import('./pages/InsurancePage').then((module) => ({ default: module.InsurancePage })));
const AccountingPage = lazy(() => import('./pages/AccountingPage').then((module) => ({ default: module.AccountingPage })));
const StaffPage = lazy(() => import('./pages/StaffPage').then((module) => ({ default: module.StaffPage })));
const InventoryPage = lazy(() => import('./pages/InventoryPage').then((module) => ({ default: module.InventoryPage })));
const ReportsPage = lazy(() => import('./pages/ReportsPage').then((module) => ({ default: module.ReportsPage })));
const DocumentsPage = lazy(() => import('./pages/DocumentsPage').then((module) => ({ default: module.DocumentsPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((module) => ({ default: module.SettingsPage })));
import { ClinicSetupWizard } from './components/auth/ClinicSetupWizard';

const AppContent: React.FC = () => {
  useLayoutEffect(() => {
    const applyTheme = () => {
      const saved = localStorage.getItem('saadat_ui_theme');
      const migratedTheme = saved === 'soft-slate' ? 'midnight-lavender' : saved;
      const supportedThemes = ['midnight-lavender', 'dark', 'cream-silver', 'arctic-silver', 'sage', 'lavender', 'rose'];
      if (saved === 'soft-slate') localStorage.setItem('saadat_ui_theme', 'midnight-lavender');
      document.documentElement.dataset.theme = migratedTheme === 'light' ? 'cream-silver' : (supportedThemes.includes(migratedTheme || '') ? migratedTheme! : 'midnight-lavender');
    };
    applyTheme();
    window.addEventListener('saadat-theme-change', applyTheme);
    return () => window.removeEventListener('saadat-theme-change', applyTheme);
  }, []);

  const { currentUser, hasExistingUsers, authBootstrapStatus, activeModule, setActiveModule, setActivePatient, storageWarning, storageOperationError, dismissStorageWarning, isFeatureLocked, clinicIdentity } = useClinic();
  const storageSectionLabels: Record<string, string> = {
    users: 'حساب‌های کاربری',
    identity: 'اطلاعات مطب',
    patients: 'پرونده بیماران',
    appointments: 'نوبت‌ها',
    treatments: 'درمان‌ها',
    payments: 'دریافت‌ها و پرداخت‌ها',
    installment_plans: 'اقساط',
    insurers: 'شرکت‌های بیمه',
    tariffs: 'تعرفه‌ها',
    claims: 'اسناد بیمه',
    insurance_receipts: 'دریافت‌های بیمه',
    expenses: 'هزینه‌ها',
    staff: 'پرسنل',
    shifts: 'شیفت‌ها',
    inventory: 'انبار',
    inventory_tx: 'گردش انبار',
    audit: 'سوابق فعالیت',
    workday: 'روز کاری',
  };

  // Keep the explicitly selected patient when opening Documents from an insurance referral.
  // The patient context is still cleared on every other module transition.
  useLayoutEffect(() => {
    if (activeModule !== 'documents') setActivePatient(null);
  }, [activeModule, setActivePatient]);
  const [isWorkDayModalOpen, setIsWorkDayModalOpen] = useState(false);
  const storageAlert = storageWarning ? (
    <div role="alert" className="mx-5 mt-3 rounded-xl border border-[#EF5B6B]/60 bg-[#EF5B6B]/10 px-4 py-3 text-xs text-[#F4B3BA] flex items-center justify-between gap-3">
      <span>هشدار ذخیره‌سازی: خواندن یا ذخیره اطلاعات «{storageWarning}» با خطا مواجه شد. ممکن است اطلاعات ناقص یا تغییرات ثبت‌نشده باشند؛ پیش از ادامه کار، وضعیت پشتیبان را بررسی کنید.</span>
      <button onClick={dismissStorageWarning} className="shrink-0 rounded-lg px-3 py-1.5 bg-[#EF5B6B]/15 hover:bg-[#EF5B6B]/25 text-[#F4F3F8]">متوجه شدم</button>
    </div>
  ) : null;

  // A rejected/temporary write must stop further edits until the renderer reloads
  // from the last committed database snapshot, but it must not trigger backup recovery.
  if (storageOperationError && !storageWarning) {
    return (
      <div className="app-shell w-screen h-screen flex flex-col bg-[#171821] text-[#F4F3F8] select-none overflow-hidden font-['Vazirmatn_Variable',system-ui,sans-serif]" dir="rtl">
        <WindowFrame />
        <div className="flex-1 overflow-auto flex items-center justify-center p-6">
          <section role="alert" className="w-full max-w-2xl rounded-3xl border border-amber-400/30 bg-[#242631] p-8 space-y-5 shadow-2xl">
            <h1 className="text-xl font-black text-white">{storageOperationError.code === 'STORAGE_UNAVAILABLE' ? 'سرویس ذخیره‌سازی در دسترس نیست' : 'درخواست ذخیره اطلاعات رد شد'}</h1>
            <p className="text-sm leading-7 text-[#D0CFDA]">
              درخواست ذخیره‌سازی رد شد یا سرویس ذخیره‌سازی موقتاً در دسترس نبود. این پیام به‌تنهایی به معنی خراب شدن پایگاه داده نیست؛ اطلاعات این تغییر در دیتابیس ثبت نشده است.
            </p>
            <p className="rounded-xl border border-white/10 bg-black/10 p-3 text-sm leading-7 text-amber-100">
              بخش‌های درگیر: {storageOperationError.keys.map((key) => storageSectionLabels[key] || key).join('، ') || 'ثبت اطلاعات'}
              {'\n'}علت گزارش‌شده: {storageOperationError.message}
            </p>
            <p className="text-xs leading-6 text-[#B9B8C8]">برای جلوگیری از ادامه کار با اطلاعات ذخیره‌نشده، برنامه متوقف شده است. با بازخوانی، آخرین اطلاعات ثبت‌شده از پایگاه داده خوانده می‌شود؛ نیازی به وارد کردن فایل پشتیبان نیست مگر اینکه بعداً خرابی واقعی تأیید شود.</p>
            <button type="button" onClick={() => window.location.reload()} className="w-full h-12 rounded-xl bg-[#8B5CF6] hover:bg-[#9B70FA] text-white font-bold">بازخوانی برنامه و دریافت آخرین اطلاعات ذخیره‌شده</button>
          </section>
        </div>
      </div>
    );
  }

  // A storage integrity warning must block every authenticated workflow.
  // Never allow financial or clinical edits while persisted data may be inconsistent.
  if (storageWarning) {
    return (
      <div className="app-shell w-screen h-screen flex flex-col bg-[#171821] text-[#F4F3F8] select-none overflow-hidden font-['Vazirmatn_Variable',system-ui,sans-serif]" dir="rtl">
        <WindowFrame />
        <div className="flex-1 overflow-auto">
          <StorageRecovery />
        </div>
      </div>
    );
  }

  // Section 13.3: Every start begins with Login Screen!
  if (!currentUser) {
    return (
      <div className="app-shell w-screen h-screen flex flex-col bg-[#171821] text-[#F4F3F8] select-none overflow-hidden font-['Vazirmatn_Variable',system-ui,sans-serif]" dir="rtl">
        <WindowFrame />
        {storageAlert}
        <div className="flex-1 overflow-auto">
          {authBootstrapStatus === 'checking'
            ? <div role="status" aria-live="polite" className="min-h-full flex items-center justify-center p-6 text-sm text-[#B9B8C8]">در حال بررسی امن وضعیت اطلاعات مطب…</div>
            : authBootstrapStatus === 'recovery'
              ? <StorageRecovery />
              : authBootstrapStatus === 'first-run' && !hasExistingUsers
                ? <FirstRunSetup />
                : <LoginScreen />}
        </div>
      </div>
    );
  }

  if (currentUser.mustChangePassword) {
    return (
      <div className="app-shell w-screen h-screen flex flex-col bg-[#171821] text-[#F4F3F8] overflow-hidden font-['Vazirmatn_Variable',system-ui,sans-serif]" dir="rtl">
        <WindowFrame />
        {storageAlert}
        <div className="flex-1 overflow-auto">
          <PasswordChangeScreen />
        </div>
      </div>
    );
  }

  if (currentUser.role === 'software_support') {
    return (
      <div className="app-shell w-screen h-screen flex flex-col bg-[#171821] text-[#F4F3F8] overflow-hidden font-['Vazirmatn_Variable',system-ui,sans-serif]" dir="rtl">
        <WindowFrame />
        <div className="flex-1 overflow-auto"><FirstRunSetup /></div>
      </div>
    );
  }

  // Fresh installations must finish clinic identity and staff setup before normal use.
  // Existing installations without this explicit false marker are not interrupted.
  if (currentUser.role === 'manager' && clinicIdentity.setupCompleted === false) {
    return (
      <div className="app-shell w-screen h-screen flex flex-col bg-[#171821] text-[#F4F3F8] overflow-hidden font-['Vazirmatn_Variable',system-ui,sans-serif]" dir="rtl">
        <WindowFrame />
        <div className="flex-1 overflow-auto"><ClinicSetupWizard /></div>
      </div>
    );
  }

  // Guard routes as well as sidebar visibility; dashboard shortcuts must not bypass permissions.
  const manager = currentUser.role === 'manager';
  // Technical administration is not blanket access to patient or financial records.
  const elevated = manager;
  const modulePermissions: Record<string, import('./types').Permission> = {
    patients: 'view_patients',
    appointments: 'view_appointments',
    treatments: 'view_treatments',
    payments: 'view_payments',
    insurance: 'view_insurance',
    accounting: 'view_accounting',
    staff: 'view_staff',
    inventory: 'view_inventory',
    reports: 'view_reports',
    documents: 'print_documents',
  };
  const moduleFeatures: Record<string, string> = {
    patients: 'module_patients',
    appointments: 'module_appointments',
    treatments: 'module_treatments',
    payments: 'module_payments',
    insurance: 'module_insurance',
    accounting: 'module_accounting',
    staff: 'module_staff',
    inventory: 'module_inventory',
    reports: 'module_reports',
    documents: 'module_documents',
  };
  const hasModulePermission =
    activeModule === 'change-password'
      ? true
      : activeModule === 'dashboard'
      ? elevated || currentUser.permissions?.includes('view_dashboard')
      : activeModule === 'settings'
        ? elevated || currentUser.permissions?.includes('manage_settings')
        : activeModule === 'documents'
          ? elevated || canAccessDocumentsModule(currentUser)
          : elevated || Boolean(modulePermissions[activeModule] && currentUser.permissions?.includes(modulePermissions[activeModule]));
  const lockedModule = Boolean(moduleFeatures[activeModule] && isFeatureLocked(moduleFeatures[activeModule]));

  // Active module view routing
  const renderModuleView = () => {
    if (!hasModulePermission || lockedModule) {
      return (
        <div role="alert" className="rounded-2xl border border-[#EF5B6B]/40 bg-[#EF5B6B]/10 p-6 text-sm text-[#F4B3BA]">
          دسترسی به این بخش برای حساب کاربری شما فعال نیست.
        </div>
      );
    }
    switch (activeModule) {
      case 'change-password':
        return <PasswordChangeScreen onCancel={() => setActiveModule('dashboard')} />;
      case 'dashboard':
        return <DashboardPage />;
      case 'patients':
        return <PatientsPage />;
      case 'appointments':
        return <AppointmentsPage />;
      case 'treatments':
        return <TreatmentsPage />;
      case 'payments':
        return <PaymentsPage />;
      case 'insurance':
        return <InsurancePage />;
      case 'accounting':
        return <AccountingPage />;
      case 'staff':
        return <StaffPage />;
      case 'inventory':
        return <InventoryPage />;
      case 'reports':
        return <ReportsPage />;
      case 'documents':
        return <DocumentsPage />;
      case 'settings':
        return <SettingsPage />;
      default:
        return <DashboardPage />;
    }
  };

  return (
    <div className="app-shell w-screen h-screen flex flex-col bg-[#171821] text-[#F4F3F8] select-none overflow-hidden font-['Vazirmatn_Variable',system-ui,sans-serif]" dir="rtl">
      {/* Windows 11 Chrome Title Bar */}
      <WindowFrame />

      {/* 72px Clinic Header */}
      <Header onOpenWorkDayModal={() => setIsWorkDayModalOpen(true)} />
      {storageAlert}

      {/* Main Workspace: Sidebar + Scrollable Viewport */}
      <div className="flex-1 flex overflow-hidden">
        {/* Right Sidebar 240px */}
        <Sidebar />

        {/* Content Viewport */}
        <main className="app-content flex-1 overflow-y-auto p-5 bg-[#171821] text-[#F4F3F8]">
          <div className="max-w-[1500px] mx-auto">
            <Suspense fallback={<div className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 text-sm text-white/60">در حال بارگذاری بخش...</div>}>
              {renderModuleView()}
            </Suspense>
          </div>
        </main>
      </div>

      {/* Bottom Status Bar */}
      <BottomBar onOpenWorkDayModal={() => setIsWorkDayModalOpen(true)} />

      {/* End of Day Modal */}
      {isWorkDayModalOpen && (
        <WorkDayModal onClose={() => setIsWorkDayModalOpen(false)} />
      )}
    </div>
  );
};

export default function App() {
  return (
    <LicenseActivation>
      <ClinicProvider>
        <AppContent />
      </ClinicProvider>
    </LicenseActivation>
  );
}
