/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { createContext, useContext, useState, useEffect } from 'react';
import {
  ClinicIdentity,
  User,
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
import { normalizePersianText, getCurrentJalaliDate, getCurrentTehranTime, verifyPassword } from '../utils/jalali';
import {
  INITIAL_CLINIC_IDENTITY,
  INITIAL_USERS,
  INITIAL_PATIENTS,
  INITIAL_APPOINTMENTS,
  INITIAL_TREATMENTS,
  INITIAL_PAYMENTS,
  INITIAL_INSTALLMENT_PLANS,
  INITIAL_EXPENSES,
  INITIAL_STAFF,
  INITIAL_SHIFTS,
  INITIAL_INVENTORY,
  INITIAL_INVENTORY_TRANSACTIONS,
  INITIAL_INSURERS,
  INITIAL_TARIFFS,
  INITIAL_INSURANCE_CLAIMS,
  INITIAL_CONFIGURABLE_OPTIONS,
  INITIAL_FEATURE_FLAGS,
  INITIAL_AUDIT_LOGS,
  INITIAL_WORK_DAY,
} from '../data/initialData';

interface ClinicContextType {
  // Authentication & Session (Section 13.3)
  currentUser: User | null;
  login: (username: string, password: string) => Promise<boolean>;
  logout: () => void;
  users: User[];
  addUser: (userData: Omit<User, 'id'>) => User;
  updateUser: (userId: string, updates: Partial<User>) => void;
  updateUserPermissions: (userId: string, permissions: User['permissions']) => void;

  // Clinic Identity & Config
  clinicIdentity: ClinicIdentity;
  updateClinicIdentity: (newIdentity: Partial<ClinicIdentity>) => void;

  // Navigation & Active View
  activeModule: string;
  setActiveModule: (module: string) => void;

  // Patient Management (Section 4.3, 12.1, 12.2, 14.2)
  patients: Patient[];
  activePatient: Patient | null;
  setActivePatient: (patient: Patient | null) => void;
  searchPatient: (query: string) => { found: boolean; patient?: Patient; error?: string };
  searchPatients: (query: string) => { found: boolean; patients: Patient[]; error?: string };
  addPatient: (patientData: Omit<Patient, 'id' | 'fileNumber' | 'registrationDateJalali' | 'lastVisitJalali' | 'balance' | 'isActive'>) => Patient;
  updatePatient: (patientId: string, updates: Partial<Patient>) => void;
  softDeletePatient: (patientId: string, reason: string) => void;

  // Appointments (Section 4.4, 14.3, 14.5)
  appointments: Appointment[];
  addAppointment: (apt: Omit<Appointment, 'id' | 'createdAtJalali' | 'createdBy'>) => { success: boolean; conflictMessage?: string; appointment?: Appointment };
  updateAppointment: (id: string, updates: Partial<Appointment>) => void;
  cancelAppointment: (id: string, reason: string) => void;

  // Treatments & Dental Chart (Section 4.5, 4.6, 14.1)
  treatments: TreatmentRecord[];
  addTreatment: (treatment: Omit<TreatmentRecord, 'id' | 'createdAtJalali' | 'createdBy'>) => TreatmentRecord;

  // Payments & Installments (Section 4.7, 14.6, 14.7)
  payments: PaymentRecord[];
  addPayment: (payment: Omit<PaymentRecord, 'id' | 'receiptNumber' | 'createdBy'>) => PaymentRecord;
  installmentPlans: InstallmentPlan[];
  addInstallmentPlan: (plan: Omit<InstallmentPlan, 'id' | 'planNumber' | 'createdAtJalali' | 'createdBy'>) => InstallmentPlan;
  payInstallment: (planId: string, installmentId: string, amount: number) => void;

  // Insurance & Tariffs (Section 4.8, 14.9, 14.12)
  insurers: InsuranceCompany[];
  tariffs: TariffItem[];
  claims: InsuranceClaim[];
  addInsuranceCompany: (insurer: Omit<InsuranceCompany, 'id'>) => void;
  updateInsuranceCompany: (id: string, updates: Partial<InsuranceCompany>) => void;
  addTariff: (tariff: Omit<TariffItem, 'id'>) => void;
  updateClaimDecision: (claimId: string, decision: 'transfer_to_patient' | 'discount' | 'remain_receivable', notes?: string) => void;
  updateClaimPhotos: (claimId: string, updates: { postOpPhotoReceived?: boolean; cbctPhotoReceived?: boolean }) => void;
  submitClaimBatch: (claimIds: string[], batchNo: string) => void;

  // Accounting & Expenses (Section 4.9)
  expenses: ExpenseRecord[];
  addExpense: (expense: Omit<ExpenseRecord, 'id' | 'createdBy'>) => ExpenseRecord;

  // Staff & Shifts (Section 4.10, 14.13)
  staffList: Staff[];
  shifts: StaffShift[];
  addStaff: (staff: Omit<Staff, 'id'>) => Staff;
  updateStaff: (id: string, updates: Partial<Staff>) => void;
  addShift: (shift: Omit<StaffShift, 'id' | 'createdBy'>) => StaffShift;
  updateShiftPresence: (id: string, presence: StaffShift['presence']) => void;

  // Inventory (Section 4.11)
  inventory: InventoryItem[];
  inventoryTransactions: InventoryTransaction[];
  addInventoryItem: (item: Omit<InventoryItem, 'id' | 'status'>) => void;
  recordStockMovement: (itemId: string, type: 'in' | 'out', quantity: number, description: string) => boolean;

  // Configurable Options (Section 13.1, 13.2)
  configurableOptions: ConfigurableOption[];
  getOptionsFor: (categoryKey: ConfigurableOption['categoryKey']) => ConfigurableOption[];
  addConfigurableOption: (categoryKey: ConfigurableOption['categoryKey'], label: string) => void;
  updateConfigurableOption: (id: string, label: string, isActive: boolean) => void;

  // Feature Flags & Lock Management (Section 13.4)
  featureFlags: FeatureFlag[];
  isFeatureLocked: (featureKey: string) => boolean;
  toggleFeatureLock: (featureKey: string, reason: string) => void;

  // Audit Logs (Section 4.15)
  auditLogs: AuditLog[];
  logAuditEvent: (module: string, action: string, details?: string, target?: string, outcome?: 'success' | 'failure', reason?: string) => void;

  // WorkDay Management (Section 4.16)
  workDay: WorkDay;
  closeWorkDay: () => void;
  reopenWorkDay: (reason: string) => void;

  // Backup & Restore
  const exportBackup = (): string => {
    const backupData = {
      schemaVersion: 2,
      application: 'saadat-clinic-desktop',
      exportedAt: new Date().toISOString(),
      data: {
        clinicIdentity,
        users,
        patients,
        appointments,
        treatments,
        payments,
        installmentPlans,
        insurers,
        tariffs,
        claims,
        expenses,
        staffList,
        shifts,
        inventory,
        inventoryTransactions,
        configurableOptions,
        featureFlags,
        auditLogs,
        workDay,
      },
    };
    logAuditEvent('پشتیبان‌گیری', 'تهیه فایل بکاپ محلی', 'تولید نسخه پشتیبان نسخه‌دار از اطلاعات کلینیک');
    return JSON.stringify(backupData, null, 2);
  };

  const restoreBackup = (backupJson: string): boolean => {
    try {
      if (backupJson.length > 100 * 1024 * 1024) return false;
      const parsed: unknown = JSON.parse(backupJson);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;

      const root = parsed as Record<string, unknown>;
      const isVersioned = root.schemaVersion === 2 && root.application === 'saadat-clinic-desktop';
      const data = (isVersioned ? root.data : root) as Record<string, unknown> | undefined;
      if (!data || typeof data !== 'object' || Array.isArray(data)) return false;

      const requiredArrays = [
        'patients', 'appointments', 'treatments', 'payments', 'installmentPlans',
        'insurers', 'tariffs', 'claims', 'expenses', 'staffList', 'shifts',
        'inventory', 'inventoryTransactions', 'configurableOptions', 'featureFlags',
        'auditLogs',
      ];
      if (!requiredArrays.every((key) => Array.isArray(data[key]))) return false;
      if (!data.workDay || typeof data.workDay !== 'object' || Array.isArray(data.workDay)) return false;

      const restoredIdentity = data.clinicIdentity ?? data.identity;
      if (restoredIdentity !== undefined &&
          (!restoredIdentity || typeof restoredIdentity !== 'object' || Array.isArray(restoredIdentity))) return false;
      if (data.users !== undefined && !Array.isArray(data.users)) return false;

      // Apply only after the complete structure has passed validation.
      if (restoredIdentity) setClinicIdentity(restoredIdentity as ClinicIdentity);
      if (Array.isArray(data.users)) setUsers(data.users as User[]);
      setPatients(data.patients as Patient[]);
      setAppointments(data.appointments as Appointment[]);
      setTreatments(data.treatments as TreatmentRecord[]);
      setPayments(data.payments as PaymentRecord[]);
      setInstallmentPlans(data.installmentPlans as InstallmentPlan[]);
      setInsurers(data.insurers as InsuranceCompany[]);
      setTariffs(data.tariffs as TariffItem[]);
      setClaims(data.claims as InsuranceClaim[]);
      setExpenses(data.expenses as ExpenseRecord[]);
      setStaffList(data.staffList as Staff[]);
      setShifts(data.shifts as StaffShift[]);
      setInventory(data.inventory as InventoryItem[]);
      setInventoryTransactions(data.inventoryTransactions as InventoryTransaction[]);
      setConfigurableOptions(data.configurableOptions as ConfigurableOption[]);
      setFeatureFlags(data.featureFlags as FeatureFlag[]);
      setAuditLogs(data.auditLogs as AuditLog[]);
      setWorkDay(data.workDay as WorkDay);

      logAuditEvent('پشتیبان‌گیری', 'بازیابی نسخه پشتیبان', 'اطلاعات از نسخه پشتیبان معتبر بازیابی شد.');
      return true;
    } catch (e) {
      console.error('Failed to restore backup', e);
      logAuditEvent('پشتیبان‌گیری', 'خطای بازیابی بکاپ', 'ساختار یا محتوای فایل پشتیبان معتبر نبود', undefined, 'failure');
      return false;
    }
  };

  return (
    <ClinicContext.Provider
      value={{
        currentUser,
        login,
        logout,
        users,
        addUser,
        updateUser,
        updateUserPermissions,
        clinicIdentity,
        updateClinicIdentity,
        activeModule,
        setActiveModule,
        patients,
        activePatient,
        setActivePatient,
        searchPatient,
        searchPatients,
        addPatient,
        updatePatient,
        softDeletePatient,
        appointments,
        addAppointment,
        updateAppointment,
        cancelAppointment,
        treatments,
        addTreatment,
        payments,
        addPayment,
        installmentPlans,
        addInstallmentPlan,
        payInstallment,
        insurers,
        tariffs,
        claims,
        addInsuranceCompany,
        updateInsuranceCompany,
        addTariff,
        updateClaimDecision,
        updateClaimPhotos,
        submitClaimBatch,
        expenses,
        addExpense,
        staffList,
        addStaff,
        updateStaff,
        shifts,
        addShift,
        updateShiftPresence,
        inventory,
        inventoryTransactions,
        addInventoryItem,
        recordStockMovement,
        configurableOptions,
        getOptionsFor,
        addConfigurableOption,
        updateConfigurableOption,
        featureFlags,
        isFeatureLocked,
        toggleFeatureLock,
        auditLogs,
        logAuditEvent,
        workDay,
        closeWorkDay,
        reopenWorkDay,
        exportBackup,
        restoreBackup,
      }}
    >
      {children}
    </ClinicContext.Provider>
  );
};

export const useClinic = () => {
  const context = useContext(ClinicContext);
  if (!context) {
    throw new Error('useClinic must be used within a ClinicProvider');
  }
  return context;
};
