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
import { ClinicRecoveryEnrollment } from './components/auth/ClinicRecoveryEnrollment';
import { PasswordChangeScreen } from './components/auth/PasswordChangeScreen';
import { WorkDayModal } from './components/workday/WorkDayModal';
import { canAccessClinicModule } from './utils/authorization';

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

interface RendererErrorBoundaryState {
  error: Error | null;
  componentStack: string;
}

class RendererErrorBoundary extends React.Component<{ children: React.ReactNode }, RendererErrorBoundaryState> {
  state: RendererErrorBoundaryState = { error: null, componentStack: '' };

  static getDerivedStateFromError(error: unknown): RendererErrorBoundaryState {
    return {
      error: error instanceof Error ? error : new Error(String(error)),
      componentStack: '',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    this.setState({ componentStack: info.componentStack || '' });
    console.error('Clinic renderer crashed while rendering:', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="min-h-screen w-screen overflow-auto bg-[#171821] p-6 text-[#F4F3F8]" dir="rtl">
        <main className="mx-auto mt-10 w-full max-w-3xl rounded-2xl border border-[#EF5B6B]/40 bg-[#242631] p-6 shadow-2xl">
          <h1 className="text-lg font-bold text-[#F4B3BA]">خطا در نمایش نرم‌افزار</h1>
          <p className="mt-3 text-sm leading-7 text-[#D7D6E0]">
            نمایش یکی از بخش‌های برنامه با خطا متوقف شد. این پیام به‌خودی‌خود به معنی حذف یا تغییر اطلاعات مطب نیست.
          </p>
          <pre dir="auto" className="mt-4 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-[#3D4050] bg-[#171821] p-4 text-left text-xs leading-6 text-[#F4B3BA] select-text">
            {this.state.error.message}
          </pre>
          {this.state.componentStack && (
            <details className="mt-3">
              <summary className="cursor-pointer text-xs text-[#B9B8C8]">جزئیات فنی خطا</summary>
              <pre dir="ltr" className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-[#171821] p-3 text-left text-[11px] leading-5 text-[#B9B8C8] select-text">
                {this.state.componentStack}
              </pre>
            </details>
          )}
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-5 rounded-xl bg-[#367DC3] px-5 py-3 text-sm font-bold text-white hover:bg-[#4B96E2]"
          >
            بارگذاری دوباره برنامه
          </button>
        </main>
      </div>
    );
  }
}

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

  const { currentUser, hasExistingUsers, authBootstrapStatus, recoveryEnrollmentRequired, logout, activeModule, setActiveModule, setActivePatient, storageWarning, storageOperationError, dismissStorageWarning, isFeatureLocked, clinicIdentity } = useClinic();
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

  if (currentUser.role === 'software_support') {
    return (
      <div className="app-shell w-screen h-screen flex flex-col bg-[#171821] text-[#F4F3F8] overflow-hidden font-['Vazirmatn_Variable',system-ui,sans-serif]" dir="rtl">
        <WindowFrame />
        <div className="flex-1 overflow-auto"><FirstRunSetup /></div>
      </div>
    );
  }

  if (recoveryEnrollmentRequired === null) {
    return <div className="min-h-screen flex items-center justify-center bg-[#171821] text-[#B9B8C8]">در حال بررسی وضعیت بازیابی امن مطب…</div>;
  }
  if (recoveryEnrollmentRequired) {
    return (
      <div className="app-shell w-screen h-screen flex flex-col bg-[#171821] text-[#F4F3F8] overflow-hidden font-['Vazirmatn_Variable',system-ui,sans-serif]" dir="rtl">
        <WindowFrame />
        <div className="flex-1 overflow-auto">
          {currentUser.role === 'manager'
            ? <ClinicRecoveryEnrollment />
            : <div className="min-h-full flex items-center justify-center p-6"><div className="max-w-lg space-y-4 rounded-2xl border border-amber-400/30 bg-[#202431] p-7 text-center">
                <h2 className="text-lg font-bold text-white">تکمیل بازیابی فقط با مدیر اصلی</h2>
                <p className="text-sm leading-7 text-[#D0CFDA]">برای فعال‌سازی حفاظت بازیابی، مدیر اصلی مطب باید یک‌بار وارد حساب خود شود و کد اختصاصی را در محل امن نگهداری کند.</p>
                <button type="button" onClick={logout} className="rounded-xl bg-[#8B5CF6] px-6 py-3 font-bold text-white">خروج و ورود با حساب مدیر</button>
              </div></div>}
        </div>
      </div>
    );
  }

  // Recovery enrollment has priority over storage warnings and password-change gates:
  // the clinic must save its independent recovery credential before any normal workflow.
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

  // A rejected/temporary write must stop further edits until the renderer reloads
  // from the last committed database snapshot, but it must not trigger backup recovery.
  // While recovery enrollment is pending, show its dedicated safe setup flow instead of a
  // stale write-rejection screen caused by an early renderer hydration attempt.
  if (storageOperationError && !storageWarning && recoveryEnrollmentRequired === false) {
    return (
      <div className="app-shell w-screen h-screen flex flex-col bg-slate-100 text-slate-900 select-none overflow-hidden font-['Vazirmatn_Variable',system-ui,sans-serif]" dir="rtl">
        <WindowFrame />
        <div className="flex-1 overflow-auto flex items-center justify-center p-5 sm:p-8">
          <section role="alert" aria-live="assertive" className="w-full max-w-3xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xl">
            <div className="border-b border-rose-100 bg-rose-50 px-6 py-5 sm:px-8">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-rose-100 text-rose-700">
                  <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path d="M12 9v4m0 4h.01M10.3 3.9 2.7 17a2 2 0 0 0 1.7 3h15.2a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-rose-700">خطای ذخیره‌سازی</p>
                  <h1 className="mt-1 text-xl font-black leading-8 text-slate-900">
                    {storageOperationError.code === 'STORAGE_UNAVAILABLE' ? 'سرویس ذخیره‌سازی در دسترس نیست' : 'درخواست ذخیره اطلاعات رد شد'}
                  </h1>
                </div>
                </div>
                <button type="button" onClick={() => window.location.reload()} aria-label="بستن پیام خطا و ادامه کار" title="بستن پیام خطا و ادامه کار" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-rose-200 bg-white text-2xl font-bold leading-none text-rose-700 transition hover:bg-rose-100 focus:outline-none focus:ring-4 focus:ring-rose-200">×</button>
              </div>
            </div>

            <div className="space-y-5 px-6 py-6 sm:px-8 sm:py-8">
              <p className="text-base leading-8 text-slate-700">
                تغییر اخیر در پایگاه داده ثبت نشده است. این پیام به‌تنهایی به معنی خراب شدن اطلاعات قبلی نیست. برای جلوگیری از ثبت ناقص اطلاعات، ادامهٔ کار موقتاً متوقف شده است.
              </p>

              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:p-5">
                <h2 className="text-sm font-extrabold text-slate-900">علت گزارش‌شده</h2>
                <p dir="auto" className="mt-3 whitespace-pre-wrap break-words rounded-xl border border-rose-200 bg-white px-4 py-4 text-base font-semibold leading-8 text-slate-900 select-text">
                  {storageOperationError.message || 'جزئیات خطا از سرویس ذخیره‌سازی دریافت نشد.'}
                </p>
                <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-bold text-slate-700">بخش‌های درگیر:</span>
                  <span className="rounded-lg bg-slate-200 px-3 py-1.5 font-semibold text-slate-800">
                    {storageOperationError.keys.map((key) => storageSectionLabels[key] || key).join('، ') || 'ثبت اطلاعات'}
                  </span>
                </div>
              </div>

              <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-4">
                <p className="text-sm font-bold text-amber-950">چه کاری انجام بدهی؟</p>
                <p className="mt-2 text-sm leading-7 text-amber-900">
                  با دکمهٔ × یا دکمهٔ پایین، فقط صفحهٔ داخلی برنامه بازخوانی می‌شود و خود برنامه بسته نمی‌شود. اطلاعاتی که قبلاً با موفقیت ذخیره شده‌اند دوباره بارگذاری می‌شوند؛ تغییر ناموفق اخیر ثبت نشده است. فعلاً فایل پشتیبان را بازیابی نکن.
                </p>
              </div>

              <button type="button" onClick={() => window.location.reload()} className="w-full rounded-xl bg-slate-900 px-5 py-4 text-base font-extrabold text-white shadow-sm transition hover:bg-slate-800 focus:outline-none focus:ring-4 focus:ring-slate-300">
                بستن پیام و ادامه با آخرین اطلاعات ذخیره‌شده
              </button>
            </div>
          </section>
        </div>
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

  // Module entry is a dedicated page-level permission. Context and Electron IPC
  // continue to enforce data visibility and each write operation independently.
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
  const hasModulePermission = canAccessClinicModule(currentUser, activeModule);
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
    <RendererErrorBoundary>
      <LicenseActivation>
        <ClinicProvider>
          <AppContent />
        </ClinicProvider>
      </LicenseActivation>
    </RendererErrorBoundary>
  );
}
