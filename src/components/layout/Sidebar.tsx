/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import {
  LayoutDashboard,
  Users,
  Calendar,
  Sparkles,
  CreditCard,
  ShieldCheck,
  Calculator,
  UserCheck,
  Package,
  BarChart3,
  Printer,
  Settings,
  LogOut,
  Lock,
} from 'lucide-react';
import { useClinic } from '../../context/ClinicContext';
import { canAccessDocumentsModule } from '../../utils/authorization';

interface SidebarItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  featureKey?: string;
  requiredPermission?: string;
}

export const Sidebar: React.FC = () => {
  const { activeModule, setActiveModule, logout, isFeatureLocked, currentUser } = useClinic();

  const allNavItems: SidebarItem[] = [
    {
      id: 'dashboard',
      label: 'داشبورد',
      icon: <LayoutDashboard size={19} />,
      requiredPermission: 'view_dashboard',
    },
    {
      id: 'patients',
      label: 'پرونده بیماران',
      icon: <Users size={19} />,
      featureKey: 'module_patients',
      requiredPermission: 'view_patients',
    },
    {
      id: 'appointments',
      label: 'نوبت‌دهی',
      icon: <Calendar size={19} />,
      featureKey: 'module_appointments',
      requiredPermission: 'view_appointments',
    },
    {
      id: 'treatments',
      label: 'ثبت درمان',
      icon: (
        <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 2C7.5 2 4 4.5 4 8c0 3 1.5 6 2.5 9 1 3 2 5 3.5 5 1.5 0 1.5-3 2-5 .5 2 .5 5 2 5 1.5 0 2.5-2 3.5-5 1-3 2.5-6 2.5-9 0-3.5-3.5-6-8-6z" />
          <path d="M9 7c1 1 2 1 3 0" />
        </svg>
      ),
      featureKey: 'module_treatments',
      requiredPermission: 'view_treatments',
    },
    {
      id: 'payments',
      label: 'پرداخت و اقساط',
      icon: <CreditCard size={19} />,
      featureKey: 'module_payments',
      requiredPermission: 'view_payments',
    },
    {
      id: 'insurance',
      label: 'بیمه و تعرفه',
      icon: <ShieldCheck size={19} />,
      featureKey: 'module_insurance',
      requiredPermission: 'view_insurance',
    },
    {
      id: 'accounting',
      label: 'حسابداری',
      icon: <Calculator size={19} />,
      featureKey: 'module_accounting',
      requiredPermission: 'view_accounting',
    },
    {
      id: 'staff',
      label: 'مدیریت پرسنل',
      icon: <UserCheck size={19} />,
      featureKey: 'module_staff',
      requiredPermission: 'view_staff',
    },
    {
      id: 'inventory',
      label: 'انبار',
      icon: <Package size={19} />,
      featureKey: 'module_inventory',
      requiredPermission: 'view_inventory',
    },
    {
      id: 'reports',
      label: 'گزارش‌گیری',
      icon: <BarChart3 size={19} />,
      featureKey: 'module_reports',
      requiredPermission: 'view_reports',
    },
    {
      id: 'documents',
      label: 'اسناد و چاپ',
      icon: <Printer size={19} />,
      featureKey: 'module_documents',
      requiredPermission: 'print_documents',
    },
    {
      id: 'settings',
      label: 'تنظیمات',
      icon: <Settings size={19} />,
      requiredPermission: 'manage_settings',
    },
  ];

  // Section 14.8: Strict Role-Based Visibility (completely remove unauthorized items from navigation)
  const visibleNavItems = allNavItems.filter((item) => {
    // Hide modules disabled by the technical supervisor.
    if (item.featureKey && isFeatureLocked(item.featureKey)) return false;

    // Clinic settings are available to users explicitly granted the settings permission.
    if (item.id === 'settings') {
      return currentUser?.role === 'manager' ||
        currentUser?.permissions?.includes('manage_settings') ||
        currentUser?.permissions?.includes('view_settings') ||
        currentUser?.permissions?.includes('view_audit');
    }

    if (item.id === 'staff') {
      return currentUser?.role === 'manager' || Boolean(currentUser?.permissions?.some(permission =>
        ['view_staff', 'manage_staff', 'create_staff', 'edit_staff', 'delete_staff',
          'view_users', 'view_shifts', 'create_shifts', 'edit_shifts', 'manage_shifts',
          'view_payroll', 'manage_payroll_adjustments', 'settle_doctors',
          'create_payroll_payments', 'edit_payroll', 'approve_payroll'].includes(permission)
      ));
    }

    // A print permission alone must not expose patient, treatment, appointment or insurance data.
    if (item.id === 'documents') {
      return canAccessDocumentsModule(currentUser);
    }

    // Dashboard visibility follows the explicit permission; the manager remains unrestricted.
    if (item.id === 'dashboard') {
      if (currentUser?.role === 'manager') return true;
      return currentUser?.permissions?.includes('view_dashboard');
    }

    // Accounting requires view_accounting or manager
    if (item.id === 'accounting') {
      if (currentUser?.role === 'manager') return true;
      return currentUser?.permissions?.includes('view_accounting');
    }

    if (currentUser?.role === 'manager') {
      return true;
    }

    if (!item.requiredPermission) return true;
    return currentUser?.permissions && currentUser.permissions.includes(item.requiredPermission as any);
  });

  // If current activeModule is not in visibleNavItems, fallback to first visible item
  React.useEffect(() => {
    if (visibleNavItems.length > 0 && !visibleNavItems.some((item) => item.id === activeModule)) {
      setActiveModule(visibleNavItems[0].id);
    }
  }, [visibleNavItems, activeModule, setActiveModule]);

  return (
    <aside className="app-sidebar w-[240px] shrink-0 bg-[#20212B] border-l border-[#30323E] flex flex-col justify-between py-4 select-none h-full overflow-y-auto">
      {/* Navigation Items List */}
      <nav className="space-y-1 px-3">
        {visibleNavItems.map((item) => {
          const isActive = activeModule === item.id;
          const isLocked = item.featureKey ? isFeatureLocked(item.featureKey) : false;

          return (
            <button
              key={item.id}
              onClick={() => {
                if (isLocked) {
                  alert('این قابلیت توسط مسئول فنی قفل شده است.');
                  return;
                }
                setActiveModule(item.id);
              }}
              title={isLocked ? 'این قابلیت توسط مسئول فنی قفل شده است' : item.label}
              className={`app-nav-item w-full h-11 flex items-center justify-between px-3.5 rounded-xl text-sm font-medium transition-all duration-150 cursor-pointer ${
                isActive
                  ? 'app-nav-item-active bg-[#352746] text-white shadow-sm border-r-4 border-[#8B5CF6]'
                  : isLocked
                  ? 'app-nav-item-locked text-[#85869A]/60 bg-[#171821]/40 cursor-not-allowed'
                  : 'app-nav-item-idle text-[#B9B8C8] hover:text-[#F4F3F8] hover:bg-[#2B2D39]'
              }`}
            >
              <div className="flex items-center gap-3">
                <span className={isActive ? 'text-[#8B5CF6]' : 'text-[#85869A]'}>
                  {item.icon}
                </span>
                <span>{item.label}</span>
              </div>

              {isLocked && (
                <span title="قفل توسط مسئول فنی">
                  <Lock size={14} className="text-[#EF5B6B]" />
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Bottom Logout Button matching Screenshot */}
      <div className="px-3 pt-4 border-t border-[#30323E]">
        <button
          onClick={logout}
          className="app-sidebar-logout w-full h-11 bg-gradient-to-r from-[#8B5CF6] to-[#7442D8] hover:from-[#9B70FA] hover:to-[#8B5CF6] active:scale-[0.98] text-white rounded-xl font-semibold text-sm flex items-center justify-center gap-2.5 transition-all shadow-md shadow-[#8B5CF6]/25"
        >
          <LogOut size={18} className="rotate-180" />
          <span>خروج از سیستم</span>
        </button>
      </div>
    </aside>
  );
};
