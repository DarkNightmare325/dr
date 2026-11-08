/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { ClinicProvider, useClinic } from './context/ClinicContext';
import { WindowFrame } from './components/layout/WindowFrame';
import { Header } from './components/layout/Header';
import { Sidebar } from './components/layout/Sidebar';
import { BottomBar } from './components/layout/BottomBar';
import { LoginScreen } from './components/auth/LoginScreen';
import { PasswordChangeScreen } from './components/auth/PasswordChangeScreen';
import { WorkDayModal } from './components/workday/WorkDayModal';

// Pages
import { DashboardPage } from './pages/DashboardPage';
import { PatientsPage } from './pages/PatientsPage';
import { AppointmentsPage } from './pages/AppointmentsPage';
import { TreatmentsPage } from './pages/TreatmentsPage';
import { PaymentsPage } from './pages/PaymentsPage';
import { InsurancePage } from './pages/InsurancePage';
import { AccountingPage } from './pages/AccountingPage';
import { StaffPage } from './pages/StaffPage';
import { InventoryPage } from './pages/InventoryPage';
import { ReportsPage } from './pages/ReportsPage';
import { DocumentsPage } from './pages/DocumentsPage';
import { SettingsPage } from './pages/SettingsPage';

const AppContent: React.FC = () => {
  const { currentUser, activeModule } = useClinic();
  const [isWorkDayModalOpen, setIsWorkDayModalOpen] = useState(false);

  // Section 13.3: Every start begins with Login Screen!
  if (!currentUser) {
    return (
      <div className="w-screen h-screen flex flex-col bg-[#171821] text-[#F4F3F8] select-none overflow-hidden font-['Vazirmatn',system-ui,sans-serif]" dir="rtl">
        <WindowFrame />
        <div className="flex-1 overflow-auto">
          <LoginScreen />
        </div>
      </div>
    );
  }

  if (currentUser.mustChangePassword) {
    return (
      <div className="w-screen h-screen flex flex-col bg-[#171821] text-[#F4F3F8] overflow-hidden font-['Vazirmatn',system-ui,sans-serif]" dir="rtl">
        <WindowFrame />
        <div className="flex-1 overflow-auto">
          <PasswordChangeScreen />
        </div>
      </div>
    );
  }

  // Active module view routing
  const renderModuleView = () => {
    switch (activeModule) {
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
    <div className="w-screen h-screen flex flex-col bg-[#171821] text-[#F4F3F8] select-none overflow-hidden font-['Vazirmatn',system-ui,sans-serif]" dir="rtl">
      {/* Windows 11 Chrome Title Bar */}
      <WindowFrame />

      {/* 72px Clinic Header */}
      <Header onOpenWorkDayModal={() => setIsWorkDayModalOpen(true)} />

      {/* Main Workspace: Sidebar + Scrollable Viewport */}
      <div className="flex-1 flex overflow-hidden">
        {/* Right Sidebar 240px */}
        <Sidebar />

        {/* Content Viewport */}
        <main className="flex-1 overflow-y-auto p-5 bg-[#171821] text-[#F4F3F8]">
          <div className="max-w-[1500px] mx-auto">
            {renderModuleView()}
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
    <ClinicProvider>
      <AppContent />
    </ClinicProvider>
  );
}
